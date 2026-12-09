import React,{useEffect,useState} from 'react';
import {useAppStore} from '../../store';
import {Button,Field,Modal,Panel,Tag,useAction} from './ui';
import {ks,newItemId,numberOrNull,ukDateTime} from './kitchenApi';
import {CopyChecklist} from './KitchenBranches';
import {PhotoRulesPanel,PlansPanel} from './KitchenPlans';
import {DepartmentFilter,DepartmentPicker,DeptTag,deptOf,newItemDept,useDepartments} from './KitchenDepartments';
import {useRoleName,type KitchenSetupData} from './kitchenApi';
import {AWAITING_HACCP,answerTypes,checklistKinds,emptySchedule,equipmentKinds,frequencies,limitLabel,weekdayNames,
  type AnswerType,type Checklist,type ChecklistItem,type ChecklistKind,type DueWindow,type Equipment,type EquipmentKind,type Frequency,type Schedule} from '../../shared/kitchen-safety';
import type {Branch} from '../../types';
import {WORKBOOK_TEMPLATES,type WorkbookTemplate} from '../../shared/kitchen-templates';

const draft = (v:number|null) => v==null?'':String(v);
function RolePicker({value,onChange}:{value:string;onChange:(v:string)=>void}){
 const roles=useAppStore(s=>s.roles),name=useRoleName();
 const ids=[...new Set(['',...roles.map(r=>r.id),'MANAGER','STAFF',value].filter(v=>v!==undefined))];
 return <select value={value} onChange={e=>onChange(e.target.value)}>{ids.map(id=><option key={id||'any'} value={id}>{name(id)}</option>)}</select>;
}

