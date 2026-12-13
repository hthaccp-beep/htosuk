import React,{useEffect,useMemo,useState} from 'react';
import {tr} from './i18n';
import {Button,Field,Modal,Panel,StillToDo,Tag,useAction} from './ui';
import {ks,ksSave,newItemId,newRequestId,type KitchenSetupData} from './kitchenApi';
import {useAppStore} from '../../store';
import {photoRuleLabels,type PhotoRule,COOK_KINDS,FREE_MIN_DEFAULT,ROUTINE_KINDS,emptySchedule,processKinds,weekdayNames,type DueWindow,type PlanItem,type ProcessKind,type ProcessPlan,type Task} from '../../shared/kitchen-safety';
import {ChecklistBranches} from './KitchenBranches';
import {DepartmentPicker,DeptTag,deptOf,newItemDept,useDepartments,type Dept} from './KitchenDepartments';

/**
 * Stage 2 (owner, 9 Dec 2026): cooking methods the manager names, each with its items set per weekday,
 * days when staff choose what they cook (at least 3), and scheduled routines such as monthly calibration
 * and rice pH AM and PM. Staff only enter the time and the temperature from Daily tasks.
 */
const cookLabels:Record<string,string>={COOKING:'Cooking',REHEATING:'Reheating',HOT_HOLDING:'Hot holding',COLD_HOLDING:'Cold holding'};
const routineLabels:Record<string,string>={PROBE_CALIBRATION:'Thermometer (probe) calibration',PH_CALIBRATION:'pH meter calibration',RICE_PH:'Sushi rice pH and temperature'};
// Monday first, as staff read a week.
const WEEK=[1,2,3,4,5,6,0];

export const blankPlan=(use:ProcessPlan['use'],branchId:string,departmentId=''):ProcessPlan=>({id:newItemId(),use,name:'',kind:use==='COOKING'?'COOKING':'PROBE_CALIBRATION',branchIds:[branchId],departmentId,active:true,
 items:[],freeDays:use==='COOKING'?[5]:[],freeMin:FREE_MIN_DEFAULT,schedule:use==='ROUTINE'?{...emptySchedule(),frequency:'MONTHLY',monthDay:1}:emptySchedule(),
 checks:use==='ROUTINE'?[{name:'Check',dueFrom:'',dueBy:'23:00'}]:[],version:0,updatedAt:'',updatedBy:'',updatedByName:''});

/** The three routines the owner asked for, ready to save: thermometer (Kitchen) and pH meter (Sushi) monthly, rice pH AM and PM (Sushi). */
export function suggestedRoutines(branchId:string,depts:Dept[]):ProcessPlan[]{
 const dept=(name:RegExp)=>depts.find(d=>name.test(d.name))?.id||'';
 const monthly=(name:string,kind:ProcessKind,d:string)=>({...blankPlan('ROUTINE',branchId,d),name,kind});
 return [monthly('Thermometer calibration','PROBE_CALIBRATION',dept(/kitchen/i)),monthly('pH meter calibration','PH_CALIBRATION',dept(/sushi/i)),
  {...blankPlan('ROUTINE',branchId,dept(/sushi/i)),name:'Rice pH',kind:'RICE_PH',schedule:{...emptySchedule(),frequency:'DAILY'},checks:[{name:'AM',dueFrom:'10:00',dueBy:'12:00'},{name:'PM',dueFrom:'17:00',dueBy:'19:00'}]}];
}

function Days({value,onChange,label,disabled=[]}:{value:number[];onChange:(next:number[])=>void;label:string;disabled?:number[]}){
 return <span className="rt-toggle ks-days" role="group" aria-label={label}>{WEEK.map(d=>{const on=value.includes(d),off=disabled.includes(d);return <button key={d} type="button" aria-pressed={on} disabled={off} title={off?tr('Staff choose on this day'):undefined}
  className={on?'on':''} onClick={()=>onChange(on?value.filter(x=>x!==d):[...value,d].sort())}>{weekdayNames[d]}</button>;})}</span>;
}
type MenuDish={id:string;name:string;category:string};
/** Stage 4: dishes from Menu & Recipes, so managers pick their own menu instead of typing each item. Empty when the menu has none or cannot be read. */
export function useMenuDishes(){
 const [dishes,setDishes]=useState<MenuDish[]>([]);
 useEffect(()=>{let live=true;ks({action:'ks-allergens'}).then((r:any)=>{if(live)setDishes((r?.dishes||[]).filter((d:any)=>d.name).map((d:any)=>({id:d.id,name:d.name,category:d.category||'Other'})));}).catch(()=>{});return()=>{live=false;};},[]);
 return dishes;
}

