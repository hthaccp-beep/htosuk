import type {Firestore} from 'firebase-admin/firestore';
import {branchSmtpConfig,type Mail,type SmtpConfig} from './email-service.ts';
import {AWAITING_HACCP,CARRY_DAYS,addDays,branchDay,buildTasks,londonDate,type ReminderSettings,type Checklist,type CorrectiveAction,type CoolingBatch,type Equipment,type KitchenRecord,type Task,type ProcessPlan} from '../shared/kitchen-safety.ts';

/** Daily Kitchen Safety email: once per branch per UK day, only to the addresses a manager saved, and only when something needs attention. */
export interface ReminderDeps {
  db:Firestore;
  env:Record<string,string|undefined>;
  account(branchId:string):Promise<Record<string,unknown>|undefined>;
  deliver(mail:Mail, config:SmtpConfig):Promise<{accepted:string[];rejected:string[]}>;
  now?:()=>string;
}
export interface ReminderSummary {branchId:string;branchName:string;date:string;overdue:Task[];later:Task[];late:number;actions:CorrectiveAction[];cooling:CoolingBatch[];
  /** The branch's departments, so tasks are grouped Bar, Kitchen, Sushi (stage 3). Blank tasks go under Kitchen. */
  departments?:{id:string;name:string}[]}

const APP_URL = 'https://htosuk.vercel.app';
const esc = (s:unknown) => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const list = (items:string[]) => items.length?`<ul>${items.map(i=>`<li>${esc(i)}</li>`).join('')}</ul>`:'';

/** Tasks grouped by department when the branch has more than one; a plain list otherwise. */
export function byDepartment(tasks:Task[], departments:{id:string;name:string}[]|undefined, line:(t:Task)=>string) {
  const depts = departments||[];
  if (depts.length<2) return list(tasks.map(line));
  const fallback = depts.find(d=>/kitchen/i.test(d.name))?.id||depts[0].id;
  const of = (t:Task) => depts.some(d=>d.id===t.departmentId)?t.departmentId:fallback;
  return depts.map(d=>{const mine=tasks.filter(t=>of(t)===d.id);return mine.length?`<h4 style="font-size:14px;margin:10px 0 0">${esc(d.name)}</h4>${list(mine.map(line))}`:'';}).join('');
}

export function needsAttention(s:ReminderSummary) { return s.overdue.length>0 || s.later.length>0 || s.actions.length>0 || s.cooling.length>0; }

