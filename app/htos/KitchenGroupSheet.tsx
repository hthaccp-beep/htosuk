import React,{useState} from 'react';
import {tr,trLimit} from './i18n';
import {Button,Field,Modal,StillToDo,Tag,useAction} from './ui';
import {ksSave,localNow,newRequestId,toIso} from './kitchenApi';
import {ChecklistTasks,PhotoPicker,SafetyNote,needsAction,photoBody,photoMissing,usePhotoRule,type NewPhoto} from './KitchenForms';
import {answerException,limitLabel,outsideDraft,processKinds,taskStatusLabels,
  type Checklist,type Equipment,type ProcessKind,type ProcessPlan,type ProcessLimits,type Task,type TaskGroup,type TaskStatus} from '../../shared/kitchen-safety';

/**
 * One page for a whole group on Daily tasks (owner, 10 Dec 2026): every fridge, every checklist of a kind, or every
 * item of a cooking method, filled in together and saved with one button. Each line is saved as its own record with
 * its own slot, exactly as the single forms save it, so nothing is counted twice and reports stay the same.
 * Lines left empty are not saved and stay on the list.
 */
interface Line {product:string;batch:string;acid:string;ph:string;meter:string;value:string;action:string;remark:string;concern:boolean;photos:NewPhoto[];requestId:string;time:string;notMade:boolean;answers:Record<string,string>;remarks:Record<string,string>}
const blank=(meter=''):Line=>({product:'',batch:'',acid:'',ph:'',meter,value:'',action:'',remark:'',concern:false,photos:[],requestId:newRequestId(),time:'',notMade:false,answers:{},remarks:{}});
const tone:Record<TaskStatus,string>={DONE:'green',DONE_LATE:'amber',UPCOMING:'',DUE:'amber',OVERDUE:'red',MISSED:'red',FUTURE:''};
const num=(v:string)=>v.trim()===''?null:Number(v);
const hhmm=()=>localNow().slice(11,16);
/** Cooking methods and their draft limit, the same limits as the single cooking form. */
function cookLimit(kind:ProcessKind|undefined,L:ProcessLimits):{min:number|null;max:number|null}{
 switch(kind){
  case 'COOKING':return {min:L.cookingMin,max:null};
  case 'REHEATING':return {min:L.reheatingMin,max:null};
  case 'HOT_HOLDING':return {min:L.hotHoldMin,max:null};
  case 'COLD_HOLDING':return {min:null,max:L.coldHoldMax};
  default:return {min:null,max:null};
 }
}

