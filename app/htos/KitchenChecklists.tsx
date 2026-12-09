import React,{useEffect,useState} from 'react';
import {Button,Empty,Field,Modal,Panel,Tag,today,useAction} from './ui';
import {ks,newItemId,type KitchenSetupData} from './kitchenApi';
import {checklistKinds,emptySchedule,type Checklist,type ChecklistKind,type FormGroup,type Frequency,type KitchenRecord} from '../../shared/kitchen-safety';
import {TaskListEditor,type SourceFile} from './KitchenRoutineEdit';
import {blankChecklist,scheduleText} from './KitchenSetup';
import type {Recording} from './KitchenPages';
import {DepartmentFilter,DeptTag,deptOf,useDepartments} from './KitchenDepartments';

/**
 * Checklists, the Leafe way (owner, 5 Dec 2026): Daily, Weekly and Monthly tabs, tap a checklist to tick it off,
 * ⚙ to edit its tasks, and "New checklist" asks for a name and how often, then the tasks.
 * Opening and closing checklists live in the routines, so they are not listed here.
 */
type Tab='DAILY'|'WEEKLY'|'MONTHLY'|'NONE';
const TAB_LABEL:Record<Tab,string>={DAILY:'Daily',WEEKLY:'Weekly',MONTHLY:'Monthly',NONE:'Not scheduled'};
const ICON:Record<string,string>={CLEANING:'🧽',OTHER:'📋',OPENING:'🌅',CLOSING:'🌙'};
/** Due-by defaults for a new checklist; a manager can change them in Branch settings. */
const defaultSchedule=(f:Exclude<Frequency,'NONE'>)=>({frequency:f,weekdays:f==='WEEKLY'?[1]:[],monthDay:f==='MONTHLY'?1:null,dueFrom:'',dueBy:'23:00',responsibleRole:''});

export function ChecklistsPage({branchId,setup,onRecord,onChanged}:{branchId:string;setup:KitchenSetupData;onRecord:(r:Recording)=>void;onChanged:()=>void}){
 const [tab,setTab]=useState<Tab>('DAILY'),[editing,setEditing]=useState<{value:Checklist;title:string;sourceFile?:SourceFile}|null>(null),[naming,setNaming]=useState(false),[uploading,setUploading]=useState(false);
 const [records,setRecords]=useState<KitchenRecord[]|null>(null),load=useAction();
 useEffect(()=>{if(setup.offline)return;void load.run(async()=>setRecords((await ks({action:'ks-records',branchId,date:today()})).records),'');},[branchId,setup.offline]);
 const canRecord=setup.permissions.includes('record_kitchen_checks'),canManage=setup.permissions.includes('manage_kitchen_safety');
 const depts=useDepartments();
 const lists=setup.checklists.filter(c=>c.active&&c.kind!=='OPENING'&&c.kind!=='CLOSING'&&(!depts.filter||deptOf(c.departmentId,depts.list)===depts.filter));
 const tabs=(['DAILY','WEEKLY','MONTHLY','NONE'] as Tab[]).filter(t=>t!=='NONE'||lists.some(c=>c.schedule.frequency==='NONE'));
 const shown=lists.filter(c=>c.schedule.frequency===tab);
 const doneToday=(c:Checklist)=>(records||[]).some(r=>r.checklist?.id===c.id);
 const saved=()=>{setEditing(null);onChanged();};
 return <div className="ks-page">
  <Panel title="Checklists" subtitle="Tap a checklist to tick it off today. Opening and closing checks are in the routines. Every form, H&T and your own, is listed once in HACCP forms.">
   <DepartmentFilter className="ks-pad-x"/>
   <div className="lf-tabs ks-pad-x rt-freq" role="tablist" aria-label="How often">{tabs.map(t=><button key={t} type="button" role="tab" aria-selected={tab===t} className={tab===t?'on':''} onClick={()=>setTab(t)}>{TAB_LABEL[t]} <small>{lists.filter(c=>c.schedule.frequency===t).length}</small></button>)}</div>
   {!shown.length?<Empty title={`No ${TAB_LABEL[tab].toLowerCase()} checklists yet`}>{canManage?'Press New checklist to add one, or tick the H&T workbook ones in Getting started.':'Ask a manager to add the checklists this branch uses.'}</Empty>
    :<div className="lf-tiles rt-tiles rt-lists ks-pad-x">{shown.map(c=><div key={c.id} className={`lf-tile big ${doneToday(c)?'done':''}`}>
     <button type="button" className="lf-tile-main" disabled={!canRecord} onClick={()=>onRecord({kind:'CHECKLIST',checklist:c})}>
      <span className="lf-icon" aria-hidden="true">{ICON[c.kind]||'📋'}</span>
      <span>{c.name} <DeptTag id={c.departmentId}/><small>{c.items.length} task{c.items.length===1?'':'s'} · {scheduleText(c.schedule)}{c.templateKey&&' · H&T form'}</small>{doneToday(c)&&<Tag tone="green">Done today</Tag>}</span>
     </button>
     {canManage&&<button type="button" className="rt-cog" aria-label={`Edit ${c.name}`} title={`Edit ${c.name}`} onClick={()=>setEditing({value:c,title:`Edit ${c.name}`})}>⚙</button>}
    </div>)}</div>}
   {canManage&&!setup.offline&&<div className="h-actions ks-pad rt-new"><Button onClick={()=>setNaming(true)}>+ New checklist</Button><Button variant="secondary" onClick={()=>setUploading(true)}>Upload a form</Button></div>}
  </Panel>
  {naming&&<NewChecklist branchId={branchId} initial={tab==='NONE'?'DAILY':tab} onClose={()=>setNaming(false)} onNext={(c,title)=>{setNaming(false);setEditing({value:c,title});}}/>}
  {uploading&&<UploadForm branchId={branchId} onClose={()=>setUploading(false)} onNext={(c,sourceFile)=>{setUploading(false);setEditing({value:c,title:`Check the tasks: ${c.name}`,sourceFile});}}/>}
  {editing&&<TaskListEditor value={editing.value} title={editing.title} sourceFile={editing.sourceFile} onClose={()=>setEditing(null)} onSaved={saved}/>}
 </div>;
}

