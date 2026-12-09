import {useSearchParams} from 'react-router-dom';
import {useAppStore} from '../../store';
import {useKitchenBranches,lastBranch} from './KitchenBranches';
import {Button,Empty,Field,Heading,Modal,Panel,Tag,today,useAction} from './ui';
import React,{useCallback,useEffect,useState,useSyncExternalStore} from 'react';
import {isNetworkError,kitchenQueue,ks,setupCache,todayCache,ukDateTime,ukTime,useRoleName,type KitchenSetupData} from './kitchenApi';
import {PhotoRulesContext,ChecklistForm,OfflineQueueBanner,ProcessForm,RecordDetail,SafetyNote,TemperatureForm,ActionPanel,recordTitle,type ProcessMode} from './KitchenForms';
import {KitchenSetup} from './KitchenSetup';
import {SetupGuide} from './KitchenSetupGuide';
import {ChecklistsPage} from './KitchenChecklists';
import {DepartmentFilter,DepartmentsProvider,deptName,deptOf,newItemDept,useDepartments} from './KitchenDepartments';
import {FridgeListEditor,TaskListEditor,newRoutineChecklist,type RoutineId} from './KitchenRoutineEdit';
import {Allergens,Documents,InspectionPack,Scores} from './KitchenInsights';
import {NotMadeDialog} from './KitchenPlans';
import {CARRY_DAYS,checklistKinds,equipmentKinds,processKinds,londonTime,recordTypes,taskPeriodLabels,taskStatusLabels,limitLabel,
  COOLING_DEFAULT_MINUTES,coolingTimer,type Checklist,type CoolingBatch,type CorrectiveAction,type Equipment,type KitchenRecord,type Review,type Task,type TaskPeriod,type TaskStatus} from '../../shared/kitchen-safety';
import {KITCHEN_SECTIONS,KITCHEN_HOME_TAB} from './workspaces';
import {FormRow,FormsLibrary,KitchenDeliveries,KitchenOverview,RowGroup,type Recording} from './KitchenPages';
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
 const asked=params.get('tab')||KITCHEN_HOME_TAB,tab=asked==='all'?'overview':asked;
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
  // In an opening or closing routine, go straight to the next fridge, then the checklist.
  const next=recording?.kind==='TEMPERATURE'?recording.then:undefined;
  setVersion(v=>v+1);
  if(next?.length){const [first,...rest]=next;setRecording(first.kind==='TEMPERATURE'?{...first,then:[...(first.then||[]),...rest]}:first);return;}
  setRecording(null);
  if(r&&r.exception)setDetail(r.id);else setDone(r?{id:r.id,title:recordTitle(r)}:{id:'',title:'Saved on this device. It will upload when you are back online.'});
 };
 const can=(p:string)=>!!setup?.permissions.includes(p);
 const branchPicker=branches.length>1&&<select aria-label="Branch" value={branchId} onChange={e=>go({branch:e.target.value})}><option value="">Choose a branch</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>;
 return <>
  <Heading eyebrow="HTOS HACCP" title={KITCHEN_SECTIONS.find(t=>t.id===tab)?.label||'HACCP'} scope={branchPicker}>{intro[tab]||'HACCP'}{branchId&&tab!=='overview'?` · ${branches.find(b=>b.id===branchId)?.name}`:''}</Heading>
  <SafetyNote/>
  <OfflineQueueBanner/>
  {done&&<div className="h-notice lf-saved" role="status"><span>✓ Record submitted: <strong>{done.title}</strong></span>{done.id&&<Button variant="quiet" onClick={()=>{setDetail(done.id);setDone(null);}}>View</Button>}<Button variant="quiet" onClick={()=>setDone(null)}>Close</Button></div>}
  {/* Setup comes first: the guide is its own page (Getting started) and shows above the routines and Branch settings until the branch is set up. */}
  {branchId&&setup&&!setup.offline&&['start','today','setup'].includes(tab)&&<SetupGuide key={branchId+tab} branchId={branchId} branchName={branches.find(b=>b.id===branchId)?.name||''} setup={setup} inSetup={tab==='setup'} page={tab==='start'} go={go} onChanged={refresh}/>}
  {tab==='overview'?<KitchenOverview branchId={branchId} go={go} canRecord={canUser(user,'record_kitchen_checks')}/>
   :!branches.length?<Empty title="No branches available">Ask your administrator to check your branch access.</Empty>
   :!branchId?<Empty title="Choose a branch">Pick the branch you are working in to see its checks.</Empty>
   :tab==='waste'?(canUser(user,'view_stock')?<WasteLog branchId={branchId}/>:<Empty title="This section is not part of your access">Ask your administrator if your role needs the waste log.</Empty>)
   :!setup?<>{load.feedback}{!load.error&&<p role="status">Loading HACCP…</p>}{load.error&&<Button onClick={refresh}>Try again</Button>}</>
   :<DepartmentsProvider key={branchId} list={setup.departments||[]}>
    {setup.offline&&<div className="h-notice" role="status">You are offline. Checks you record are kept on this device and upload when the connection is back. Other sections need a connection.</div>}
    {/* Sections are listed in the Kitchen Safety workspace menu. */}
    {(()=>{const section=KITCHEN_SECTIONS.find(t=>t.id===tab);return section&&(setup.offline&&section.online||section.permission&&!can(section.permission))?<Empty title={setup.offline&&section.online?'This section needs a connection':'This section is not part of your access'}>{setup.offline&&section.online?'Reconnect to open '+section.label+'. Daily tasks, Cooking, Checklists, More routines and HACCP forms work offline.':'Ask your administrator if your role needs '+section.label+'.'}</Empty>:null;})()}
    {tab==='today'&&<Today key={branchId+version} branchId={branchId} setup={setup} onRecord={setRecording} onOpen={setDetail} go={go} onChanged={refresh} startRoutine={params.get('routine')||''} startEdit={params.get('edit')||''}/>}
    {tab==='checklists'&&<ChecklistsPage key={branchId+version} branchId={branchId} setup={setup} onRecord={setRecording} onChanged={refresh}/>}
    {tab==='forms'&&<FormsLibrary key={branchId+version} branchId={branchId} branches={branches} setup={setup} onRecord={setRecording} go={go} onChanged={refresh}/>}
    {tab==='cooking'&&<CookingPage key={branchId+version} branchId={branchId} offline={setup.offline} canRecord={can('record_kitchen_checks')} onRecord={setRecording}/>}
    {tab==='cooling'&&!setup.offline&&<LiveCooling key={branchId+version} branchId={branchId} maxMinutes={setup.processLimits?.coolingMaxMinutes} canRecord={can('record_kitchen_checks')} onRecord={setRecording}/>}
    {tab==='deliveries'&&!setup.offline&&<KitchenDeliveries branchId={branchId}/>}
    {tab==='record'&&<RecordTab key={branchId+version} branchId={branchId} setup={setup} onRecord={setRecording} go={go}/>}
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
    {tab==='setup'&&!setup.offline&&can('manage_kitchen_safety')&&<KitchenSetup branchId={branchId} branches={branches} setup={setup} onChanged={refresh} startWith={params.get('add')||''} onStarted={()=>go({add:''})}/>}
   </DepartmentsProvider>}
  <PhotoRulesContext.Provider value={setup?.photoRules?.byRole}>
  {recording?.kind==='TEMPERATURE'&&<TemperatureForm key={recording.slot||recording.equipment.id} progress={recording.progress} branchId={branchId} equipment={recording.equipment} slot={recording.slot} correcting={recording.correcting} onClose={()=>setRecording(null)} onSaved={saved}/>}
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
 today:'Everything due today, AM then PM, with weekly and monthly tasks at the bottom.',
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
 scores:'How well checks are kept on time.',setup:'Fridges and equipment, checklists, schedules and draft limits for this branch.',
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
   await subscribe(true).catch(e=>setNote(`Alerts will show while HTOS is open. Alerts when it is closed could not be turned on: ${e instanceof Error?e.message:String(e)}`));
  }finally{setBusy(false);}
 };
 return <span className="ks-alert-toggle"><Button variant="quiet" busy={busy} onClick={()=>void toggle()}>{on?'🔔 Phone alerts on':'Turn on phone alerts'}</Button>{note&&<small role="status">{note}</small>}</span>;
}

