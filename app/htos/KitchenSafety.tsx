import {useSearchParams} from 'react-router-dom';
import {tr,trLimit} from './i18n';
import {useAppStore} from '../../store';
import {useKitchenBranches,lastBranch} from './KitchenBranches';
import {Button,Empty,Field,Heading,Modal,Panel,Tag,today,useAction} from './ui';
import React,{useCallback,useEffect,useState,useSyncExternalStore} from 'react';
import {isNetworkError,kitchenQueue,ks,setupCache,todayCache,ukDateTime,ukTime,useRoleName,type KitchenSetupData} from './kitchenApi';
import {DeliveryTemperatures} from './DeliveryTemperatures';
import {PhotoRulesContext,ChecklistForm,OfflineQueueBanner,ProcessForm,RecordDetail,SafetyNote,TemperatureForm,ActionPanel,recordTitle,type ProcessMode} from './KitchenForms';
import {KitchenSetup} from './KitchenSetup';
import {SetupGuide} from './KitchenSetupGuide';
import {DepartmentFilter,DepartmentsProvider,deptName,deptOf,useDepartments} from './KitchenDepartments';
import {Allergens,Documents,InspectionPack,Scores} from './KitchenInsights';
import {NotMadeDialog} from './KitchenPlans';
import {GroupSheet} from './KitchenGroupSheet';
import {CARRY_DAYS,isMeter,checklistKinds,equipmentKinds,processKinds,londonTime,recordTypes,taskPeriodLabels,taskStatusLabels,limitLabel,
  COOLING_DEFAULT_MINUTES,coolingTimer,groupTasks,groupStatus,type TaskGroup,type Checklist,type CoolingBatch,type CorrectiveAction,type Equipment,type KitchenRecord,type Review,type Task,type TaskPeriod,type TaskStatus} from '../../shared/kitchen-safety';
import {KITCHEN_SECTIONS,KITCHEN_HOME_TAB} from './workspaces';
import {FormRow,KitchenDeliveries,KitchenOverview,RowGroup,type Recording} from './KitchenPages';
import {can as canUser} from '../../store';
import {WasteLog} from './StockWaste';
import {HaccpManual} from './KitchenManual';
import {EhoReport} from './KitchenEho';
import './kitchen-safety.css';

const tone:Record<TaskStatus,string> = {DONE:'green',DONE_LATE:'amber',UPCOMING:'',DUE:'amber',OVERDUE:'red',MISSED:'red',FUTURE:''};