export function KitchenSetup({branchId,branches,setup,onChanged,startWith='',onStarted}:{branchId:string;branches:Branch[];setup:KitchenSetupData;onChanged:()=>void;
 /** From the setup guide: 'fridge' opens a new fridge, 'checklist' the H&T workbook picker, 'new-checklist' a blank checklist. */
 startWith?:string;onStarted?:()=>void}){
 const [picking,setPicking]=useState(startWith==='checklist');
 const [equipment,setEquipment]=useState<Equipment|null>(()=>startWith==='fridge'?blankEquipment(branchId):null),[checklist,setChecklist]=useState<Checklist|null>(()=>startWith==='new-checklist'?blankChecklist(branchId):null),[history,setHistory]=useState<Checklist|null>(null),[copying,setCopying]=useState<Checklist|null>(null);
 const user=useAppStore(s=>s.currentUser),roleName=useRoleName();
 const global=user?.role==='CREATOR'||user?.role==='GM'||user?.allBranches===true;
 useEffect(()=>{if(startWith)onStarted?.();},[]);// eslint-disable-line react-hooks/exhaustive-deps
 const done=()=>{setEquipment(null);setChecklist(null);onChanged();};
 const depts=useDepartments(),inDept=(id:string|undefined)=>!depts.filter||deptOf(id,depts.list)===depts.filter;
 const newEquipment=()=>blankEquipment(branchId);
 const newChecklist=():Checklist=>blankChecklist(branchId);
 return <div className="ks-setup">
  <DepartmentsPanel setup={setup}/>
  <DepartmentFilter/>
  <Panel title="Equipment" subtitle="Fridges, freezers, hot holding and probes at this branch, with their daily check times." action={<Button onClick={()=>setEquipment(newEquipment())}>Add equipment</Button>}>
   {setup.equipment.filter(e=>inDept(e.departmentId)).length?<div className="h-table-wrap"><table className="h-table"><thead><tr><th>Name</th><th>Type</th><th>Draft limit</th><th>Daily checks</th><th/></tr></thead><tbody>{setup.equipment.filter(e=>inDept(e.departmentId)).map(e=><tr key={e.id}>
    <td><strong>{e.name}</strong> <DeptTag id={e.departmentId}/><small>{e.location}</small>{!e.active&&<Tag>Not in use</Tag>}</td><td>{equipmentKinds[e.kind]}</td><td>{e.kind==='PROBE'?'—':limitLabel(e.draftMin,e.draftMax)}</td>
    <td>{e.checks.length?e.checks.map(c=>`${c.name} ${c.dueFrom?c.dueFrom+'–':'by '}${c.dueBy}`).join(', '):'Not scheduled'}{e.checks.length>0&&<small>{roleName(e.responsibleRole)}</small>}</td>
    <td className="number"><Button variant="quiet" onClick={()=>setEquipment(e)}>Edit</Button></td></tr>)}</tbody></table></div>:<p className="ks-pad h-muted">No equipment yet.</p>}
  </Panel>
  <Panel title="Checklists and routines" subtitle="Each save creates a new version. Records keep the version they were made with." action={<div className="h-actions"><Button variant="secondary" onClick={()=>setPicking(true)}>Start from the H&amp;T workbook</Button><Button onClick={()=>setChecklist(newChecklist())}>Add checklist</Button></div>}>
   {setup.checklists.filter(c=>inDept(c.departmentId)).length?<div className="h-table-wrap"><table className="h-table"><thead><tr><th>Checklist</th><th>Schedule</th><th>Branches</th><th>Version</th><th/></tr></thead><tbody>{setup.checklists.filter(c=>inDept(c.departmentId)).map(c=><tr key={c.id}>
    <td><strong>{c.name}</strong> <DeptTag id={c.departmentId}/><small>{checklistKinds[c.kind]} · {c.items.length} checks</small>{!c.active&&<Tag>Not in use</Tag>}</td>
    <td>{scheduleText(c.schedule)}{c.schedule.frequency!=='NONE'&&<small>{roleName(c.schedule.responsibleRole)}</small>}</td>
    <td>{c.branchIds.length?c.branchIds.map(id=>branches.find(b=>b.id===id)?.name||id).join(', '):'All branches'}</td>
    <td>v{c.version}<small>{ukDateTime(c.updatedAt)} · {c.updatedByName}</small></td>
    <td className="number"><Button variant="quiet" onClick={()=>setHistory(c)}>History</Button>{c.active&&c.branchIds.length>0&&<Button variant="quiet" onClick={()=>setCopying(c)}>Copy</Button>}<Button variant="quiet" onClick={()=>setChecklist(c)}>Edit</Button></td></tr>)}</tbody></table></div>:<p className="ks-pad h-muted">No checklists yet. Add opening and closing checks to start.</p>}
  </Panel>
  <PlansPanel branchId={branchId} setup={setup} onChanged={onChanged}/>
  <DeliveryLimitsPanel setup={setup} global={global} onChanged={onChanged}/>
  <ProcessLimitsPanel setup={setup} global={global} onChanged={onChanged}/>
  <PhotoRulesPanel setup={setup} global={global} onChanged={onChanged}/>
  <RemindersPanel branchId={branchId} branchName={branches.find(b=>b.id===branchId)?.name||''} setup={setup} onChanged={onChanged}/>
  {equipment&&<EquipmentEditor value={equipment} onClose={()=>setEquipment(null)} onSaved={done}/>}
  {checklist&&<ChecklistEditor value={checklist} branches={branches} global={global} onClose={()=>setChecklist(null)} onSaved={done}/>}
  {picking&&<TemplatePicker existing={setup.checklists.flatMap(c=>[c.name,c.templateKey||''])} onClose={()=>setPicking(false)} onPick={t=>{setPicking(false);setChecklist(checklistFromTemplate(t,branchId));}}/>}
  {history&&<VersionHistory checklist={history} onClose={()=>setHistory(null)}/>}
  {copying&&<CopyChecklist checklist={copying} onClose={()=>setCopying(null)} onCopied={onChanged}/>}
 </div>;
}
/** Departments, opening days and closing time for this branch: set once in Settings › Branches, shared with Orders and Menu. */
function DepartmentsPanel({setup}:{setup:KitchenSetupData}){
 const h=setup.hours,list=setup.departments||[];
 const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
 const hours=h?.openingHours?.length===7?days.map((d,i)=>{const x=h.openingHours![i];return x.closed?`${d} closed`:x.close?`${d} ${x.open||'?'}–${x.close}`:`${d} open`;}).join(' · '):'Not set: checks are missed at midnight';
 return <Panel title="Departments and opening hours" subtitle="Set in Settings › Branches, so Orders, HACCP and Menu use the same. Fridges and checklists belong to one department.">
  <div className="ks-pad"><p><strong>Departments:</strong> {list.length?list.map(d=>d.name).join(', '):'None set up yet'}</p>
   <p><strong>Opening hours:</strong> {hours}</p>
   {!!h?.closedDates?.length&&<p><strong>Closed on:</strong> {h.closedDates.join(', ')}</p>}
   <p className="h-muted">Fridges and checklists saved before departments were added show under {list.find(d=>/kitchen/i.test(d.name))?.name||list[0]?.name||'the first department'} until you move them.</p></div>
 </Panel>;
}
export const blankEquipment=(branchId:string):Equipment=>({id:newItemId(),branchId,name:'',kind:'FRIDGE',location:'',active:true,draftMin:null,draftMax:null,checks:[],responsibleRole:'',version:0,updatedAt:'',updatedBy:'',updatedByName:''});
export const blankChecklist=(branchId:string):Checklist=>({id:newItemId(),name:'',kind:'OPENING',branchIds:[branchId],items:[],schedule:emptySchedule(),active:true,version:0,procedureStatus:'AWAITING_HACCP_APPROVAL',changeNote:'',updatedAt:'',updatedBy:'',updatedByName:''});
/** A new, unsaved checklist pre-filled from a workbook form. A manager checks it and saves it; nothing is saved here. */
export const checklistFromTemplate=(t:WorkbookTemplate,branchId:string):Checklist=>({...blankChecklist(branchId),name:t.name,kind:t.kind,templateKey:t.key,items:t.items.map(i=>({...i,id:newItemId(),draftMin:null,draftMax:null}))});
export function scheduleText(s:Schedule){
 if(s.frequency==='NONE')return 'Not scheduled';
 const when=s.frequency==='DAILY'?'Every day':s.frequency==='WEEKLY'?s.weekdays.map(d=>weekdayNames[d]).join(', '):`Day ${s.monthDay} of each month`;
 return `${when} · ${s.dueFrom?s.dueFrom+'–':'by '}${s.dueBy}`;
}

