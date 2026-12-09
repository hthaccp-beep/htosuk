import {api} from './ui';
import {useAppStore} from '../../store';
import {AWAITING_HACCP,type BranchDay,type Checklist,type DeliveryLimits,type Equipment,type ProcessLimits,type ProcessPlan,type ReminderSettings} from '../../shared/kitchen-safety';

/** Kitchen Safety calls go to the server only; records are never written from the browser. */
export const kitchenTransport = {call:(body:Record<string,unknown>):Promise<any> => api('/api/admin/workspace', body, {notifyChange:false})};
/** Offline previews swap kitchenTransport.call for synthetic data; production always uses the server. */
export const ks = (body:Record<string,unknown>) => kitchenTransport.call(body);
export const newRequestId = () => (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g,'');
export const newItemId = () => newRequestId().slice(0,24);
/** datetime-local value for "now" in the device's own clock. */
export const localNow = () => { const d = new Date(); d.setSeconds(0,0); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16); };
export const toIso = (local:string) => new Date(local).toISOString();
export const ukDateTime = (iso:string) => iso?new Date(iso).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
export const ukTime = (iso:string) => iso?new Date(iso).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'}):'';
export const SAFETY_NOTE = `Every limit shown is a draft (${AWAITING_HACCP}). Saving a record is not a pass, a food release or proof of compliance. Records cannot be edited; add a correction instead.`;
export const numberOrNull = (value:string) => value.trim()===''?null:Number(value);

export interface KitchenSetupData {photoRules?:{byRole:Record<string,string>;version:number;updatedAt:string;updatedByName:string};plans?:ProcessPlan[];departments?:{id:string;name:string}[];hours?:BranchDay;equipment:Equipment[];checklists:Checklist[];limits:DeliveryLimits;processLimits:ProcessLimits;reminders?:ReminderSettings;hasRecords?:boolean;permissions:string[];offline?:boolean}
export function useRoleName(){
 const roles=useAppStore(s=>s.roles);
 return (id:string)=>!id?'Anyone on shift':roles.find(r=>r.id===id)?.name||id.charAt(0)+id.slice(1).toLowerCase();
}

// ---------- offline saving ----------
// Records saved without a connection wait on this device and upload later with the same save reference,
// so a retry can never create a second record. The server still checks every rule when they arrive.
export interface QueuedSave {id:string;label:string;queuedAt:string;body:Record<string,unknown>;error:string}
const QUEUE_KEY = 'htos-kitchen-queue';
const listeners = new Set<()=>void>();
let cachedQueue:QueuedSave[]|null = null;
function readQueue():QueuedSave[] {
  if (cachedQueue) return cachedQueue;
  try { const v = JSON.parse(localStorage.getItem(QUEUE_KEY)||'[]'); cachedQueue = Array.isArray(v)?v:[]; } catch { cachedQueue = []; }
  return cachedQueue!;
}
function writeQueue(next:QueuedSave[]):boolean {
  cachedQueue = next;
  let stored = true;
  try { localStorage.setItem(QUEUE_KEY,JSON.stringify(next)); } catch { stored = false; /* storage full or blocked: keep in memory for this visit */ }
  listeners.forEach(l=>l());
  return stored;
}
export const kitchenQueue = {
  get:readQueue,
  subscribe:(l:()=>void)=>{listeners.add(l);return()=>{listeners.delete(l);};},
  discard:(id:string)=>writeQueue(readQueue().filter(q=>q.id!==id)),
};
export function isNetworkError(e:unknown) {
  if (typeof navigator!=='undefined' && navigator.onLine===false) return true;
  const message = e instanceof Error?e.message:String(e);
  return e instanceof TypeError || /failed to fetch|networkerror|load failed|network-request-failed|network request failed/i.test(message);
}
/** Save a record, or keep it on this device if there is no connection. */
export async function ksSave(body:Record<string,unknown>, label:string):Promise<{queued:true}|any> {
  try { return await ks(body); }
  catch (e) {
    if (!isNetworkError(e)) throw e;
    const before = readQueue().filter(q=>q.id!==body.requestId);
    if (!writeQueue([...before,{id:String(body.requestId),label,queuedAt:new Date().toISOString(),body,error:''}])) {
      writeQueue(before);
      throw new Error('No connection, and this device has no space left to keep the check. Remove any photos and try again, or save it when you are back online.');
    }
    return {queued:true};
  }
}
let flushing = false;
export async function flushKitchenQueue() {
  if (flushing) return;
  flushing = true;
  try {
    for (const item of [...readQueue()]) {
      try { await ks(item.body); writeQueue(readQueue().filter(q=>q.id!==item.id)); }
      catch (e) {
        if (isNetworkError(e)) break;
        writeQueue(readQueue().map(q=>q.id===item.id?{...q,error:e instanceof Error?e.message:'Could not be saved.'}:q));
      }
    }
  } finally { flushing = false; }
}
if (typeof window!=='undefined') window.addEventListener('online',()=>{void flushKitchenQueue();});

/** The last setup loaded for a branch, so checks can still be recorded without a connection. */
export const setupCache = {
  get:(branchId:string)=>{ try { return JSON.parse(localStorage.getItem('htos-kitchen-setup:'+branchId)||'null'); } catch { return null; } },
  set:(branchId:string, value:unknown)=>{ try { localStorage.setItem('htos-kitchen-setup:'+branchId,JSON.stringify(value)); } catch { /* ignore */ } },
};

/** The last checks list loaded for a branch and day, shown when there is no connection. */
export const todayCache = {
  get:(branchId:string, date:string)=>{ try { return JSON.parse(localStorage.getItem(`htos-kitchen-today:${branchId}:${date}`)||'null'); } catch { return null; } },
  set:(branchId:string, date:string, value:unknown)=>{ try { localStorage.setItem(`htos-kitchen-today:${branchId}:${date}`,JSON.stringify({savedAt:new Date().toISOString(),data:value})); } catch { /* ignore */ } },
};
