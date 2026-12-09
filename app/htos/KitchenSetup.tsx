import React,{useEffect,useState} from 'react';
import {useAppStore} from '../../store';
import {Button,Field,Modal,Panel,Tag,useAction} from './ui';
import {ks,newItemId,newRequestId,numberOrNull,ukDateTime} from './kitchenApi';
import {CopyChecklist} from './KitchenBranches';
import {PhotoRulesPanel,PlansPanel,blankPlan} from './KitchenPlans';
import {FormsLibrary,type Recording} from './KitchenPages';
import {UploadForm} from './KitchenChecklists';
import {ORIGINAL_FORMS_FOLDER,type SourceFile} from './KitchenRoutineEdit';
import {DepartmentFilter,DepartmentPicker,DeptTag,deptOf,newItemDept,useDepartments,type Dept} from './KitchenDepartments';
import {useRoleName,type KitchenSetupData} from './kitchenApi';
import {AWAITING_HACCP,answerTypes,checklistKinds,emptySchedule,equipmentKinds,frequencies,limitLabel,weekdayNames,isMeter,periodOfWindow,type ProcessPlan,
  type AnswerType,type Checklist,type ChecklistItem,type ChecklistKind,type DueWindow,type Equipment,type EquipmentKind,type Frequency,type Schedule} from '../../shared/kitchen-safety';
import type {Branch} from '../../types';
import {WORKBOOK_TEMPLATES,templateFitsChecklist,templateSchedule,type WorkbookTemplate} from '../../shared/kitchen-templates';

const draft = (v:number|null) => v==null?'':String(v);
function RolePicker({value,onChange}:{value:string;onChange:(v:string)=>void}){
 const roles=useAppStore(s=>s.roles),name=useRoleName();
 const ids=[...new Set(['',...roles.map(r=>r.id),'MANAGER','STAFF',value].filter(v=>v!==undefined))];
 return <select value={value} onChange={e=>onChange(e.target.value)}>{ids.map(id=><option key={id||'any'} value={id}>{name(id)}</option>)}</select>;
}

/**
 * HACCP setup (owner, 9 Dec 2026, HACCP flow study options G to L): the one place managers set up a branch, in order.
 * Branch, Equipment, Checklists, Cooking and rice, Forms covered, Rules. The setup buttons that used to sit on the
 * routines, Checklists and HACCP forms pages now all live here, with one editor for each kind of item.
 */
