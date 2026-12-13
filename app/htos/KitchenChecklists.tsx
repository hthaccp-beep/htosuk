import React,{useEffect,useState} from 'react';
import {tr} from './i18n';
import {Button,Empty,Field,Modal,Panel,StillToDo,Tag,today,useAction} from './ui';
import {ks,newItemId,type KitchenSetupData} from './kitchenApi';
import {checklistKinds,emptySchedule,type Checklist,type ChecklistKind,type FormGroup,type Frequency,type KitchenRecord} from '../../shared/kitchen-safety';
import type {SourceFile} from './KitchenRoutineEdit';
import {blankChecklist,scheduleText} from './KitchenSetup';
import type {Recording} from './KitchenPages';
import {DepartmentFilter,DeptTag,deptOf,useDepartments} from './KitchenDepartments';

type Tab='DAILY'|'WEEKLY'|'MONTHLY'|'NONE';
/** Due-by defaults for a new checklist; a manager can change them in the checklist editor. */
const defaultSchedule=(f:Exclude<Frequency,'NONE'>)=>({frequency:f,weekdays:f==='WEEKLY'?[1]:[],monthDay:f==='MONTHLY'?1:null,dueFrom:'',dueBy:'23:00',responsibleRole:''});

/** The checklist type a new list gets when it is added from a HACCP forms section (stage 4). */
const groupKind=(g?:FormGroup):ChecklistKind=>g==='Cleaning schedules'?'CLEANING':'OTHER';
const inGroup=(g?:FormGroup)=>g?{formGroup:g}:{};

/** What the server's AI read returns: a draft only. Nothing is saved until the manager presses Save. */
interface FormDraft {name:string;kind:ChecklistKind;frequency:Frequency;items:{section:string;label:string;answer:Checklist['items'][number]['answer'];expected:'YES'|'NO'}[];notes:string}
const readFile=(file:File)=>new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]||'');r.onerror=()=>reject(new Error(tr('The file could not be read on this device.')));r.readAsDataURL(file);});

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
  if(!['application/pdf','image/jpeg','image/png'].includes(f.type))throw new Error(tr('Choose a PDF, JPG or PNG.'));
  if(f.size>700*1024)throw new Error(tr('Choose a file up to 700 KB. Take the photo at a lower size, or scan one page at a time.'));
  setFile({fileName:f.name,mime:f.type,base64:await readFile(f)});
  if(!name)setName(f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').slice(0,50));
 },'');
 const read=()=>void action.run(async()=>{
  if(!file)throw new Error(tr('Choose the form first.'));
  const d=(await ks({action:'ks-form-read',...file})).draft as FormDraft;
  setDraft(d);setName(d.name);setFreq(d.frequency);setKind(d.kind);
 },'Read. Check the name and how often, then check every task.');
 const next=(fromAi:boolean)=>{
  if(!file||!name.trim())return;
  const items=fromAi&&draft?draft.items.map(i=>({id:newItemId(),section:i.section,label:i.label,answer:i.answer,required:true,expected:i.expected,draftMin:null,draftMax:null,supplement:false})):[];
  const schedule=freq==='NONE'?emptySchedule():defaultSchedule(freq);
  onNext({...blankChecklist(branchId),...inGroup(group),name:name.trim(),kind,schedule,items},file);
 };
 return <Modal title={group?`Upload a form: ${group}`:tr('Upload a form')} className="ks-form-page lf-form" onClose={onClose}>
  <p className="h-muted">{tr('Upload a form you already use (PDF, JPG or PNG, up to 700 KB). AI reads its checks into a new HTOS checklist with your own name for it. You check everything before it is saved. Limits and HACCP approval are never set by AI.')}</p>
  <Field label={tr('Your form')}><input type="file" accept="application/pdf,image/jpeg,image/png" onChange={e=>choose(e.target.files?.[0])}/></Field>
  {file&&!draft&&<div className="h-actions"><Button onClick={read} busy={action.busy}>{tr('Read with AI')}</Button><Button variant="secondary" onClick={()=>next(false)} disabled={!name.trim()}>{tr('Type the tasks myself')}</Button></div>}
  {file&&!draft&&!name.trim()&&<StillToDo items={['type a name for the checklist to type the tasks yourself']}/>}
  {action.feedback}
  {draft&&<>
   <p className="h-notice">{draft.items.length===1?tr('AI found 1 check.'):tr('AI found {n} checks.',{n:draft.items.length})} {tr('It can misread a row, so compare each one with your form on the next step.')}{draft.notes&&<><br/><strong>{tr('Please check:')}</strong> {draft.notes}</>}</p>
   <Field label={tr('Checklist name')} hint={`${name.length}/50`}><input required maxLength={50} value={name} onChange={e=>setName(e.target.value)}/></Field>
   <Field label={tr('How often')}><select value={freq} onChange={e=>setFreq(e.target.value as Frequency)}><option value="DAILY">{tr('Daily')}</option><option value="WEEKLY">{tr('Weekly')}</option><option value="MONTHLY">{tr('Monthly')}</option><option value="NONE">{tr('Not scheduled')}</option></select></Field>
   <Field label={tr('Type')}><select value={kind} onChange={e=>setKind(e.target.value as ChecklistKind)}>{(Object.keys(checklistKinds) as ChecklistKind[]).map(k=><option key={k} value={k}>{checklistKinds[k]}</option>)}</select></Field>
   <div className="h-dialog-foot lf-foot"><Button variant="secondary" onClick={()=>next(false)}>{tr('Type them myself')}</Button><Button className="rt-save" onClick={()=>next(true)} disabled={!name.trim()}>{tr('Next: check the tasks')}</Button></div>
   <StillToDo items={[!name.trim()&&'type a checklist name']}/>
  </>}
 </Modal>;
}