/** The Daily Task page sections (owner, 9 Dec 2026): AM, PM, then the weekly and monthly tasks at the bottom. */
const PERIODS:{id:TaskPeriod;label:string;note:string}[]=[{id:'AM',label:'AM',note:'Due before 12 noon'},{id:'PM',label:'PM',note:'Afternoon, evening and closing'},{id:'COOKING',label:taskPeriodLabels.COOKING,note:'Time and temperature, by closing'},{id:'WEEKLY',label:taskPeriodLabels.WEEKLY,note:'Due today, or carried over'},{id:'MONTHLY',label:taskPeriodLabels.MONTHLY,note:'Due today, or carried over'}];
const dayLabel=(iso:string)=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
const DAY_GROUPS=[{id:'opening',label:'Opening',note:'Before service'},{id:'later',label:'Later checks',note:'During the day'},{id:'cleaning',label:'Cleaning',note:'Leave an item blank if it was not due'},{id:'closing',label:'Closing',note:'End of the day'}] as const;
/** Puts a scheduled check in the KitchenOS day order: opening checks and morning readings first, closing last. */
function dayGroup(t:Task,setup:KitchenSetupData):typeof DAY_GROUPS[number]['id']{
 const kind=t.kind==='CHECKLIST'?setup.checklists.find(c=>c.id===t.checklistId)?.kind:undefined;
 if(kind==='OPENING')return 'opening';if(kind==='CLOSING')return 'closing';if(kind==='CLEANING')return 'cleaning';
 const by=t.dueBy||t.dueFrom;return by&&by<='12:00'?'opening':'later';
}
/** Leafe-style opening and closing routines: one tile each, red until every check in it is done, green when it is. */
function routineTasks(id:'opening'|'closing',tasks:Task[],setup:KitchenSetupData){
 return tasks.filter(t=>id==='opening'?dayGroup(t,setup)==='opening':dayGroup(t,setup)==='closing'||t.kind==='TEMPERATURE'&&(t.dueFrom||t.dueBy)>='16:00');
}
function Routines({branchId,tasks,setup,waiting,canRecord,start,onRecord,onChanged,startRoutine,startEdit,onStarted}:{branchId:string;tasks:Task[];setup:KitchenSetupData;waiting:Set<string>;canRecord:boolean;start:(t:Task)=>void;onRecord:(r:Recording)=>void;onChanged:()=>void;
 /** From the setup guide: open a routine straight away, and optionally its fridge editor. */
 startRoutine:string;startEdit:string;onStarted:()=>void}){
 const first=startRoutine==='opening'||startRoutine==='closing'?startRoutine:null;
 const [open,setOpen]=useState<RoutineId|null>(first),[editing,setEditing]=useState<{kind:'fridges'}|{kind:'tasks';checklist:Checklist}|null>(first&&startEdit==='fridges'&&setup.permissions.includes('manage_kitchen_safety')?{kind:'fridges'}:null);
 useEffect(()=>{if(first)onStarted();},[]);// eslint-disable-line react-hooks/exhaustive-deps
 const canManage=setup.permissions.includes('manage_kitchen_safety');
 const depts=useDepartments(),inDept=(id:string|undefined)=>!depts.filter||deptOf(id,depts.list)===depts.filter;
 const doneT=(t:Task)=>!!t.recordId||waiting.has(t.slot);
 // Both tiles always show, like Leafe: an empty routine is set up from inside it.
 const routines=(['opening','closing'] as const).map(id=>{const list=routineTasks(id,tasks,setup);return {id,label:id==='opening'?'Opening routine':'Closing routine',list,done:list.filter(doneT).length};});
 const r=routines.find(x=>x.id===open);
 const temps=r?r.list.filter(t=>t.kind==='TEMPERATURE'):[],lists=r?r.list.filter(t=>t.kind!=='TEMPERATURE'):[];
 const routineList=(id:RoutineId)=>setup.checklists.find(c=>c.active&&c.kind===(id==='opening'?'OPENING':'CLOSING')&&inDept(c.departmentId));
 const newList=(id:RoutineId)=>({...newRoutineChecklist(id,branchId),departmentId:newItemDept(depts)});
 const walk=()=>{
  const todo=temps.filter(t=>!doneT(t)&&['DUE','OVERDUE','UPCOMING'].includes(t.status));
  const recs:Recording[]=todo.flatMap((t,i)=>{const e=setup.equipment.find(x=>x.id===t.equipmentId);return e?[{kind:'TEMPERATURE' as const,equipment:e,slot:t.slot,progress:`${i+1} of ${todo.length}`}]:[];});
  // After the last fridge, go straight on to the routine's checklists that are still to do.
  const next:Recording[]=lists.filter(t=>!doneT(t)&&['DUE','OVERDUE','UPCOMING'].includes(t.status)).flatMap(t=>{const c=setup.checklists.find(x=>x.id===t.checklistId);return c?[{kind:'CHECKLIST' as const,checklist:c,slot:t.slot}]:[];});
  const all=[...recs,...next];
  if(!all.length)return;
  setOpen(null);
  const [first,...rest]=all;
  onRecord(first.kind==='TEMPERATURE'?{...first,then:rest}:first);
 };
 const cog=(label:string,onClick:()=>void)=>canManage&&<button type="button" className="rt-cog" aria-label={label} title={label} onClick={onClick}>⚙</button>;
 const saved=()=>{setEditing(null);setOpen(null);onChanged();};
 const own=r?routineList(r.id):undefined;
 return <>
  <div className="lf-routines ks-pad-x">{routines.map(x=>{const empty=!x.list.length,complete=!empty&&x.done===x.list.length;return <button key={x.id} type="button" className={`lf-routine ${complete?'ok':'bad'}`} onClick={()=>setOpen(x.id)}>
   <span className="lf-icon" aria-hidden="true">{x.id==='opening'?'🌅':'🌙'}</span><span><strong>{x.label}</strong><small>{empty?(canManage?'Not set up yet · tap to set up':'Not set up yet'):complete?'All done':`${x.done} of ${x.list.length} done`}</small></span></button>;})}</div>
  {r&&!editing&&<Modal title={r.label} wide className="ks-form-page lf-form" onClose={()=>setOpen(null)}>
   <p className="h-muted">Walk round the fridges first, then tick off the checklist.{canManage?' Use ⚙ to change what is in the routine.':''}</p>
   <div className="lf-tiles rt-tiles">
    <div className={`lf-tile big ${temps.length&&temps.every(doneT)?'done':''}`}><button type="button" className="lf-tile-main" disabled={!canRecord||!temps.length||temps.every(doneT)} onClick={walk}><span className="lf-icon" aria-hidden="true">🧊</span><span>Fridge and freezer temperatures<small>{!temps.length?'No fridges in this routine yet':`${temps.filter(doneT).length} of ${temps.length} done${temps.every(doneT)?'':' · one after another'}`}</small></span></button>{cog('Set up fridges and freezers',()=>setEditing({kind:'fridges'}))}</div>
    {lists.map(t=>{const c=setup.checklists.find(x=>x.id===t.checklistId);return <div key={t.slot} className={`lf-tile big ${doneT(t)?'done':''}`}><button type="button" className="lf-tile-main" disabled={!canRecord||doneT(t)} onClick={()=>{setOpen(null);start(t);}}><span className="lf-icon" aria-hidden="true">📋</span><span>{t.title}<small>{doneT(t)?'Done':t.window}</small></span></button>{c&&cog(`Edit ${c.name}`,()=>setEditing({kind:'tasks',checklist:c}))}</div>;})}
    {!lists.length&&<div className="lf-tile big"><button type="button" className="lf-tile-main" disabled={!canManage} onClick={()=>setEditing({kind:'tasks',checklist:own||newList(r.id)})}><span className="lf-icon" aria-hidden="true">📋</span><span>{r.id==='opening'?'Opening checklist':'Closing checklist'}<small>{own?'Not scheduled for today':canManage?'Not set up yet · tap to start from the H&T workbook':'Not set up yet'}</small></span></button>{cog(`Edit the ${r.id} checklist`,()=>setEditing({kind:'tasks',checklist:own||newList(r.id)}))}</div>}
   </div>
   {canRecord&&r.list.length>0&&r.done<r.list.length&&<div className="h-dialog-foot"><Button onClick={walk}>Start {r.label.toLowerCase()}</Button></div>}
  </Modal>}
  {r&&editing?.kind==='fridges'&&<FridgeListEditor branchId={branchId} routine={r.id} equipment={setup.equipment.filter(e=>inDept(e.departmentId))} onClose={()=>setEditing(null)} onSaved={saved}/>}
  {r&&editing?.kind==='tasks'&&<TaskListEditor value={editing.checklist} title={`Edit your ${r.id} checklist`} onClose={()=>setEditing(null)} onSaved={saved}/>}
 </>;
}
function Today({branchId,setup,onRecord,onOpen,go,onChanged,startRoutine,startEdit}:{branchId:string;setup:KitchenSetupData;onRecord:(r:Recording)=>void;onOpen:(id:string)=>void;go:(next:Record<string,string>)=>void;onChanged:()=>void;startRoutine:string;startEdit:string}){
 const [date,setDate]=useState(today()),[data,setData]=useState<{tasks:Task[];openActions:number;recordCount:number;closed?:boolean;closesAt?:string}|null>(null),load=useAction(),roleName=useRoleName();
 const depts=useDepartments();
 const [lateNow,setLateNow]=useState<string[]>([]),[cachedAt,setCachedAt]=useState('');
 const queue=useSyncExternalStore(kitchenQueue.subscribe,kitchenQueue.get,kitchenQueue.get);
 const waiting=new Set(queue.filter(q=>(q.body.record as any)?.branchId===branchId).map(q=>(q.body.record as any)?.slot).filter(Boolean));
 useEffect(()=>{setData(null);setLateNow([]);setCachedAt('');void load.run(async()=>{
  try{const d=await ks({action:'ks-today',branchId,date});todayCache.set(branchId,date,d);setData(d);}
  catch(e){const c=isNetworkError(e)&&todayCache.get(branchId,date);if(!c)throw new Error(isNetworkError(e)?'No connection, and this day’s checks were not loaded on this device before. You can still record any form from HACCP forms.':e instanceof Error?e.message:String(e));setCachedAt(c.savedAt);setData(c.data);}
 },'');},[branchId,date]);
 // Overdue alerts: one timer per check already on screen, fired at its due-by time. No polling and no server calls.
 useEffect(()=>{
  if(!data||date!==today())return;
  const timers=data.tasks.filter(t=>['UPCOMING','DUE'].includes(t.status)&&t.dueBy).map(t=>{const m=minutesUntil(t.dueBy);return m==null?0:window.setTimeout(()=>{
   setLateNow(l=>[...l,t.slot]);
   if(alertsOn()){try{new Notification('Kitchen check overdue',{body:`${t.title} was due by ${t.dueBy}.`,tag:`${branchId}_${date}_${t.slot}_STAFF`.replace(/[^A-Za-z0-9_-]/g,'-')});}catch{/* some phones only allow notifications from an installed app */}}
  },m*60000);});
  return()=>timers.forEach(id=>id&&clearTimeout(id));
 },[data,date,branchId]);
 // Department filter (owner, 9 Dec 2026): all departments together, or one of Bar, Kitchen, Sushi.
 const tasks=(data?.tasks||[]).map(t=>lateNow.includes(t.slot)&&!t.recordId?{...t,status:'OVERDUE' as TaskStatus}:t).filter(t=>!depts.filter||deptOf(t.departmentId,depts.list)===depts.filter);
 const canRecord=setup.permissions.includes('record_kitchen_checks');
 const start=(t:Task)=>{
  if(t.kind==='TEMPERATURE'){const e=setup.equipment.find(x=>x.id===t.equipmentId);if(e)onRecord({kind:'TEMPERATURE',equipment:e,slot:t.slot});}
  else if(t.kind==='PROCESS'&&t.processKind){const plan=setup.plans?.find(p=>p.id===t.planId);
   onRecord({kind:'PROCESS',mode:{kind:t.processKind as any},plan:{slot:t.slot,product:t.product,session:t.session,choices:t.progress?plan?.items.map(i=>i.name):undefined}});}
  else{const c=setup.checklists.find(x=>x.id===t.checklistId);if(c)onRecord({kind:'CHECKLIST',checklist:c,slot:t.slot});}
 };
 const [notMade,setNotMade]=useState<Task|null>(null);
 const count=(s:TaskStatus[])=>tasks.filter(t=>s.includes(t.status)).length;
 const overdue=tasks.filter(t=>t.status==='OVERDUE'&&!waiting.has(t.slot));
 return <Panel title={date===today()?'Today’s tasks':`Tasks for ${date}`} subtitle={`AM and PM checks, today’s cooking, then any weekly or monthly task due today.${data?.closesAt?` Closes at ${data.closesAt}: checks not done by then are missed.`:''} Turn on phone alerts to hear about overdue checks, even when HTOS is closed.`} action={<div className="h-actions"><AlertToggle branchId={branchId}/><input className="ks-date" type="date" aria-label="Date" value={date} max={today()} onChange={e=>e.target.value&&setDate(e.target.value)}/></div>}>
  <DepartmentFilter className="ks-pad-x"/>
  {cachedAt&&<div className="h-notice ks-pad-x" role="status">Offline: showing checks as they were at {ukDateTime(cachedAt)}. Checks saved on this device show as “Waiting to upload”.</div>}
  {date===today()&&overdue.length>0&&<div className="h-notice error ks-pad-x" role="alert"><strong>{overdue.length} {overdue.length===1?'check is':'checks are'} overdue:</strong> {overdue.map(t=>t.title).join(', ')}. Record {overdue.length===1?'it':'them'} now; {overdue.length===1?'it':'they'} will show as done late.</div>}
  {!data?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading checks…</p>}</div>:<>
   <Routines branchId={branchId} tasks={tasks} setup={setup} waiting={waiting} canRecord={canRecord} start={start} onRecord={onRecord} onChanged={onChanged} startRoutine={startRoutine} startEdit={startEdit} onStarted={()=>go({routine:'',edit:''})}/>
   <div className="h-actions ks-quick ks-pad-x"><Button variant="secondary" onClick={()=>go({tab:'cooking'})}>Cooking</Button><Button variant="secondary" onClick={()=>go({tab:'cooling'})}>Cooling</Button><Button variant="secondary" onClick={()=>go({tab:'deliveries'})}>Record a delivery</Button><Button variant="secondary" onClick={()=>go({tab:'record'})}>More routines</Button><Button variant="secondary" onClick={()=>go({tab:'forms'})}>All HACCP forms</Button></div>
   <div className="h-mini-stats ks-pad-x"><div><span>Overdue or missed</span><strong>{count(['OVERDUE','MISSED'])}</strong></div><div><span>Due now</span><strong>{count(['DUE'])}</strong></div><div><span>Done</span><strong>{count(['DONE','DONE_LATE'])}</strong></div><div><span>Open corrective actions</span><strong>{data.openActions}</strong></div></div>
   {data.closed?<Empty title="Closed today">This branch is closed on this day in Settings › Branches, so no checks are due.</Empty>
    :!tasks.length?<Empty title="Nothing scheduled">{setup.permissions.includes('manage_kitchen_safety')?'Add fridges and checklists for this department in Branch settings.':'Ask a manager to set up this branch’s checks.'} You can still record any form from HACCP forms.</Empty>
    :PERIODS.map(p=>{const rows=tasks.filter(t=>t.period===p.id).sort((a,b)=>(a.carriedFrom||'9').localeCompare(b.carriedFrom||'9')||(a.dueFrom||a.dueBy).localeCompare(b.dueFrom||b.dueBy)||a.title.localeCompare(b.title));return rows.length>0&&<RowGroup key={p.id} title={p.label} note={p.note}>{rows.map(t=>{
     const pending=waiting.has(t.slot)&&!t.recordId;
     const dept=depts.list.length>1?deptName(t.departmentId,depts.list):'';
     const when=t.carriedFrom?`Carried over, day ${t.carryDay} of ${CARRY_DAYS} · set for ${dayLabel(t.carriedFrom)}`:t.period==='COOKING'?t.window:`${t.window}${t.responsibleRole?` · ${roleName(t.responsibleRole)}`:''}`;
     const extra=t.notMade?`Not made: ${t.notMade}`:t.progress?`${t.progress.done} of ${t.progress.need} recorded`:'';
     const open=canRecord&&['DUE','OVERDUE','UPCOMING'].includes(t.status);
     // Staff choose days: keep recording after the minimum is reached.
     const more=t.progress&&canRecord&&t.status==='DONE'&&date===today();
     return <FormRow key={t.slot} title={t.title} detail={[dept,when,extra].filter(Boolean).join(' · ')}
      status={<>{pending?<Tag tone="amber">Waiting to upload</Tag>:<Tag tone={tone[t.status]}>{t.notMade?'Not made':taskStatusLabels[t.status]}</Tag>}{t.exception&&<Tag tone="red">Follow-up</Tag>}
       {t.product&&open&&!pending&&<button type="button" className="ks-open ks-notmade" onClick={()=>setNotMade(t)}>Not made</button>}</>}
      action={more?'Record another':t.recordId&&!cachedAt&&!t.progress?'View':'Open form'}
      onOpen={pending?undefined:more||t.progress&&open?()=>start(t):t.recordId&&!cachedAt?()=>onOpen(t.recordId):open?()=>start(t):undefined}/>;})}</RowGroup>;})}
   {notMade&&<NotMadeDialog branchId={branchId} task={notMade} onClose={()=>setNotMade(null)} onSaved={()=>{setNotMade(null);onChanged();}}/>}
   <details className="ks-rules ks-pad"><summary>How due, overdue and missed work</summary><ul>
    <li><b>Upcoming</b>: before the due-from time today.</li><li><b>Due now</b>: inside the due window.</li><li><b>Overdue</b>: after the due-by time today with no record yet. It can still be recorded and will show as done late.</li>
    <li><b>Missed</b>: the branch has closed for the day (or, with no closing time set, midnight UK time) with no record. A missed check stays missed; add a note to a corrective action if needed.</li>
    <li><b>Weekly and monthly tasks</b> show at the bottom on their set day. If one is not done that day it moves to the next day's list, for up to {CARRY_DAYS} days, and shows as done late when finished. After that it is missed.</li>
    <li><b>Today’s cooking</b>: each item set for today is due by closing. Record the time and temperature, or press Not made with a reason. On days when staff choose, record at least the minimum number of items.</li>
    <li><b>Closed days</b> set in Settings › Branches have no checks.</li><li><b>Done</b>: a record was saved for that check that day.</li></ul></details>
  </>}
 </Panel>;
}

