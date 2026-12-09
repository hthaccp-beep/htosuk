// Kitchen Safety pages laid out like the KitchenOS validation site: Overview, HACCP forms library and Deliveries.
import React,{useEffect,useMemo,useState,useSyncExternalStore} from 'react';
import {ArrowRight,Search} from 'lucide-react';
import {useAppStore} from '../../store';
import {Button,Empty,Field,Modal,Panel,Tag,today,useAction} from './ui';
import {kitchenQueue,ks,type KitchenSetupData} from './kitchenApi';
import {AWAITING_HACCP,FORM_GROUPS,OTHER_FORMS,scorePercent,type FormGroup,type Checklist,type DayScore,type Equipment,type KitchenRecord,type Session} from '../../shared/kitchen-safety';
import {WORKBOOK_TEMPLATES,checklistForTemplate,templateFitsChecklist,templatesNotAdded,type WorkbookTemplate} from '../../shared/kitchen-templates';
import {DeliveryTemperatureForm,DeliveryTemperatures} from './DeliveryTemperatures';
import {ChecklistEditor,checklistFromTemplate} from './KitchenSetup';
import {NewChecklist,UploadForm} from './KitchenChecklists';
import {TaskListEditor,type SourceFile} from './KitchenRoutineEdit';
import type {ProcessMode} from './KitchenForms';
import type {Branch} from '../../types';

export type Recording = {kind:'TEMPERATURE';equipment:Equipment;slot?:string;correcting?:KitchenRecord;
 /** Leafe-style routine walk: the next readings to open after this one is saved. */
 then?:Recording[];progress?:string}|{kind:'CHECKLIST';checklist:Checklist;slot?:string;correcting?:KitchenRecord}|{kind:'PROCESS';mode:ProcessMode;correcting?:KitchenRecord;plan?:{slot:string;product?:string;session?:Session;choices?:string[]}};
type Go = (next:Record<string,string>)=>void;

/** One row in a KitchenOS-style list: title, detail, status and an "Open form" arrow. */
export function FormRow({title,detail,status,action,onOpen,disabled}:{title:string;detail?:React.ReactNode;status?:React.ReactNode;action?:string;onOpen?:()=>void;disabled?:boolean}){
 return <li className="ks-frow">
  <div className="ks-frow-text"><strong>{title}</strong>{detail&&<small>{detail}</small>}</div>
  <div className="ks-frow-side">{status}{onOpen&&<button type="button" className="ks-open" disabled={disabled} onClick={onOpen}>{action||'Open form'} <ArrowRight size={16} aria-hidden="true"/></button>}</div>
 </li>;
}
export function RowGroup({title,note,actions,children}:{title:string;note?:string;actions?:React.ReactNode;children:React.ReactNode}){
 return <section className="ks-group"><header><h3>{title}</h3>{note&&<span>{note}</span>}{actions&&<span className="ks-group-actions">{actions}</span>}</header><ul className="ks-rows">{children}</ul></section>;
}