export default function KitchenSafety(){
 const store=useAppStore(),user=store.currentUser!;
 const branches=useKitchenBranches();
 const [params,setParams]=useSearchParams();
 // Same as Orders: branches in the Settings > Branches order, and the last branch picked on this device opens first.
 const branchId=params.get('branch')||(branches.length===1?branches[0].id:lastBranch.get(branches));
 useEffect(()=>{if(branchId)lastBranch.set(branchId);},[branchId]);
 // Old pages from before the one-flow change (9 Dec 2026) open where their checks now live, so saved links keep working.
 const manager=canUser(user,'manage_kitchen_safety');
 const MOVED:Record<string,string>={all:'overview',checklists:'today',record:'today',cooking:'today',cooling:'today',start:manager?'setup':'today',forms:manager?'setup':'today'};
 const asked=params.get('tab')||KITCHEN_HOME_TAB,tab=MOVED[asked]||asked;
 const [done,setDone]=useState<{id:string;title:string}|null>(null),[setup,setSetup]=useState<KitchenSetupData|null>(null),[recording,setRecording]=useState<Recording|null>(null),[detail,setDetail]=useState(''),[version,setVersion]=useState(0);
 const load=useAction();
 const go=(next:Record<string,string>)=>setParams(old=>{const p=new URLSearchParams(old);for(const [k,v] of Object.entries(next))v?p.set(k,v):p.delete(k);return p;});
 const refresh=useCallback(()=>{if(!branchId)return;setSetup(null);void load.run(async()=>{
  try{const s=await ks({action:'ks-setup',branchId});setupCache.set(branchId,s);setSetup(s);}
  catch(e){const cached=isNetworkError(e)&&setupCache.get(branchId);if(!cached)throw e;setSetup({...cached,offline:true});}
 },'');},[branchId]);
 useEffect(refresh,[refresh]);
 useEffect(()=>{const back=()=>{if(setup?.offline)refresh();};window.addEventListener('online',back);return()=>window.removeEventListener('online',back);},[setup?.offline,refresh]);
 const saved=(r?:KitchenRecord)=>{
  setVersion(v=>v+1);
  setRecording(null);
  if(r&&r.exception)setDetail(r.id);else setDone(r?{id:r.id,title:recordTitle(r)}:{id:'',title:'Saved on this device. It will upload when you are back online.'});
 };
 const can=(p:string)=>!!setup?.permissions.includes(p);
 const branchPicker=branches.length>1&&<select aria-label={tr('Branch')} value={branchId} onChange={e=>go({branch:e.target.value})}><option value="">{tr('Choose a branch')}</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>;
 return <>
  <Heading eyebrow={tr('HTOS HACCP')} title={KITCHEN_SECTIONS.find(t=>t.id===tab)?.label||'HACCP'} scope={branchPicker}>{tr(intro[tab]||'HACCP')}{branchId&&tab!=='overview'?` · ${branches.find(b=>b.id===branchId)?.name}`:''}</Heading>
  <SafetyNote/>
  <OfflineQueueBanner/>
  {done&&<div className="h-notice lf-saved" role="status"><span>✓ {tr('Record submitted:')} <strong>{done.title}</strong></span>{done.id&&<Button variant="quiet" onClick={()=>{setDetail(done.id);setDone(null);}}>{tr('View')}</Button>}<Button variant="quiet" onClick={()=>setDone(null)}>{tr('Close')}</Button></div>}
  {/* The setup guide shows above Daily tasks and HACCP setup until the branch is set up. */}
  {branchId&&setup&&!setup.offline&&['today','setup'].includes(tab)&&<SetupGuide key={branchId+tab} branchId={branchId} branchName={branches.find(b=>b.id===branchId)?.name||''} setup={setup} inSetup={tab==='setup'} go={go} onChanged={refresh}/>}
  {tab==='overview'?<KitchenOverview branchId={branchId} go={go} canRecord={canUser(user,'record_kitchen_checks')}/>
   :!branches.length?<Empty title={tr('No branches available')}>{tr('Ask your administrator to check your branch access.')}</Empty>
   :!branchId?<Empty title={tr('Choose a branch')}>{tr('Pick the branch you are working in to see its checks.')}</Empty>
   :tab==='waste'?(canUser(user,'view_stock')?<WasteLog branchId={branchId}/>:<Empty title={tr('This section is not part of your access')}>{tr('Ask your administrator if your role needs the waste log.')}</Empty>)
   :!setup?<>{load.feedback}{!load.error&&<p role="status">{tr('Loading HACCP…')}</p>}{load.error&&<Button onClick={refresh}>{tr('Try again')}</Button>}</>
   :<DepartmentsProvider key={branchId} list={setup.departments||[]}>
    {setup.offline&&<div className="h-notice" role="status">{tr('You are offline. Checks you record are kept on this device and upload when the connection is back. Other sections need a connection.')}</div>}
    {/* Sections are listed in the Kitchen Safety workspace menu. */}
    {(()=>{const section=KITCHEN_SECTIONS.find(t=>t.id===tab);return section&&(setup.offline&&section.online||section.permission&&!can(section.permission))?<Empty title={setup.offline&&section.online?'This section needs a connection':'This section is not part of your access'}>{setup.offline&&section.online?'Reconnect to open '+section.label+'. Daily tasks works offline.':'Ask your administrator if your role needs '+section.label+'.'}</Empty>:null;})()}
    {tab==='today'&&<Today key={branchId+version} branchId={branchId} setup={setup} onRecord={setRecording} onOpen={setDetail} go={go} onChanged={refresh}/>}
    
    {tab==='deliveries'&&!setup.offline&&<KitchenDeliveries branchId={branchId}/>}
    
    {tab==='actions'&&!setup.offline&&<Actions key={branchId+version} branchId={branchId} permissions={setup.permissions} onOpen={setDetail}/>}
    {tab==='records'&&!setup.offline&&<Records key={branchId+version} branchId={branchId} onOpen={setDetail} onMonthly={can('review_kitchen_records')?()=>go({tab:'pack'}):undefined}/>}
    {!setup.offline&&<>
    {tab==='scores'&&<Scores branchId={branchId}/>}
    {tab==='documents'&&<Documents branchId={branchId} branches={branches} canManage={can('manage_kitchen_safety')}/>}
    {tab==='allergens'&&<Allergens/>}
    {tab==='manual'&&<HaccpManual go={go} onRecord={setRecording} canRecord={can('record_kitchen_checks')} hasProbe={setup.equipment.some(e=>e.active&&e.kind==='PROBE')} setup={setup} branchId={branchId} branchName={branches.find(b=>b.id===branchId)?.name||''}/>}
    {tab==='eho'&&can('review_kitchen_records')&&!setup.offline&&<EhoReport key={branchId+version} branchId={branchId} onOpen={setDetail}/>}
    {tab==='pack'&&can('review_kitchen_records')&&<InspectionPack branchId={branchId}/>}
    </>}
    {tab==='setup'&&!setup.offline&&can('manage_kitchen_safety')&&<KitchenSetup branchId={branchId} branches={branches} setup={setup} onChanged={refresh} startWith={params.get('add')||''} onStarted={()=>go({add:''})} step={params.get('step')||(asked==='forms'?'forms':'')} go={go} onRecord={setRecording}/>}
   </DepartmentsProvider>}
  <PhotoRulesContext.Provider value={setup?.photoRules?.byRole}>
  {recording?.kind==='TEMPERATURE'&&<TemperatureForm key={recording.slot||recording.equipment.id} branchId={branchId} equipment={recording.equipment} slot={recording.slot} correcting={recording.correcting} onClose={()=>setRecording(null)} onSaved={saved}/>}
  {recording?.kind==='CHECKLIST'&&<ChecklistForm key={recording.checklist.id} branchId={branchId} checklist={recording.checklist} slot={recording.slot} correcting={recording.correcting} onClose={()=>setRecording(null)} onSaved={saved}/>}
  {recording?.kind==='PROCESS'&&setup&&<ProcessForm branchId={branchId} mode={recording.mode} probes={setup.equipment.filter(e=>e.active&&e.kind==='PROBE')} limits={setup.processLimits} correcting={recording.correcting} plan={recording.plan} onClose={()=>setRecording(null)} onSaved={saved}/>}
  </PhotoRulesContext.Provider>
  {detail&&setup&&<RecordDetail id={detail} permissions={setup.permissions} onClose={()=>{setDetail('');setVersion(v=>v+1);}} onCorrect={r=>{
   setDetail('');
   if(r.type==='TEMPERATURE'){const e=setup.equipment.find(x=>x.id===r.equipment?.id);if(e)setRecording({kind:'TEMPERATURE',equipment:e,correcting:r});}
   if(r.type==='CHECKLIST'){const c=setup.checklists.find(x=>x.id===r.checklist?.id);if(c)setRecording({kind:'CHECKLIST',checklist:c,correcting:r});}
   if(r.type==='PROCESS'&&r.process&&r.process.kind!=='COOLING')setRecording({kind:'PROCESS',mode:{kind:r.process.kind},correcting:r});
  }}/>}
 </>;
}

