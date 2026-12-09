import type {Firestore} from 'firebase-admin/firestore';
import {checkUserActionPermission} from './order-authorization.ts';
import {hasBranchScope} from '../shared/order-scope.ts';
import {reminderSummary} from './kitchen-reminders.ts';
import {PUSH,kitchenAlerts,deptMatches,type PushSub,londonMinutes,MANAGER_ALERT_MINUTES,STALE_MINUTES,type KitchenAlert} from '../shared/kitchen-alerts.ts';
import {londonDate,type CoolingBatch} from '../shared/kitchen-safety.ts';

/**
 * Stage 5 phone alerts (owner, 9 Dec 2026): Web Push, so an alert reaches a phone even when HTOS is closed.
 * - Keys: one VAPID key pair made the first time anyone turns alerts on, kept server-only in ks_push_keys.
 * - ks_push_subs: one document per phone (id = hash of its push address): who, which branches, made when.
 * - ks_push_state/{branchId}: today's due-by times and the alerts already handled, so most runs read one
 *   document per branch and only load the day's records when a check has just become overdue.
 */
/** How often the day's list of due-by times is rebuilt, so a checklist changed today is picked up. */
const REBUILD_MINUTES = 120;

export interface PushState {date:string;builtAt:string;due:{slot:string;dueBy:string}[];handled:string[]}
export {PUSH,subId,validSubscription,type PushSub} from '../shared/kitchen-alerts.ts';
export type PushSender = (sub:PushSub, payload:string, keys:{publicKey:string;privateKey:string}) => Promise<'sent'|'gone'|'failed'>;

export async function vapidKeys(db:Firestore, generate:()=>{publicKey:string;privateKey:string}) {
  return db.runTransaction(async tx => {
    const ref = db.doc(`${PUSH.keys}/vapid`), d = (await tx.get(ref)).data();
    if (d?.publicKey && d?.privateKey) return {publicKey:String(d.publicKey),privateKey:String(d.privateKey)};
    const k = generate();
    tx.set(ref,{...k,createdAt:new Date().toISOString()});
    return k;
  });
}