// ---------- Overview ----------
interface DashboardRow {branchId:string;branchName:string;score:DayScore;overdue:string[];openActions:number;activeCooling:number}
export function KitchenOverview({branchId,go,canRecord}:{branchId:string;go:Go;canRecord:boolean}){
 const [rows,setRows]=useState<DashboardRow[]|null>(null),load=useAction();
 const queue=useSyncExternalStore(kitchenQueue.subscribe,kitchenQueue.get,kitchenQueue.get);
 useEffect(()=>{void load.run(async()=>setRows((await ks({action:'ks-dashboard',date:today()})).branches),'');},[]);
 const sum=(f:(r:DashboardRow)=>number)=>(rows||[]).reduce((a,r)=>a+f(r),0);
 const attention=(rows||[]).flatMap(r=>[...r.overdue.map(o=>({branch:r,text:`${o} is overdue`,tab:'today'})),...(r.openActions?[{branch:r,text:`${r.openActions} open corrective action${r.openActions===1?'':'s'}`,tab:'actions'}]:[])]);
 const open=(b:string,tab:string)=>go({branch:b,tab});
 const date=new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Europe/London'});
 return <div className="ks-page">
  <p className="ks-date-line">{date}</p>
  {!rows&&load.error&&typeof navigator!=='undefined'&&!navigator.onLine?<Empty title="You are offline" action={<Button onClick={()=>go({tab:'today'})}>Open the opening &amp; closing routines</Button>}>The overview needs a connection. Opening &amp; closing routines, Checklists, HACCP forms and Temperatures &amp; pH still work and upload when you reconnect.</Empty>
  :!rows?<>{load.feedback}{!load.error&&<p role="status">Loading your kitchens…</p>}</>:<>
  <section className="h-metrics ks-metrics">
   {[{label:'Checks done today',value:sum(r=>r.score.onTime+r.score.late),note:`of ${sum(r=>r.score.scheduled)} scheduled`},
     {label:'Open actions',value:sum(r=>r.openActions),note:'Across your branches'},
     {label:'Branches',value:rows.length,note:'In your access'},
     {label:'Waiting to upload',value:queue.length,note:'Saved on this device'}].map(m=><div className="h-metric" key={m.label}><div><span>{m.label}</span></div><strong>{m.value}</strong><small>{m.note}</small></div>)}
  </section>
  <div className="ks-two">
   <Panel title="Start a HACCP record" subtitle={branchId?'For the branch chosen above.':'Choose a branch above first.'}>
    <ul className="ks-rows ks-pad-x">
     <FormRow title="Opening &amp; closing routines" detail="Opening, fridge readings, cleaning and closing" onOpen={()=>go({tab:'today'})} disabled={!canRecord}/>
     <FormRow title="HACCP forms" detail="Every H&T workbook form in one place" onOpen={()=>go({tab:'forms'})} disabled={!canRecord}/>
     <FormRow title="Live cooling" detail="Start a batch and add readings" onOpen={()=>go({tab:'cooling'})} disabled={!canRecord}/>
    </ul>
   </Panel>
   <Panel title="Needs your attention" subtitle="Overdue checks and open corrective actions today.">
    {!attention.length?<p className="ks-pad h-muted">Nothing overdue and no open corrective actions.</p>
     :<ul className="ks-rows ks-pad-x">{attention.slice(0,8).map((a,i)=><FormRow key={i} title={a.text} detail={a.branch.branchName} action="View" onOpen={()=>open(a.branch.branchId,a.tab)}/>)}</ul>}
   </Panel>
  </div>
  <Panel title="Across your branches" subtitle="Checks saved on time today. This measures record keeping only, not food safety.">
   {!rows.length?<p className="ks-pad h-muted">No branches in your access.</p>:<div className="ks-tiles">{rows.map(r=>{const p=scorePercent([r.score]);return <button type="button" key={r.branchId} className={`ks-tile ${r.branchId===branchId?'is-current':''}`} onClick={()=>open(r.branchId,'today')}>
    <strong>{r.branchName}</strong>
    <span className="ks-tile-score">{p==null?'No checks due':`${p}%`}</span>
    <small>{r.score.onTime+r.score.late} of {r.score.scheduled} checks done</small>
    <span className="ks-tile-tags">{r.overdue.length>0&&<Tag tone="red">{r.overdue.length} overdue</Tag>}{r.openActions>0&&<Tag tone="amber">{r.openActions} to follow up</Tag>}{r.activeCooling>0&&<Tag>{r.activeCooling} cooling</Tag>}{!r.overdue.length&&!r.openActions&&<Tag tone="green">Up to date</Tag>}</span>
   </button>;})}</div>}
  </Panel>
  </>}
 </div>;
}