const intro:Record<string,string>={
 start:'Set up this branch step by step, in order.',
 overview:'Every branch at a glance. Preview: not yet approved for live HACCP use.',
 today:'Every check for today, once. AM, PM, cooking, cooling, deliveries, then weekly and monthly tasks.',
 checklists:'Daily, weekly and monthly checklists. Tap one to tick it off.',
 forms:'Every H&T workbook form, ready to record.',
 cooking:'Record cooking and reheating: the core temperature and the time it was taken.',
 cooling:'Begin cooling a batch and add a reading and time at each check.',
 record:'Probe calibration, hot and cold holding, food acidity and vacuum packing.',
 deliveries:'Receipt checks for this branch’s deliveries.',
 waste:'Anything thrown away, over-prepped, dropped or given away.',
 manual:'The company HACCP food safety manual, linked to the forms that keep its records.',
 actions:'Follow up checks that needed action.',
 records:'Every saved record. Records cannot be edited or deleted.',
 eho:'Scores, records kept, issues and actions for an inspector visit.',
 pack:'Records ready to show an inspector.',documents:'Certificates, reports and procedures.',allergens:'Allergen information from Menu.',
 scores:'How well checks are kept on time.',setup:'Everything this branch checks, set up in order: equipment, checklists, cooking and rice, forms and rules.',
};
const ALERT_KEY='htos-kitchen-alerts';
const alertsOn=()=>{try{return localStorage.getItem(ALERT_KEY)==='on'&&typeof Notification!=='undefined'&&Notification.permission==='granted';}catch{return false;}};
/** Minutes from now (UK time) until an HH:MM later today, or null if it has passed. */
function minutesUntil(hhmm:string){const now=londonTime(new Date().toISOString());const [h,m]=hhmm.split(':').map(Number),[nh,nm]=now.split(':').map(Number);const d=h*60+m-(nh*60+nm);return d>0?d:null;}
const b64key=(k:string)=>{const p='='.repeat((4-k.length%4)%4),raw=atob((k+p).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(raw,c=>c.charCodeAt(0));};
/** This device's push subscription, if the browser can receive alerts while HTOS is closed. Never waits more than 4 seconds. */
async function pushRegistration(){
 if(typeof navigator==='undefined'||!('serviceWorker' in navigator)||typeof PushManager==='undefined')return null;
 return Promise.race([navigator.serviceWorker.ready,new Promise<null>(r=>setTimeout(()=>r(null),4000))]);
}
const pushedBranches=new Set<string>();
/**
 * Stage 5 (owner, 9 Dec 2026): phone alerts. With push, they arrive even when HTOS is closed: staff at a check's due-by time,
 * managers when it is still not done 30 minutes later, and cooling readings. Without push (for example an iPhone where HTOS
 * is not on the Home Screen), alerts still appear while HTOS is open.
 */
function AlertToggle({branchId}:{branchId:string}){
 const supported=typeof Notification!=='undefined';
 const [on,setOn]=useState(alertsOn),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
 const subscribe=async(ask:boolean)=>{
  const reg=await pushRegistration();
  if(!reg){if(ask)setNote('Alerts will show while HTOS is open on this device. To get them when it is closed on an iPhone, add HTOS to the Home Screen and turn alerts on there.');return;}
  let sub=await reg.pushManager.getSubscription();
  if(!sub){if(!ask)return;const {publicKey}=await ks({action:'ks-push-key'});sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64key(publicKey)});}
  await ks({action:'ks-push-subscribe',branchId,subscription:sub.toJSON()});
  pushedBranches.add(branchId);
  if(ask)setNote('Phone alerts are on for this branch, even when HTOS is closed.');
 };
 // A phone that already has alerts on picks up each branch it is used at.
 useEffect(()=>{if(on&&!pushedBranches.has(branchId))void subscribe(false).catch(()=>{});},[branchId,on]);// eslint-disable-line react-hooks/exhaustive-deps
 if(!supported)return null;
 const toggle=async()=>{
  setBusy(true);setNote('');
  try{
   if(on){
    try{localStorage.setItem(ALERT_KEY,'off');}catch{/* ignore */}setOn(false);
    const sub=await (await pushRegistration())?.pushManager.getSubscription();
    if(sub){await ks({action:'ks-push-unsubscribe',endpoint:sub.endpoint}).catch(()=>{});await sub.unsubscribe();}
    pushedBranches.clear();setNote('Alerts are off on this device.');return;
   }
   const p=Notification.permission==='granted'?'granted':await Notification.requestPermission();
   if(p!=='granted'){setNote('Alerts are blocked for HTOS in this browser’s settings.');return;}
   try{localStorage.setItem(ALERT_KEY,'on');}catch{/* ignore */}setOn(true);
   await subscribe(true).catch(e=>setNote(tr('Alerts will show while HTOS is open. Alerts when it is closed could not be turned on:')+' '+(e instanceof Error?e.message:String(e))));
  }finally{setBusy(false);}
 };
 return <span className="ks-alert-toggle"><Button variant="quiet" busy={busy} onClick={()=>void toggle()}>{on?'🔔 Phone alerts on':tr('Turn on phone alerts')}</Button>{note&&<small role="status">{note}</small>}</span>;
}

/**
 * The Daily tasks page (owner, 9 Dec 2026): the one place staff do checks. AM, PM, today's cooking, food cooling now,
 * today's deliveries, then the weekly and monthly tasks. Each check is listed once (HACCP flow study, options A to E).
 */