function MenuPicker({dishes,taken,onAdd,onClose}:{dishes:MenuDish[];taken:string[];onAdd:(names:string[])=>void;onClose:()=>void}){
 const [q,setQ]=useState(''),[picked,setPicked]=useState<string[]>([]);
 const have=new Set(taken.map(t=>t.trim().toLowerCase()));
 const groups=useMemo(()=>{const m=new Map<string,MenuDish[]>();for(const d of dishes){if(q&&!d.name.toLowerCase().includes(q.toLowerCase()))continue;m.set(d.category,[...(m.get(d.category)||[]),d]);}return [...m];},[dishes,q]);
 return <Modal title={tr('Add dishes from your menu')} onClose={onClose}>
  <Field label={tr('Search')}><input type="search" value={q} onChange={e=>setQ(e.target.value)} placeholder={tr('Dish name')}/></Field>
  <div className="ks-menu-pick">{groups.length?groups.map(([cat,list])=><fieldset key={cat}><legend>{cat}</legend>{list.map(d=>{const added=have.has(d.name.trim().toLowerCase());
   return <label key={d.id} className="h-check"><input type="checkbox" disabled={added} checked={added||picked.includes(d.name)} onChange={e=>setPicked(p=>e.target.checked?[...p,d.name]:p.filter(x=>x!==d.name))}/>{d.name}{added&&<span className="h-muted"> ({tr('already added')})</span>}</label>;})}</fieldset>)
   :<p className="h-muted">{tr('No dishes match.')}</p>}</div>
  <div className="h-dialog-foot lf-foot"><Button className="rt-save" disabled={!picked.length} onClick={()=>onAdd(picked)}>{picked.length===1?tr('Add 1 dish'):picked.length?tr('Add {n} dishes',{n:picked.length}):tr('Add dishes')}</Button></div>
  <StillToDo items={[!picked.length&&'tick the dishes to add']}/>
 </Modal>;
}

const daysText=(days:number[])=>days.length===7?'Every day':days.length?WEEK.filter(d=>days.includes(d)).map(d=>weekdayNames[d]).join(', '):'No days';

