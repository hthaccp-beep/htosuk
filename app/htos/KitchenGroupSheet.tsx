import React,{useState} from 'react';
import {tr,trLimit} from './i18n';
import {Button,Field,Modal,Tag,useAction} from './ui';
import {ksSave,localNow,newRequestId,toIso} from './kitchenApi';
import {ChecklistTasks,PhotoPicker,SafetyNote,needsAction,photoBody,photoMissing,usePhotoRule,type NewPhoto} from './KitchenForms';
import {answerException,limitLabel,outsideDraft,processKinds,taskStatusLabels,
  type Checklist,type Equipment,type ProcessKind,type ProcessLimits,type Task,type TaskGroup,type TaskStatus} from '../../shared/kitchen-safety';

/**
 * One page for a whole group on Daily tasks (owner, 10 Dec 2026): every fridge, every checklist of a kind, or every
 * item of a cooking method, filled in together and saved with one button. Each line is saved as its own record with
 * its own slot, exactly as the single forms save it, so nothing is counted twice and reports stay the same.
 * Lines left empty are not saved and stay on the list.
 */
interface Line {value:string;action:string;remark:string;concern:boolean;photos:NewPhoto[];requestId:string;time:string;notMade:boolean;answers:Record<string,string>;remarks:Record<string,string>}
const blank=():Line=>({value:'',action:'',remark:'',concern:false,photos:[],requestId:newRequestId(),time:'',notMade:false,answers:{},remarks:{}});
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

export function GroupSheet({group,branchId,equipment,checklists,limits,deptLabel,editable,onOpen,onClose,onSaved}:{group:TaskGroup;branchId:string;equipment:Equipment[];checklists:Checklist[];limits:ProcessLimits;deptLabel:string;editable:boolean;onOpen:(recordId:string)=>void;onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),photoRule=usePhotoRule();
 const [lines,setLines]=useState<Record<string,Line>>(()=>Object.fromEntries(group.tasks.map(t=>[t.slot,blank()])));
 const [saved,setSaved]=useState<string[]>([]),[remarking,setRemarking]=useState<string[]>([]),[observed,setObserved]=useState(localNow);
 const put=(slot:string,patch:Partial<Line>)=>setLines(l=>({...l,[slot]:{...l[slot],...patch}}));
 const isDone=(t:Task)=>!!t.recordId||saved.includes(t.slot);
 const open=group.tasks.filter(t=>!isDone(t)&&editable&&['DUE','OVERDUE','UPCOMING'].includes(t.status));
 const unit=(t:Task)=>equipment.find(e=>e.id===t.equipmentId);
 const list=(t:Task)=>checklists.find(c=>c.id===t.checklistId);
 const L=cookLimit(group.tasks[0]?.processKind,limits);

 /** What is wrong on a line, if anything. A wrong line needs "what did you do straight away". */
 const problems=(t:Task):string[]=>{
  const l=lines[t.slot];if(!l)return [];
  if(group.kind==='EQUIPMENT'){const e=unit(t),v=num(l.value);return e&&v!=null&&Number.isFinite(v)&&outsideDraft(v,e.draftMin,e.draftMax)?[`${v}°C is outside the ${limitLabel(e.draftMin,e.draftMax).replace(/^Draft limit /,'draft limit of ').replace(/ · .*/,'')}`]:[];}
  if(group.kind==='COOKING'){const v=num(l.value);return !l.notMade&&v!=null&&Number.isFinite(v)&&outsideDraft(v,L.min,L.max)?[`${v}°C is outside the draft limit`]:[];}
  const c=list(t);return c?c.items.filter(i=>answerException(i,l.answers[i.id]||'')).map(i=>i.label):[];
 };
 /** A line is ready to save when it has its reading (or every required answer). Untouched lines are skipped. */
 const touched=(t:Task)=>{const l=lines[t.slot];return group.kind==='CHECKLISTS'?Object.values(l.answers).some(Boolean):l.notMade||l.value.trim()!=='';};
 const ready=(t:Task)=>{const l=lines[t.slot];
  if(group.kind==='CHECKLISTS'){const c=list(t);return !!c&&c.items.every(i=>!i.required||!!l.answers[i.id]);}
  if(l.notMade)return l.remark.trim().length>1;
  const v=num(l.value);return v!=null&&Number.isFinite(v);};
 const toSave=open.filter(touched);

 const save=()=>{void action.run(async()=>{
  if(!toSave.length)throw new Error(tr('Fill in at least one line first.'));
  for(const t of toSave){
   const l=lines[t.slot],name=group.kind==='CHECKLISTS'?list(t)?.name:group.kind==='EQUIPMENT'?unit(t)?.name:t.product;
   if(!ready(t))throw new Error(group.kind==='CHECKLISTS'?tr('{name}: answer every required task, or clear it to leave it for later.',{name:name||''}):l.notMade?tr('{name}: say why it was not made.',{name:name||''}):tr('{name}: enter the temperature.',{name:name||''}));
   const bad=problems(t).length>0||l.concern;
   if(bad&&l.action.trim().length<3)throw new Error(`${name}: ${needsAction}`);
   if(photoRule(bad)==='REQUIRED'&&!l.notMade&&!l.photos.length)throw new Error(`${name}: ${photoMissing}`);
  }
  const failed:string[]=[];
  for(const t of toSave){
   const l=lines[t.slot],at=toIso(observed),bad=problems(t).length>0||l.concern;
   const common={branchId,slot:t.slot,notes:l.remark.trim(),concern:l.concern,immediateAction:bad?l.action.trim():'',photos:photoBody(l.photos)};
   let body:Record<string,unknown>,label:string;
   if(group.kind==='EQUIPMENT'){const e=unit(t)!;label=`${e.name}: ${l.value}°C`;
    body={action:'ks-record',requestId:l.requestId,record:{type:'TEMPERATURE',equipmentId:e.id,observedAt:at,reading:num(l.value),readingType:'AIR',...common}};}
   else if(group.kind==='CHECKLISTS'){const c=list(t)!;label=c.name;
    const ids=[...new Set([...Object.keys(l.answers).filter(k=>l.answers[k]),...Object.keys(l.remarks).filter(k=>l.remarks[k].trim())])];
    body={action:'ks-record',requestId:l.requestId,record:{type:'CHECKLIST',checklistId:c.id,checklistVersion:c.version,observedAt:at,
     answers:ids.map(itemId=>({itemId,value:l.answers[itemId]||'',...(l.remarks[itemId]?.trim()?{remark:l.remarks[itemId].trim()}:{})})),...common}};}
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
 return <Modal title={title} wide className="ks-form-page ks-sheet" onClose={close}>
  <p className="h-muted">{tr('{n} of {total} done',{n:group.tasks.length-left,total:group.tasks.length})}. {tr('Fill in every line on this page, then save once. Lines left empty stay on today’s list.')}</p>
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
   <div className="h-dialog-foot"><Button variant="secondary" onClick={close}>{tr('Close')}</Button><Button busy={action.busy} disabled={!toSave.length} onClick={save}>{toSave.length===1?tr('Save 1 line'):toSave.length?tr('Save {n} lines',{n:toSave.length}):tr('Save')}</Button></div>
  </>}
  {action.feedback}
 </Modal>;
}