const PERIODS:{id:TaskPeriod;label:string;note:string}[]=[{id:'AM',label:'AM',note:'Due before 12 noon'},{id:'PM',label:'PM',note:'Afternoon, evening and closing'},{id:'COOKING',label:taskPeriodLabels.COOKING,note:'Time and temperature, by closing'},{id:'WEEKLY',label:taskPeriodLabels.WEEKLY,note:'Due today, or carried over'},{id:'MONTHLY',label:taskPeriodLabels.MONTHLY,note:'Due today, or carried over'}];
const dayLabel=(iso:string)=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
const openStatus=(s:TaskStatus)=>['DUE','OVERDUE','UPCOMING'].includes(s);
function Today({branchId,setup,onRecord,onOpen,go,onChanged}:{branchId:string;setup:KitchenSetupData;onRecord:(r:Recording)=>void;onOpen:(id:string)=>void;go:(next:Record<string,string>)=>void;onChanged:()=>void}){
 const [date,setDate]=useState(today()),[data,setData]=useState<{tasks:Task[];openActions:number;recordCount:number;closed?:boolean;closesAt?:string}|null>(null),load=useAction(),roleName=useRoleName();
 const depts=useDepartments();
 const [lateNow,setLateNow]=useState<string[]>([]),[cachedAt,setCachedAt]=useState(''),[extra,setExtra]=useState(false);
 const queue=useSyncExternalStore(kitchenQueue.subscribe,kitchenQueue.get,kitchenQueue.get);
 const waiting=new Set(queue.filter(q=>(q.body.record as any)?.branchId===branchId).map(q=>(q.body.record as any)?.slot).filter(Boolean));
 useEffect(()=>{setData(null);setLateNow([]);setCachedAt('');void load.run(async()=>{
  try{const d=await ks({action:'ks-today',branchId,date});todayCache.set(branchId,date,d);setData(d);}
  catch(e){const c=isNetworkError(e)&&todayCache.get(branchId,date);if(!c)throw new Error(isNetworkError(e)?'No connection, and this day’s checks were not loaded on this device before. You can still record a check with “Record something not on the list”.':e instanceof Error?e.message:String(e));setCachedAt(c.savedAt);setData(c.data);}
 },'');},[branchId,date]);
 // Overdue alerts: one timer per check already on screen, fired at its due-by time. No polling and no server calls.
 useEffect(()=>{
  if(!data||date!==today())return;
  const timers=data.tasks.filter(t=>['UPCOMING','DUE'].includes(t.status)&&t.dueBy).map(t=>{const m=minutesUntil(t.dueBy);return m==null?0:window.setTimeout(()=>{
   setLateNow(l=>[...l,t.slot]);
   if(alertsOn()){try{new Notification(tr('Kitchen check overdue'),{body:tr('{name} was due by {time}.',{name:t.title,time:t.dueBy}),tag:`${branchId}_${date}_${t.slot}_STAFF`.replace(/[^A-Za-z0-9_-]/g,'-')});}catch{/* some phones only allow notifications from an installed app */}}
  },m*60000);});
  return()=>timers.forEach(id=>id&&clearTimeout(id));
 },[data,date,branchId]);
 // Department filter (owner, 9 Dec 2026): all departments together, or one of Bar, Kitchen, Sushi.
 const tasks=(data?.tasks||[]).map(t=>lateNow.includes(t.slot)&&!t.recordId?{...t,status:'OVERDUE' as TaskStatus}:t).filter(t=>!depts.filter||deptOf(t.departmentId,depts.list)===depts.filter);
 const canRecord=setup.permissions.includes('record_kitchen_checks');
 const recordingOf=(t:Task):Recording|null=>{
  if(t.kind==='TEMPERATURE'){const e=setup.equipment.find(x=>x.id===t.equipmentId);return e?{kind:'TEMPERATURE',equipment:e,slot:t.slot}:null;}
  if(t.kind==='PROCESS'&&t.processKind){const plan=setup.plans?.find(p=>p.id===t.planId);
   return {kind:'PROCESS',mode:{kind:t.processKind as any},plan:{slot:t.slot,product:t.product,session:t.session,choices:t.progress?plan?.items.map(i=>i.name):undefined}};}
  const c=setup.checklists.find(x=>x.id===t.checklistId);return c?{kind:'CHECKLIST',checklist:c,slot:t.slot}:null;
 };
 const start=(t:Task)=>{const r=recordingOf(t);if(r)onRecord(r);};
 const doneT=(t:Task)=>!!t.recordId||waiting.has(t.slot);
 const [notMade,setNotMade]=useState<Task|null>(null);
 const count=(s:TaskStatus[])=>tasks.filter(t=>s.includes(t.status)).length;
 const overdue=tasks.filter(t=>t.status==='OVERDUE'&&!waiting.has(t.slot));
 const isToday=date===today(),online=!cachedAt&&!setup.offline;
 const row=(t:Task)=>{
  const pending=waiting.has(t.slot)&&!t.recordId;
  const dept=depts.list.length>1?deptName(t.departmentId,depts.list):'';
  const when=t.carriedFrom?tr('Carried over, day {n} of {total} · set for {date}',{n:t.carryDay??'',total:CARRY_DAYS,date:dayLabel(t.carriedFrom)}):t.period==='COOKING'?t.window:`${t.window}${t.responsibleRole?` · ${roleName(t.responsibleRole)}`:''}`;
  const extra=t.notMade?`${tr('Not made:')} ${t.notMade}`:t.progress?tr('{n} of {total} recorded',{n:t.progress.done,total:t.progress.need}):'';
  const open=canRecord&&openStatus(t.status);
  // Staff choose days: keep recording after the minimum is reached.
  const more=t.progress&&canRecord&&t.status==='DONE'&&isToday;
  return <FormRow key={t.slot} title={t.title} detail={[dept,when,extra].filter(Boolean).join(' · ')}
   status={<>{pending?<Tag tone="amber">{tr('Waiting to upload')}</Tag>:<Tag tone={tone[t.status]}>{t.notMade?tr('Not made'):tr(taskStatusLabels[t.status])}</Tag>}{t.exception&&<Tag tone="red">{tr('Follow-up')}</Tag>}
    {t.product&&open&&!pending&&<button type="button" className="ks-open ks-notmade" onClick={()=>setNotMade(t)}>{tr('Not made')}</button>}</>}
   action={more?tr('Record another'):t.recordId&&!cachedAt&&!t.progress?tr('View'):tr('Open form')}
   onOpen={pending?undefined:more||t.progress&&open?()=>start(t):t.recordId&&!cachedAt?()=>onOpen(t.recordId):open?()=>start(t):undefined}/>;
 };
 const sorted=(p:TaskPeriod)=>tasks.filter(t=>t.period===p).sort((a,b)=>(a.carriedFrom||'9').localeCompare(b.carriedFrom||'9')||(a.dueFrom||a.dueBy).localeCompare(b.dueFrom||b.dueBy)||a.title.localeCompare(b.title));
 // Groups (owner, 10 Dec 2026): one row per department and category; tapping it opens one page to fill in every item.
 const [sheet,setSheet]=useState<TaskGroup|null>(null);
 const checklistKind=(id:string)=>setup.checklists.find(c=>c.id===id)?.kind;
 const groupRow=(g:TaskGroup)=>{
  if(g.kind==='SINGLE'||g.kind==='CHECKLISTS'&&g.tasks.length===1)return row(g.tasks[0]);
  // Staff-choose cooking day: one row with its progress; staff can keep adding foods after the minimum.
  if(g.kind==='FREE_COOKING'){const t=g.tasks[0],dept=depts.list.length>1?deptName(t.departmentId,depts.list):'';
   return <FormRow key={g.key} title={`${dept?`${dept} · `:''}${t.title}`} detail={`${tr('{n} of at least {need} recorded',{n:t.progress?.done||0,need:t.progress?.need??''})} · ${t.window}`}
    status={<Tag tone={tone[t.status]}>{tr(taskStatusLabels[t.status])}</Tag>} action={canRecord&&isToday?(t.status==='DONE'?'Add more':'Fill in all'):'View'} onOpen={canRecord&&isToday?()=>setSheet(g):undefined}/>;}
  const done=g.tasks.filter(doneT).length,status=groupStatus(g.tasks.map(t=>waiting.has(t.slot)&&!t.recordId?{...t,status:'DONE' as TaskStatus}:t));
  const dept=depts.list.length>1?deptName(g.departmentId,depts.list):'';
  const names=g.tasks.map(t=>g.kind==='EQUIPMENT'?t.title.split(' · ')[0]:g.kind==='COOKING'?t.product||t.title:t.title).join(', ');
  const fill=canRecord&&isToday&&g.tasks.some(t=>!doneT(t)&&openStatus(t.status));
  return <FormRow key={g.key} title={`${dept?`${dept} · `:''}${tr(g.label)} (${g.tasks.length})`} detail={`${tr('{n} of {total} done',{n:done,total:g.tasks.length})} · ${names}`}
   status={<Tag tone={tone[status]}>{tr(taskStatusLabels[status])}</Tag>} action={fill?tr('Fill in all'):tr('View')} onOpen={()=>setSheet(g)}/>;
 };
 const groupsOf=(rows:Task[])=>groupTasks(rows.map(t=>({...t,departmentId:deptOf(t.departmentId,depts.list)})),checklistKind,depts.list.map(d=>d.id));
 return <Panel title={isToday?tr('Today’s tasks'):tr('Tasks for {date}',{date})} subtitle={tr('Every check for today, once: AM, PM, today’s cooking, food cooling, deliveries, then weekly and monthly tasks.')+(data?.closesAt?' '+tr('Closes at {time}: checks not done by then are missed.',{time:data.closesAt}):'')} action={<div className="h-actions"><AlertToggle branchId={branchId}/><input className="ks-date" type="date" aria-label={tr('Date')} value={date} max={today()} onChange={e=>e.target.value&&setDate(e.target.value)}/></div>}>
  <DepartmentFilter className="ks-pad-x"/>
  {cachedAt&&<div className="h-notice ks-pad-x" role="status">{tr('Offline: showing checks as they were at {time}. Checks saved on this device show as “Waiting to upload”.',{time:ukDateTime(cachedAt)})}</div>}
  {isToday&&overdue.length>0&&<div className="h-notice error ks-pad-x" role="alert"><strong>{overdue.length===1?tr('1 check is overdue:'):tr('{n} checks are overdue:',{n:overdue.length})}</strong> {overdue.map(t=>t.title).join(', ')}. {overdue.length===1?tr('Record it now; it will show as done late.'):tr('Record them now; they will show as done late.')}</div>}
  {canRecord&&isToday&&<div className="h-actions ks-quick ks-pad-x"><Button variant="secondary" onClick={()=>setExtra(true)}>{tr('+ Record something not on the list')}</Button></div>}
  {!data?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">{tr('Loading checks…')}</p>}</div>:<>
   <div className="h-mini-stats ks-pad-x"><div><span>{tr('Overdue or missed')}</span><strong>{count(['OVERDUE','MISSED'])}</strong></div><div><span>{tr('Due now')}</span><strong>{count(['DUE'])}</strong></div><div><span>{tr('Done')}</span><strong>{count(['DONE','DONE_LATE'])}</strong></div><div><span>{tr('Open corrective actions')}</span><strong>{data.openActions}</strong></div></div>
   {data.closed?<Empty title={tr('Closed today')}>{tr('This branch is closed on this day in Settings › Branches, so no checks are due.')}</Empty>:<>
    {!tasks.length&&<Empty title={tr('Nothing scheduled')}>{setup.permissions.includes('manage_kitchen_safety')?'Add equipment and checklists for this department in HACCP setup.':'Ask a manager to set up this branch’s checks.'}</Empty>}
    {PERIODS.map(p=>{const rows=sorted(p.id);return <React.Fragment key={p.id}>
     {rows.length>0&&<RowGroup title={p.label} note={p.note}>{groupsOf(rows).map(groupRow)}</RowGroup>}
     {p.id==='COOKING'&&isToday&&online&&<>
      <CoolingNow branchId={branchId} maxMinutes={setup.processLimits?.coolingMaxMinutes} canRecord={canRecord} onRecord={onRecord}/>
      <DeliveriesToday branchId={branchId} canRecord={canRecord}/>
     </>}
    </React.Fragment>;})}
   </>}
   {sheet&&<GroupSheet key={sheet.key} group={sheet} branchId={branchId} equipment={setup.equipment} checklists={setup.checklists} plans={setup.plans||[]} limits={setup.processLimits} deptLabel={depts.list.length>1?deptName(sheet.departmentId,depts.list):''} editable={canRecord&&isToday&&!cachedAt} onOpen={id=>{setSheet(null);onOpen(id);}} onClose={()=>setSheet(null)} onSaved={onChanged}/>}
   {notMade&&<NotMadeDialog branchId={branchId} task={notMade} onClose={()=>setNotMade(null)} onSaved={()=>{setNotMade(null);onChanged();}}/>}
   <details className="ks-rules ks-pad"><summary>{tr('How due, overdue and missed work')}</summary><ul>
    <li>{tr('AM checks start, or are due, before 12 noon. Everything else is PM.')}</li>
    <li><b>{tr('Groups')}</b>: {tr('checks are grouped by department and type, such as Kitchen fridges and freezers or Bar opening checks. Tap Fill in all to enter every reading on one page and save them together. Anything left empty stays on the list.')}</li>
    <li><b>{tr('Upcoming')}</b>: {tr('before the due-from time today.')}</li><li><b>{tr('Due now')}</b>: {tr('inside the due window.')}</li><li><b>{tr('Overdue')}</b>: {tr('after the due-by time today with no record yet. It can still be recorded and will show as done late.')}</li>
    <li><b>{tr('Missed')}</b>: {tr('the branch has closed for the day (or, with no closing time set, midnight UK time) with no record. A missed check stays missed; add a note to a corrective action if needed.')}</li>
    <li><b>{tr('Recorded somewhere else?')}</b> {tr('It still counts: a fridge reading taken any time in the AM or PM part of the day ticks that check, and cooking recorded with the same food name ticks the planned item.')}</li>
    <li><b>{tr('Weekly and monthly tasks')}</b> {tr('show at the bottom on their set day. If one is not done that day it moves to the next day’s list, for up to {n} days, and shows as done late when finished. After that it is missed.',{n:CARRY_DAYS})}</li>
    <li><b>{tr('Today’s cooking')}</b>: {tr('each item set for today is due by closing. Record the time and temperature, or press Not made with a reason. On days when staff choose, record at least the minimum number of items.')}</li>
    <li><b>{tr('Closed days')}</b> {tr('set in Settings › Branches have no checks.')}</li><li><b>{tr('Done')}</b>: {tr('a record was saved for that check that day.')}</li></ul></details>
  </>}
  {extra&&<RecordExtra setup={setup} tasks={data?.tasks||[]} offline={!online} onClose={()=>setExtra(false)} onRecord={r=>{setExtra(false);onRecord(r);}} go={go}/>}
 </Panel>;
}