const equipmentIcon:Record<string,string>={FRIDGE:'🧊',FREEZER:'❄️',HOT_HOLD:'🔥',DISHWASHER:'🫧',PROBE:'🌡️',OTHER:'🌡️'};
function RecordTab({setup,onRecord,go}:{branchId:string;setup:KitchenSetupData;onRecord:(r:Recording)=>void;go:(next:Record<string,string>)=>void}){
 const equipment=setup.equipment.filter(e=>e.active&&e.kind!=='PROBE'),probes=setup.equipment.filter(e=>e.active&&e.kind==='PROBE');
 const canRecord=setup.permissions.includes('record_kitchen_checks');
 if(!canRecord)return <Empty title="View only">Your account can view records but not add them.</Empty>;
 const L=setup.processLimits;
 // Owner, 5 Dec 2026: "More routines" keeps only probe calibration (with the sushi pH meter), hot & cold holding, food acidity and vacuum packing.
 const [choose,setChoose]=useState<''|'probe'|'holding'>('');
 const start=(kind:ProcessMode['kind'])=>{setChoose('');onRecord({kind:'PROCESS',mode:{kind} as ProcessMode});};
 const tile=(icon:string,label:string,hint:string,onClick:()=>void,disabled=false)=><div key={label} className={`lf-tile big ${disabled?'off':''}`}><button type="button" className="lf-tile-main" disabled={disabled} onClick={onClick}><span className="lf-icon" aria-hidden="true">{icon}</span><span>{label}<small>{hint}</small></span></button></div>;
 const groups=[{title:'Fridges and freezers',kinds:['FRIDGE','FREEZER','OTHER']},{title:'Dishwashers and glasswashers',kinds:['DISHWASHER']},{title:'Hot holding units',kinds:['HOT_HOLD']}];
 return <div className="ks-page">
  <div className="lf-tiles rt-cook">
   {tile('🌡️','Probe calibration','Probe thermometer or sushi pH meter',()=>setChoose('probe'))}
   {tile('🔥','Hot & cold holding','Food kept hot or cold for service',()=>setChoose('holding'))}
   {tile('🍣','Food acidity','Sushi rice pH and temperature',()=>start('RICE_PH'))}
   {tile('📦','Vacuum packing','Food temperature when packed',()=>start('VACUUM_PACKING'))}
  </div>
  {equipment.length>0&&<details className="ks-card ks-more-equipment"><summary>Other equipment readings</summary>
   {groups.map(g=>{const list=equipment.filter(e=>g.kinds.includes(e.kind));return list.length>0&&<div key={g.title}><h4>{g.title}</h4>
    <div className="lf-tiles lf-pad">{list.map(e=><div key={e.id} className="lf-tile"><button type="button" className="lf-tile-main" onClick={()=>onRecord({kind:'TEMPERATURE',equipment:e})}><span className="lf-icon" aria-hidden="true">{equipmentIcon[e.kind]}</span><span>{e.name}<small>{limitLabel(e.draftMin,e.draftMax)}</small></span></button></div>)}</div></div>;})}
  </details>}
  {choose==='probe'&&<Modal title="Probe calibration" onClose={()=>setChoose('')}><div className="lf-tiles rt-cook">
   {tile('🌡️','Probe thermometer',probes.length?'Iced and boiling water':'Add a probe in Branch settings first',()=>start('PROBE_CALIBRATION'),!probes.length)}
   {tile('🧪','Sushi pH meter','Monthly · pH 7.01 and 4.01 buffers',()=>start('PH_CALIBRATION'))}
  </div></Modal>}
  {choose==='holding'&&<Modal title="Hot & cold holding" onClose={()=>setChoose('')}><div className="lf-tiles rt-cook">
   {tile('🔥','Hot holding',L.hotHoldMin==null?'No draft minimum set':`At least ${L.hotHoldMin}°C`,()=>start('HOT_HOLDING'))}
   {tile('🧊','Cold holding',L.coldHoldMax==null?'No draft maximum set':`At most ${L.coldHoldMax}°C`,()=>start('COLD_HOLDING'))}
  </div></Modal>}
 </div>;
}