export function renderReminder(s:ReminderSummary) {
  const day = new Date(s.date+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'});
  const subject = `HACCP: ${s.branchName}, ${day}${s.overdue.length?` (${s.overdue.length} overdue)`:''}`;
  const link = `${APP_URL}/kitchen?branch=${encodeURIComponent(s.branchId)}`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1d2419;max-width:640px">
<h2 style="font-size:18px;margin:0 0 8px">HACCP summary for ${esc(s.branchName)}</h2>
<p style="margin:0 0 16px;color:#5b6555">${esc(day)}. Sent automatically by HTOS because something still needs attention.</p>
${s.overdue.length?`<h3 style="font-size:15px;color:#8a2f22">Overdue checks (${s.overdue.length})</h3><p>Past their due-by time with no record. They become missed when the branch closes.</p>${byDepartment(s.overdue,s.departments,t=>t.carriedFrom?`${t.title}, carried over from ${t.carriedFrom}`:`${t.title}, due by ${t.dueBy}`)}`:''}
${s.later.length?`<h3 style="font-size:15px">Still to do today (${s.later.length})</h3>${byDepartment(s.later,s.departments,t=>`${t.title}, ${t.window}`)}`:''}
${s.actions.length?`<h3 style="font-size:15px">Open corrective actions (${s.actions.length})</h3>${list(s.actions.slice(0,20).map(a=>a.title))}${s.actions.length>20?`<p>And ${s.actions.length-20} more.</p>`:''}`:''}
${s.cooling.length?`<h3 style="font-size:15px">Cooling not finished (${s.cooling.length})</h3>${list(s.cooling.map(c=>`${c.product}${c.batch?` (${c.batch})`:''}, last reading ${c.steps.at(-1)?.reading}°C`))}`:''}
${s.late?`<p>${s.late} ${s.late===1?'check was':'checks were'} done late today.</p>`:''}
<p><a href="${esc(link)}">Open HACCP</a></p>
<p style="font-size:12px;color:#6b5a2b;background:#fbf6e7;padding:8px 10px;border-radius:6px">Every limit in HTOS is a draft (${esc(AWAITING_HACCP)}). This email is a reminder about record keeping. It is not a food safety rating, a pass or proof of compliance.</p>
</div>`;
  return {subject,html};
}

export async function reminderSummary(db:Firestore, branchId:string, now:string):Promise<ReminderSummary|null> {
  const date = londonDate(now);
  return db.runTransaction(async tx => {
    const branch = (await tx.get(db.doc(`branches/${branchId}`))).data();
    if (!branch || branch.active===false) return null;
    const checklists = (await tx.get(db.collection('ks_checklists').limit(200))).docs.map(d=>({...d.data(),id:d.id}) as Checklist).filter(c=>!c.branchIds.length||c.branchIds.includes(branchId));
    const equipment = (await tx.get(db.collection('ks_equipment').where('branchId','==',branchId).limit(200))).docs.map(d=>({...d.data(),id:d.id}) as Equipment);
    // The days before today too, when weekly or monthly lists can be carried over onto today.
    const plans = (await tx.get(db.collection('ks_process_plans').limit(300))).docs.map(d=>({...d.data(),id:d.id}) as ProcessPlan).filter(p=>!p.branchIds.length||p.branchIds.includes(branchId));
    const longSchedule = (s:{frequency:string}) => s.frequency==='WEEKLY'||s.frequency==='MONTHLY';
    const long = checklists.some(c=>c.active&&longSchedule(c.schedule)) || plans.some(p=>p.active&&p.use==='ROUTINE'&&longSchedule(p.schedule));
    const days = long?Array.from({length:CARRY_DAYS+1},(_,i)=>addDays(date,i-CARRY_DAYS)):[date];
    const records = (await tx.get(db.collection('ks_records').where('branchId','==',branchId).where('date','in',days).limit(2000))).docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord);
    const actions = (await tx.get(db.collection('ks_actions').where('branchId','==',branchId).where('status','==','OPEN').limit(100))).docs.map(d=>({...d.data(),id:d.id}) as CorrectiveAction);
    const cooling = (await tx.get(db.collection('ks_cooling').where('branchId','==',branchId).where('status','==','ACTIVE').limit(50))).docs.map(d=>({...d.data(),id:d.id}) as CoolingBatch);
    const day = branchDay(branch);
    const all = (await tx.get(db.collection('departments').limit(50))).docs.map(d=>({id:d.id,name:String(d.data().name||d.id),archived:d.data().archived===true,order:Number(d.data().displayOrder)||0}))
      .filter(d=>!d.archived).sort((a,b)=>a.order-b.order||a.name.localeCompare(b.name));
    const departments = (day.haccpDepartmentIds?.length?all.filter(d=>day.haccpDepartmentIds!.includes(d.id)):all).map(({id,name})=>({id,name}));
    const tasks = buildTasks(date,now,checklists,equipment,records,day,plans);
    return {branchId,branchName:String(branch.name||branchId),date,overdue:tasks.filter(t=>t.status==='OVERDUE'),later:tasks.filter(t=>t.status==='UPCOMING'||t.status==='DUE'),
      late:tasks.filter(t=>t.status==='DONE_LATE').length,departments,actions:actions.sort((a,b)=>a.openedAt.localeCompare(b.openedAt)),cooling};
  });
}

/** Run by the daily cron. Each branch is claimed in the database before sending, so a retried cron never emails twice. */
export async function runKitchenReminders(deps:ReminderDeps) {
  const now = deps.now?.() || new Date().toISOString();
  const date = londonDate(now);
  const settings = await deps.db.runTransaction(async tx => (await tx.get(deps.db.collection('ks_settings').where('kind','==','reminders').where('enabled','==',true).limit(100))).docs.map(d=>({...d.data()}) as ReminderSettings&{branchId:string}));
  const results:{branchId:string;status:'sent'|'nothing'|'already'|'failed';detail?:string}[] = [];
  for (const s of settings) {
    const branchId = s.branchId;
    try {
      if (!s.recipients?.length) { results.push({branchId,status:'nothing'}); continue; }
      const summary = await reminderSummary(deps.db,branchId,now);
      if (!summary || !needsAttention(summary)) { results.push({branchId,status:'nothing'}); continue; }
      const branch = (await deps.db.runTransaction(async tx => (await tx.get(deps.db.doc(`branches/${branchId}`))).data())) as Record<string,unknown>;
      const {config,from} = branchSmtpConfig(deps.env,await deps.account(branchId),branch);
      const logId = `ks_reminder_log/${branchId}_${date}`;
      const claimed = await deps.db.runTransaction(async tx => {
        if ((await tx.get(deps.db.doc(logId))).exists) return false;
        tx.create(deps.db.doc(logId),{branchId,date,claimedAt:now,status:'SENDING',recipients:s.recipients.length});
        return true;
      });
      if (!claimed) { results.push({branchId,status:'already'}); continue; }
      const {subject,html} = renderReminder(summary);
      const mail:Mail = {from:{name:`${summary.branchName} HACCP`.replace(/[\r\n\x00-\x1f\x7f]/g,'').slice(0,120),address:from},to:s.recipients,cc:[],subject,html,attachments:[],disableFileAccess:true,disableUrlAccess:true};
      const sent = await deps.deliver(mail,config);
      await deps.db.runTransaction(async tx => { tx.set(deps.db.doc(logId),{branchId,date,claimedAt:now,status:'SENT',accepted:sent.accepted.length,rejected:sent.rejected.length}); });
      results.push({branchId,status:'sent'});
    } catch (e) {
      results.push({branchId,status:'failed',detail:e instanceof Error?e.message.slice(0,200):'Failed'});
    }
  }
  return {date,results};
}