/** Food cooling now, on Daily tasks (option D): every batch with its next reading time. */
function CoolingNow({branchId,maxMinutes,canRecord,onRecord}:{branchId:string;maxMinutes?:number|null;canRecord:boolean;onRecord:(r:Recording)=>void}){
 return <section className="ks-group ks-day-cooling"><header><h3>{tr('Food cooling now')}</h3><span>{tr('Add a reading at each check')}</span>{canRecord&&<span className="ks-group-actions"><Button variant="quiet" onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'COOLING',step:'START'}})}>{tr('Begin cooling')}</Button></span>}</header>
  <Cooling branchId={branchId} maxMinutes={maxMinutes} onRecord={onRecord} compact/>
  <CoolingGuide closed/>
 </section>;
}

/** Today's deliveries from Orders, on Daily tasks (option D). The check is the same one Orders uses, not a copy. */
function DeliveriesToday({branchId,canRecord}:{branchId:string;canRecord:boolean}){
 const orders=useAppStore(s=>s.orders),[openId,setOpenId]=useState('');
 const day=today();
 const list=orders.filter(o=>o.branchId===branchId&&o.status==='PLACED'&&!o.archived&&(o.deliveryDate||o.createdAt.slice(0,10))===day);
 if(!list.length)return null;
 const opened=list.find(o=>o.id===openId);
 return <RowGroup title={tr('Deliveries today')} note="Probe chilled, frozen and fish items on arrival">
  {list.map(o=><FormRow key={o.id} title={o.supplierNameSnapshot||'Delivery'} detail={tr('Ordered in HTOS · {n} lines',{n:o.items.length+(o.manualItems?.length||0)})} action="Delivery checks" onOpen={canRecord?()=>setOpenId(o.id):undefined}/>)}
  {opened&&<Modal title={tr('Delivery checks: {name}',{name:opened.supplierNameSnapshot})} wide className="ks-form-page" onClose={()=>setOpenId('')}><DeliveryTemperatures orderId={opened.id}/></Modal>}
 </RowGroup>;
}

const equipmentIcon:Record<string,string>={FRIDGE:'🧊',FREEZER:'❄️',HOT_HOLD:'🔥',DISHWASHER:'🫧',PROBE:'🌡️',PH_METER:'🧪',OTHER:'🌡️'};
/**
 * "+ Record something not on the list" (option E): one way in for anything extra, replacing the Cooking & reheating,
 * More routines, Checklists and HACCP forms pages for staff. Checklists already due today are left out, so they are only done from their row.
 */