// ---------- HACCP forms library ----------
type Freq='Daily'|'Weekly'|'Monthly'|'Other';
const order=(g:string)=>{const i=(FORM_GROUPS as readonly string[]).indexOf(g);return i<0?99:i;};
const FREQ_TABS:('All'|Freq)[]=['All','Daily','Weekly','Monthly','Other'];
const freqOfChecklist=(c:Checklist):Freq=>c.schedule.frequency==='DAILY'?'Daily':c.schedule.frequency==='WEEKLY'?'Weekly':c.schedule.frequency==='MONTHLY'?'Monthly':c.kind==='OPENING'||c.kind==='CLOSING'?'Daily':'Other';
const freqOfTemplate=(t:WorkbookTemplate):Freq=>/daily|every (opening|closing)/i.test(t.frequency)?'Daily':/weekly/i.test(t.frequency)?'Weekly':/monthly/i.test(t.frequency)?'Monthly':'Other';
type LibraryRow = {key:string;title:string;detail:string;group:string;count:number;freq:Freq;open?:()=>void;action?:string;disabled?:boolean;status?:React.ReactNode;notAdded?:boolean};
export function FormsLibrary({branchId,branches,setup,onRecord,go,onChanged}:{branchId:string;branches:Branch[];setup:KitchenSetupData;onRecord:(r:Recording)=>void;go:Go;onChanged:()=>void}){
 const [records,setRecords]=useState<KitchenRecord[]|null>(null),[find,setFind]=useState(''),[freq,setFreq]=useState<'All'|Freq>('All'),[editing,setEditing]=useState<Checklist|null>(null),[pickHot,setPickHot]=useState(false),[linking,setLinking]=useState<{template?:WorkbookTemplate;checklist?:Checklist}|null>(null),load=useAction();
 // Stage 4: "+ New" and "Upload a form" in each section; the new checklist is listed in that section.
 const [adding,setAdding]=useState<{group?:FormGroup;upload:boolean}|null>(null),[drafting,setDrafting]=useState<{value:Checklist;title:string;sourceFile?:SourceFile}|null>(null);
 const user=useAppStore(s=>s.currentUser);
 useEffect(()=>{if(setup.offline){setRecords([]);return;}void load.run(async()=>setRecords((await ks({action:'ks-records',branchId,date:today()})).records),'');},[branchId,setup.offline]);
 const canRecord=setup.permissions.includes('record_kitchen_checks'),canManage=setup.permissions.includes('manage_kitchen_safety');
 const global=user?.role==='CREATOR'||user?.role==='GM'||user?.allBranches===true;
 const recs=records||[];
 const countProcess=(...kinds:string[])=>recs.filter(r=>r.type==='PROCESS'&&kinds.includes(r.process?.kind||'')).length;
 const fridges=setup.equipment.filter(e=>e.active&&e.kind!=='PROBE'),probes=setup.equipment.filter(e=>e.active&&e.kind==='PROBE');
 const checklistFor=(t:WorkbookTemplate)=>checklistForTemplate(t,setup.checklists);
 const notAdded=templatesNotAdded(setup.checklists);
 // The branch's own checklists that do not stand in for an H&T form: each can be linked to one, so it shows once.
 const ownUnlinked=setup.checklists.filter(c=>c.active&&!WORKBOOK_TEMPLATES.some(t=>checklistForTemplate(t,setup.checklists)?.id===c.id));
 const canLink=canManage&&!setup.offline;
 const workbookRow=(t:WorkbookTemplate,group:string):LibraryRow=>{
  const c=checklistFor(t);
  if(c)return {key:t.key,freq:freqOfChecklist(c),title:t.name,detail:`${c.name.trim().toLowerCase()===t.name.toLowerCase()?'':`Your checklist: ${c.name} · `}${t.frequency} · ${c.items.length} check${c.items.length===1?'':'s'} · workbook ${t.source}`,group,count:recs.filter(r=>r.checklist?.id===c.id).length,open:()=>onRecord({kind:'CHECKLIST',checklist:c}),disabled:!canRecord};
  return {key:t.key,freq:freqOfTemplate(t),title:t.name,detail:`${t.frequency} · workbook ${t.source}`,group,count:0,
   notAdded:true,status:<Tag tone="amber">Not added for this branch</Tag>,
   ...(canLink?{open:()=>ownUnlinked.some(c=>templateFitsChecklist(t,c))?setLinking({template:t}):setEditing(checklistFromTemplate(t,branchId)),action:'Add'}:{})};
 };
 const tpl=(key:string)=>WORKBOOK_TEMPLATES.find(t=>t.key===key)!;
 const rows:LibraryRow[]=[
  {key:'hot',freq:'Daily',title:'Food temperature',detail:'Cooking, reheating, hot or cold holding, spot checks · each check',group:'Temperature and receiving',count:countProcess('COOKING','REHEATING','HOT_HOLDING'),open:()=>setPickHot(true),disabled:!canRecord},
  {key:'receipt',freq:'Daily',title:'Delivery receipt: chilled, frozen and fish',detail:'Each relevant delivery · temperature, batch, use-by, packaging and decision',group:'Temperature and receiving',count:recs.filter(r=>r.type==='DELIVERY_TEMPERATURE').length,open:()=>go({tab:'deliveries'}),action:'Open deliveries',disabled:setup.offline},
  {key:'fridge',freq:'Daily',title:'Refrigeration, chill, cold display and bar fridges',detail:fridges.length?`AM and PM · ${fridges.length} unit${fridges.length===1?'':'s'} at this branch`:'No fridges added for this branch yet',group:'Temperature and receiving',count:recs.filter(r=>r.type==='TEMPERATURE').length,open:()=>go({tab:'record'}),action:'Open temperatures'},
  {key:'probe',freq:'Monthly',title:'Probe calibration',detail:probes.length?'Monthly · iced and boiling water':'Add a probe in Branch settings first',group:'People and equipment',count:countProcess('PROBE_CALIBRATION'),open:()=>onRecord({kind:'PROCESS',mode:{kind:'PROBE_CALIBRATION'}}),disabled:!canRecord||!probes.length},
  {key:'ph-meter',freq:'Monthly',title:'pH meter calibration',detail:'Monthly · two-point check in pH 7.01 and 4.01 buffers',group:'People and equipment',count:countProcess('PH_CALIBRATION'),open:()=>onRecord({kind:'PROCESS',mode:{kind:'PH_CALIBRATION'}}),disabled:!canRecord},
  workbookRow(tpl('opening'),'Daily checks and audit'),workbookRow(tpl('closing'),'Daily checks and audit'),workbookRow(tpl('self-audit'),'Daily checks and audit'),
  {key:'rice',freq:'Daily',title:'Sushi rice pH and temperature',detail:'AM and PM, or each batch',group:'Production and rice',count:countProcess('RICE_PH'),open:()=>onRecord({kind:'PROCESS',mode:{kind:'RICE_PH'}}),disabled:!canRecord},
  {key:'parasite',freq:'Daily',title:'Raw fish parasite freezing',detail:'Each batch of fish served raw · frozen here, or supplier evidence',group:'Production and rice',count:countProcess('PARASITE_FREEZE'),open:()=>onRecord({kind:'PROCESS',mode:{kind:'PARASITE_FREEZE'}}),disabled:!canRecord},
  {key:'cooling',freq:'Daily',title:'Food cooling record',detail:'Each cooling batch · start, readings and final temperature',group:'Production and rice',count:countProcess('COOLING'),open:()=>go({tab:'cooling'}),action:'Open live cooling',disabled:setup.offline},
  ...WORKBOOK_TEMPLATES.filter(t=>t.kind==='CLEANING').map(t=>workbookRow(t,'Cleaning schedules')),
  ...ownUnlinked.map(c=>({key:c.id,freq:freqOfChecklist(c),title:c.name,detail:`${c.items.length} check${c.items.length===1?'':'s'} · ${c.sourceDocId?'uploaded form':'added by your managers'}`,group:c.formGroup&&(FORM_GROUPS as readonly string[]).includes(c.formGroup)?c.formGroup:OTHER_FORMS,count:recs.filter(r=>r.checklist?.id===c.id).length,open:()=>onRecord({kind:'CHECKLIST',checklist:c}),disabled:!canRecord,
   status:canLink&&notAdded.some(t=>templateFitsChecklist(t,c))?<button type="button" className="ks-link-btn" onClick={()=>setLinking({checklist:c})}>Replaces an H&amp;T form?</button>:undefined})),
 ];
 const q=find.trim().toLowerCase();
 const shown=rows.filter(r=>(freq==='All'||r.freq===freq)&&(!q||(r.title+' '+r.detail+' '+r.group).toLowerCase().includes(q)));
 const groups=[...new Set(shown.map(r=>r.group))].sort((a,b)=>order(a)-order(b));
 const canAdd=canManage&&!setup.offline;
 const sectionActions=(g:string)=>canAdd?<><Button variant="quiet" onClick={()=>setAdding({group:FORM_GROUPS.find(x=>x===g),upload:false})}>+ New</Button><Button variant="quiet" onClick={()=>setAdding({group:FORM_GROUPS.find(x=>x===g),upload:true})}>Upload a form</Button></>:undefined;
 return <div className="ks-page">
  <Panel title="Your HACCP form library" subtitle={`Forms follow the H&T HACCP workbook (HACCP Form2016.xlsx) and stay “${AWAITING_HACCP}”. Counts show what was saved at this branch today.`} action={<label className="ks-find"><Search size={16} aria-hidden="true"/><input type="search" aria-label="Find a form" placeholder="Find a form" value={find} onChange={e=>setFind(e.target.value)}/></label>}>
   <div className="lf-tabs ks-pad-x" role="tablist" aria-label="How often">{FREQ_TABS.map(f=><button key={f} type="button" role="tab" aria-selected={freq===f} className={freq===f?'on':''} onClick={()=>setFreq(f)}>{f} <small>{f==='All'?rows.length:rows.filter(r=>r.freq===f).length}</small></button>)}</div>
   {!records&&!setup.offline&&<div className="ks-pad">{load.feedback}</div>}
   {!shown.length?<p className="ks-pad h-muted">{q?`No form matches “${find}”.`:`No ${freq.toLowerCase()} forms.`}</p>:groups.map(g=><RowGroup key={g} title={g} actions={sectionActions(g)}>{shown.filter(r=>r.group===g).map(r=>
    <FormRow key={r.key} title={r.title} detail={r.detail} action={r.action} onOpen={r.open} disabled={r.disabled}
     status={<>{r.status}{records&&!r.notAdded&&<span className="ks-count">{r.count} today</span>}</>}/>)}</RowGroup>)}
   {!canManage&&<p className="ks-pad h-muted">A form marked “Not added for this branch” needs a manager to check its wording and add it.</p>}
   {canManage&&<p className="ks-pad h-muted">If one of your own checklists does the job of an H&amp;T form, link them so the form shows once, under its H&amp;T name, with your tasks.</p>}
  </Panel>
  {pickHot&&<Modal title="Hot food temperature" onClose={()=>setPickHot(false)}>
   <p className="h-muted">Which check are you recording?</p>
   <ul className="ks-rows">{([['COOKING','Cooking','Core temperature at the end of cooking'],['REHEATING','Reheating','Core temperature after reheating'],['HOT_HOLDING','Hot holding','Food kept hot for service'],['COLD_HOLDING','Cold holding','Food kept cold for service'],['SPOT_CHECK','Spot check','Any food, any time']] as const).map(([kind,name,hint])=>
    <FormRow key={kind} title={name} detail={hint} action="Record" onOpen={()=>{setPickHot(false);onRecord({kind:'PROCESS',mode:{kind}});}}/>)}</ul>
  </Modal>}
  {linking&&<LinkToForm template={linking.template} checklist={linking.checklist} own={ownUnlinked} forms={notAdded}
   onStartFresh={t=>{setLinking(null);setEditing(checklistFromTemplate(t,branchId));}} onClose={()=>setLinking(null)} onSaved={()=>{setLinking(null);onChanged();}}/>}
  {adding&&!adding.upload&&<NewChecklist branchId={branchId} initial="DAILY" group={adding.group} onClose={()=>setAdding(null)} onNext={(value,title)=>{setAdding(null);setDrafting({value,title});}}/>}
  {adding?.upload&&<UploadForm branchId={branchId} group={adding.group} onClose={()=>setAdding(null)} onNext={(value,sourceFile)=>{setAdding(null);setDrafting({value,title:`Check the tasks: ${value.name}`,sourceFile});}}/>}
  {drafting&&<TaskListEditor value={drafting.value} title={drafting.title} sourceFile={drafting.sourceFile} onClose={()=>setDrafting(null)} onSaved={()=>{setDrafting(null);onChanged();}}/>}
  {editing&&<ChecklistEditor value={editing} branches={branches} global={global} onClose={()=>setEditing(null)} onSaved={()=>{setEditing(null);onChanged();}}/>}
 </div>;
}

