import React,{useState} from 'react';
import {Button,Field,Modal,useAction} from './ui';
import {ks,newItemId,newRequestId} from './kitchenApi';
import {equipmentKinds,limitLabel,type Checklist,type ChecklistItem,type Equipment} from '../../shared/kitchen-safety';
import {WORKBOOK_TEMPLATES,templateFitsChecklist} from '../../shared/kitchen-templates';
import {EquipmentEditor,blankEquipment,checklistFromTemplate} from './KitchenSetup';
import {ChecklistBranches,CopyChecklist} from './KitchenBranches';
import {DepartmentPicker,deptOf,newItemDept,useDepartments} from './KitchenDepartments';

/**
 * Opening and closing routines, set up from inside the routine (owner, 5 Dec 2026, following Leafe's flow):
 * the fridge tile's settings button manages the fridges walked past, and the checklist tile's settings button
 * edits the task list: numbered tasks, edit, delete, add another, reorder, save.
 */
export type RoutineId='opening'|'closing';
const DEFAULT_TIMES:Record<RoutineId,{dueFrom:string;dueBy:string}>={opening:{dueFrom:'07:00',dueBy:'11:00'},closing:{dueFrom:'21:00',dueBy:'23:59'}};

/** A new opening or closing checklist, started from the H&T workbook and due every day. Saved only when the manager presses Save. */
export function newRoutineChecklist(id:RoutineId,branchId:string):Checklist{
 const t=WORKBOOK_TEMPLATES.find(x=>x.key===id);
 const base=t?checklistFromTemplate(t,branchId):{...checklistFromTemplate({key:id,name:'',kind:id==='opening'?'OPENING':'CLOSING',source:'',frequency:'',note:'',items:[]},branchId)};
 return {...base,name:id==='opening'?'Opening checklist':'Closing checklist',kind:id==='opening'?'OPENING':'CLOSING',
  schedule:{frequency:'DAILY',weekdays:[],monthDay:null,...DEFAULT_TIMES[id],responsibleRole:''}};
}

const blankTask=(section:string):ChecklistItem=>({id:newItemId(),section,label:'',answer:'YES_NO',required:true,expected:'YES',draftMin:null,draftMax:null,supplement:false});

/** An uploaded original form, kept in Documents › Original forms when the checklist made from it is saved. */
export type SourceFile={fileName:string;mime:string;base64:string};
export const ORIGINAL_FORMS_FOLDER='Original forms';