function RecordExtra({setup,tasks,offline,onClose,onRecord,go}:{setup:KitchenSetupData;tasks:Task[];offline:boolean;onClose:()=>void;onRecord:(r:Recording)=>void;go:(next:Record<string,string>)=>void}){
 const depts=useDepartments(),inDept=(id:string|undefined)=>!depts.filter||deptOf(id,depts.list)===depts.filter;
 const equipment=setup.equipment.filter(e=>e.active&&!isMeter(e.kind)&&inDept(e.departmentId)),probes=setup.equipment.filter(e=>e.active&&e.kind==='PROBE');
 const dueLists=new Set(tasks.filter(t=>t.checklistId).map(t=>t.checklistId));
 const lists=setup.checklists.filter(c=>c.active&&!dueLists.has(c.id)&&inDept(c.departmentId));
 const proc=(kind:ProcessMode['kind'])=>onRecord({kind:'PROCESS',mode:{kind} as ProcessMode});
 const tile=(icon:string,label:string,hint:string,onClick:()=>void,disabled=false)=><div key={label} className={`lf-tile ${disabled?'off':''}`}><button type="button" className="lf-tile-main" disabled={disabled} onClick={onClick}><span className="lf-icon" aria-hidden="true">{icon}</span><span>{tr(label)}<small>{tr(hint)}</small></span></button></div>;
 const L=setup.processLimits;
 return <Modal title={tr('Record something not on the list')} wide className="ks-form-page lf-form" onClose={onClose}>
  <p className="h-muted">{tr('For an extra or unplanned check. Anything already on today’s list is done from its row, so it is only recorded once. A cooking record with the same food name, or a fridge reading in the same AM or PM part of the day, still ticks the planned check.')}</p>
  <h3 className="ks-sub">{tr('Food')}</h3>
  <div className="lf-tiles lf-pad">
   {tile('🍳','Cooking','Core temperature and time',()=>proc('COOKING'))}
   {tile('♨️','Reheating','Core temperature and time',()=>proc('REHEATING'))}
   {tile('🔥','Hot holding',L.hotHoldMin==null?'Food kept hot':`At least ${L.hotHoldMin}°C`,()=>proc('HOT_HOLDING'))}
   {tile('🧊','Cold holding',L.coldHoldMax==null?'Food kept cold':`At most ${L.coldHoldMax}°C`,()=>proc('COLD_HOLDING'))}
   {tile('🌡️','Spot check','Any food, any time',()=>proc('SPOT_CHECK'))}
   {tile('❄️','Begin cooling','Start a batch; readings show on Daily tasks',()=>onRecord({kind:'PROCESS',mode:{kind:'COOLING',step:'START'}}),offline)}
   {tile('📦','Vacuum packing','Food temperature when packed',()=>proc('VACUUM_PACKING'))}
   {tile('🍣','Sushi rice pH','Extra batch, pH and temperature',()=>proc('RICE_PH'))}
   {tile('🐟','Raw fish parasite freezing','Each batch served raw',()=>proc('PARASITE_FREEZE'))}
  </div>
  <h3 className="ks-sub">{tr('Calibration')}</h3>
  <div className="lf-tiles lf-pad">
   {tile('🌡️','Probe thermometer',probes.length?'Iced and boiling water':'Add a probe in HACCP setup first',()=>proc('PROBE_CALIBRATION'),!probes.length)}
   {tile('🧪','pH meter','pH 7.01 and 4.01 buffers',()=>proc('PH_CALIBRATION'))}
  </div>
  {equipment.length>0&&<><h3 className="ks-sub">{tr('Extra equipment reading')}</h3>
   <div className="lf-tiles lf-pad">{equipment.map(e=>tile(equipmentIcon[e.kind]||'🌡️',e.name,trLimit(e.draftMin,e.draftMax),()=>onRecord({kind:'TEMPERATURE',equipment:e})))}</div></>}
  {lists.length>0&&<><h3 className="ks-sub">{tr('Checklists not due today')}</h3>
   <div className="lf-tiles lf-pad">{lists.map(c=>tile('📋',c.name,`${c.items.length} check${c.items.length===1?'':'s'}`,()=>onRecord({kind:'CHECKLIST',checklist:c})))}</div></>}
  <h3 className="ks-sub">{tr('Delivery')}</h3>
  <div className="lf-tiles lf-pad">{tile('🚚','A delivery not on today’s list','Pick the supplier, then check each item',()=>{onClose();go({tab:'deliveries'});},offline)}</div>
 </Modal>;
}

// Safe cooling guide (owner, 5 Dec 2026: "add the FSA guideline"). Our own wording, checked against
// gov.uk/food-hygiene-businesses/cooking, FSA SFBB "Chilling down hot food" and the H&T HACCP manual (Aug 2026).
// Guidance only: the limits the app checks are the draft limits in HACCP setup.
function CoolingGuide({closed=false}:{closed?:boolean}){
 return <details className="ks-guide" open={!closed}>
  <summary><strong>{tr('Safe cooling guide')}</strong><small>{tr('FSA advice and your HACCP manual')}</small></summary>
  <ul>
   <li><b>{tr('Cook it through first.')}</b> {tr('FSA: a core of 70°C held for 2 minutes, or 75°C for 30 seconds. Your manual uses 75°C at the thickest part.')}</li>
   <li><b>{tr('Cool it fast.')}</b> {tr('FSA: cool it as quickly as possible. Your manual: have it ready for the fridge within 90 minutes.')}</li>
   <li><b>{tr('Ways to speed it up:')}</b> {tr('split into smaller portions, spread rice and grains thin on a tray, stand covered pans in cold water or ice, stir often, or use a blast chiller. Keep it covered and away from raw food.')}</li>
   <li><b>{tr('Into the fridge.')}</b> {tr('By law chilled food must be 8°C or below. Your manual keeps fridges and the walk-in at 1°C to 4°C, and cooked rice at 5°C or below.')}</li>
   <li><b>{tr('Label it.')}</b> {tr('Put on the date it was cooked. Your manual\'s rule: use within 3 days in the fridge, 7 days in the freezer.')}</li>
   <li><b>{tr('Not cool in time?')}</b> {tr('Re-cook it if that\'s suitable, or throw it away, and record what you did.')}</li>
  </ul>
 </details>;
}