export const SETUP_STEPS=[{id:'branch',label:'1 Branch'},{id:'equipment',label:'2 Equipment'},{id:'checklists',label:'3 Checklists'},{id:'cooking',label:'4 Cooking and rice'},{id:'forms',label:'5 Forms covered'},{id:'rules',label:'6 Rules and alerts'}] as const;
export type SetupStep=typeof SETUP_STEPS[number]['id'];
export function KitchenSetup({branchId,branches,setup,onChanged,startWith='',onStarted,step,go,onRecord}:{branchId:string;branches:Branch[];setup:KitchenSetupData;onChanged:()=>void;
 /** From the setup guide: 'fridge' opens a new fridge, 'checklist' the H&T workbook picker, 'new-checklist' a blank checklist. */
 startWith?:string;onStarted?:()=>void;step:string;go:(next:Record<string,string>)=>void;onRecord:(r:Recording)=>void}){
 const current:SetupStep=(SETUP_STEPS.find(s=>s.id===step)?.id)||(startWith==='fridge'?'equipment':startWith?'checklists':'branch');
 const [picking,setPicking]=useState(startWith==='checklist'),[uploading,setUploading]=useState(false);
 const [equipment,setEquipment]=useState<Equipment|null>(()=>startWith==='fridge'?blankEquipment(branchId):null),[checklist,setChecklist]=useState<{value:Checklist;sourceFile?:SourceFile}|null>(()=>startWith==='new-checklist'?{value:blankChecklist(branchId)}:null),[history,setHistory]=useState<Checklist|null>(null),[copying,setCopying]=useState<Checklist|null>(null);
 const user=useAppStore(s=>s.currentUser),roleName=useRoleName();
 const global=user?.role==='CREATOR'||user?.role==='GM'||user?.allBranches===true;
 useEffect(()=>{if(startWith)onStarted?.();},[]);// eslint-disable-line react-hooks/exhaustive-deps
 const done=()=>{setEquipment(null);setChecklist(null);onChanged();};
 const depts=useDepartments(),inDept=(id:string|undefined)=>!depts.filter||deptOf(id,depts.list)===depts.filter;
 const plans=setup.plans||[];
 const calibrationOf=(e:Equipment)=>plans.find(p=>p.active&&p.use==='ROUTINE'&&p.kind===(e.kind==='PH_METER'?'PH_CALIBRATION':'PROBE_CALIBRATION')&&deptOf(p.departmentId,depts.list)===deptOf(e.departmentId,depts.list));
 const checkText=(e:Equipment)=>isMeter(e.kind)?(()=>{const p=calibrationOf(e);return p?`Calibration: day ${p.schedule.monthDay} of each month`:'No monthly calibration';})()
  :e.checks.length?e.checks.map(c=>`${c.name} ${c.dueFrom?c.dueFrom+'–':'by '}${c.dueBy}`).join(', '):'No AM or PM check';
 return <div className="ks-setup">
  <nav className="lf-tabs ks-setup-steps" aria-label="Setup steps">{SETUP_STEPS.map(s=><button key={s.id} type="button" aria-current={current===s.id?'step':undefined} className={current===s.id?'on':''} onClick={()=>go({step:s.id})}>{s.label}</button>)}</nav>
  <TidyUp setup={setup} onEditEquipment={e=>{go({step:'equipment'});setEquipment(e);}} onEditChecklist={c=>{go({step:'checklists'});setChecklist({value:c});}} onChanged={onChanged}/>
  {current!=='branch'&&current!=='rules'&&current!=='forms'&&<DepartmentFilter/>}
  {current==='branch'&&<DepartmentsPanel setup={setup}/>}
  {current==='equipment'&&<Panel title="Equipment" subtitle="Everything staff read or calibrate: fridges, freezers, hot holding, dishwashers, probes and pH meters. Tick AM and PM for the daily readings; set monthly calibration on each probe or pH meter." action={<Button onClick={()=>setEquipment(blankEquipment(branchId))}>Add equipment</Button>}>
   {setup.equipment.filter(e=>inDept(e.departmentId)).length?<div className="h-table-wrap"><table className="h-table"><thead><tr><th>Name</th><th>Type</th><th>Draft limit</th><th>Checks</th><th/></tr></thead><tbody>{setup.equipment.filter(e=>inDept(e.departmentId)).map(e=><tr key={e.id}>
    <td><strong>{e.name}</strong> <DeptTag id={e.departmentId}/><small>{e.location}</small>{!e.active&&<Tag>Not in use</Tag>}</td><td>{equipmentKinds[e.kind]}</td><td>{isMeter(e.kind)?'—':limitLabel(e.draftMin,e.draftMax)}</td>
    <td>{checkText(e)}{!isMeter(e.kind)&&e.checks.length>0&&<small>{roleName(e.responsibleRole)}</small>}</td>
    <td className="number"><Button variant="quiet" onClick={()=>setEquipment(e)}>Edit</Button></td></tr>)}</tbody></table></div>:<p className="ks-pad h-muted">No equipment yet. Add each fridge and freezer in the order staff walk past them.</p>}
  </Panel>}
  {current==='checklists'&&<Panel title="Checklists" subtitle="Opening, closing, cleaning and other checklists. Each one has how often, the day, the due time and the department in the same editor. Each save creates a new version; records keep the version they were made with."
   action={<div className="h-actions"><Button variant="secondary" onClick={()=>setPicking(true)}>Start from the H&amp;T workbook</Button><Button variant="secondary" onClick={()=>setUploading(true)}>Upload a form</Button><Button onClick={()=>setChecklist({value:blankChecklist(branchId)})}>Add checklist</Button></div>}>
   {setup.checklists.filter(c=>inDept(c.departmentId)).length?<div className="h-table-wrap"><table className="h-table"><thead><tr><th>Checklist</th><th>Schedule</th><th>Branches</th><th>Version</th><th/></tr></thead><tbody>{setup.checklists.filter(c=>inDept(c.departmentId)).map(c=><tr key={c.id}>
    <td><strong>{c.name}</strong> <DeptTag id={c.departmentId}/><small>{checklistKinds[c.kind]} · {c.items.length} checks{c.templateKey?' · H&T form':''}</small>{!c.active&&<Tag>Not in use</Tag>}</td>
    <td>{scheduleText(c.schedule)}{c.schedule.frequency!=='NONE'&&<small>{roleName(c.schedule.responsibleRole)}</small>}</td>
    <td>{c.branchIds.length?c.branchIds.map(id=>branches.find(b=>b.id===id)?.name||id).join(', '):'All branches'}</td>
    <td>v{c.version}<small>{ukDateTime(c.updatedAt)} · {c.updatedByName}</small></td>
    <td className="number"><Button variant="quiet" onClick={()=>setHistory(c)}>History</Button>{c.active&&c.branchIds.length>0&&<Button variant="quiet" onClick={()=>setCopying(c)}>Copy</Button>}<Button variant="quiet" onClick={()=>setChecklist({value:c})}>Edit</Button></td></tr>)}</tbody></table></div>:<p className="ks-pad h-muted">No checklists yet. Start with the opening and closing checks from the H&amp;T workbook.</p>}
  </Panel>}
  {current==='cooking'&&<PlansPanel branchId={branchId} setup={setup} onChanged={onChanged}/>}
  {current==='forms'&&<FormsLibrary branchId={branchId} branches={branches} setup={setup} onRecord={onRecord} go={go} onChanged={onChanged} manage/>}
  {current==='rules'&&<>
   <p className="h-notice">Draft limits and photo rules apply to <strong>every branch</strong>. The email summary and phone alerts are for this branch.</p>
   <ProcessLimitsPanel setup={setup} global={global} onChanged={onChanged}/>
   <DeliveryLimitsPanel setup={setup} global={global} onChanged={onChanged}/>
   <PhotoRulesPanel setup={setup} global={global} onChanged={onChanged}/>
   <RemindersPanel branchId={branchId} branchName={branches.find(b=>b.id===branchId)?.name||''} setup={setup} onChanged={onChanged}/>
  </>}
  <div className="h-actions ks-setup-next">{(()=>{const i=SETUP_STEPS.findIndex(s=>s.id===current);const next=SETUP_STEPS[i+1];return next?<Button variant="secondary" onClick={()=>go({step:next.id})}>Next: {next.label.replace(/^\d /,'')}</Button>:<Button variant="secondary" onClick={()=>go({tab:'today',step:''})}>Open Daily tasks</Button>;})()}</div>
  {equipment&&<EquipmentEditor value={equipment} calibration={isMeter(equipment.kind)?calibrationOf(equipment):undefined} plans={plans} onClose={()=>setEquipment(null)} onSaved={done}/>}
  {checklist&&<ChecklistEditor value={checklist.value} sourceFile={checklist.sourceFile} branches={branches} global={global} onClose={()=>setChecklist(null)} onSaved={done}/>}
  {picking&&<TemplatePicker existing={setup.checklists.filter(c=>c.active).flatMap(c=>[c.name,c.templateKey||''])} onClose={()=>setPicking(false)} onPick={t=>{setPicking(false);setChecklist({value:{...checklistFromTemplate(t,branchId),departmentId:newItemDept(depts)}});}}/>}
  {uploading&&<UploadForm branchId={branchId} onClose={()=>setUploading(false)} onNext={(value,sourceFile)=>{setUploading(false);setChecklist({value,sourceFile});}}/>}
  {history&&<VersionHistory checklist={history} onClose={()=>setHistory(null)}/>}
  {copying&&<CopyChecklist checklist={copying} onClose={()=>setCopying(null)} onCopied={onChanged}/>}
 </div>;
}