function LimitInputs({min,max,setMin,setMax,unit='°C'}:{min:string;max:string;setMin:(v:string)=>void;setMax:(v:string)=>void;unit?:string}){
 return <div className="h-form-grid"><Field label={`Draft minimum (${unit})`} hint="Leave blank for none."><input type="number" step="0.1" value={min} onChange={e=>setMin(e.target.value)}/></Field><Field label={`Draft maximum (${unit})`} hint={AWAITING_HACCP}><input type="number" step="0.1" value={max} onChange={e=>setMax(e.target.value)}/></Field></div>;
}
function WindowsEditor({value,onChange}:{value:DueWindow[];onChange:(v:DueWindow[])=>void}){
 const set=(i:number,patch:Partial<DueWindow>)=>onChange(value.map((w,j)=>j===i?{...w,...patch}:w));
 return <fieldset className="ks-section"><legend>Daily check times</legend>
  {value.map((w,i)=><div key={i} className="ks-window"><Field label="Name"><input value={w.name} maxLength={40} required onChange={e=>set(i,{name:e.target.value})} placeholder="e.g. Morning"/></Field><Field label="Due from"><input type="time" value={w.dueFrom} onChange={e=>set(i,{dueFrom:e.target.value})}/></Field><Field label="Due by"><input type="time" required value={w.dueBy} onChange={e=>set(i,{dueBy:e.target.value})}/></Field><Button type="button" variant="quiet" onClick={()=>onChange(value.filter((_,j)=>j!==i))}>Remove</Button></div>)}
  {value.length<8&&<Button type="button" variant="secondary" onClick={()=>onChange([...value,{name:value.length?'Afternoon':'Morning',dueFrom:'',dueBy:''}])}>Add a check time</Button>}
 </fieldset>;
}