function Cooling({branchId,maxMinutes,onRecord,compact=false}:{branchId:string;maxMinutes?:number|null;onRecord:(r:Recording)=>void;compact?:boolean}){
 const [batches,setBatches]=useState<CoolingBatch[]|null>(null),[stopping,setStopping]=useState<CoolingBatch|null>(null),[version,setVersion]=useState(0),load=useAction();
 useEffect(()=>{void load.run(async()=>setBatches((await ks({action:'ks-cooling-active',branchId})).cooling),'');},[branchId,version]);
 // Stage 4 cooling timer: tick every 20 seconds and, with overdue alerts on, ping once when each reading falls due.
 const [now,setNow]=useState(()=>new Date());
 useEffect(()=>{const t=window.setInterval(()=>setNow(new Date()),20000);return()=>window.clearInterval(t);},[]);
 useEffect(()=>{if(!batches||!alertsOn())return;for(const b of batches){const t=coolingTimer(b,now,maxMinutes);const key=`${b.id}-${t.nextAt}`;if(!t.late||coolPinged.has(key))continue;coolPinged.add(key);
  try{new Notification(t.final?tr('Cooling: final reading due'):tr('Cooling: reading due'),{body:t.final?tr('{name}: final reading was due at {time}.',{name:b.product,time:ukTime(t.nextAt)}):tr('{name}: next reading was due at {time}.',{name:b.product,time:ukTime(t.nextAt)}),tag:`${branchId}_cool_${b.id}_${t.nextAt}`.replace(/[^A-Za-z0-9_-]/g,'-')});}catch{/* some phones only allow notifications from an installed app */}}},[batches,now,maxMinutes]);
 const mins=(b:CoolingBatch)=>Math.max(0,Math.round((Date.now()-Date.parse(b.startedAt))/60000));
 const body=<>
  {!batches?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">{tr('Loading…')}</p>}</div>:!batches.length?(compact?<p className="ks-pad-x h-muted">{tr('Nothing is cooling right now.')}</p>:<Empty title={tr('Nothing is cooling right now')}>{tr('Press Begin cooling when you take the first reading.')}</Empty>)
   :<ul className="ks-list">{batches.map(b=><li key={b.id}><div><strong>{b.product}{b.batch?` · ${b.batch}`:''}</strong><small>{tr('Started {time} · {n} min ago',{time:ukDateTime(b.startedAt),n:mins(b)})} · {b.steps.map(s=>tr('{n}°C at {time}',{n:s.reading,time:ukTime(s.at)})).join(' → ')}</small>{b.steps.some(s=>s.exception)&&<Tag tone="red">{tr('Follow-up')}</Tag>}<CoolingCountdown batch={b} now={now} maxMinutes={maxMinutes}/></div>
    <div className="h-actions"><Button onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'COOLING',step:'CHECK',batch:b}})}>{tr('Add reading')}</Button><Button variant="secondary" onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'COOLING',step:'FINAL',batch:b}})}>{tr('Final reading')}</Button><Button variant="quiet" onClick={()=>setStopping(b)}>{tr('Stop')}</Button></div></li>)}</ul>}
  {stopping&&<StopCooling batch={stopping} onClose={()=>setStopping(null)} onDone={()=>{setStopping(null);setVersion(v=>v+1);}}/>}
 </>;
 return compact?body:<Panel title={batches?tr('Currently cooling ({n})',{n:batches.length}):tr('Currently cooling')} subtitle="Add a reading at each check. Times are UK time. Finishing cooling does not release the food.">{body}</Panel>;
}
const coolPinged=new Set<string>();
const inMins=(m:number)=>m<=0?tr('now'):m<60?tr('in {m} min',{m}):tr('in {h} h {m} min',{h:Math.floor(m/60),m:m%60});
function CoolingCountdown({batch,now,maxMinutes}:{batch:CoolingBatch;now:Date;maxMinutes?:number|null}){
 const t=coolingTimer(batch,now,maxMinutes),what=t.final?tr('Final reading'):tr('Next reading');
 return <p className={`ks-cool-timer ${t.overTime?'is-over':t.late?'is-late':t.minsToNext<=5?'is-soon':''}`} role="status">
  {t.overTime?<>⏰ {tr('Over the {n} min limit since {time}. Take the final reading and decide what to do with the food.',{n:maxMinutes||COOLING_DEFAULT_MINUTES,time:ukTime(t.deadlineAt)})}</>
   :t.late?<>⏰ {tr('{what} was due at {time} ({n} min late)',{what,time:ukTime(t.nextAt),n:-t.minsToNext})}</>
   :<>⏱ {tr('{what} due at {time}',{what,time:ukTime(t.nextAt)})}, {inMins(t.minsToNext)}{!t.final&&<> · {tr('must be cool by {time}',{time:ukTime(t.deadlineAt)})}</>}</>}
 </p>;
}
function StopCooling({batch,onClose,onDone}:{batch:CoolingBatch;onClose:()=>void;onDone:()=>void}){
 const [reason,setReason]=useState(''),action=useAction();
 return <Modal title={tr('Stop cooling {name}',{name:batch.product})} onClose={onClose}><form onSubmit={e=>{e.preventDefault();void action.run(async()=>{await ks({action:'ks-cooling-stop',id:batch.id,expectedVersion:batch.version,reason});onDone();},'Stopped.');}}>
  <p>{tr('Use this if the food was discarded, used straight away or moved to another process. The readings already saved stay as they are.')}</p>
  <Field label={tr('What happened to the food?')}><input required maxLength={300} value={reason} onChange={e=>setReason(e.target.value)} placeholder={tr('e.g. Discarded, cooling took too long')}/></Field>
  {action.feedback}<div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>{tr('Cancel')}</Button><Button type="submit" busy={action.busy}>{tr('Stop cooling')}</Button></div>
 </form></Modal>;
}

function Actions({branchId,permissions,onOpen}:{branchId:string;permissions:string[];onOpen:(id:string)=>void}){
 const [status,setStatus]=useState<'OPEN'|'CLOSED'>('OPEN'),[actions,setActions]=useState<CorrectiveAction[]|null>(null),load=useAction();
 useEffect(()=>{setActions(null);void load.run(async()=>setActions((await ks({action:'ks-actions',branchId,status})).actions),'');},[branchId,status]);
 return <Panel title={tr('Corrective actions')} subtitle="Opened automatically when a check needs follow-up. Staff send it for review; a manager with review access, other than the sender, closes it." action={<select aria-label={tr('Status')} value={status} onChange={e=>setStatus(e.target.value as 'OPEN'|'CLOSED')}><option value="OPEN">{tr('Open')}</option><option value="CLOSED">{tr('Closed')}</option></select>}>
  <div className="ks-pad">{!actions?<>{load.feedback}{!load.error&&<p role="status">{tr('Loading…')}</p>}</>:!actions.length?<p className="h-muted">{status==='OPEN'?'No open corrective actions.':'No closed corrective actions yet.'}</p>
   :actions.map(a=><div key={a.id} className="ks-card"><ActionPanel action={a} canNote={permissions.includes('record_kitchen_checks')} canClose={permissions.includes('review_kitchen_records')} onChanged={()=>{}}/><Button variant="quiet" onClick={()=>onOpen(a.recordId)}>{tr('Open the original record')}</Button></div>)}</div>
 </Panel>;
}