/**
 * Link one of the branch's own checklists to the H&T form it replaces (owner, 7 Dec 2026, option A).
 * Opened from an H&T form that is not added (pick which own checklist), or from an own checklist (pick which form).
 * Saving is a normal checklist save: a new version with a change note, tasks and branches unchanged.
 */
function LinkToForm({template,checklist,own,forms,onStartFresh,onClose,onSaved}:{template?:WorkbookTemplate;checklist?:Checklist;own:Checklist[];forms:WorkbookTemplate[];onStartFresh:(t:WorkbookTemplate)=>void;onClose:()=>void;onSaved:()=>void}){
 const action=useAction();
 const choices=template?own.filter(x=>templateFitsChecklist(template,x)):own;
 const formChoices=checklist?forms.filter(x=>templateFitsChecklist(x,checklist)):forms;
 const [formKey,setFormKey]=useState(template?.key||''),[checklistId,setChecklistId]=useState(checklist?.id||'');
 const t=WORKBOOK_TEMPLATES.find(x=>x.key===formKey),c=choices.find(x=>x.id===checklistId);
 const link=()=>void action.run(async()=>{
  if(!t||!c)throw new Error(template?'Choose which of your checklists replaces this form.':'Choose the H&T form this checklist replaces.');
  await ks({action:'ks-checklist-save',expectedVersion:c.version,checklist:{...c,templateKey:t.key,changeNote:`Linked to H&T form: ${t.name}`}});
  onSaved();
 },'Linked. The form now shows once.');
 return <Modal title={template?`Add “${template.name}”`:`Link “${checklist?.name}” to an H&T form`} onClose={onClose}>
  {template?<>
   <p className="h-muted">Start from the H&amp;T wording, or use a checklist this branch already has. Linking keeps your tasks and history and shows it under this H&amp;T form, so it is not listed twice.</p>
   <div className="h-actions" style={{marginBottom:12}}><Button variant="secondary" onClick={()=>onStartFresh(template)}>Start from the H&amp;T form</Button></div>
   {choices.length>0&&<Field label="Or use one of your checklists"><select value={checklistId} onChange={e=>setChecklistId(e.target.value)}><option value="">Choose a checklist</option>{choices.map(x=><option key={x.id} value={x.id}>{x.name} ({x.items.length} checks)</option>)}</select></Field>}
  </>:<>
   <p className="h-muted">Pick the H&amp;T form this checklist does the job of. It will show under that form in HACCP forms, with your tasks. You can unlink it later from the checklist's settings.</p>
   <Field label="H&amp;T form"><select value={formKey} onChange={e=>setFormKey(e.target.value)}><option value="">Choose a form</option>{formChoices.map(x=><option key={x.key} value={x.key}>{x.name} ({x.frequency})</option>)}</select></Field>
  </>}
  {action.feedback}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={link} busy={action.busy} disabled={!t||!c}>Link</Button></div>
 </Modal>;
}