function LiveCooling({branchId,maxMinutes,canRecord,onRecord}:{branchId:string;maxMinutes?:number|null;canRecord:boolean;onRecord:(r:Recording)=>void}){
 return <div className="ks-page">
  {/* Cooling has its own page, separate from cooking, like Leafe (owner, 5 Dec 2026). */}
  {canRecord&&<div className="lf-tiles rt-cook">
   <div className="lf-tile big"><button type="button" className="lf-tile-main" onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'COOLING',step:'START'}})}><span className="lf-icon" aria-hidden="true">❄️</span><span>Begin cooling<small>Start a batch, then add a reading and time at each check</small></span></button></div>
  </div>}
  <CoolingGuide/>
  <Cooling branchId={branchId} maxMinutes={maxMinutes} onRecord={onRecord}/>
 </div>;
}

// Safe cooling guide (owner, 5 Dec 2026: "add the FSA guideline"). Our own wording, checked against
// gov.uk/food-hygiene-businesses/cooking, FSA SFBB "Chilling down hot food" and the H&T HACCP manual (Aug 2026).
// Guidance only: the limits the app checks are the branch's draft limits in Branch settings.
function CoolingGuide(){
 return <details className="ks-guide" open>
  <summary><strong>Safe cooling guide</strong><small>FSA advice and your HACCP manual</small></summary>
  <ul>
   <li><b>Cook it through first.</b> FSA: a core of 70°C held for 2 minutes, or 75°C for 30 seconds. Your manual uses 75°C at the thickest part.</li>
   <li><b>Cool it fast.</b> FSA: cool it as quickly as possible. Your manual: have it ready for the fridge within 90 minutes.</li>
   <li><b>Ways to speed it up:</b> split into smaller portions, spread rice and grains thin on a tray, stand covered pans in cold water or ice, stir often, or use a blast chiller. Keep it covered and away from raw food.</li>
   <li><b>Into the fridge.</b> By law chilled food must be 8°C or below. Your manual keeps fridges and the walk-in at 1°C to 4°C, and cooked rice at 5°C or below.</li>
   <li><b>Label it.</b> Put on the date it was cooked. Your manual's rule: use within 3 days in the fridge, 7 days in the freezer.</li>
   <li><b>Not cool in time?</b> Re-cook it if that's suitable, or throw it away, and record what you did.</li>
  </ul>
 </details>;
}