export function TaskListEditor({value,title,onClose,onSaved,sourceFile}:{value:Checklist;title:string;onClose:()=>void;onSaved:()=>void;sourceFile?:SourceFile}){
 const action=useAction();
 const [items,setItems]=useState<ChecklistItem[]>(()=>value.items.length?value.items:[blankTask('')]);
 const [branchIds,setBranchIds]=useState<string[]>(value.branchIds),[copying,setCopying]=useState(false);
 // Which H&T form this checklist does the job of, so HACCP forms lists it once (owner, 7 Dec 2026, option A).
 const [templateKey,setTemplateKey]=useState(value.templateKey||'');
 // Bar, Kitchen or Sushi (owner, 9 Dec 2026). A new list starts in the department being viewed.
 const depts=useDepartments(),[departmentId,setDepartmentId]=useState(()=>value.departmentId||(value.version?deptOf('',depts.list):newItemDept(depts)));
 const forms=WORKBOOK_TEMPLATES.filter(t=>templateFitsChecklist(t,value));
 // Kept across a failed save so a retry does not store the original file twice.
 const [sourceDocId,setSourceDocId]=useState(value.sourceDocId||'');
 const [editing,setEditing]=useState<string>(''),[dragging,setDragging]=useState<number|null>(null);
 // A new checklist opens with its first task ready to type.
 const firstBlank=!value.items.length&&items.length===1&&!items[0].label?items[0].id:'';
 const isEditing=(id:string)=>editing===id||firstBlank===id&&editing==='';
 const setLabel=(id:string,label:string)=>setItems(list=>list.map(i=>i.id===id?{...i,label}:i));
 const remove=(id:string)=>{setItems(list=>list.filter(i=>i.id!==id));setEditing('');};
 const move=(from:number,to:number)=>setItems(list=>{if(to<0||to>=list.length||from===to)return list;const next=[...list];const [x]=next.splice(from,1);next.splice(to,0,x);return next;});
 const addAnother=()=>{const t=blankTask(items.at(-1)?.section||'');setItems(list=>[...list,t]);setEditing(t.id);};
 const save=()=>void action.run(async()=>{
  const kept=items.map(i=>({...i,label:i.label.trim()})).filter(i=>i.label);
  if(!kept.length)throw new Error('Add at least one task.');
  let docId=sourceDocId;
  if(sourceFile&&!docId){
   const requestId=newRequestId();
   await ks({action:'ks-doc-upload',requestId,title:`Original form: ${value.name}`.slice(0,120),category:ORIGINAL_FORMS_FOLDER,branchIds,fileName:sourceFile.fileName,mime:sourceFile.mime,base64:sourceFile.base64});
   docId=`d_${requestId}`;setSourceDocId(docId);
  }
  await ks({action:'ks-checklist-save',expectedVersion:value.version,checklist:{...value,items:kept,branchIds,templateKey,...(departmentId?{departmentId}:{}),...(docId?{sourceDocId:docId}:{}),
   changeNote:!value.version?'':departmentId!==deptOf(value.departmentId,depts.list)?`Moved to ${depts.list.find(d=>d.id===departmentId)?.name||'another department'}`:templateKey!==(value.templateKey||'')?(templateKey?`Linked to H&T form: ${WORKBOOK_TEMPLATES.find(t=>t.key===templateKey)?.name}`:'Unlinked from its H&T form'):'Task list edited'}});
  onSaved();
 },'Checklist saved as a new version.');
 return <Modal title={title} wide className="ks-form-page lf-form" onClose={onClose}>
  {sourceFile&&<p className="h-notice">Made from your uploaded form “{sourceFile.fileName}”. Check every task against it. When you save, the original file is kept in Documents › {ORIGINAL_FORMS_FOLDER}.</p>}
  {!sourceFile&&value.sourceDocId&&<p className="h-muted">Made from an uploaded form. The original is in Documents › {ORIGINAL_FORMS_FOLDER}.</p>}
  <p className="h-muted">Tap the pencil to change a task. Drag a task, or use the arrows, to change the order. Saving keeps the old version in the history.</p>
  <ol className="rt-tasks">{items.map((i,n)=><li key={i.id} className={dragging===n?'dragging':''} draggable={!isEditing(i.id)}
    onDragStart={()=>setDragging(n)} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(dragging!=null)move(dragging,n);setDragging(null);}} onDragEnd={()=>setDragging(null)}>
   <span className="rt-num">Task {n+1}</span>
   {isEditing(i.id)?<>
     <label className="rt-edit"><span className="sr-only">Task name</span><input autoFocus maxLength={160} value={i.label} placeholder="Task name" onChange={e=>setLabel(i.id,e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();setEditing('-');}}}/></label>
     <Button variant="quiet" aria-label="Done editing" onClick={()=>setEditing('-')}>✓</Button>
     <Button variant="quiet" aria-label={`Delete task ${n+1}`} onClick={()=>remove(i.id)}>🗑</Button></>
    :<>
     <span className="rt-label">{i.label||<em className="h-muted">No name yet</em>}{i.section&&<small>{i.section}</small>}</span>
     <span className="rt-move"><button type="button" aria-label={`Move task ${n+1} up`} disabled={n===0} onClick={()=>move(n,n-1)}>↑</button><button type="button" aria-label={`Move task ${n+1} down`} disabled={n===items.length-1} onClick={()=>move(n,n+1)}>↓</button></span>
     <Button variant="quiet" aria-label={`Edit task ${n+1}`} onClick={()=>setEditing(i.id)}>✎</Button></>}
  </li>)}</ol>
  <Button variant="quiet" onClick={addAnother}>+ Add another</Button>
  <DepartmentPicker value={departmentId} onChange={setDepartmentId}/>
  <ChecklistBranches value={branchIds} onChange={setBranchIds}/>
  {forms.length>0&&<Field label="Replaces H&amp;T form" hint="Shows this checklist under the H&T form's name in HACCP forms, so it is not listed twice."><select value={templateKey} onChange={e=>setTemplateKey(e.target.value)}><option value="">None (our own form)</option>{forms.map(t=><option key={t.key} value={t.key}>{t.name} ({t.frequency})</option>)}</select></Field>}
  {action.feedback}
  <div className="h-dialog-foot lf-foot">{value.version>0&&value.active&&value.branchIds.length>0&&<Button variant="secondary" className="ks-copy-btn" onClick={()=>setCopying(true)}>Copy to other branches…</Button>}<Button className="rt-save" onClick={save} busy={action.busy}>Save</Button></div>
  {copying&&<CopyChecklist checklist={value} onClose={()=>setCopying(false)} onCopied={()=>{}}/>}
 </Modal>;
}