// ---------- Deliveries ----------
export function KitchenDeliveries({branchId}:{branchId:string}){
 const orders=useAppStore(s=>s.orders),allSuppliers=useAppStore(s=>s.suppliers);
 const [openId,setOpenId]=useState(''),[supplierId,setSupplierId]=useState(''),[unplanned,setUnplanned]=useState(false);
 const list=useMemo(()=>{
  const from=new Date(Date.now()-7*86400000).toISOString().slice(0,10),to=new Date(Date.now()+86400000).toISOString().slice(0,10);
  return orders.filter(o=>o.branchId===branchId&&o.status==='PLACED'&&!o.archived&&(o.deliveryDate||o.createdAt.slice(0,10))>=from&&(o.deliveryDate||o.createdAt.slice(0,10))<=to)
   .sort((a,b)=>(b.deliveryDate||b.createdAt).localeCompare(a.deliveryDate||a.createdAt));
 },[orders,branchId]);
 const day=(d:string)=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'});
 const todayIso=today();
 // Leafe-style (owner, 5 Dec 2026): every supplier is a tile. Pick one, then check an HTOS order or record a delivery that was not ordered in HTOS.
 const suppliers=allSuppliers.filter(x=>x.active||list.some(o=>o.supplierId===x.id)).map(x=>{const own=list.filter(o=>o.supplierId===x.id);return {id:x.id,name:x.name,orders:own,dueToday:own.some(o=>(o.deliveryDate||o.createdAt.slice(0,10))===todayIso)};})
  .sort((a,b)=>Number(b.dueToday)-Number(a.dueToday)||Number(b.orders.length>0)-Number(a.orders.length>0)||a.name.localeCompare(b.name));
 const picked=suppliers.find(x=>x.id===supplierId);
 const opened=list.find(o=>o.id===openId);
 return <div className="ks-page">
  <Panel title={picked?picked.name:'Deliveries'} subtitle={picked?'Pick the delivery you are checking.':'Pick the supplier, then probe chilled, frozen and fish items and note the batch, use-by, packaging and your decision.'}
   action={picked&&<Button variant="secondary" onClick={()=>setSupplierId('')}>All suppliers</Button>}>
   {!suppliers.length?<Empty title="No suppliers yet">Suppliers are added in HTOS Orders settings.</Empty>
    :picked?<ul className="ks-rows ks-pad-x">{picked.orders.map(o=><FormRow key={o.id} title={o.deliveryDate?'Delivery '+day(o.deliveryDate):'Ordered '+day(o.createdAt.slice(0,10))} detail={`Ordered in HTOS · ${o.items.length+(o.manualItems?.length||0)} lines`} action="Delivery checks" onOpen={()=>setOpenId(o.id)}/>)}
      <FormRow title="Delivery not ordered in HTOS" detail="Phoned in, bought in or a standing order. Type each item as you check it." action="Record delivery" onOpen={()=>setUnplanned(true)}/></ul>
    :<div className="lf-tiles lf-pad">{suppliers.map(x=><div key={x.id} className="lf-tile"><button type="button" className="lf-tile-main" onClick={()=>setSupplierId(x.id)}><span className="lf-icon" aria-hidden="true">🚚</span><span>{x.name}<small>{x.dueToday?'Due today · ':''}{x.orders.length?`${x.orders.length} HTOS ${x.orders.length===1?'order':'orders'} this week`:'No HTOS order this week'}</small></span></button></div>)}</div>}
  </Panel>
  {opened&&<Modal title={`Delivery checks: ${opened.supplierNameSnapshot}`} wide className="ks-form-page" onClose={()=>setOpenId('')}><DeliveryTemperatures orderId={opened.id}/></Modal>}
  {unplanned&&picked&&<Modal title={`Delivery from ${picked.name}`} wide className="ks-form-page" onClose={()=>setUnplanned(false)}><p className="h-muted">Not ordered in HTOS. Add each chilled, frozen or fish item, probe it and save.</p><DeliveryTemperatureForm supplierId={picked.id} branchId={branchId}/></Modal>}
 </div>;
}
