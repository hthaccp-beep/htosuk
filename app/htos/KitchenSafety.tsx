import React,{useCallback,useEffect,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {useAppStore} from '../../store';
import {hasBranchScope} from '../../shared/order-scope';
import {Button,Empty,Field,Heading,Panel,Tag,today,useAction} from './ui';
import {ks,ukTime,useRoleName,type KitchenSetupData} from './kitchenApi';
import {ChecklistForm,RecordDetail,SafetyNote,TemperatureForm,ActionPanel,recordTitle} from './KitchenForms';
import {KitchenSetup} from './KitchenSetup';
import {checklistKinds,equipmentKinds,recordTypes,taskStatusLabels,limitLabel,
  type Checklist,type CorrectiveAction,type DeliveryLimits,type Equipment,type KitchenRecord,type Review,type Task,type TaskStatus} from '../../shared/kitchen-safety';
import './kitchen-safety.css';

type Recording = {kind:'TEMPERATURE';equipment:Equipment;slot?:string;correcting?:KitchenRecord}|{kind:'CHECKLIST';checklist:Checklist;slot?:string;correcting?:KitchenRecord};
const tabs = [{id:'today',label:'Today'},{id:'record',label:'Record a check'},{id:'actions',label:'Corrective actions'},{id:'records',label:'Records'},{id:'setup',label:'Setup',permission:'manage_kitchen_safety'}];
const tone:Record<TaskStatus,string> = {DONE:'green',DONE_LATE:'amber',UPCOMING:'',DUE:'amber',OVERDUE:'red',MISSED:'red',FUTURE:''};

export default function KitchenSafety(){
 const store=useAppStore(),user=store.currentUser!;
 const branches=store.branches.filter(b=>b.active&&hasBranchScope(user as any,b.id)).sort((a,b)=>a.name.localeCompare(b.name));
 const [params,setParams]=useSearchParams();
 const branchId=params.get('branch')||(branches.length===1?branches[0].id:'');
 const tab=params.get('tab')||'today';
 const [setup,setSetup]=useState<KitchenSetupData|null>(null),[recording,setRecording]=useState<Recording|null>(null),[detail,setDetail]=useState(''),[version,setVersion]=useState(0);
 const load=useAction();
 const go=(next:Record<string,string>)=>setParams(old=>{const p=new URLSearchParams(old);for(const [k,v] of Object.entries(next))v?p.set(k,v):p.delete(k);return p;});
 const refresh=useCallback(()=>{if(!branchId)return;setSetup(null);void load.run(async()=>setSetup(await ks({action:'ks-setup',branchId})),'');},[branchId]);
 useEffect(refresh,[refresh]);
 const saved=(r:KitchenRecord)=>{setRecording(null);setVersion(v=>v+1);setDetail(r.id);};
 const can=(p:string)=>!!setup?.permissions.includes(p);
 const branchPicker=branches.length>1&&<select aria-label="Branch" value={branchId} onChange={e=>go({branch:e.target.value})}><option value="">Choose a branch</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>;
 return <>
  <Heading eyebrow="KITCHEN SAFETY" title="Kitchen Safety" scope={branchPicker}>Daily checks, temperatures and follow-up for {branches.find(b=>b.id===branchId)?.name||'your branch'}. Preview: not yet approved for live HACCP use.</Heading>
  <SafetyNote/>
  {!branches.length?<Empty title="No branches available">Ask your administrator to check your branch access.</Empty>
   :!branchId?<Empty title="Choose a branch">Pick the branch you are working in to see its checks.</Empty>
   :!setup?<>{load.feedback}{!load.error&&<p role="status">Loading Kitchen Safety…</p>}{load.error&&<Button onClick={refresh}>Try again</Button>}</>
   :<>
    <nav className="h-tabs" aria-label="Kitchen Safety sections">{tabs.filter(t=>!t.permission||can(t.permission)).map(t=><button key={t.id} type="button" aria-current={t.id===tab?'page':undefined} className={t.id===tab?'active':''} onClick={()=>go({tab:t.id})}>{t.label}</button>)}</nav>
    {tab==='today'&&<Today key={branchId+version} branchId={branchId} setup={setup} onRecord={setRecording} onOpen={setDetail}/>}
    {tab==='record'&&<RecordTab setup={setup} onRecord={setRecording}/>}
    {tab==='actions'&&<Actions key={branchId+version} branchId={branchId} permissions={setup.permissions} onOpen={setDetail}/>}
    {tab==='records'&&<Records key={branchId+version} branchId={branchId} onOpen={setDetail}/>}
    {tab==='setup'&&can('manage_kitchen_safety')&&<KitchenSetup branchId={branchId} branches={branches} setup={setup} onChanged={refresh}/>}
   </>}
  {recording?.kind==='TEMPERATURE'&&<TemperatureForm branchId={branchId} equipment={recording.equipment} slot={recording.slot} correcting={recording.correcting} onClose={()=>setRecording(null)} onSaved={saved}/>}
  {recording?.kind==='CHECKLIST'&&<ChecklistForm branchId={branchId} checklist={recording.checklist} slot={recording.slot} correcting={recording.correcting} onClose={()=>setRecording(null)} onSaved={saved}/>}
  {detail&&setup&&<RecordDetail id={detail} permissions={setup.permissions} onClose={()=>{setDetail('');setVersion(v=>v+1);}} onCorrect={r=>{
   setDetail('');
   if(r.type==='TEMPERATURE'){const e=setup.equipment.find(x=>x.id===r.equipment?.id);if(e)setRecording({kind:'TEMPERATURE',equipment:e,correcting:r});}
   if(r.type==='CHECKLIST'){const c=setup.checklists.find(x=>x.id===r.checklist?.id);if(c)setRecording({kind:'CHECKLIST',checklist:c,correcting:r});}
  }}/>}
 </>;
}

function Today({branchId,setup,onRecord,onOpen}:{branchId:string;setup:KitchenSetupData;onRecord:(r:Recording)=>void;onOpen:(id:string)=>void}){
 const [date,setDate]=useState(today()),[data,setData]=useState<{tasks:Task[];openActions:number;recordCount:number}|null>(null),load=useAction(),roleName=useRoleName();
 useEffect(()=>{setData(null);void load.run(async()=>setData(await ks({action:'ks-today',branchId,date})),'');},[branchId,date]);
 const canRecord=setup.permissions.includes('record_kitchen_checks');
 const start=(t:Task)=>{
  if(t.kind==='TEMPERATURE'){const e=setup.equipment.find(x=>x.id===t.equipmentId);if(e)onRecord({kind:'TEMPERATURE',equipment:e,slot:t.slot});}
  else{const c=setup.checklists.find(x=>x.id===t.checklistId);if(c)onRecord({kind:'CHECKLIST',checklist:c,slot:t.slot});}
 };
 const count=(s:TaskStatus[])=>data?.tasks.filter(t=>s.includes(t.status)).length||0;
 return <Panel title={date===today()?'Today’s checks':`Checks for ${date}`} subtitle="Scheduled from your checklists and equipment. Reminders show here; no emails are sent yet." action={<input className="ks-date" type="date" aria-label="Date" value={date} max={today()} onChange={e=>e.target.value&&setDate(e.target.value)}/>}>
  {!data?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading checks…</p>}</div>:<>
   <div className="h-mini-stats ks-pad-x"><div><span>Overdue or missed</span><strong>{count(['OVERDUE','MISSED'])}</strong></div><div><span>Due now</span><strong>{count(['DUE'])}</strong></div><div><span>Done</span><strong>{count(['DONE','DONE_LATE'])}</strong></div><div><span>Open corrective actions</span><strong>{data.openActions}</strong></div></div>
   {!data.tasks.length?<Empty title="Nothing scheduled">{setup.permissions.includes('manage_kitchen_safety')?'Add equipment check times or a checklist schedule in Setup.':'Ask a manager to set up this branch’s checks.'} You can still record a check from “Record a check”.</Empty>
    :<div className="h-table-wrap"><table className="h-table ks-tasks"><thead><tr><th>Check</th><th>Due</th><th>Responsible</th><th>Status</th><th/></tr></thead><tbody>{data.tasks.map(t=><tr key={t.slot}>
     <td><strong>{t.title}</strong><small>{t.kind==='TEMPERATURE'?'Temperature':'Checklist'}</small></td><td className="ks-when">{t.window}</td><td className="ks-who">{roleName(t.responsibleRole)}</td>
     <td><Tag tone={tone[t.status]}>{taskStatusLabels[t.status]}</Tag>{t.exception&&<Tag tone="red">Follow-up</Tag>}</td>
     <td className="number">{t.recordId?<Button variant="quiet" onClick={()=>onOpen(t.recordId)}>View</Button>:canRecord&&['DUE','OVERDUE','UPCOMING'].includes(t.status)?<Button variant={t.status==='UPCOMING'?'secondary':''} onClick={()=>start(t)}>Record</Button>:null}</td>
    </tr>)}</tbody></table></div>}
   <details className="ks-rules ks-pad"><summary>How due, overdue and missed work</summary><ul>
    <li><b>Upcoming</b>: before the due-from time today.</li><li><b>Due now</b>: inside the due window.</li><li><b>Overdue</b>: after the due-by time today with no record yet. It can still be recorded and will show as done late.</li>
    <li><b>Missed</b>: the day has ended (UK time) with no record. A missed check stays missed; add a note to a corrective action if needed.</li><li><b>Done</b>: a record was saved for that check that day.</li></ul></details>
  </>}
 </Panel>;
}