export function GroupSheet({group,branchId,equipment,checklists,plans,limits,deptLabel,editable,onOpen,onClose,onSaved}:{group:TaskGroup;branchId:string;equipment:Equipment[];checklists:Checklist[];plans:ProcessPlan[];limits:ProcessLimits;deptLabel:string;editable:boolean;onOpen:(recordId:string)=>void;onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),photoRule=usePhotoRule();
 const free=group.kind==='FREE_COOKING'?group.tasks[0]:undefined,rice=group.kind==='RICE';
 // Rice pH: the department's pH meters, or pH strips. The first meter is picked for staff.
 const meters=[...equipment.filter(e=>e.active&&e.kind==='PH_METER'&&(!group.departmentId||!e.departmentId||e.departmentId===group.departmentId)).map(e=>e.name),'pH strips'];
 // Staff-choose days: blank lines for the items still needed (at least one), each saved with the plan's slot.
 const freeKey=(i:number)=>`${free!.slot}#${i}`;
 const [count,setCount]=useState(free?Math.max(1,(free.progress?.need||1)-(free.progress?.done||0)):0);
 const [lines,setLines]=useState<Record<string,Line>>(()=>Object.fromEntries((free?Array.from({length:count},(_,i)=>freeKey(i)):group.tasks.map(t=>t.slot)).map(k=>[k,blank(rice?meters[0]:'')])));
 const [saved,setSaved]=useState<string[]>([]),[remarking,setRemarking]=useState<string[]>([]),[observed,setObserved]=useState(localNow);
 const put=(slot:string,patch:Partial<Line>)=>setLines(l=>({...l,[slot]:{...(l[slot]||blank()),...patch}}));
 const addLine=()=>{setLines(l=>({...l,[freeKey(count)]:blank()}));setCount(c=>c+1);};
 /** The rows on the page: the group's tasks, or the blank lines of a staff-choose day (slot "k:plan:free#n", saved as "k:plan:free"). */
 const rows:Task[]=free?Array.from({length:count},(_,i)=>({...free,slot:freeKey(i),recordId:'',status:'DUE' as TaskStatus,product:lines[freeKey(i)]?.product||''})):group.tasks;
 const realSlot=(t:Task)=>t.slot.split('#')[0];
 const items=free?plans.find(p=>p.id===free.planId)?.items.map(i=>i.name)||[]:[];
 const isDone=(t:Task)=>!!t.recordId||saved.includes(t.slot);
 const open=rows.filter(t=>!isDone(t)&&editable&&(!!free||['DUE','OVERDUE','UPCOMING'].includes(t.status)));
 const unit=(t:Task)=>equipment.find(e=>e.id===t.equipmentId);
 const list=(t:Task)=>checklists.find(c=>c.id===t.checklistId);
 const L=cookLimit(group.tasks[0]?.processKind,limits);
 const phMax=limits.riceMaxPh;

 /** What is wrong on a line, if anything. A wrong line needs "what did you do straight away". */
 const problems=(t:Task):string[]=>{
  const l=lines[t.slot];if(!l)return [];
  if(group.kind==='EQUIPMENT'){const e=unit(t),v=num(l.value);return e&&v!=null&&Number.isFinite(v)&&outsideDraft(v,e.draftMin,e.draftMax)?[`${v}°C is outside the ${limitLabel(e.draftMin,e.draftMax).replace(/^Draft limit /,'draft limit of ').replace(/ · .*/,'')}`]:[];}
  if(rice){const v=num(l.ph);return v!=null&&Number.isFinite(v)&&phMax!=null&&v>phMax?[`pH ${v} is above the draft maximum of ${phMax}`]:[];}
  if(group.kind==='COOKING'||free){const v=num(l.value);return !l.notMade&&v!=null&&Number.isFinite(v)&&outsideDraft(v,L.min,L.max)?[`${v}°C is outside the draft limit`]:[];}
  const c=list(t);return c?c.items.filter(i=>answerException(i,l.answers[i.id]||'')).map(i=>i.label):[];
 };
 /** A line is ready to save when it has its reading (or every required answer). Untouched lines are skipped. */
 const touched=(t:Task)=>{const l=lines[t.slot];if(!l)return false;return group.kind==='CHECKLISTS'?Object.values(l.answers).some(Boolean):rice?!!(l.ph.trim()||l.value.trim()||l.batch.trim()):l.notMade||l.value.trim()!==''||!!free&&!!l.product.trim();};
 const ready=(t:Task)=>{const l=lines[t.slot];
  if(group.kind==='CHECKLISTS'){const c=list(t);return !!c&&c.items.every(i=>!i.required||!!l.answers[i.id]);}
  if(l.notMade)return l.remark.trim().length>1;
  const v=num(l.value),ok=v!=null&&Number.isFinite(v);
  if(rice){const ph=num(l.ph);return ok&&ph!=null&&Number.isFinite(ph)&&!!l.batch.trim()&&!!l.acid&&!!l.meter;}
  return ok&&(!free||!!l.product.trim());};
 /** What is still missing on a line, in plain words, for the message under Save. */
 const missingOf=(t:Task):string=>{const l=lines[t.slot];
  if(group.kind==='CHECKLISTS'){const c=list(t),n=c?c.items.filter(i=>i.required&&!l.answers[i.id]).length:0;return n===1?tr('answer 1 more required task, or clear it to leave it for later'):tr('answer {n} more required tasks, or clear it to leave it for later',{n});}
  if(l.notMade)return tr('say why it was not made');
  if(rice)return ['enter the batch','enter the time acidified','enter the pH','enter the rice temperature','enter the meter'].filter((_,i)=>![l.batch.trim(),l.acid,l.ph.trim(),l.value.trim(),l.meter][i]).map(x=>tr(x)).join(', ');
  if(free&&!l.product.trim())return tr('type or pick the food');
  return tr('enter the temperature');};
 const nameOf=(t:Task)=>group.kind==='CHECKLISTS'?list(t)?.name:group.kind==='EQUIPMENT'?unit(t)?.name:rice?`Rice pH ${t.session}`:t.product||'New item';
 const toSave=open.filter(touched);

 const save=()=>{void action.run(async()=>{
  if(!toSave.length)throw new Error(stillToDo);
  for(const t of toSave){
   const l=lines[t.slot],name=nameOf(t);
   if(!ready(t))throw new Error(`${name}: ${missingOf(t)}.`);
   if(rice&&l.acid>observed.slice(11,16))throw new Error(tr('{name}: the rice cannot be acidified after the pH check time.',{name:name||''}));
   const bad=problems(t).length>0||l.concern;
   if(bad&&l.action.trim().length<3)throw new Error(`${name}: ${needsAction}`);
   if(photoRule(bad)==='REQUIRED'&&!l.notMade&&!l.photos.length)throw new Error(`${name}: ${photoMissing}`);
  }
  const failed:string[]=[];
  for(const t of toSave){
   const l=lines[t.slot],at=toIso(observed),bad=problems(t).length>0||l.concern;
   const common={branchId,slot:realSlot(t),notes:l.remark.trim(),concern:l.concern,immediateAction:bad?l.action.trim():'',photos:photoBody(l.photos)};
   let body:Record<string,unknown>,label:string;
   if(group.kind==='EQUIPMENT'){const e=unit(t)!;label=`${e.name}: ${l.value}°C`;
    body={action:'ks-record',requestId:l.requestId,record:{type:'TEMPERATURE',equipmentId:e.id,observedAt:at,reading:num(l.value),readingType:'AIR',...common}};}
   else if(group.kind==='CHECKLISTS'){const c=list(t)!;label=c.name;
    const ids=[...new Set([...Object.keys(l.answers).filter(k=>l.answers[k]),...Object.keys(l.remarks).filter(k=>l.remarks[k].trim())])];
    body={action:'ks-record',requestId:l.requestId,record:{type:'CHECKLIST',checklistId:c.id,checklistVersion:c.version,observedAt:at,
     answers:ids.map(itemId=>({itemId,value:l.answers[itemId]||'',...(l.remarks[itemId]?.trim()?{remark:l.remarks[itemId].trim()}:{})})),...common}};}
   else if(rice){label=`Rice pH ${t.session}: ${l.ph}`;
    body={action:'ks-record',requestId:l.requestId,record:{type:'PROCESS',observedAt:at,...common,
     process:{kind:'RICE_PH',batch:l.batch.trim(),session:t.session,acidifiedAt:toIso(`${observed.slice(0,10)}T${l.acid}`),method:l.meter,calibrationRef:'',probeId:'',reading:num(l.ph),reading2:num(l.value)}}};}
   else{label=`${t.product}${l.notMade?': not made':`: ${l.value}°C`}`;
    const when=l.time?toIso(`${observed.slice(0,10)}T${l.time}`):at;
    body={action:'ks-record',requestId:l.requestId,record:{type:'PROCESS',observedAt:when,...common,notes:l.notMade?'':common.notes,
     process:l.notMade?{kind:t.processKind,product:t.product,notMade:l.remark.trim()}:{kind:t.processKind,product:t.product,batch:'',probeId:'',reading:num(l.value),reading2:null}}};}
   try{await ksSave(body,label);setSaved(s=>[...s,t.slot]);}
   catch(e){failed.push(`${label}: ${e instanceof Error?e.message:String(e)}`);}
  }
  if(failed.length)throw new Error(tr('Saved {n} of {total}. Not saved:',{n:toSave.length-failed.length,total:toSave.length})+' '+failed.join(' · '));
  onClose();onSaved();
 },'Saved.');};

 const doneTag=(t:Task)=><span className="ks-sheet-done">{saved.includes(t.slot)?<Tag tone="green">{tr('Saved')}</Tag>:<Tag tone={tone[t.status]}>{t.notMade?tr('Not made'):tr(taskStatusLabels[t.status])}</Tag>}{t.recordId&&<button type="button" className="h-text-button" onClick={()=>onOpen(t.recordId)}>{tr('View')}</button>}</span>;
 const followUp=(t:Task)=>{const l=lines[t.slot],p=problems(t),bad=p.length>0||l.concern,need=photoRule(bad);
  return <>
   {bad&&<div className="ks-exception ks-sheet-fu" role="alert">{p.length>0&&<small>{p.join(' · ')}</small>}
    <input aria-label={tr('What did you do straight away?')} required maxLength={1000} placeholder={tr('What did you do straight away?')} value={l.action} onChange={e=>put(t.slot,{action:e.target.value})}/></div>}
   {need==='REQUIRED'&&!l.notMade&&touched(t)&&<PhotoPicker photos={l.photos} setPhotos={ph=>put(t.slot,{photos:ph})} required/>}
  </>;};
 const extras=(t:Task)=>{const l=lines[t.slot];return <div className="ks-sheet-extras">
  {l.notMade||l.remark||remarking.includes(t.slot)?<input className="lf-remark" aria-label={l.notMade?'Why was it not made?':'Remark'} maxLength={1000} autoFocus={!l.remark} placeholder={l.notMade?'Why was it not made?':'Remark'} value={l.remark} onChange={e=>put(t.slot,{remark:e.target.value})}/>
   :<button type="button" className="lf-remark-add" onClick={()=>setRemarking(r=>[...r,t.slot])}>{group.kind==='CHECKLISTS'?'+ Comment on this checklist':'+ Remark'}</button>}
  {!l.notMade&&<label className="h-check"><input type="checkbox" checked={l.concern} onChange={e=>put(t.slot,{concern:e.target.checked})}/>{tr('Something not right')}</label>}
 </div>;};

 // Closing after some lines were saved reloads the list.
 const close=()=>{onClose();if(saved.length)onSaved();};
 const title=`${tr(group.label)}${deptLabel?` · ${deptLabel}`:''}`;
 const left=group.tasks.filter(t=>!isDone(t)).length;
 const stillToDoEn=free?'Type or pick a food and enter its temperature.':rice?'Enter the batch, time acidified, pH and rice temperature.':group.kind==='CHECKLISTS'?'Tick the tasks on a checklist first.':'Enter at least one temperature first.',stillToDo=tr(stillToDoEn);
 return <Modal title={title} wide className="ks-form-page ks-sheet" onClose={close}>
  <p className="h-muted">{free?tr('{n} of at least {need} recorded today. Add each food you cooked, then save once.',{n:(free.progress?.done||0)+saved.length,need:free.progress?.need??''}):`${tr('{n} of {total} done',{n:group.tasks.length-left,total:group.tasks.length})}. ${tr('Fill in every line on this page, then save once. Lines left empty stay on today’s list.')}`}</p>
  {group.kind==='EQUIPMENT'&&<ul className="ks-sheet-rows">{group.tasks.map(t=>{const e=unit(t),l=lines[t.slot],bad=problems(t).length>0;
   return <li key={t.slot} className={`ks-sheet-row ${isDone(t)?'done':bad?'bad':l.value?'ok':''}`}>
    <div className="ks-sheet-main"><span><strong>{e?.name||t.title}</strong><small>{t.title.split(' · ').slice(1).join(' · ')||t.window} · {trLimit(e?.draftMin??null,e?.draftMax??null)}</small></span>
     {open.includes(t)&&e?<span className="ks-sheet-input"><input aria-label={`${e.name} temperature`} type="number" inputMode="decimal" step="0.1" value={l.value} onChange={ev=>put(t.slot,{value:ev.target.value})}/>°C</span>:doneTag(t)}</div>
    {open.includes(t)&&touched(t)&&<>{extras(t)}{followUp(t)}</>}
   </li>;})}</ul>}
  {group.kind==='COOKING'&&<ul className="ks-sheet-rows">{group.tasks.map(t=>{const l=lines[t.slot],bad=problems(t).length>0;
   return <li key={t.slot} className={`ks-sheet-row ${isDone(t)?'done':bad?'bad':l.value||l.notMade?'ok':''}`}>
    <div className="ks-sheet-main"><span><strong>{t.product}</strong><small>{tr(processKinds[t.processKind!])} · {trLimit(L.min,L.max)}</small></span>
     {open.includes(t)?<span className="ks-sheet-input">
      {!l.notMade&&<><input aria-label={`${t.product} time`} type="time" value={l.time} onFocus={()=>!l.time&&put(t.slot,{time:hhmm()})} onChange={ev=>put(t.slot,{time:ev.target.value})}/>
       <input aria-label={`${t.product} temperature`} type="number" inputMode="decimal" step="0.1" value={l.value} onChange={ev=>put(t.slot,{value:ev.target.value,time:l.time||hhmm()})}/>°C</>}
      <button type="button" className={`ks-open ks-notmade ${l.notMade?'on':''}`} onClick={()=>put(t.slot,{notMade:!l.notMade,value:''})}>{l.notMade?'Made':'Not made'}</button>
     </span>:doneTag(t)}</div>
    {open.includes(t)&&touched(t)&&<>{extras(t)}{followUp(t)}</>}
   </li>;})}</ul>}
  {rice&&<ul className="ks-sheet-rows">{rows.map(t=>{const l=lines[t.slot],bad=problems(t).length>0;
   return <li key={t.slot} className={`ks-sheet-row ${isDone(t)?'done':bad?'bad':ready(t)?'ok':''}`}>
    <div className="ks-sheet-main"><span><strong>{tr('Rice pH')} · {t.session}</strong><small>{t.window} · {phMax==null?tr('No draft pH maximum set'):tr('pH {n} or lower (draft)',{n:phMax})}</small></span>{!open.includes(t)&&doneTag(t)}</div>
    {open.includes(t)&&<div className="ks-sheet-grid">
     <Field label={tr('Batch')}><input maxLength={60} value={l.batch} onChange={ev=>put(t.slot,{batch:ev.target.value})} placeholder={tr('e.g. R1')}/></Field>
     <Field label={tr('Time acidified')}><input type="time" value={l.acid} onChange={ev=>put(t.slot,{acid:ev.target.value})}/></Field>
     <Field label={tr('pH')}><input type="number" inputMode="decimal" step="0.01" min="0" max="14" value={l.ph} onChange={ev=>put(t.slot,{ph:ev.target.value})}/></Field>
     <Field label={tr('Rice temperature (°C)')}><input type="number" inputMode="decimal" step="0.1" value={l.value} onChange={ev=>put(t.slot,{value:ev.target.value})}/></Field>
     <Field label={tr('Meter')}><select value={l.meter} onChange={ev=>put(t.slot,{meter:ev.target.value})}>{meters.map(m=><option key={m} value={m}>{m==='pH strips'?tr('pH strips'):m}</option>)}</select></Field>
    </div>}
    {open.includes(t)&&touched(t)&&<>{extras(t)}{followUp(t)}</>}
   </li>;})}</ul>}
  {free&&<ul className="ks-sheet-rows">{rows.map(t=>{const l=lines[t.slot],bad=problems(t).length>0;
   return <li key={t.slot} className={`ks-sheet-row ${isDone(t)?'done':bad?'bad':ready(t)?'ok':''}`}>
    <div className="ks-sheet-main"><span className="ks-sheet-food"><input aria-label={tr('Food')} maxLength={120} list={`${free.slot}-items`} disabled={isDone(t)} value={l.product} onChange={ev=>put(t.slot,{product:ev.target.value})} placeholder={tr('Type or pick the food')}/><small>{processKinds[free.processKind!]} · {limitLabel(L.min,L.max)}</small></span>
     {open.includes(t)?<span className="ks-sheet-input"><input aria-label={tr('Time')} type="time" value={l.time} onFocus={()=>!l.time&&put(t.slot,{time:hhmm()})} onChange={ev=>put(t.slot,{time:ev.target.value})}/>
      <input aria-label={tr('Temperature')} type="number" inputMode="decimal" step="0.1" value={l.value} onChange={ev=>put(t.slot,{value:ev.target.value,time:l.time||hhmm()})}/>°C</span>:<Tag tone="green">{tr('Saved')}</Tag>}</div>
    {open.includes(t)&&touched(t)&&<>{extras(t)}{followUp(t)}</>}
   </li>;})}</ul>}
  {free&&<datalist id={`${free.slot}-items`}>{items.map(i=><option key={i} value={i}/>)}</datalist>}
  {free&&editable&&<div className="h-actions"><Button variant="secondary" onClick={addLine}>+ {tr('Add another food')}</Button></div>}
  {group.kind==='CHECKLISTS'&&group.tasks.map(t=>{const c=list(t),l=lines[t.slot];if(!c)return null;
   const yesNo=c.items.filter(i=>i.answer==='YES_NO');
   return <section key={t.slot} className="ks-sheet-list">
    <header><h3>{c.name}</h3><small>{t.window}</small>{open.includes(t)?yesNo.length>1&&<Button variant="quiet" onClick={()=>put(t.slot,{answers:{...l.answers,...Object.fromEntries(yesNo.filter(i=>!l.answers[i.id]).map(i=>[i.id,i.expected]))}})}>{tr('Mark the rest as expected')}</Button>:doneTag(t)}</header>
    {open.includes(t)&&<><ChecklistTasks checklist={c} answers={l.answers} set={(id,v)=>setLines(s=>({...s,[t.slot]:{...s[t.slot],answers:{...s[t.slot].answers,[id]:v}}}))} remarks={l.remarks} setRemarks={f=>setLines(s=>({...s,[t.slot]:{...s[t.slot],remarks:f(s[t.slot].remarks)}}))}/>
     {touched(t)&&<>{extras(t)}{followUp(t)}</>}</>}
   </section>;})}
  {open.length>0&&<>
   <details className="lf-more"><summary>{tr('Time the checks were made')}</summary><Field label={tr('Time')} hint={tr('Change this if you are entering checks made earlier.')}><input type="datetime-local" value={observed} onChange={e=>setObserved(e.target.value)}/></Field></details>
   <SafetyNote/>
   <div className="h-dialog-foot"><Button variant="secondary" onClick={close}>{tr('Close')}</Button><Button busy={action.busy} onClick={save}>{toSave.length===1?tr('Save 1 line'):toSave.length?tr('Save {n} lines',{n:toSave.length}):tr('Save')}</Button></div>
   {!toSave.length&&!action.busy&&!action.error&&<StillToDo items={[stillToDoEn.replace(/\.$/,'').replace(/^./,c=>c.toLowerCase())]}/>}
  </>}
  {action.feedback}
 </Modal>;
}