function CookingPage({branchId,offline,canRecord,onRecord}:{branchId:string;offline?:boolean;canRecord:boolean;onRecord:(r:Recording)=>void}){
 const [records,setRecords]=useState<KitchenRecord[]|null>(null),load=useAction();
 useEffect(()=>{if(offline)return;void load.run(async()=>setRecords((await ks({action:'ks-records',branchId,date:today()})).records),'');},[branchId,offline]);
 const cooked=(records||[]).filter(r=>r.process&&(r.process.kind==='COOKING'||r.process.kind==='REHEATING'));
 return <div className="ks-page">
  {/* Cooking is its own page, separate from cooling, like Leafe (owner, 5 Dec 2026). Each record has the temperature and the time it was taken. */}
  {canRecord&&<div className="lf-tiles rt-cook">
   <div className="lf-tile big"><button type="button" className="lf-tile-main" onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'COOKING'}})}><span className="lf-icon" aria-hidden="true">🍳</span><span>Cooking<small>Pick the food, record the core temperature and time</small></span></button></div>
   <div className="lf-tile big"><button type="button" className="lf-tile-main" onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'REHEATING'}})}><span className="lf-icon" aria-hidden="true">♨️</span><span>Reheating<small>Reheated food core temperature and time</small></span></button></div>
  </div>}
  {!offline&&<Panel title={records?`Cooked today (${cooked.length})`:'Cooked today'} subtitle="Times are UK time.">
   {!records?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading…</p>}</div>:!cooked.length?<Empty title="Nothing cooked yet today">Press Cooking when you probe the food.</Empty>
    :<ul className="ks-list">{cooked.map(r=><li key={r.id}><div><strong>{r.process!.product}</strong><small>{processKinds[r.process!.kind]} · {r.process!.reading}°C at {ukTime(r.observedAt)}</small>{r.exception&&<Tag tone="red">Follow-up</Tag>}</div></li>)}</ul>}
  </Panel>}
 </div>;
}