function RecordTab({setup,onRecord}:{setup:KitchenSetupData;onRecord:(r:Recording)=>void}){
 const equipment=setup.equipment.filter(e=>e.active&&e.kind!=='PROBE'),checklists=setup.checklists.filter(c=>c.active);
 const canRecord=setup.permissions.includes('record_kitchen_checks');
 if(!canRecord)return <Empty title="View only">Your account can view records but not add them.</Empty>;
 return <div className="ks-grid">
  <Panel title="Temperatures" subtitle="Fridges, freezers and hot holding at this branch.">{equipment.length?<ul className="ks-list">{equipment.map(e=><li key={e.id}><div><strong>{e.name}</strong><small>{equipmentKinds[e.kind]}{e.location?` · ${e.location}`:''} · {limitLabel(e.draftMin,e.draftMax)}</small></div><Button onClick={()=>onRecord({kind:'TEMPERATURE',equipment:e})}>Record</Button></li>)}</ul>:<p className="ks-pad h-muted">No equipment yet. A manager can add it in Setup.</p>}</Panel>
  <Panel title="Checklists" subtitle="Opening, closing, cleaning and other checks.">{checklists.length?<ul className="ks-list">{checklists.map(c=><li key={c.id}><div><strong>{c.name}</strong><small>{checklistKinds[c.kind]} · {c.items.length} checks · version {c.version}</small></div><Button onClick={()=>onRecord({kind:'CHECKLIST',checklist:c})}>Start</Button></li>)}</ul>:<p className="ks-pad h-muted">No checklists yet. A manager can add them in Setup.</p>}</Panel>
 </div>;
}