export function EquipmentEditor({value,onClose,onSaved}:{value:Equipment;onClose:()=>void;onSaved:()=>void}){
 const depts=useDepartments(),action=useAction(),[e,setE]=useState(()=>({...value,departmentId:value.departmentId||(value.version?'':newItemDept(depts))})),[min,setMin]=useState(draft(value.draftMin)),[max,setMax]=useState(draft(value.draftMax));
 const set=(patch:Partial<Equipment>)=>setE(x=>({...x,...patch}));
 const save=(ev:React.FormEvent)=>{ev.preventDefault();void action.run(async()=>{await ks({action:'ks-equipment-save',expectedVersion:value.version,equipment:{...e,draftMin:numberOrNull(min),draftMax:numberOrNull(max)}});onSaved();},'Equipment saved.');};
 return <Modal title={value.version?`Edit ${value.name}`:'Add equipment'} wide onClose={onClose}><form onSubmit={save}>
  <div className="h-form-grid"><Field label="Name"><input required maxLength={80} value={e.name} onChange={x=>set({name:x.target.value})} placeholder="e.g. Walk-in fridge"/></Field>
   <DepartmentPicker value={e.departmentId} onChange={id=>set({departmentId:id})}/>
   <Field label="Type"><select value={e.kind} onChange={x=>set({kind:x.target.value as EquipmentKind})}>{Object.entries(equipmentKinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>
   <Field label="Location (optional)"><input maxLength={80} value={e.location} onChange={x=>set({location:x.target.value})}/></Field>
   {e.kind!=='PROBE'&&<Field label="Responsible role"><RolePicker value={e.responsibleRole} onChange={v=>set({responsibleRole:v})}/></Field>}</div>
  {e.kind!=='PROBE'&&<><LimitInputs min={min} max={max} setMin={setMin} setMax={setMax}/><p className="h-muted">Draft limits only flag readings for follow-up. They are not approved HACCP limits.</p><WindowsEditor value={e.checks} onChange={checks=>set({checks})}/></>}
  <label className="h-check"><input type="checkbox" checked={e.active} onChange={x=>set({active:x.target.checked})}/>In use</label>
  {action.feedback}<div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save equipment</Button></div>
 </form></Modal>;
}

export function ChecklistEditor({value,branches,global,onClose,onSaved}:{value:Checklist;branches:Branch[];global:boolean;onClose:()=>void;onSaved:()=>void}){
 const depts=useDepartments(),action=useAction(),[c,setC]=useState<Checklist>(()=>({...value,changeNote:'',departmentId:value.departmentId||(value.version?'':newItemDept(depts))})),[limits,setLimits]=useState<Record<string,{min:string;max:string}>>(()=>Object.fromEntries(value.items.map(i=>[i.id,{min:draft(i.draftMin),max:draft(i.draftMax)}])));
 const set=(patch:Partial<Checklist>)=>setC(x=>({...x,...patch}));
 const setItem=(id:string,patch:Partial<ChecklistItem>)=>set({items:c.items.map(i=>i.id===id?{...i,...patch}:i)});
 const setSchedule=(patch:Partial<Schedule>)=>set({schedule:{...c.schedule,...patch}});
 const move=(index:number,by:number)=>{const items=[...c.items];const [x]=items.splice(index,1);items.splice(index+by,0,x);set({items});};
 const add=()=>{const id=newItemId();setLimits(l=>({...l,[id]:{min:'',max:''}}));set({items:[...c.items,{id,section:c.items.at(-1)?.section||'',label:'',answer:'YES_NO',required:true,expected:'YES',draftMin:null,draftMax:null,supplement:false}]});};
 const save=(ev:React.FormEvent)=>{ev.preventDefault();void action.run(async()=>{
  await ks({action:'ks-checklist-save',expectedVersion:value.version,checklist:{...c,items:c.items.map(i=>({...i,draftMin:numberOrNull(limits[i.id]?.min||''),draftMax:numberOrNull(limits[i.id]?.max||'')}))}});onSaved();
 },'Checklist saved as a new version.');};
 const toggleBranch=(id:string,on:boolean)=>set({branchIds:on?[...c.branchIds,id]:c.branchIds.filter(b=>b!==id)});
 return <Modal title={value.version?`Edit ${value.name} (new version ${value.version+1})`:'Add checklist'} wide onClose={onClose}><form onSubmit={save}>
  <div className="h-form-grid"><Field label="Checklist name"><input required maxLength={80} value={c.name} onChange={e=>set({name:e.target.value})} placeholder="e.g. Opening checks"/></Field>
   <DepartmentPicker value={c.departmentId} onChange={id=>set({departmentId:id})}/>
   <Field label="Type"><select value={c.kind} onChange={e=>set({kind:e.target.value as ChecklistKind})}>{Object.entries(checklistKinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field></div>
  <fieldset className="ks-section"><legend>Branches</legend>
   {global&&<label className="h-check"><input type="checkbox" checked={!c.branchIds.length} onChange={e=>set({branchIds:e.target.checked?[]:[branches[0]?.id].filter(Boolean)})}/>All branches</label>}
   {(!global||c.branchIds.length>0)&&<div className="h-checkbox-options">{branches.map(b=><label key={b.id}><input type="checkbox" checked={c.branchIds.includes(b.id)} onChange={e=>toggleBranch(b.id,e.target.checked)}/>{b.name}</label>)}</div>}
   {c.branchIds.length!==1&&<p className="h-muted">One shared list: a change you save here applies at {c.branchIds.length?`all ${c.branchIds.length} branches`:'every branch'}. To give a branch its own list it can change, save it for one branch and use Copy.</p>}
  </fieldset>
  <fieldset className="ks-section"><legend>Checks</legend>
   {c.items.map((item,index)=><div key={item.id} className="ks-item-editor">
    <div className="ks-item-grid">
     <Field label="Section"><input maxLength={60} value={item.section} onChange={e=>setItem(item.id,{section:e.target.value})} placeholder="e.g. Kitchen"/></Field>
     <Field label={`Check ${index+1}`}><input required maxLength={200} value={item.label} onChange={e=>setItem(item.id,{label:e.target.value})} placeholder="e.g. Drainage system running freely"/></Field>
     <Field label="Answer"><select value={item.answer} onChange={e=>setItem(item.id,{answer:e.target.value as AnswerType})}>{Object.entries(answerTypes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>
     {item.answer==='YES_NO'&&<Field label="Expected answer"><select value={item.expected} onChange={e=>setItem(item.id,{expected:e.target.value as 'YES'|'NO'})}><option value="YES">Yes (No needs follow-up)</option><option value="NO">No (Yes needs follow-up)</option></select></Field>}
    </div>
    {(item.answer==='NUMBER'||item.answer==='TEMPERATURE')&&<LimitInputs unit={item.answer==='TEMPERATURE'?'°C':''} min={limits[item.id]?.min||''} max={limits[item.id]?.max||''} setMin={v=>setLimits(l=>({...l,[item.id]:{...l[item.id],min:v}}))} setMax={v=>setLimits(l=>({...l,[item.id]:{...l[item.id],max:v}}))}/>}
    <div className="h-actions"><label className="h-check"><input type="checkbox" checked={item.required} onChange={e=>setItem(item.id,{required:e.target.checked})}/>Required</label><label className="h-check"><input type="checkbox" checked={item.supplement} onChange={e=>setItem(item.id,{supplement:e.target.checked})}/>Supplement (not in the original HACCP form)</label>
     <Button type="button" variant="quiet" disabled={index===0} onClick={()=>move(index,-1)}>Move up</Button><Button type="button" variant="quiet" disabled={index===c.items.length-1} onClick={()=>move(index,1)}>Move down</Button><Button type="button" variant="quiet" onClick={()=>set({items:c.items.filter(i=>i.id!==item.id)})}>Remove</Button></div>
   </div>)}
   <Button type="button" variant="secondary" onClick={add}>Add a check</Button>
  </fieldset>
  <fieldset className="ks-section"><legend>Schedule</legend>
   <div className="h-form-grid"><Field label="How often"><select value={c.schedule.frequency} onChange={e=>setSchedule({frequency:e.target.value as Frequency})}>{Object.entries(frequencies).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>
    {c.schedule.frequency!=='NONE'&&<Field label="Responsible role"><RolePicker value={c.schedule.responsibleRole} onChange={v=>setSchedule({responsibleRole:v})}/></Field>}
    {c.schedule.frequency==='MONTHLY'&&<Field label="Day of the month" hint="Short months use their last day."><input type="number" min={1} max={31} required value={c.schedule.monthDay??''} onChange={e=>setSchedule({monthDay:e.target.value?Number(e.target.value):null})}/></Field>}
    {c.schedule.frequency!=='NONE'&&<><Field label="Due from"><input type="time" value={c.schedule.dueFrom} onChange={e=>setSchedule({dueFrom:e.target.value})}/></Field><Field label="Due by" hint="After this it shows as overdue; at the end of the day, missed."><input type="time" required value={c.schedule.dueBy} onChange={e=>setSchedule({dueBy:e.target.value})}/></Field></>}</div>
   {c.schedule.frequency==='WEEKLY'&&<div className="h-days">{weekdayNames.map((d,i)=><label key={d}><input type="checkbox" checked={c.schedule.weekdays.includes(i)} onChange={e=>setSchedule({weekdays:e.target.checked?[...c.schedule.weekdays,i]:c.schedule.weekdays.filter(x=>x!==i)})}/>{d}</label>)}</div>}
  </fieldset>
  <label className="h-check"><input type="checkbox" checked={c.active} onChange={e=>set({active:e.target.checked})}/>In use</label>
  {value.version>0&&<Field label="What changed in this version?"><input required maxLength={300} value={c.changeNote} onChange={e=>set({changeNote:e.target.value})}/></Field>}
  <p className="h-muted">Saving creates version {value.version+1}. The procedure stays “{AWAITING_HACCP}” until a qualified person approves it.</p>
  {action.feedback}<div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy} disabled={!c.items.length}>Save new version</Button></div>
 </form></Modal>;
}

function TemplatePicker({existing,onClose,onPick}:{existing:string[];onClose:()=>void;onPick:(t:WorkbookTemplate)=>void}){
 return <Modal title="Start from the H&T workbook" wide onClose={onClose}>
  <p className="h-muted">These forms come from the H&amp;T HACCP workbook (HACCP Form2016.xlsx, printed September 2014). Picking one opens it in the editor so you can check the wording, choose branches and set a schedule before saving. Nothing is saved until you press Save. Every form stays “{AWAITING_HACCP}”.</p>
  <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Form</th><th>How often (workbook)</th><th>Checks</th><th/></tr></thead><tbody>{WORKBOOK_TEMPLATES.map(t=><tr key={t.key}>
   <td><strong>{t.name}</strong><small>{t.note}</small>{(existing.includes(t.name)||existing.includes(t.key))&&<Tag tone="amber">Already added</Tag>}</td><td>{t.frequency}</td><td>{t.items.length}</td>
   <td className="number"><Button variant="secondary" onClick={()=>onPick(t)}>Use this form</Button></td></tr>)}</tbody></table></div>
  <p className="h-muted">Fridge and bar fridge readings, hot food, cooling, sushi rice, deliveries and probe checks are recorded from HACCP forms, More routines, Cooking & reheating, Cooling and Deliveries instead.</p>
  <div className="h-dialog-foot"><Button onClick={onClose}>Close</Button></div>
 </Modal>;
}

function VersionHistory({checklist,onClose}:{checklist:Checklist;onClose:()=>void}){
 const load=useAction(),[versions,setVersions]=useState<Checklist[]|null>(null);
 React.useEffect(()=>{void load.run(async()=>setVersions((await ks({action:'ks-checklist-versions',id:checklist.id})).versions),'');},[checklist.id]);
 return <Modal title={`${checklist.name}: version history`} wide onClose={onClose}>
  {!versions?<>{load.feedback}{!load.error&&<p role="status">Loading…</p>}</>:versions.map(v=><details key={v.version} className="ks-card"><summary><strong>Version {v.version}</strong> · {ukDateTime(v.updatedAt)} · {v.updatedByName}{v.changeNote?` · ${v.changeNote}`:''}</summary>
   <ol>{v.items.map(i=><li key={i.id}>{i.section?`${i.section}: `:''}{i.label} <small className="h-muted">({answerTypes[i.answer]}{i.supplement?', supplement':''})</small></li>)}</ol><p className="h-muted">{scheduleText(v.schedule)}</p></details>)}
  <div className="h-dialog-foot"><Button onClick={onClose}>Close</Button></div>
 </Modal>;
}

function DeliveryLimitsPanel({setup,global,onChanged}:{setup:KitchenSetupData;global:boolean;onChanged:()=>void}){
 const action=useAction(),[chilled,setChilled]=useState(draft(setup.limits.chilledMax)),[frozen,setFrozen]=useState(draft(setup.limits.frozenMax));
 return <Panel title="Delivery temperature draft limits" subtitle={`Used to flag readings taken at Orders > Receiving. ${AWAITING_HACCP}.`}>
  <div className="ks-pad"><div className="h-form-grid"><Field label="Chilled: draft maximum (°C)" hint="Blank means readings are never flagged automatically."><input type="number" step="0.1" disabled={!global} value={chilled} onChange={e=>setChilled(e.target.value)}/></Field><Field label="Frozen: draft maximum (°C)"><input type="number" step="0.1" disabled={!global} value={frozen} onChange={e=>setFrozen(e.target.value)}/></Field></div>
   {setup.limits.version>0&&<p className="h-muted">Last changed {ukDateTime(setup.limits.updatedAt)} by {setup.limits.updatedByName}.</p>}
   {global?<Button busy={action.busy} onClick={()=>void action.run(async()=>{await ks({action:'ks-limits-save',expectedVersion:setup.limits.version,chilledMax:numberOrNull(chilled),frozenMax:numberOrNull(frozen)});onChanged();},'Draft limits saved.')}>Save draft limits</Button>:<p className="h-muted">Only the owner or an all-branches manager can change these.</p>}
   {action.feedback}</div>
 </Panel>;
}
function ProcessLimitsPanel({setup,global,onChanged}:{setup:KitchenSetupData;global:boolean;onChanged:()=>void}){
 const L=setup.processLimits,action=useAction();
 const [hot,setHot]=useState(draft(L.hotHoldMin)),[cold,setCold]=useState(draft(L.coldHoldMax)),[ph,setPh]=useState(draft(L.riceMaxPh));
 const [cook,setCook]=useState(draft(L.cookingMin)),[reheat,setReheat]=useState(draft(L.reheatingMin)),[cool,setCool]=useState(draft(L.coolingTargetMax)),[minutes,setMinutes]=useState(draft(L.coolingMaxMinutes)),[tol,setTol]=useState(draft(L.probeTolerance)),[phTol,setPhTol]=useState(draft(L.phTolerance));
 return <Panel title="Food temperature draft limits" subtitle={`Used to flag cooking, reheating, hot and cold holding, cooling, sushi rice and probe check readings at every branch. ${AWAITING_HACCP}.`}>
  <div className="ks-pad"><div className="h-form-grid">
   <Field label="Cooking: draft core minimum (°C)" hint="Blank means readings are never flagged automatically."><input type="number" step="0.1" disabled={!global} value={cook} onChange={e=>setCook(e.target.value)}/></Field>
   <Field label="Reheating: draft core minimum (°C)"><input type="number" step="0.1" disabled={!global} value={reheat} onChange={e=>setReheat(e.target.value)}/></Field>
   <Field label="Hot holding: draft minimum (°C)"><input type="number" step="0.1" disabled={!global} value={hot} onChange={e=>setHot(e.target.value)}/></Field>
   <Field label="Cold holding: draft maximum (°C)"><input type="number" step="0.1" disabled={!global} value={cold} onChange={e=>setCold(e.target.value)}/></Field>
   <Field label="Cooling: draft target (°C)"><input type="number" step="0.1" disabled={!global} value={cool} onChange={e=>setCool(e.target.value)}/></Field>
   <Field label="Cooling: draft time to reach target (minutes)"><input type="number" step="1" min="1" disabled={!global} value={minutes} onChange={e=>setMinutes(e.target.value)}/></Field>
   <Field label="Probe check: draft tolerance (± °C)" hint="Iced water should read 0°C and boiling water 100°C."><input type="number" step="0.1" min="0" disabled={!global} value={tol} onChange={e=>setTol(e.target.value)}/></Field>
   <Field label="pH meter check: draft tolerance (± pH)" hint="Buffers should read 7.01 and 4.01."><input type="number" step="0.01" min="0" max="1" disabled={!global} value={phTol} onChange={e=>setPhTol(e.target.value)}/></Field>
   <Field label="Sushi rice: draft pH maximum" hint="The workbook's 4.3 boundary still needs approval."><input type="number" step="0.01" min="0" max="14" disabled={!global} value={ph} onChange={e=>setPh(e.target.value)}/></Field>
  </div>
   {L.version>0&&<p className="h-muted">Last changed {ukDateTime(L.updatedAt)} by {L.updatedByName}.</p>}
   {global?<Button busy={action.busy} onClick={()=>void action.run(async()=>{await ks({action:'ks-process-limits-save',expectedVersion:L.version,cookingMin:numberOrNull(cook),reheatingMin:numberOrNull(reheat),hotHoldMin:numberOrNull(hot),coldHoldMax:numberOrNull(cold),riceMaxPh:numberOrNull(ph),coolingTargetMax:numberOrNull(cool),coolingMaxMinutes:numberOrNull(minutes),probeTolerance:numberOrNull(tol),phTolerance:numberOrNull(phTol)});onChanged();},'Draft limits saved.')}>Save draft limits</Button>:<p className="h-muted">Only the owner or an all-branches manager can change these.</p>}
   {action.feedback}</div>
 </Panel>;
}
function RemindersPanel({branchId,branchName,setup,onChanged}:{branchId:string;branchName:string;setup:KitchenSetupData;onChanged:()=>void}){
 const r=setup.reminders||{enabled:false,recipients:[],version:0,updatedAt:'',updatedByName:''},action=useAction();
 const [enabled,setEnabled]=useState(r.enabled),[recipients,setRecipients]=useState(r.recipients.join(', '));
 return <Panel title="Daily email summary" subtitle={`An evening email for ${branchName||'this branch'} listing overdue checks, checks still to do, open corrective actions and unfinished cooling. Sent from the branch mailbox at about 7 pm (8 pm in summer), only on days when something needs attention.`}>
  <div className="ks-pad">
   <label className="h-check"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Send the daily summary for this branch</label>
   <Field label="Send to" hint="Up to 10 addresses, separated by commas. Use work addresses of managers who should follow up."><input type="text" inputMode="email" maxLength={2600} value={recipients} onChange={e=>setRecipients(e.target.value)} placeholder="manager@example.com"/></Field>
   {r.version>0&&<p className="h-muted">Last changed {ukDateTime(r.updatedAt)} by {r.updatedByName}.</p>}
   <p className="h-muted">The branch needs its email account set up in Administration → Branches → Email settings. Phone pop-up alerts are on the Today tab.</p>
   <Button busy={action.busy} onClick={()=>void action.run(async()=>{await ks({action:'ks-reminders-save',branchId,expectedVersion:r.version,enabled,recipients});onChanged();},'Saved.')}>Save email summary</Button>
   {action.feedback}</div>
 </Panel>;
}