/** The checklist type a new list gets when it is added from a HACCP forms section (stage 4). */
const groupKind=(g?:FormGroup):ChecklistKind=>g==='Cleaning schedules'?'CLEANING':'OTHER';
const inGroup=(g?:FormGroup)=>g?{formGroup:g}:{};

export function NewChecklist({branchId,initial,group,onClose,onNext}:{branchId:string;initial:Exclude<Tab,'NONE'>;group?:FormGroup;onClose:()=>void;onNext:(c:Checklist,title:string)=>void}){
 const [name,setName]=useState(''),[freq,setFreq]=useState<Exclude<Tab,'NONE'>>(initial);
 return <Modal title={group?`New form: ${group}`:'New checklist'} className="ks-form-page lf-form" onClose={onClose}><form onSubmit={e=>{e.preventDefault();
   onNext({...blankChecklist(branchId),...inGroup(group),name:name.trim(),kind:groupKind(group),schedule:defaultSchedule(freq),items:[]},`Add your ${TAB_LABEL[freq].toLowerCase()} checklist tasks`);}}>
  <p className="rt-big-icon" aria-hidden="true">📋</p>
  <Field label="Checklist name" hint={`${name.length}/50`}><input required autoFocus maxLength={50} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Toilet cleaning"/></Field>
  <Field label="How often"><select value={freq} onChange={e=>setFreq(e.target.value as Exclude<Tab,'NONE'>)}><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option></select></Field>
  <p className="h-muted">Weekly checklists are due on Mondays and monthly ones on the 1st, by 23:00. Change the day and time in Branch settings.</p>
  <div className="h-dialog-foot lf-foot"><Button className="rt-save" type="submit" disabled={!name.trim()}>Next</Button></div>
 </form></Modal>;
}

/** What the server's AI read returns: a draft only. Nothing is saved until the manager presses Save. */
interface FormDraft {name:string;kind:ChecklistKind;frequency:Frequency;items:{section:string;label:string;answer:Checklist['items'][number]['answer'];expected:'YES'|'NO'}[];notes:string}
const readFile=(file:File)=>new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]||'');r.onerror=()=>reject(new Error('The file could not be read on this device.'));r.readAsDataURL(file);});