export function CookingPlanEditor({value,onClose,onSaved}:{value:ProcessPlan;onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),depts=useDepartments();
 const [name,setName]=useState(value.name),[kind,setKind]=useState<ProcessKind>(value.kind),[branchIds,setBranchIds]=useState(value.branchIds);
 const [departmentId,setDepartmentId]=useState(()=>value.departmentId||(value.version?deptOf('',depts.list):newItemDept(depts)));
 const [items,setItems]=useState<PlanItem[]>(()=>value.items.length?value.items:[{id:newItemId(),name:'',weekdays:[1,2,3,4,6,0]}]);
 const [freeDays,setFreeDays]=useState(value.freeDays),[freeMin,setFreeMin]=useState(String(value.freeMin||FREE_MIN_DEFAULT)),[active,setActive]=useState(value.active);
 const set=(id:string,patch:Partial<PlanItem>)=>setItems(list=>list.map(i=>i.id===id?{...i,...patch}:i));
 const dishes=useMenuDishes(),[picking,setPicking]=useState(false);
 const addDishes=(names:string[])=>{setItems(list=>[...list.filter(i=>i.name.trim()),...names.map(n=>({id:newItemId(),name:n,weekdays:WEEK.filter(d=>!freeDays.includes(d))}))]);setPicking(false);};
 const save=()=>void action.run(async()=>{
  const kept=items.map(i=>({...i,name:i.name.trim(),weekdays:i.weekdays.filter(d=>!freeDays.includes(d))})).filter(i=>i.name);
  await ks({action:'ks-plan-save',expectedVersion:value.version,plan:{...value,name:name.trim(),kind,branchIds,departmentId,items:kept,freeDays,freeMin:Number(freeMin),active}});
  onSaved();
 },'Saved.');
 return <Modal title={value.version?`Edit ${value.name}`:tr('New cooking method')} wide className="ks-form-page lf-form" onClose={onClose}>
  <p className="h-muted">{tr('Add the items you make with this method and tick the days each is made. On the days staff choose, they pick what they cook and record at least the minimum. Staff only enter the time and the temperature.')}</p>
  <div className="h-form-grid">
   <Field label={tr('Method name')}><input required maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder={tr('e.g. Cooking, Reheat, Hot holding')}/></Field>
   <Field label={tr('Records as')} hint={tr('Sets which draft temperature limit is used.')}><select value={kind} onChange={e=>setKind(e.target.value as ProcessKind)}>{COOK_KINDS.map(k=><option key={k} value={k}>{cookLabels[k]}</option>)}</select></Field>
  </div>
  <h3 className="ks-sub">{tr('Items')}</h3>
  <ol className="rt-tasks ks-plan-items">{items.map((i,n)=><li key={i.id}>
   <span className="rt-num">{n+1}</span>
   <div className="ks-plan-item">
    <label className="rt-edit"><span className="sr-only">{tr('Item name')}</span><input maxLength={120} list="ks-menu-dishes" value={i.name} placeholder={tr('Item, e.g. Chicken katsu')} onChange={e=>set(i.id,{name:e.target.value})}/></label>
    <Days label={`Days ${i.name||'this item'} is made`} value={i.weekdays.filter(d=>!freeDays.includes(d))} disabled={freeDays} onChange={w=>set(i.id,{weekdays:w})}/>
   </div>
   <Button variant="quiet" aria-label={`Remove ${i.name||'item'}`} onClick={()=>setItems(list=>list.filter(x=>x.id!==i.id))}>🗑</Button>
  </li>)}</ol>
  <datalist id="ks-menu-dishes">{dishes.map(d=><option key={d.id} value={d.name}/>)}</datalist>
  <div className="ks-plan-add"><Button variant="quiet" onClick={()=>setItems(list=>[...list,{id:newItemId(),name:'',weekdays:WEEK.filter(d=>!freeDays.includes(d))}])}>{tr('+ Add another item')}</Button>
   {dishes.length>0&&<Button variant="quiet" onClick={()=>setPicking(true)}>{tr('+ Add from your menu')}</Button>}</div>
  {picking&&<MenuPicker dishes={dishes} taken={items.map(i=>i.name)} onAdd={addDishes} onClose={()=>setPicking(false)}/>}
  <h3 className="ks-sub">{tr('Days staff choose')}</h3>
  <div className="ks-plan-free"><Days label={tr('Days staff choose what they cook')} value={freeDays} onChange={setFreeDays}/>
   <Field label={tr('At least')}><input type="number" min={1} max={20} value={freeMin} onChange={e=>setFreeMin(e.target.value)}/></Field></div>
  <DepartmentPicker value={departmentId} onChange={setDepartmentId}/>
  <ChecklistBranches value={branchIds} onChange={setBranchIds}/>
  {value.version>0&&<label className="h-check"><input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)}/>{tr('In use')}</label>}
  {action.feedback}
  <div className="h-dialog-foot lf-foot"><Button className="rt-save" onClick={save} busy={action.busy}>{tr('Save')}</Button></div>
 </Modal>;
}