function Actions({branchId,permissions,onOpen}:{branchId:string;permissions:string[];onOpen:(id:string)=>void}){
 const [status,setStatus]=useState<'OPEN'|'CLOSED'>('OPEN'),[actions,setActions]=useState<CorrectiveAction[]|null>(null),load=useAction();
 useEffect(()=>{setActions(null);void load.run(async()=>setActions((await ks({action:'ks-actions',branchId,status})).actions),'');},[branchId,status]);
 return <Panel title="Corrective actions" subtitle="Opened automatically when a check needs follow-up. Only a manager with review access can close one." action={<select aria-label="Status" value={status} onChange={e=>setStatus(e.target.value as 'OPEN'|'CLOSED')}><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select>}>
  <div className="ks-pad">{!actions?<>{load.feedback}{!load.error&&<p role="status">Loading…</p>}</>:!actions.length?<p className="h-muted">{status==='OPEN'?'No open corrective actions.':'No closed corrective actions yet.'}</p>
   :actions.map(a=><div key={a.id} className="ks-card"><ActionPanel action={a} canNote={permissions.includes('record_kitchen_checks')} canClose={permissions.includes('review_kitchen_records')} onChanged={()=>{}}/><Button variant="quiet" onClick={()=>onOpen(a.recordId)}>Open the original record</Button></div>)}</div>
 </Panel>;
}

function Records({branchId,onOpen}:{branchId:string;onOpen:(id:string)=>void}){
 const [date,setDate]=useState(today()),[type,setType]=useState(''),[data,setData]=useState<{records:KitchenRecord[];reviews:Record<string,Review>}|null>(null),load=useAction();
 useEffect(()=>{setData(null);void load.run(async()=>setData(await ks({action:'ks-records',branchId,date})),'');},[branchId,date]);
 const rows=data?.records.filter(r=>!type||r.type===type)||[];
 return <Panel title="Records" subtitle="Every saved record for one day. Records cannot be edited or deleted." action={<div className="h-actions"><select aria-label="Record type" value={type} onChange={e=>setType(e.target.value)}><option value="">All types</option>{Object.entries(recordTypes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><input className="ks-date" type="date" aria-label="Date" value={date} max={today()} onChange={e=>e.target.value&&setDate(e.target.value)}/></div>}>
  {!data?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading records…</p>}</div>:!rows.length?<p className="ks-pad h-muted">No records for this day.</p>
   :<div className="h-table-wrap"><table className="h-table h-click-table"><thead><tr><th>Time</th><th>Record</th><th>By</th><th>Status</th></tr></thead><tbody>{rows.map(r=><tr key={r.id} onClick={()=>onOpen(r.id)}>
    <td>{ukTime(r.observedAt)}</td><td><button type="button" className="h-text-button" onClick={e=>{e.stopPropagation();onOpen(r.id);}}>{recordTitle(r)}</button><small>{recordTypes[r.type]}</small></td><td>{r.recordedByName}</td>
    <td>{r.exception&&<Tag tone="red">Follow-up</Tag>}{r.correctsRecordId&&<Tag tone="amber">Correction</Tag>}{data.reviews[r.id]?<Tag tone="green">Reviewed</Tag>:<Tag>Not reviewed</Tag>}</td>
   </tr>)}</tbody></table></div>}
 </Panel>;
}
