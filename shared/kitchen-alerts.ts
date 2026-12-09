import {coolingTimer,type CoolingBatch,type Task} from './kitchen-safety.ts';

/**
 * Stage 5 phone alerts (owner, 9 Dec 2026). Worked out on the server every few minutes, so they arrive
 * even when HTOS is closed on the phone:
 * - STAFF: a check has passed its due-by time with no record (sent once).
 * - MANAGER: the same check is still not done MANAGER_ALERT_MINUTES after its due-by time (sent once).
 * - STAFF: a cooling batch is late for its next reading (once per reading).
 * Alerts older than STALE_MINUTES are dropped, so a late or first run never floods phones with old news.
 */
export const MANAGER_ALERT_MINUTES = 30;
export const STALE_MINUTES = 120;
export type AlertAudience = 'STAFF'|'MANAGER';
export interface KitchenAlert {
  /** Unique within the branch and day: the slot and audience, or the cooling batch and reading time. */
  id:string;
  /** Phone notification tag. */
  key:string;audience:AlertAudience;branchId:string;departmentId?:string;title:string;body:string;url:string}

const minutesOf = (hhmm:string) => { const [h,m] = hhmm.split(':').map(Number); return h*60+m; };
/** Minutes since midnight, UK time. */
export function londonMinutes(now:string) {
  const [h,m] = new Date(now).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).split(':').map(Number);
  return h*60+m;
}
const safeKey = (s:string) => s.replace(/[^A-Za-z0-9_-]/g,'-').slice(0,400);

export function kitchenAlerts(input:{branchId:string;branchName:string;date:string;tasks:Task[];cooling:CoolingBatch[];coolingMaxMinutes?:number|null}, now:string):KitchenAlert[] {
  const {branchId,branchName,date} = input;
  const url = `/kitchen?branch=${encodeURIComponent(branchId)}`;
  const at = londonMinutes(now);
  const out:KitchenAlert[] = [];
  for (const t of input.tasks) {
    // Only today's checks with a due-by time. Carried-over weekly or monthly tasks are in the evening email instead.
    if (t.status!=='OVERDUE' || !t.dueBy || t.carriedFrom) continue;
    const late = at-minutesOf(t.dueBy);
    if (late<0 || late>STALE_MINUTES+MANAGER_ALERT_MINUTES) continue;
    const base = {branchId,departmentId:t.departmentId,url};
    if (late<=STALE_MINUTES) out.push({...base,id:`${t.slot}_STAFF`,key:safeKey(`${branchId}_${date}_${t.slot}_STAFF`),audience:'STAFF',
      title:`Check overdue: ${t.title}`,body:`${branchName}: due by ${t.dueBy}. Record it now; it shows as done late.`});
    if (late>=MANAGER_ALERT_MINUTES) out.push({...base,id:`${t.slot}_MANAGER`,key:safeKey(`${branchId}_${date}_${t.slot}_MANAGER`),audience:'MANAGER',
      title:`Still not done: ${t.title}`,body:`${branchName}: ${late} minutes past its due-by time (${t.dueBy}).`});
  }
  for (const b of input.cooling) {
    const timer = coolingTimer(b,now,input.coolingMaxMinutes);
    if (!timer.late || -timer.minsToNext>STALE_MINUTES) continue;
    out.push({id:`cool_${b.id}_${timer.nextAt}`,key:safeKey(`${branchId}_cool_${b.id}_${timer.nextAt}`),audience:'STAFF',branchId,url:`/kitchen?branch=${encodeURIComponent(branchId)}&tab=cooling`,
      title:timer.final?`Cooling: final reading due for ${b.product}`:`Cooling: reading due for ${b.product}`,
      body:`${branchName}: it was due at ${new Date(timer.nextAt).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})}.`});
  }
  return out;
}

/** Whether a person should get an alert for a task in this department: everyone with all departments, otherwise their ticked ones. Blank = Kitchen. */
export function deptMatches(user:{allDepartments?:boolean;departmentIds?:string[]}, departmentId:string|undefined, kitchenId:string) {
  if (user.allDepartments!==false && !user.departmentIds?.length) return true;
  if (user.allDepartments) return true;
  return (user.departmentIds||[]).includes(departmentId||kitchenId);
}

// ---------- phone sign-up (used by the HACCP service and the alert job) ----------
export const PUSH = {keys:'ks_push_keys',subs:'ks_push_subs',state:'ks_push_state'};
export interface PushSubscriptionJson {endpoint:string;keys:{p256dh:string;auth:string}}
export interface PushSub {uid:string;endpoint:string;keys:{p256dh:string;auth:string};branchIds:string[];createdAt:string;updatedAt:string}
/** Document id for a phone: two 64-bit FNV-1a hashes of its push address (plain JS, so the offline preview runs it too). */
export function subId(endpoint:string) {
  const fnv = (seed:bigint) => { let h = seed; for (const c of new TextEncoder().encode(endpoint)) { h ^= BigInt(c); h = (h*0x100000001b3n)&0xffffffffffffffffn; } return h.toString(16).padStart(16,'0'); };
  return `p${fnv(0xcbf29ce484222325n)}${fnv(0x84222325cbf29ce4n)}`;
}

export function validSubscription(value:any):PushSubscriptionJson {
  const endpoint = String(value?.endpoint||'');
  const p256dh = String(value?.keys?.p256dh||''), auth = String(value?.keys?.auth||'');
  if (!/^https:\/\/[^\s]{10,900}$/.test(endpoint) || !/^[A-Za-z0-9_-]{20,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,100}$/.test(auth))
    throw Object.assign(new Error('This phone did not give a valid alert address. Try again, or use another browser.'),{status:400});
  return {endpoint,keys:{p256dh,auth}};
}