export function RoutinePlanEditor({value,onClose,onSaved}:{value:ProcessPlan;onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),depts=useDepartments();
 const [name,setName]=useState(value.name),[kind,setKind]=useState<ProcessKind>(value.kind),[branchIds,setBranchIds]=useState(value.branchIds),[active,setActive]=useState(value.active);
 const [departmentId,setDepartmentId]=useState(()=>value.departmentId||(value.version?deptOf('',depts.list):newItemDept(depts)));
 const [schedule,setSchedule]=useState(value.schedule),[checks,setChecks]=useState<DueWindow[]>(value.checks.length?value.checks:[{name:'Check',dueFrom:'',dueBy:'23:00'}]);
 const daily=schedule.frequency==='DAILY';
 const setCheck=(n:number,patch:Partial<DueWindow>)=>setChecks(list=>list.map((c,i)=>i===n?{...c,...patch}:c));
 const save=()=>void action.run(async()=>{
  await ks({action:'ks-plan-save',expectedVersion:value.version,plan:{...value,name:name.trim(),kind,branchIds,departmentId,schedule,checks:daily?checks:checks.slice(0,1),active}});
  onSaved();
 },'Saved.');
 return <Modal title={value.version?`Edit ${value.name}`:tr('New scheduled routine')} wide className="ks-form-page lf-form" onClose={onClose}>
  <div className="h-form-grid">
   <Field label={tr('Name')}><input required maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder={tr('e.g. Thermometer calibration')}/></Field>
   <Field label={tr('Record')}><select value={kind} onChange={e=>setKind(e.target.value as ProcessKind)}>{ROUTINE_KINDS.filter(k=>k==='RICE_PH'||k===value.kind).map(k=><option key={k} value={k}>{routineLabels[k]}</option>)}</select></Field>
   <Field label={tr('How often')}><select value={schedule.frequency} onChange={e=>setSchedule(s=>({...s,frequency:e.target.value as any,weekdays:e.target.value==='WEEKLY'?(s.weekdays.length?s.weekdays:[1]):[],monthDay:e.target.value==='MONTHLY'?(s.monthDay||1):null}))}>
    <option value="DAILY">{tr('Every day')}</option><option value="WEEKLY">{tr('Weekly')}</option><option value="MONTHLY">{tr('Monthly')}</option></select></Field>
   {schedule.frequency==='MONTHLY'&&<Field label={tr('Day of the month')}><input type="number" min={1} max={31} value={schedule.monthDay||1} onChange={e=>setSchedule(s=>({...s,monthDay:Number(e.target.value)}))}/></Field>}
  </div>
  {schedule.frequency==='WEEKLY'&&<Days label={tr('Weekday')} value={schedule.weekdays} onChange={w=>setSchedule(s=>({...s,weekdays:w}))}/>}
  <h3 className="ks-sub">{daily?tr('Check times'):tr('Due by')}</h3>
  <ol className="rt-tasks">{(daily?checks:checks.slice(0,1)).map((c,n)=><li key={n}><div className="h-form-grid ks-plan-check">
   {daily&&<Field label={tr('Name')}><input maxLength={40} value={c.name} onChange={e=>setCheck(n,{name:e.target.value})} placeholder={tr('AM')}/></Field>}
   <Field label={tr('Due from (optional)')}><input type="time" value={c.dueFrom} onChange={e=>setCheck(n,{dueFrom:e.target.value})}/></Field>
   <Field label={tr('Due by')}><input type="time" required value={c.dueBy} onChange={e=>setCheck(n,{dueBy:e.target.value})}/></Field></div>
   {daily&&checks.length>1&&<Button variant="quiet" aria-label={`Remove ${c.name}`} onClick={()=>setChecks(list=>list.filter((_,i)=>i!==n))}>🗑</Button>}</li>)}</ol>
  {daily&&checks.length<4&&<Button variant="quiet" onClick={()=>setChecks(list=>[...list,{name:list.length===1?'PM':`Check ${list.length+1}`,dueFrom:'',dueBy:'19:00'}])}>{tr('+ Add another time')}</Button>}
  {!daily&&<p className="h-muted">{schedule.frequency==='WEEKLY'?tr('Shown under Weekly task on its day. If it is not done that day it carries over for up to 3 days.'):tr('Shown under Monthly task on its day. If it is not done that day it carries over for up to 3 days.')}</p>}
  <DepartmentPicker value={departmentId} onChange={setDepartmentId}/>
  <ChecklistBranches value={branchIds} onChange={setBranchIds}/>
  {value.version>0&&<label className="h-check"><input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)}/>{tr('In use')}</label>}
  {action.feedback}
  <div className="h-dialog-foot lf-foot"><Button className="rt-save" onClick={save} busy={action.busy}>{tr('Save')}</Button></div>
 </Modal>;
}

const routineWhen=(p:ProcessPlan)=>{
 const s=p.schedule,times=p.checks.map(c=>`${c.name==='Check'?'':c.name+' '}${c.dueFrom?c.dueFrom+'–':'by '}${c.dueBy}`).join(', ');
 return s.frequency==='MONTHLY'?`Monthly on day ${s.monthDay}, ${times}`:s.frequency==='WEEKLY'?`Weekly on ${daysText(s.weekdays)}, ${times}`:`Every day: ${times}`;
};