// Leafe-style records (owner, 5 Dec 2026): pick a day on a week strip, see a tile per record type, and a "Missed records" view for the last 7 days.
function Records({branchId,onOpen,onMonthly}:{branchId:string;onOpen:(id:string)=>void;onMonthly?:()=>void}){
 const [view,setView]=useState<'day'|'missed'>('day');
 const [date,setDate]=useState(today()),[type,setType]=useState(''),[data,setData]=useState<{records:KitchenRecord[];reviews:Record<string,Review>}|null>(null),load=useAction();
 useEffect(()=>{if(view!=='day')return;setData(null);void load.run(async()=>setData(await ks({action:'ks-records',branchId,date})),'');},[branchId,date,view]);
 const shift=(iso:string,n:number)=>{const d=new Date(iso+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 const end=shift(date,Math.min(3,Math.max(0,Math.round((Date.parse(today())-Date.parse(date))/86400000)))) ;
 const week=Array.from({length:7},(_,i)=>shift(end,i-6));
 const dayLabel=(iso:string)=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'short',timeZone:'UTC'});
 const all=data?.records||[],rows=all.filter(r=>!type||r.type===type);
 const counts=Object.entries(recordTypes).map(([k,v])=>({k,v,n:all.filter(r=>r.type===k).length})).filter(c=>c.n>0);
 return <Panel title={tr('Records')} subtitle="Every saved record. Records cannot be edited or deleted." action={<div className="h-actions">
   <div className="ks-seg" role="tablist"><button type="button" role="tab" aria-selected={view==='day'} className={view==='day'?'on':''} onClick={()=>setView('day')}>{tr('View records')}</button><button type="button" role="tab" aria-selected={view==='missed'} className={view==='missed'?'on':''} onClick={()=>setView('missed')}>{tr('Missed records')}</button></div>
   {onMonthly&&<Button variant="secondary" onClick={onMonthly}>{tr('Monthly records')}</Button>}</div>}>
  {view==='missed'?<MissedRecords branchId={branchId} onDay={d=>{setDate(d);setType('');setView('day');}}/>:<>
  <div className="ks-week" aria-label={tr('Pick a day')}>
   <button type="button" className="ks-week-arrow" aria-label={tr('Earlier week')} onClick={()=>{setDate(shift(date,-7));setType('');}}>‹</button>
   {week.map(d=><button key={d} type="button" disabled={d>today()} className={`ks-week-day ${d===date?'on':''}`} onClick={()=>{setDate(d);setType('');}}><small>{dayLabel(d)}</small><strong>{Number(d.slice(8))}</strong></button>)}
   <button type="button" className="ks-week-arrow" aria-label={tr('Later week')} disabled={shift(date,7)>today()&&date===today()} onClick={()=>{const n=shift(date,7);setDate(n>today()?today():n);setType('');}}>›</button>
   <input className="ks-date" type="date" aria-label={tr('Date')} value={date} max={today()} onChange={e=>e.target.value&&(setDate(e.target.value),setType(''))}/>
  </div>
  {!data?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">{tr('Loading records…')}</p>}</div>:!all.length?<p className="ks-pad h-muted">{tr('No records for this day.')}</p>:<>
   <div className="lf-tiles lf-pad">
    <div className={`lf-tile ${type===''?'on':''}`}><button type="button" className="lf-tile-main" onClick={()=>setType('')}><span>{tr('All records')}<small>{tr('{n} saved',{n:all.length})}</small></span></button></div>
    {counts.map(c=><div key={c.k} className={`lf-tile ${type===c.k?'on':''}`}><button type="button" className="lf-tile-main" onClick={()=>setType(c.k)}><span>{c.v}<small>{tr('{n} saved',{n:c.n})}{all.some(r=>r.type===c.k&&r.exception)?' · '+tr('follow-up'):''}</small></span></button></div>)}
   </div>
   <div className="h-table-wrap"><table className="h-table h-click-table"><thead><tr><th>{tr('Time')}</th><th>{tr('Record')}</th><th>{tr('By')}</th><th>{tr('Status')}</th></tr></thead><tbody>{rows.map(r=><tr key={r.id} onClick={()=>onOpen(r.id)}>
    <td>{ukTime(r.observedAt)}</td><td><button type="button" className="h-text-button" onClick={e=>{e.stopPropagation();onOpen(r.id);}}>{recordTitle(r)}</button><small>{recordTypes[r.type]}</small></td><td>{r.recordedByName}</td>
    <td>{r.exception&&<Tag tone="red">{tr('Follow-up')}</Tag>}{r.correctsRecordId&&<Tag tone="amber">{tr('Correction')}</Tag>}{data.reviews[r.id]?<Tag tone="green">{tr('Reviewed')}</Tag>:<Tag>{tr('Not reviewed')}</Tag>}</td>
   </tr>)}</tbody></table></div></>}
  </>}
 </Panel>;
}
function MissedRecords({branchId,onDay}:{branchId:string;onDay:(date:string)=>void}){
 const [days,setDays]=useState<{date:string;missed:{key:string;title:string;status:string;dueBy:string}[];done:number;total:number;closed?:boolean}[]|null>(null),load=useAction();
 useEffect(()=>{setDays(null);void load.run(async()=>setDays((await ks({action:'ks-missed',branchId})).days),'');},[branchId]);
 if(!days)return <div className="ks-pad">{load.feedback}{!load.error&&<p role="status">{tr('Checking the last 7 days…')}</p>}</div>;
 const label=(iso:string)=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'});
 const totalMissed=days.reduce((n,d)=>n+d.missed.filter(m=>m.status==='MISSED').length,0);
 return <div className="ks-pad ks-missed">
  <p className="h-muted">{totalMissed?(totalMissed===1?tr('1 scheduled check was not recorded in the last 7 days.'):tr('{n} scheduled checks were not recorded in the last 7 days.',{n:totalMissed})):tr('Every scheduled check in the last 7 days was recorded.')} {tr('Based on the checklists and equipment set up now.')}</p>
  {[...days].reverse().map(d=><div key={d.date} className="ks-card">
   <div className="ks-missed-head"><strong>{label(d.date)}</strong>{d.closed?<Tag>{tr('Closed')}</Tag>:d.total===0?<Tag>{tr('Nothing scheduled')}</Tag>:d.missed.length?<Tag tone={d.missed.some(m=>m.status==='MISSED')?'red':'amber'}>{tr('{n} not done',{n:d.missed.length})}</Tag>:<Tag tone="green">{tr('All {n} done',{n:d.done})}</Tag>}
    <Button variant="quiet" onClick={()=>onDay(d.date)}>{tr('View records')}</Button></div>
   {d.missed.length>0&&<ul className="ks-list">{d.missed.map(m=><li key={m.key}><div><strong>{m.title}</strong><small>{m.status==='OVERDUE'?tr('Overdue today'):tr('Missed')}{m.dueBy?' · '+tr('due by {time}',{time:m.dueBy}):''}</small></div></li>)}</ul>}
  </div>)}
 </div>;
}