function Cooling({branchId,maxMinutes,onRecord}:{branchId:string;maxMinutes?:number|null;onRecord:(r:Recording)=>void}){
 const [batches,setBatches]=useState<CoolingBatch[]|null>(null),[stopping,setStopping]=useState<CoolingBatch|null>(null),[version,setVersion]=useState(0),load=useAction();
 useEffect(()=>{void load.run(async()=>setBatches((await ks({action:'ks-cooling-active',branchId})).cooling),'');},[branchId,version]);
 // Stage 4 cooling timer: tick every 20 seconds and, with overdue alerts on, ping once when each reading falls due.
 const [now,setNow]=useState(()=>new Date());
 useEffect(()=>{const t=window.setInterval(()=>setNow(new Date()),20000);return()=>window.clearInterval(t);},[]);
 useEffect(()=>{if(!batches||!alertsOn())return;for(const b of batches){const t=coolingTimer(b,now,maxMinutes);const key=`${b.id}-${t.nextAt}`;if(!t.late||coolPinged.has(key))continue;coolPinged.add(key);
  try{new Notification(t.final?'Cooling: final reading due':'Cooling: reading due',{body:`${b.product}: ${t.final?'final reading':'next reading'} was due at ${ukTime(t.nextAt)}.`,tag:`${branchId}_cool_${b.id}_${t.nextAt}`.replace(/[^A-Za-z0-9_-]/g,'-')});}catch{/* some phones only allow notifications from an installed app */}}},[batches,now,maxMinutes]);
 const mins=(b:CoolingBatch)=>Math.max(0,Math.round((Date.now()-Date.parse(b.startedAt))/60000));
 return <Panel title={batches?`Currently cooling (${batches.length})`:'Currently cooling'} subtitle="Add a reading at each check. Times are UK time. Finishing cooling does not release the food.">
  {!batches?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading…</p>}</div>:!batches.length?<Empty title="Nothing is cooling right now">Press Begin cooling when you take the first reading.</Empty>
   :<ul className="ks-list">{batches.map(b=><li key={b.id}><div><strong>{b.product}{b.batch?` · ${b.batch}`:''}</strong><small>Started {ukDateTime(b.startedAt)} · {mins(b)} min ago · {b.steps.map(s=>`${s.reading}°C at ${ukTime(s.at)}`).join(' → ')}</small>{b.steps.some(s=>s.exception)&&<Tag tone="red">Follow-up</Tag>}<CoolingCountdown batch={b} now={now} maxMinutes={maxMinutes}/></div>
    <div className="h-actions"><Button onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'COOLING',step:'CHECK',batch:b}})}>Add reading</Button><Button variant="secondary" onClick={()=>onRecord({kind:'PROCESS',mode:{kind:'COOLING',step:'FINAL',batch:b}})}>Final reading</Button><Button variant="quiet" onClick={()=>setStopping(b)}>Stop</Button></div></li>)}</ul>}
  {stopping&&<StopCooling batch={stopping} onClose={()=>setStopping(null)} onDone={()=>{setStopping(null);setVersion(v=>v+1);}}/>}
 </Panel>;
}
const coolPinged=new Set<string>();
const inMins=(m:number)=>m<=0?'now':m<60?`in ${m} min`:`in ${Math.floor(m/60)} h ${m%60} min`;
function CoolingCountdown({batch,now,maxMinutes}:{batch:CoolingBatch;now:Date;maxMinutes?:number|null}){
 const t=coolingTimer(batch,now,maxMinutes),what=t.final?'Final reading':'Next reading';
 return <p className={`ks-cool-timer ${t.overTime?'is-over':t.late?'is-late':t.minsToNext<=5?'is-soon':''}`} role="status">
  {t.overTime?<>⏰ Over the {maxMinutes||COOLING_DEFAULT_MINUTES} min limit since {ukTime(t.deadlineAt)}. Take the final reading and decide what to do with the food.</>
   :t.late?<>⏰ {what} was due at {ukTime(t.nextAt)} ({-t.minsToNext} min late)</>
   :<>⏱ {what} due at {ukTime(t.nextAt)}, {inMins(t.minsToNext)}{!t.final&&<> · must be cool by {ukTime(t.deadlineAt)}</>}</>}
 </p>;
}
function StopCooling({batch,onClose,onDone}:{batch:CoolingBatch;onClose:()=>void;onDone:()=>void}){
 const [reason,setReason]=useState(''),action=useAction();
 return <Modal title={`Stop cooling ${batch.product}`} onClose={onClose}><form onSubmit={e=>{e.preventDefault();void action.run(async()=>{await ks({action:'ks-cooling-stop',id:batch.id,expectedVersion:batch.version,reason});onDone();},'Stopped.');}}>
  <p>Use this if the food was discarded, used straight away or moved to another process. The readings already saved stay as they are.</p>
  <Field label="What happened to the food?"><input required maxLength={300} value={reason} onChange={e=>setReason(e.target.value)} placeholder="e.g. Discarded, cooling took too long"/></Field>
  {action.feedback}<div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Stop cooling</Button></div>
 </form></Modal>;
}