/** Branch settings: cooking methods and scheduled routines, filtered by department like fridges and checklists. */
export function PlansPanel({branchId,setup,onChanged}:{branchId:string;setup:KitchenSetupData;onChanged:()=>void}){
 const depts=useDepartments(),inDept=(id:string|undefined)=>!depts.filter||deptOf(id,depts.list)===depts.filter;
 const [editing,setEditing]=useState<ProcessPlan|null>(null),add=useAction();
 const plans=(setup.plans||[]).filter(p=>inDept(p.departmentId));
 // Calibration is set on each probe or pH meter in Equipment (one-flow change, 9 Dec 2026), so it is not listed here twice.
 const cooking=plans.filter(p=>p.use==='COOKING'),routines=plans.filter(p=>p.use==='ROUTINE'&&p.kind==='RICE_PH');
 const missing=suggestedRoutines(branchId,depts.list).filter(s=>s.kind==='RICE_PH'&&!(setup.plans||[]).some(p=>p.use==='ROUTINE'&&p.kind===s.kind));
 const addSuggested=()=>void add.run(async()=>{for(const p of missing)await ks({action:'ks-plan-save',expectedVersion:0,plan:p});onChanged();},'Added.');
 const done=()=>{setEditing(null);onChanged();};
 return <>
  <Panel title={tr('Cooking methods and items')} subtitle="Your own methods (Cooking, Reheat, Hot holding…) with the items made on each day. They appear under Today’s cooking on Daily tasks and are missed if not recorded by closing."
   action={<Button onClick={()=>setEditing(blankPlan('COOKING',branchId,newItemDept(depts)))}>{tr('Add cooking method')}</Button>}>
   {cooking.length?<div className="h-table-wrap"><table className="h-table"><thead><tr><th>{tr('Method')}</th><th>{tr('Items and days')}</th><th>{tr('Staff choose')}</th><th/></tr></thead><tbody>{cooking.map(p=><tr key={p.id}>
    <td><strong>{p.name}</strong> <DeptTag id={p.departmentId}/><small>{processKinds[p.kind]}</small>{!p.active&&<Tag>{tr('Not in use')}</Tag>}</td>
    <td>{p.items.length?p.items.map(i=><div key={i.id}>{i.name} <small>{daysText(i.weekdays)}</small></div>):<span className="h-muted">{tr('No set items')}</span>}</td>
    <td>{p.freeDays.length?`${daysText(p.freeDays)}, at least ${p.freeMin}`:'—'}</td>
    <td className="number"><Button variant="quiet" onClick={()=>setEditing(p)}>{tr('Edit')}</Button></td></tr>)}</tbody></table></div>:<p className="ks-pad h-muted">{tr('No cooking methods yet.')}</p>}
  </Panel>
  <Panel title={tr('Sushi rice pH')} subtitle="Rice pH and temperature as AM and PM due tasks. Probe and pH meter calibration are set on each item in Equipment."
   action={<div className="h-actions">{missing.length>0&&<Button variant="secondary" busy={add.busy} onClick={addSuggested}>{tr('Add {list}',{list:missing.map(m=>m.name.toLowerCase()).join(', ')})}</Button>}<Button onClick={()=>setEditing({...blankPlan('ROUTINE',branchId,newItemDept(depts)),name:'Rice pH',kind:'RICE_PH',schedule:{...emptySchedule(),frequency:'DAILY'},checks:[{name:'AM',dueFrom:'10:00',dueBy:'12:00'},{name:'PM',dueFrom:'17:00',dueBy:'19:00'}]})}>{tr('Add rice pH')}</Button></div>}>
   {add.feedback}
   {routines.length?<div className="h-table-wrap"><table className="h-table"><thead><tr><th>{tr('Routine')}</th><th>{tr('When')}</th><th/></tr></thead><tbody>{routines.map(p=><tr key={p.id}>
    <td><strong>{p.name}</strong> <DeptTag id={p.departmentId}/><small>{routineLabels[p.kind]}</small>{!p.active&&<Tag>{tr('Not in use')}</Tag>}</td><td>{routineWhen(p)}</td>
    <td className="number"><Button variant="quiet" onClick={()=>setEditing(p)}>{tr('Edit')}</Button></td></tr>)}</tbody></table></div>:<p className="ks-pad h-muted">{tr('No rice pH checks yet.')}</p>}
  </Panel>
  {editing?.use==='COOKING'&&<CookingPlanEditor value={editing} onClose={()=>setEditing(null)} onSaved={done}/>}
  {editing?.use==='ROUTINE'&&<RoutinePlanEditor value={editing} onClose={()=>setEditing(null)} onSaved={done}/>}
 </>;
}