/**
 * "Upload a form" (owner, 7 Dec 2026, option U2): upload an existing form, AI reads it into a draft checklist with
 * its own name (never labelled an H&T form), the manager checks the name, how often and every task, then saves.
 * "Type the tasks myself" skips AI and still keeps the original file.
 */
export function UploadForm({branchId,group,onClose,onNext}:{branchId:string;group?:FormGroup;onClose:()=>void;onNext:(c:Checklist,file:SourceFile)=>void}){
 const action=useAction();
 const [file,setFile]=useState<SourceFile|null>(null),[draft,setDraft]=useState<FormDraft|null>(null);
 const [name,setName]=useState(''),[freq,setFreq]=useState<Frequency>('DAILY'),[kind,setKind]=useState<ChecklistKind>(groupKind(group));
 const choose=(f?:File)=>void action.run(async()=>{
  setFile(null);setDraft(null);
  if(!f)return;
  if(!['application/pdf','image/jpeg','image/png'].includes(f.type))throw new Error('Choose a PDF, JPG or PNG.');
  if(f.size>700*1024)throw new Error('Choose a file up to 700 KB. Take the photo at a lower size, or scan one page at a time.');
  setFile({fileName:f.name,mime:f.type,base64:await readFile(f)});
  if(!name)setName(f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').slice(0,50));
 },'');
 const read=()=>void action.run(async()=>{
  if(!file)throw new Error('Choose the form first.');
  const d=(await ks({action:'ks-form-read',...file})).draft as FormDraft;
  setDraft(d);setName(d.name);setFreq(d.frequency);setKind(d.kind);
 },'Read. Check the name and how often, then check every task.');
 const next=(fromAi:boolean)=>{
  if(!file||!name.trim())return;
  const items=fromAi&&draft?draft.items.map(i=>({id:newItemId(),section:i.section,label:i.label,answer:i.answer,required:true,expected:i.expected,draftMin:null,draftMax:null,supplement:false})):[];
  const schedule=freq==='NONE'?emptySchedule():defaultSchedule(freq);
  onNext({...blankChecklist(branchId),...inGroup(group),name:name.trim(),kind,schedule,items},file);
 };
 return <Modal title={group?`Upload a form: ${group}`:'Upload a form'} className="ks-form-page lf-form" onClose={onClose}>
  <p className="h-muted">Upload a form you already use (PDF, JPG or PNG, up to 700 KB). AI reads its checks into a new HTOS checklist with your own name for it. You check everything before it is saved. Limits and HACCP approval are never set by AI.</p>
  <Field label="Your form"><input type="file" accept="application/pdf,image/jpeg,image/png" onChange={e=>choose(e.target.files?.[0])}/></Field>
  {file&&!draft&&<div className="h-actions"><Button onClick={read} busy={action.busy}>Read with AI</Button><Button variant="secondary" onClick={()=>next(false)} disabled={!name.trim()}>Type the tasks myself</Button></div>}
  {action.feedback}
  {draft&&<>
   <p className="h-notice">AI found {draft.items.length} check{draft.items.length===1?'':'s'}. It can misread a row, so compare each one with your form on the next step.{draft.notes&&<><br/><strong>Please check:</strong> {draft.notes}</>}</p>
   <Field label="Checklist name" hint={`${name.length}/50`}><input required maxLength={50} value={name} onChange={e=>setName(e.target.value)}/></Field>
   <Field label="How often"><select value={freq} onChange={e=>setFreq(e.target.value as Frequency)}><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option><option value="NONE">Not scheduled</option></select></Field>
   <Field label="Type"><select value={kind} onChange={e=>setKind(e.target.value as ChecklistKind)}>{(Object.keys(checklistKinds) as ChecklistKind[]).map(k=><option key={k} value={k}>{checklistKinds[k]}</option>)}</select></Field>
   <div className="h-dialog-foot lf-foot"><Button variant="secondary" onClick={()=>next(false)}>Type them myself</Button><Button className="rt-save" onClick={()=>next(true)} disabled={!name.trim()}>Next: check the tasks</Button></div>
  </>}
 </Modal>;
}
