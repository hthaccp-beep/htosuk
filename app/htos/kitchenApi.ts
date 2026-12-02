import {api} from './ui';
import {useAppStore} from '../../store';
import {AWAITING_HACCP,type Checklist,type DeliveryLimits,type Equipment} from '../../shared/kitchen-safety';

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

export interface KitchenSetupData {equipment:Equipment[];checklists:Checklist[];limits:DeliveryLimits;permissions:string[]}
export function useRoleName(){
 const roles=useAppStore(s=>s.roles);
 return (id:string)=>!id?'Anyone on shift':roles.find(r=>r.id===id)?.name||id.charAt(0)+id.slice(1).toLowerCase();
}