/** The fridges and freezers a routine walks past: name, fridge or freezer, add another, save. */
export function FridgeListEditor({branchId,routine,equipment,onClose,onSaved}:{branchId:string;routine:RoutineId;equipment:Equipment[];onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),depts=useDepartments(),dept=newItemDept(depts);
 const window=routine==='opening'?{name:'Opening',dueFrom:'07:00',dueBy:'11:00'}:{name:'Closing',dueFrom:'21:00',dueBy:'23:59'};
 const original=equipment.filter(e=>e.active&&(e.kind==='FRIDGE'||e.kind==='FREEZER'));
 const [rows,setRows]=useState<Equipment[]>(()=>original.length?original:[{...blankEquipment(branchId),departmentId:dept,checks:[window]}]);
 const [editing,setEditing]=useState<string>(()=>original.length?'':rows[0]?.id||''),[full,setFull]=useState<Equipment|null>(null);
 const set=(id:string,patch:Partial<Equipment>)=>setRows(list=>list.map(e=>e.id===id?{...e,...patch}:e));
 const addAnother=()=>{const e={...blankEquipment(branchId),departmentId:dept,checks:[window]};setRows(list=>[...list,e]);setEditing(e.id);};
 const save=()=>void action.run(async()=>{
  const changed=rows.filter(e=>{const was=original.find(o=>o.id===e.id);return e.name.trim()&&(!was||was.name!==e.name.trim()||was.kind!==e.kind||was.active!==e.active||deptOf(was.departmentId,depts.list)!==deptOf(e.departmentId,depts.list));});
  if(!changed.length&&!rows.some(e=>e.name.trim()))throw new Error('Add at least one fridge or freezer.');
  for(const e of changed)await ks({action:'ks-equipment-save',expectedVersion:e.version,equipment:{...e,name:e.name.trim()}});
  onSaved();
 },'Fridges and freezers saved.');
 if(full)return <EquipmentEditor value={full} onClose={()=>setFull(null)} onSaved={onSaved}/>;
 return <Modal title="Add your fridges and freezers" wide className="ks-form-page lf-form" onClose={onClose}>
  <p className="h-muted">List them in the order you walk past them. New ones are checked at each {routine} routine. Draft limits and other check times are under “More”.</p>
  <ol className="rt-tasks">{rows.map((e,n)=><li key={e.id}>
   <span className="rt-num">{n+1}</span>
   {editing===e.id?<div className="rt-fridge">
     <label className="rt-edit"><span className="sr-only">Fridge name</span><input autoFocus maxLength={80} value={e.name} placeholder="Fridge name, e.g. Walk-in fridge" onChange={x=>set(e.id,{name:x.target.value})} onKeyDown={x=>{if(x.key==='Enter'){x.preventDefault();setEditing('');}}}/></label>
     {depts.list.length>1&&<select aria-label="Department" value={deptOf(e.departmentId,depts.list)} onChange={x=>set(e.id,{departmentId:x.target.value})}>{depts.list.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>}
     <span className="rt-toggle" role="group" aria-label="Type">{(['FRIDGE','FREEZER'] as const).map(k=><button key={k} type="button" aria-pressed={e.kind===k} className={e.kind===k?'on':''} onClick={()=>set(e.id,{kind:k})}>{equipmentKinds[k]}</button>)}</span>
    </div>
    :<span className="rt-label">{e.name||<em className="h-muted">No name yet</em>}<small>{depts.list.length>1?`${depts.list.find(d=>d.id===deptOf(e.departmentId,depts.list))?.name} · `:''}{equipmentKinds[e.kind]}{e.version?` · ${limitLabel(e.draftMin,e.draftMax)} · ${e.checks.length?e.checks.map(c=>c.name).join(', '):'No check times yet'}`:` · checked at ${window.name.toLowerCase()}`}</small></span>}
   {editing===e.id?<Button variant="quiet" aria-label="Done editing" onClick={()=>setEditing('')}>✓</Button>:<Button variant="quiet" aria-label={`Edit ${e.name||'fridge'}`} onClick={()=>setEditing(e.id)}>✎</Button>}
   {e.version?<Button variant="quiet" onClick={()=>setFull(e)}>More</Button>:<Button variant="quiet" aria-label="Remove" onClick={()=>setRows(list=>list.filter(x=>x.id!==e.id))}>🗑</Button>}
  </li>)}</ol>
  <Button variant="quiet" onClick={addAnother}>+ Add another</Button>
  {action.feedback}
  <div className="h-dialog-foot lf-foot"><Button className="rt-save" onClick={save} busy={action.busy}>Save</Button></div>
 </Modal>;
}