/**
 * Tidy-up list (option L): things set up twice or not set up fully, each with one button to fix it.
 * It only edits or turns off existing items; it never deletes anything or any record.
 */
export function tidyIssues(setup:KitchenSetupData,depts:Dept[]){
 const issues:{key:string;text:string;fix:'equipment'|'checklist'|'off';equipment?:Equipment;checklist?:Checklist}[]=[];
 const lists=setup.checklists.filter(c=>c.active);
 const seen=new Map<string,Checklist>();
 for(const c of lists){
  const key=`${deptOf(c.departmentId,depts)}|${c.templateKey?'t:'+c.templateKey:'n:'+c.kind+':'+c.name.trim().toLowerCase()}`;
  const first=seen.get(key);
  if(first)issues.push({key:'dup'+c.id,text:`“${c.name}” looks like the same checklist as “${first.name}” in this department, so staff would see it twice.`,fix:'off',checklist:c});
  else seen.set(key,c);
 }
 for(const c of lists.filter(c=>c.schedule.frequency==='NONE'))issues.push({key:'ns'+c.id,text:`“${c.name}” has no schedule, so it is never due on Daily tasks.`,fix:'checklist',checklist:c});
 for(const e of setup.equipment.filter(e=>e.active&&!isMeter(e.kind))){
  if(!e.checks.length)issues.push({key:'nc'+e.id,text:`${e.name} has no AM or PM check, so it is never on Daily tasks.`,fix:'equipment',equipment:e});
  else if(e.checks.some(c=>c.name!=='AM'&&c.name!=='PM'))issues.push({key:'nm'+e.id,text:`${e.name} uses old check names (${e.checks.map(c=>c.name).join(', ')}). Open it and save to use AM and PM.`,fix:'equipment',equipment:e});
 }
 const plans=(setup.plans||[]).filter(p=>p.active&&p.use==='ROUTINE');
 for(const e of setup.equipment.filter(e=>e.active&&isMeter(e.kind))){
  const kind=e.kind==='PH_METER'?'PH_CALIBRATION':'PROBE_CALIBRATION';
  if(!plans.some(p=>p.kind===kind&&deptOf(p.departmentId,depts)===deptOf(e.departmentId,depts)))issues.push({key:'cal'+e.id,text:`${e.name} has no monthly calibration set.`,fix:'equipment',equipment:e});
 }
 return issues;
}
function TidyUp({setup,onEditEquipment,onEditChecklist,onChanged}:{setup:KitchenSetupData;onEditEquipment:(e:Equipment)=>void;onEditChecklist:(c:Checklist)=>void;onChanged:()=>void}){
 const depts=useDepartments(),action=useAction(),[open,setOpen]=useState(false);
 const issues=tidyIssues(setup,depts.list);
 if(!issues.length)return null;
 const turnOff=(c:Checklist)=>void action.run(async()=>{await ks({action:'ks-checklist-save',expectedVersion:c.version,checklist:{...c,active:false,changeNote:'Turned off: same as another checklist (tidy-up)'}});onChanged();},'Turned off. Its records are kept.');
 return <details className="ks-tidy h-notice" open={open} onToggle={e=>setOpen((e.target as HTMLDetailsElement).open)}>
  <summary><strong>Tidy up: {issues.length} {issues.length===1?'thing needs':'things need'} a look</strong> · items set up twice or not fully set up</summary>
  <ul className="ks-rows">{issues.map(i=><li key={i.key} className="ks-frow"><div className="ks-frow-text"><span>{i.text}</span></div><div className="ks-frow-side">
   {i.fix==='off'&&i.checklist&&<Button variant="secondary" busy={action.busy} onClick={()=>turnOff(i.checklist!)}>Turn this one off</Button>}
   {i.checklist&&<Button variant="quiet" onClick={()=>onEditChecklist(i.checklist!)}>Edit</Button>}
   {i.equipment&&<Button variant="quiet" onClick={()=>onEditEquipment(i.equipment!)}>Fix</Button>}
  </div></li>)}</ul>
  {action.feedback}
 </details>;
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
export const checklistFromTemplate=(t:WorkbookTemplate,branchId:string):Checklist=>({...blankChecklist(branchId),name:t.name,kind:t.kind,templateKey:t.key,schedule:templateSchedule(t),items:t.items.map(i=>({...i,id:newItemId(),draftMin:null,draftMax:null}))});
export function scheduleText(s:Schedule){
 if(s.frequency==='NONE')return 'Not scheduled';
 const when=s.frequency==='DAILY'?'Every day':s.frequency==='WEEKLY'?s.weekdays.map(d=>weekdayNames[d]).join(', '):`Day ${s.monthDay} of each month`;
 return `${when} · ${s.dueFrom?s.dueFrom+'–':'by '}${s.dueBy}`;
}

function LimitInputs({min,max,setMin,setMax,unit='°C'}:{min:string;max:string;setMin:(v:string)=>void;setMax:(v:string)=>void;unit?:string}){
 return <div className="h-form-grid"><Field label={`Draft minimum (${unit})`} hint="Leave blank for none."><input type="number" step="0.1" value={min} onChange={e=>setMin(e.target.value)}/></Field><Field label={`Draft maximum (${unit})`} hint={AWAITING_HACCP}><input type="number" step="0.1" value={max} onChange={e=>setMax(e.target.value)}/></Field></div>;
}
/** AM and PM ticks for the daily readings (owner, 9 Dec 2026): the only two check names, one rule for which is which. */
const AM_DEFAULT={name:'AM',dueFrom:'08:00',dueBy:'11:00'},PM_DEFAULT={name:'PM',dueFrom:'17:00',dueBy:'20:00'};
/** Old check names (Morning, Opening, Lunch, Afternoon, Closing) become AM or PM by the same 12 noon rule, keeping their times. */
export function amPmChecks(checks:DueWindow[]):{am:DueWindow|null;pm:DueWindow|null;dropped:DueWindow[]}{
 const am=checks.filter(c=>periodOfWindow(c.dueFrom,c.dueBy)==='AM'),pm=checks.filter(c=>periodOfWindow(c.dueFrom,c.dueBy)==='PM');
 return {am:am[0]?{...am[0],name:'AM'}:null,pm:pm[0]?{...pm[0],name:'PM'}:null,dropped:[...am.slice(1),...pm.slice(1)]};
}
function CheckTick({label,value,fallback,onChange}:{label:string;value:DueWindow|null;fallback:DueWindow;onChange:(v:DueWindow|null)=>void}){
 return <div className="ks-window"><label className="h-check"><input type="checkbox" checked={!!value} onChange={e=>onChange(e.target.checked?fallback:null)}/>{label}</label>
  {value&&<><Field label="Due from"><input type="time" value={value.dueFrom} onChange={e=>onChange({...value,dueFrom:e.target.value})}/></Field><Field label="Due by"><input type="time" required value={value.dueBy} onChange={e=>onChange({...value,dueBy:e.target.value})}/></Field></>}
 </div>;
}

/**
 * The one equipment editor (option I). Fridges, freezers, hot holding and dishwashers get AM and PM ticks.
 * Probes and pH meters get monthly calibration here, saved as the department's calibration routine (moved from Scheduled routines, not copied).
 */
export function EquipmentEditor({value,calibration,plans=[],onClose,onSaved}:{value:Equipment;calibration?:ProcessPlan;plans?:ProcessPlan[];onClose:()=>void;onSaved:()=>void}){
 const depts=useDepartments(),action=useAction(),[e,setE]=useState(()=>({...value,departmentId:value.departmentId||(value.version?'':newItemDept(depts))})),[min,setMin]=useState(draft(value.draftMin)),[max,setMax]=useState(draft(value.draftMax));
 const start=amPmChecks(value.checks),[am,setAm]=useState<DueWindow|null>(value.version?start.am:AM_DEFAULT),[pm,setPm]=useState<DueWindow|null>(value.version?start.pm:PM_DEFAULT);
 const [cal,setCal]=useState(()=>({on:value.version?!!calibration:true,day:calibration?.schedule.monthDay??1,dueBy:calibration?.checks[0]?.dueBy||'23:00'}));
 const set=(patch:Partial<Equipment>)=>setE(x=>({...x,...patch}));
 const meter=isMeter(e.kind);
 const save=(ev:React.FormEvent)=>{ev.preventDefault();void action.run(async()=>{
  const checks=meter?[]:[am,pm].filter((x):x is DueWindow=>!!x);
  await ks({action:'ks-equipment-save',expectedVersion:value.version,equipment:{...e,checks,draftMin:numberOrNull(min),draftMax:numberOrNull(max)}});
  if(meter){
   const kind=e.kind==='PH_METER'?'PH_CALIBRATION':'PROBE_CALIBRATION';
   const dept=deptOf(e.departmentId,depts.list);
   const plan=plans.find(p=>p.use==='ROUTINE'&&p.kind===kind&&deptOf(p.departmentId,depts.list)===dept);
   const schedule={...emptySchedule(),frequency:'MONTHLY' as const,monthDay:cal.day};
   if(cal.on)await ks({action:'ks-plan-save',expectedVersion:plan?.version||0,plan:{...(plan||{...blankPlan('ROUTINE',e.branchId,e.departmentId||''),name:kind==='PH_CALIBRATION'?'pH meter calibration':'Thermometer calibration',kind}),active:true,schedule,checks:[{name:'Check',dueFrom:'',dueBy:cal.dueBy}]}});
   else if(plan?.active)await ks({action:'ks-plan-save',expectedVersion:plan.version,plan:{...plan,active:false}});
  }
  onSaved();
 },'Equipment saved.');};
 return <Modal title={value.version?`Edit ${value.name}`:'Add equipment'} wide onClose={onClose}><form onSubmit={save}>
  <div className="h-form-grid"><Field label="Name"><input required maxLength={80} value={e.name} onChange={x=>set({name:x.target.value})} placeholder="e.g. Walk-in fridge"/></Field>
   <DepartmentPicker value={e.departmentId} onChange={id=>set({departmentId:id})}/>
   <Field label="Type"><select value={e.kind} onChange={x=>set({kind:x.target.value as EquipmentKind})}>{Object.entries(equipmentKinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>
   <Field label="Location (optional)"><input maxLength={80} value={e.location} onChange={x=>set({location:x.target.value})}/></Field>
   {!meter&&<Field label="Responsible role"><RolePicker value={e.responsibleRole} onChange={v=>set({responsibleRole:v})}/></Field>}</div>
  {!meter&&<><LimitInputs min={min} max={max} setMin={setMin} setMax={setMax}/><p className="h-muted">Draft limits only flag readings for follow-up. They are not approved HACCP limits.</p>
   <fieldset className="ks-section"><legend>Daily readings</legend>
    <CheckTick label="AM reading" value={am} fallback={AM_DEFAULT} onChange={setAm}/>
    <CheckTick label="PM reading" value={pm} fallback={PM_DEFAULT} onChange={setPm}/>
    <p className="h-muted">AM checks start before 12 noon. Staff do them on Daily tasks with the AM or PM walk-round.{start.dropped.length?` Extra check times (${start.dropped.map(c=>c.name).join(', ')}) are dropped when you save.`:''}</p>
   </fieldset></>}
  {meter&&<fieldset className="ks-section"><legend>Calibration</legend>
   <label className="h-check"><input type="checkbox" checked={cal.on} onChange={x=>setCal(c=>({...c,on:x.target.checked}))}/>Calibrate every month (a Monthly task on Daily tasks)</label>
   {cal.on&&<div className="h-form-grid"><Field label="Day of the month" hint="Short months use their last day."><input type="number" min={1} max={31} required value={cal.day} onChange={x=>setCal(c=>({...c,day:Number(x.target.value)||1}))}/></Field>
    <Field label="Due by"><input type="time" required value={cal.dueBy} onChange={x=>setCal(c=>({...c,dueBy:x.target.value}))}/></Field></div>}
   <p className="h-muted">One calibration task covers every {e.kind==='PH_METER'?'pH meter':'probe'} in this department.</p>
  </fieldset>}
  <label className="h-check"><input type="checkbox" checked={e.active} onChange={x=>set({active:x.target.checked})}/>In use</label>
  {action.feedback}<div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save equipment</Button></div>
 </form></Modal>;
}

/**
 * The one checklist editor (option H): name, department, type, branches, tasks, how often, day and due time, the H&T form it
 * replaces and, for an uploaded form, the original file. Every page that adds or edits a checklist opens this one.
 */
export function ChecklistEditor({value,branches,global,onClose,onSaved,sourceFile}:{value:Checklist;branches:Branch[];global:boolean;onClose:()=>void;onSaved:()=>void;sourceFile?:SourceFile}){
 const depts=useDepartments(),action=useAction(),[c,setC]=useState<Checklist>(()=>({...value,changeNote:'',departmentId:value.departmentId||(value.version?'':newItemDept(depts))})),[limits,setLimits]=useState<Record<string,{min:string;max:string}>>(()=>Object.fromEntries(value.items.map(i=>[i.id,{min:draft(i.draftMin),max:draft(i.draftMax)}])));
 const set=(patch:Partial<Checklist>)=>setC(x=>({...x,...patch}));
 const setItem=(id:string,patch:Partial<ChecklistItem>)=>set({items:c.items.map(i=>i.id===id?{...i,...patch}:i)});
 const setSchedule=(patch:Partial<Schedule>)=>set({schedule:{...c.schedule,...patch}});
 const move=(index:number,by:number)=>{const items=[...c.items];const [x]=items.splice(index,1);items.splice(index+by,0,x);set({items});};
 const add=()=>{const id=newItemId();setLimits(l=>({...l,[id]:{min:'',max:''}}));set({items:[...c.items,{id,section:c.items.at(-1)?.section||'',label:'',answer:'YES_NO',required:true,expected:'YES',draftMin:null,draftMax:null,supplement:false}]});};
 // Kept across a failed save so a retry does not store the original file twice.
 const [sourceDocId,setSourceDocId]=useState(value.sourceDocId||''),[copyOpen,setCopyOpen]=useState(false);
 const forms=WORKBOOK_TEMPLATES.filter(t=>templateFitsChecklist(t,{...value,kind:c.kind}));
 const save=(ev:React.FormEvent)=>{ev.preventDefault();void action.run(async()=>{
  let docId=sourceDocId;
  if(sourceFile&&!docId){
   const requestId=newRequestId();
   await ks({action:'ks-doc-upload',requestId,title:`Original form: ${c.name}`.slice(0,120),category:ORIGINAL_FORMS_FOLDER,branchIds:c.branchIds,fileName:sourceFile.fileName,mime:sourceFile.mime,base64:sourceFile.base64});
   docId=`d_${requestId}`;setSourceDocId(docId);
  }
  await ks({action:'ks-checklist-save',expectedVersion:value.version,checklist:{...c,...(docId?{sourceDocId:docId}:{}),items:c.items.map(i=>({...i,draftMin:numberOrNull(limits[i.id]?.min||''),draftMax:numberOrNull(limits[i.id]?.max||'')}))}});onSaved();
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
  {forms.length>0&&<Field label="Replaces H&amp;T form" hint="Lists this checklist under the H&T form's name in Forms covered, so it is not listed twice."><select value={c.templateKey||''} onChange={e=>set({templateKey:e.target.value})}><option value="">None (our own form)</option>{forms.map(t=><option key={t.key} value={t.key}>{t.name} ({t.frequency})</option>)}</select></Field>}
  {sourceFile&&<p className="h-notice">Made from your uploaded form “{sourceFile.fileName}”. Check every task against it. When you save, the original file is kept in Documents › {ORIGINAL_FORMS_FOLDER}.</p>}
  {!sourceFile&&value.sourceDocId&&<p className="h-muted">Made from an uploaded form. The original is in Documents › {ORIGINAL_FORMS_FOLDER}.</p>}
  <label className="h-check"><input type="checkbox" checked={c.active} onChange={e=>set({active:e.target.checked})}/>In use</label>
  {value.version>0&&<Field label="What changed in this version?"><input required maxLength={300} value={c.changeNote} onChange={e=>set({changeNote:e.target.value})}/></Field>}
  <p className="h-muted">Saving creates version {value.version+1}. The procedure stays “{AWAITING_HACCP}” until a qualified person approves it.</p>
  {action.feedback}<div className="h-dialog-foot">{value.version>0&&value.active&&value.branchIds.length>0&&<Button type="button" variant="secondary" onClick={()=>setCopyOpen(true)}>Copy to other branches…</Button>}<Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy} disabled={!c.items.length}>Save new version</Button></div>
 </form>{copyOpen&&<CopyChecklist checklist={value} onClose={()=>setCopyOpen(false)} onCopied={()=>{}}/>}</Modal>;
}

function TemplatePicker({existing,onClose,onPick}:{existing:string[];onClose:()=>void;onPick:(t:WorkbookTemplate)=>void}){
 return <Modal title="Start from the H&T workbook" wide onClose={onClose}>
  <p className="h-muted">These forms come from the H&amp;T HACCP workbook (HACCP Form2016.xlsx, printed September 2014). Picking one opens it in the editor so you can check the wording, choose branches and set a schedule before saving. Nothing is saved until you press Save. Every form stays “{AWAITING_HACCP}”.</p>
  <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Form</th><th>How often (workbook)</th><th>Checks</th><th/></tr></thead><tbody>{WORKBOOK_TEMPLATES.map(t=><tr key={t.key}>
   <td><strong>{t.name}</strong><small>{t.note}</small>{(existing.includes(t.name)||existing.includes(t.key))&&<Tag tone="amber">Already added</Tag>}</td><td>{t.frequency}</td><td>{t.items.length}</td>
   <td className="number"><Button variant="secondary" onClick={()=>onPick(t)}>Use this form</Button></td></tr>)}</tbody></table></div>
  <p className="h-muted">Fridge readings, probes and pH meters are set up under Equipment; cooking and rice pH under Cooking and rice. Staff record all of them on Daily tasks.</p>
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