/** Runs every few minutes. Sends each alert once; drops phones the push service says are gone. */
export async function runKitchenAlerts(deps:{db:Firestore;send:PushSender;generate:()=>{publicKey:string;privateKey:string};now?:()=>string}) {
  const {db} = deps, now = deps.now?.() || new Date().toISOString(), date = londonDate(now), at = londonMinutes(now);
  const subs = (await db.collection(PUSH.subs).limit(500).get()).docs.map(d=>({...d.data(),id:d.id}) as PushSub&{id:string});
  const branchIds = [...new Set(subs.flatMap(s=>s.branchIds||[]))];
  const result = {date,branches:branchIds.length,sent:0,gone:0,failed:0};
  if (!subs.length) return result;
  const keys = await vapidKeys(db,deps.generate);
  const roles = (await db.doc('settings/role_permissions').get()).data()?.map || {};
  const users = new Map<string,any>();
  const userOf = async (uid:string) => { if (!users.has(uid)) users.set(uid,(await db.doc(`users/${uid}`).get()).data()||null); return users.get(uid); };
  const limits = (await db.doc('ks_settings/process_limits').get()).data();
  const gone = new Set<string>();

  for (const branchId of branchIds) {
    const stateRef = db.doc(`${PUSH.state}/${branchId}`);
    let state = (await stateRef.get()).data() as PushState|undefined;
    let summary:Awaited<ReturnType<typeof reminderSummary>>|undefined;
    if (!state || state.date!==date || Date.parse(now)-Date.parse(state.builtAt)>REBUILD_MINUTES*60000) {
      summary = await reminderSummary(db,branchId,now);
      if (!summary) continue;
      const due = [...summary.overdue,...summary.later].filter(t=>t.dueBy&&!t.carriedFrom).map(t=>({slot:t.slot,dueBy:t.dueBy}));
      state = {date,builtAt:now,due,handled:state?.date===date?state.handled:[]};
      await stateRef.set(state);
    }
    const handled = new Set(state.handled);
    const mins = (hhmm:string) => { const [h,m] = hhmm.split(':').map(Number); return h*60+m; };
    // A check needs a look once its due-by time passes (staff) and again 30 minutes later (manager).
    const waiting = state.due.some(d=>{const late=at-mins(d.dueBy);
      return late>=0&&late<=STALE_MINUTES&&!handled.has(`${d.slot}_STAFF`) || late>=MANAGER_ALERT_MINUTES&&late<=STALE_MINUTES+MANAGER_ALERT_MINUTES&&!handled.has(`${d.slot}_MANAGER`);});
    let alerts:KitchenAlert[] = [];
    if (waiting) {
      summary ??= await reminderSummary(db,branchId,now);
      if (!summary) continue;
      alerts = kitchenAlerts({...summary,tasks:summary.overdue,coolingMaxMinutes:limits?.coolingMaxMinutes},now);
      // Checks that are done (or no longer overdue) need no more looks today.
      const overdue = new Set(summary.overdue.map(t=>t.slot));
      for (const d of state.due) { const late=at-mins(d.dueBy); if (late>=0&&!overdue.has(d.slot)) { handled.add(`${d.slot}_STAFF`); handled.add(`${d.slot}_MANAGER`); } }
    } else {
      // Cooling is cheap to check every run: one query, usually empty.
      const cooling = summary?summary.cooling:(await db.collection('ks_cooling').where('branchId','==',branchId).where('status','==','ACTIVE').limit(50).get()).docs.map(d=>({...d.data(),id:d.id}) as CoolingBatch);
      if (cooling.length) alerts = kitchenAlerts({branchId,branchName:summary?.branchName||String((await db.doc(`branches/${branchId}`).get()).data()?.name||branchId),date,tasks:[],cooling,coolingMaxMinutes:limits?.coolingMaxMinutes},now);
    }
    const fresh = alerts.filter(a=>!handled.has(a.id));
    // Claim before sending, so a second run at the same moment cannot send the same alert again.
    const claimed = await db.runTransaction(async tx => {
      const cur = (await tx.get(stateRef)).data() as PushState|undefined;
      const already = new Set(cur?.date===date?cur.handled:[]);
      const mine = fresh.filter(a=>!already.has(a.id));
      tx.set(stateRef,{...(cur?.date===date?cur:state),handled:[...new Set([...already,...handled,...mine.map(a=>a.id)])].slice(-800)});
      return mine;
    });
    if (!claimed.length) continue;
    const kitchenId = summary?.departments?.find(d=>/kitchen/i.test(d.name))?.id||'';
    for (const a of claimed) {
      const permission = a.audience==='MANAGER'?'manage_kitchen_safety':'record_kitchen_checks';
      for (const s of subs) {
        if (gone.has(s.id) || !(s.branchIds||[]).includes(branchId)) continue;
        const u = await userOf(s.uid);
        const user = u&&{...u,id:s.uid};
        if (!user || user.active===false || !hasBranchScope(user,branchId) || !checkUserActionPermission(user,'view_kitchen_safety',roles) || !checkUserActionPermission(user,permission,roles)) continue;
        // Managers hear about every department; staff only about their own.
        if (a.audience==='STAFF' && a.departmentId!==undefined && !deptMatches(user,a.departmentId,kitchenId)) continue;
        const r = await deps.send(s,JSON.stringify({title:a.title,body:a.body,url:a.url,tag:a.key}),keys);
        if (r==='gone') { gone.add(s.id); await db.doc(`${PUSH.subs}/${s.id}`).delete(); }
        result[r==='gone'?'gone':r==='sent'?'sent':'failed']++;
      }
    }
  }
  return result;
}