function Actions({branchId,permissions,onOpen}:{branchId:string;permissions:string[];onOpen:(id:string)=>void}){
 const [status,setStatus]=useState<'OPEN'|'CLOSED'>('OPEN'),[actions,setActions]=useState<CorrectiveAction[]|null>(null),load=useAction();
 useEffect(()=>{setActions(null);void load.run(async()=>setActions((await ks({action:'ks-actions',branchId,status})).actions),'');},[branchId,status]);
 return <Panel title="Corrective actions" subtitle="Opened automatically when a check needs follow-up. Staff send it for review; a manager with review access, other than the sender, closes it." action={<select aria-label="Status" value={status} onChange={e=>setStatus(e.target.value as 'OPEN'|'CLOSED')}><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select>}>
  <div className="ks-pad">{!actions?<>{load.feedback}{!load.error&&<p role="status">Loading…</p>}</>:!actions.length?<p className="h-muted">{status==='OPEN'?'No open corrective actions.':'No closed corrective actions yet.'}</p>
   :actions.map(a=><div key={a.id} className="ks-card"><ActionPanel action={a} canNote={permissions.includes('record_kitchen_checks')} canClose={permissions.includes('review_kitchen_records')} onChanged={()=>{}}/><Button variant="quiet" onClick={()=>onOpen(a.recordId)}>Open the original record</Button></div>)}</div>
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
 return <Panel title="Records" subtitle="Every saved record. Records cannot be edited or deleted." action={<div className="h-actions">
   <div className="ks-seg" role="tablist"><button type="button" role="tab" aria-selected={view==='day'} className={view==='day'?'on':''} onClick={()=>setView('day')}>View records</button><button type="button" role="tab" aria-selected={view==='missed'} className={view==='missed'?'on':''} onClick={()=>setView('missed')}>Missed records</button></div>
   {onMonthly&&<Button variant="secondary" onClick={onMonthly}>Monthly records</Button>}</div>}>
  {view==='missed'?<MissedRecords branchId={branchId} onDay={d=>{setDate(d);setType('');setView('day');}}/>:<>
  <div className="ks-week" aria-label="Pick a day">
   <button type="button" className="ks-week-arrow" aria-label="Earlier week" onClick={()=>{setDate(shift(date,-7));setType('');}}>‹</button>
   {week.map(d=><button key={d} type="button" disabled={d>today()} className={`ks-week-day ${d===date?'on':''}`} onClick={()=>{setDate(d);setType('');}}><small>{dayLabel(d)}</small><strong>{Number(d.slice(8))}</strong></button>)}
   <button type="button" className="ks-week-arrow" aria-label="Later week" disabled={shift(date,7)>today()&&date===today()} onClick={()=>{const n=shift(date,7);setDate(n>today()?today():n);setType('');}}>›</button>
   <input className="ks-date" type="date" aria-label="Date" value={date} max={today()} onChange={e=>e.target.value&&(setDate(e.target.value),setType(''))}/>
  </div>
  {!data?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading records…</p>}</div>:!all.length?<p className="ks-pad h-muted">No records for this day.</p>:<>
   <div className="lf-tiles lf-pad">
    <div className={`lf-tile ${type===''?'on':''}`}><button type="button" className="lf-tile-main" onClick={()=>setType('')}><span>All records<small>{all.length} saved</small></span></button></div>
    {counts.map(c=><div key={c.k} className={`lf-tile ${type===c.k?'on':''}`}><button type="button" className="lf-tile-main" onClick={()=>setType(c.k)}><span>{c.v}<small>{c.n} saved{all.some(r=>r.type===c.k&&r.exception)?' · follow-up':''}</small></span></button></div>)}
   </div>
   <div className="h-table-wrap"><table className="h-table h-click-table"><thead><tr><th>Time</th><th>Record</th><th>By</th><th>Status</th></tr></thead><tbody>{rows.map(r=><tr key={r.id} onClick={()=>onOpen(r.id)}>
    <td>{ukTime(r.observedAt)}</td><td><button type="button" className="h-text-button" onClick={e=>{e.stopPropagation();onOpen(r.id);}}>{recordTitle(r)}</button><small>{recordTypes[r.type]}</small></td><td>{r.recordedByName}</td>
    <td>{r.exception&&<Tag tone="red">Follow-up</Tag>}{r.correctsRecordId&&<Tag tone="amber">Correction</Tag>}{data.reviews[r.id]?<Tag tone="green">Reviewed</Tag>:<Tag>Not reviewed</Tag>}</td>
   </tr>)}</tbody></table></div></>}
  </>}
 </Panel>;
}
function MissedRecords({branchId,onDay}:{branchId:string;onDay:(date:string)=>void}){
 const [days,setDays]=useState<{date:string;missed:{key:string;title:string;status:string;dueBy:string}[];done:number;total:number;closed?:boolean}[]|null>(null),load=useAction();
 useEffect(()=>{setDays(null);void load.run(async()=>setDays((await ks({action:'ks-missed',branchId})).days),'');},[branchId]);
 if(!days)return <div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Checking the last 7 days…</p>}</div>;
 const label=(iso:string)=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'});
 const totalMissed=days.reduce((n,d)=>n+d.missed.filter(m=>m.status==='MISSED').length,0);
 return <div className="ks-pad ks-missed">
  <p className="h-muted">{totalMissed?`${totalMissed} scheduled ${totalMissed===1?'check was':'checks were'} not recorded in the last 7 days.`:'Every scheduled check in the last 7 days was recorded.'} Based on the checklists and equipment set up now.</p>
  {[...days].reverse().map(d=><div key={d.date} className="ks-card">
   <div className="ks-missed-head"><strong>{label(d.date)}</strong>{d.closed?<Tag>Closed</Tag>:d.total===0?<Tag>Nothing scheduled</Tag>:d.missed.length?<Tag tone={d.missed.some(m=>m.status==='MISSED')?'red':'amber'}>{d.missed.length} not done</Tag>:<Tag tone="green">All {d.done} done</Tag>}
    <Button variant="quiet" onClick={()=>onDay(d.date)}>View records</Button></div>
   {d.missed.length>0&&<ul className="ks-list">{d.missed.map(m=><li key={m.key}><div><strong>{m.title}</strong><small>{m.status==='OVERDUE'?'Overdue today':'Missed'}{m.dueBy?` · due by ${m.dueBy}`:''}</small></div></li>)}</ul>}
  </div>)}
 </div>;
}