/** "Not made today" on a planned cooking item: a reason, no reading (owner, 9 Dec 2026). */
export function NotMadeDialog({branchId,task,onClose,onSaved}:{branchId:string;task:Task;onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),[requestId]=useState(newRequestId),[reason,setReason]=useState('');
 const reasons=['Sold out','Not on today','Enough left from earlier','Equipment not working'];
 const save=()=>void action.run(async()=>{
  if(reason.trim().length<3)throw new Error(tr('Say why it was not made.'));
  await ksSave({action:'ks-record',requestId,record:{type:'PROCESS',branchId,slot:task.slot,observedAt:new Date().toISOString(),process:{kind:task.processKind,product:task.product||task.title,notMade:reason.trim()}}},`${task.title}: not made`);
  onSaved();
 },'Saved.');
 return <Modal title={`${task.title}: not made today`} onClose={onClose}>
  <div className="lf-chips" role="radiogroup" aria-label={tr('Reason')}>{reasons.map(r=><label key={r} className={reason===r?'on':''}><input type="radio" name="reason" checked={reason===r} onChange={()=>setReason(r)}/>{r}</label>)}</div>
  <Field label={tr('Reason')}><input autoFocus maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
  {action.feedback}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>{tr('Cancel')}</Button><Button onClick={save} busy={action.busy}>{tr('Save')}</Button></div>
 </Modal>;
}

/** Photo rule per role (stage 3, owner 9 Dec 2026). Suggested: required only when a reading fails. */
export function PhotoRulesPanel({setup,global,onChanged}:{setup:KitchenSetupData;global:boolean;onChanged:()=>void}){
 const roles=useAppStore(s=>s.roles),action=useAction();
 const current=setup.photoRules||{byRole:{},version:0,updatedAt:'',updatedByName:''};
 const [rules,setRules]=useState<Record<string,string>>(current.byRole);
 const list=roles.length?roles:[{id:'STAFF',name:'Staff'},{id:'MANAGER',name:'Manager'}];
 return <Panel title={tr('Photos by role')} subtitle="Whether people in each role must add a photo when they save a check. Suggested: required only when something fails, so a manager can see the problem.">
  <div className="ks-pad"><div className="h-table-wrap"><table className="h-table ks-photo-rules"><thead><tr><th>{tr('Role')}</th><th>{tr('Photos')}</th></tr></thead><tbody>{list.map(r=><tr key={r.id}>
   <td>{r.name}</td><td><select aria-label={`Photos for ${r.name}`} disabled={!global} value={rules[r.id]||'OPTIONAL'} onChange={e=>setRules(x=>({...x,[r.id]:e.target.value}))}>{(Object.keys(photoRuleLabels) as PhotoRule[]).map(k=><option key={k} value={k}>{photoRuleLabels[k]}</option>)}</select></td></tr>)}</tbody></table></div>
   {global&&<div className="h-actions"><Button variant="secondary" onClick={()=>setRules(Object.fromEntries(list.map(r=>[r.id,'ON_FAIL'])))}>{tr('Use suggested for every role')}</Button>
    <Button busy={action.busy} onClick={()=>void action.run(async()=>{await ks({action:'ks-photo-rules-save',expectedVersion:current.version,byRole:rules});onChanged();},'Photo rules saved.')}>{tr('Save photo rules')}</Button></div>}
   {!global&&<p className="h-muted">{tr('Only the owner or an all-branches manager can change these.')}</p>}
   {current.version>0&&<p className="h-muted">{tr('Last changed by {name}.',{name:current.updatedByName})}</p>}
   {action.feedback}</div>
 </Panel>;
}
