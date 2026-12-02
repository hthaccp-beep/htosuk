import React,{useEffect,useState} from 'react';
import {Button,Field,Modal,Tag,useAction} from './ui';
import {ks,newRequestId,localNow,toIso,ukDateTime,SAFETY_NOTE} from './kitchenApi';
import {answerException,limitLabel,outsideDraft,recordTypes,storageLabels,equipmentKinds,
  type Checklist,type CorrectiveAction,type Equipment,type KitchenRecord,type Review} from '../../shared/kitchen-safety';

export function SafetyNote(){return <p className="ks-safety" role="note">{SAFETY_NOTE}</p>;}

function ObservedAndNotes({observed,setObserved,notes,setNotes}:{observed:string;setObserved:(v:string)=>void;notes:string;setNotes:(v:string)=>void}){
 return <div className="h-form-grid">
  <Field label="Time the check was made" hint="Change this if you are entering a check made earlier."><input type="datetime-local" required value={observed} onChange={e=>setObserved(e.target.value)}/></Field>
  <Field label="Notes (optional)"><input value={notes} maxLength={1000} onChange={e=>setNotes(e.target.value)}/></Field>
 </div>;
}
function ExceptionFields({exception,concern,setConcern,immediate,setImmediate,reasons}:{exception:boolean;concern:boolean;setConcern:(v:boolean)=>void;immediate:string;setImmediate:(v:string)=>void;reasons:string[]}){
 return <>
  <label className="h-check"><input type="checkbox" checked={concern} onChange={e=>setConcern(e.target.checked)}/>Something is not right and needs follow-up</label>
  {(exception||concern)&&<div className="ks-exception" role="alert">
   <strong>This will open a corrective action for a manager.</strong>
   {reasons.length>0&&<ul>{reasons.map(r=><li key={r}>{r}</li>)}</ul>}
   <Field label="What did you do straight away?"><textarea rows={2} required maxLength={1000} value={immediate} onChange={e=>setImmediate(e.target.value)} placeholder="e.g. Moved stock to the spare fridge and told the manager"/></Field>
  </div>}
 </>;
}
function CorrectionField({correcting,reason,setReason}:{correcting?:KitchenRecord;reason:string;setReason:(v:string)=>void}){
 if(!correcting)return null;
 return <div className="h-notice"><p>You are adding a correction to the record saved {ukDateTime(correcting.savedAt)} by {correcting.recordedByName}. The original stays as it is.</p><Field label="Why is a correction needed?"><input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></Field></div>;
}

export function TemperatureForm({branchId,equipment,slot='',correcting,onClose,onSaved}:{branchId:string;equipment:Equipment;slot?:string;correcting?:KitchenRecord;onClose:()=>void;onSaved:(r:KitchenRecord)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [observed,setObserved]=useState(localNow),[reading,setReading]=useState(''),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState('');
 const value=reading.trim()===''?null:Number(reading);
 const outside=value!=null&&Number.isFinite(value)&&outsideDraft(value,equipment.draftMin,equipment.draftMax);
 const save=(e:React.FormEvent)=>{e.preventDefault();void action.run(async()=>{
  const result=await ks({action:'ks-record',requestId,record:{type:'TEMPERATURE',branchId,equipmentId:equipment.id,slot,observedAt:toIso(observed),reading:value,notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason}});
  onSaved(result.record);
 },'Temperature saved.');};
 return <Modal title={`${correcting?'Correct':'Record'} temperature · ${equipment.name}`} onClose={onClose}><form onSubmit={save}>
  <p className="h-muted">{equipmentKinds[equipment.kind]}{equipment.location?` · ${equipment.location}`:''} · {limitLabel(equipment.draftMin,equipment.draftMax)}</p>
  <CorrectionField correcting={correcting} reason={reason} setReason={setReason}/>
  <Field label="Reading (°C)"><input type="number" inputMode="decimal" step="0.1" required value={reading} onChange={e=>setReading(e.target.value)} autoFocus/></Field>
  <ObservedAndNotes observed={observed} setObserved={setObserved} notes={notes} setNotes={setNotes}/>
  <ExceptionFields exception={outside} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} reasons={outside?[`${value}°C is outside the draft limit (awaiting HACCP approval).`]:[]}/>
  <SafetyNote/>{action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save temperature</Button></div>
 </form></Modal>;
}

export function ChecklistForm({branchId,checklist,slot='',correcting,onClose,onSaved}:{branchId:string;checklist:Checklist;slot?:string;correcting?:KitchenRecord;onClose:()=>void;onSaved:(r:KitchenRecord)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [answers,setAnswers]=useState<Record<string,string>>({}),[observed,setObserved]=useState(localNow),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState('');
 const flagged=checklist.items.filter(i=>answerException(i,answers[i.id]||''));
 const sections=[...new Set(checklist.items.map(i=>i.section||''))];
 const set=(id:string,value:string)=>setAnswers(a=>({...a,[id]:value}));
 const save=(e:React.FormEvent)=>{e.preventDefault();void action.run(async()=>{
  const result=await ks({action:'ks-record',requestId,record:{type:'CHECKLIST',branchId,checklistId:checklist.id,checklistVersion:checklist.version,slot,observedAt:toIso(observed),
   answers:Object.entries(answers).map(([itemId,value])=>({itemId,value})),notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason}});
  onSaved(result.record);
 },'Checklist saved.');};
 return <Modal title={`${correcting?'Correct':''} ${checklist.name}`.trim()} wide onClose={onClose}><form onSubmit={save}>
  <p className="h-muted">Version {checklist.version} · Procedure awaiting HACCP approval</p>
  <CorrectionField correcting={correcting} reason={reason} setReason={setReason}/>
  {sections.map(section=><fieldset key={section} className="ks-section"><legend>{section||'Checks'}</legend>
   {checklist.items.filter(i=>(i.section||'')===section).map(item=><div key={item.id} className={`ks-item ${answerException(item,answers[item.id]||'')?'flagged':''}`}>
    <div><strong>{item.label}</strong>{item.supplement&&<Tag tone="amber">Supplement</Tag>}{!item.required&&<small> Optional</small>}
     {(item.answer==='NUMBER'||item.answer==='TEMPERATURE')&&<small className="h-muted">{limitLabel(item.draftMin,item.draftMax,item.answer==='TEMPERATURE'?'°C':'')}</small>}</div>
    {item.answer==='YES_NO'?<div className="ks-yesno" role="radiogroup" aria-label={item.label}>{(['YES','NO'] as const).map(v=><label key={v} className={answers[item.id]===v?'selected':''}><input type="radio" name={item.id} value={v} required={item.required} checked={answers[item.id]===v} onChange={()=>set(item.id,v)}/>{v==='YES'?'Yes':'No'}</label>)}</div>
     :item.answer==='TEXT'?<input aria-label={item.label} required={item.required} maxLength={500} value={answers[item.id]||''} onChange={e=>set(item.id,e.target.value)}/>
     :<input aria-label={item.label} type="number" inputMode="decimal" step="0.1" required={item.required} value={answers[item.id]||''} onChange={e=>set(item.id,e.target.value)}/>}
   </div>)}
  </fieldset>)}
  <ObservedAndNotes observed={observed} setObserved={setObserved} notes={notes} setNotes={setNotes}/>
  <ExceptionFields exception={flagged.length>0} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} reasons={flagged.map(i=>`${i.label}: ${answers[i.id]==='NO'?'No':answers[i.id]==='YES'?'Yes':answers[i.id]}`)}/>
  <SafetyNote/>{action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save checklist</Button></div>
 </form></Modal>;
}

export function recordTitle(r:KitchenRecord){return r.type==='CHECKLIST'?r.checklist?.name||'Checklist':r.type==='TEMPERATURE'?`${r.equipment?.name}: ${r.reading}°C`:`Delivery · ${r.delivery?.supplierName||''}`;}
export function RecordBody({record}:{record:KitchenRecord}){
 return <div className="ks-record-body">
  <div className="h-review-meta"><div><small>TYPE</small><strong>{recordTypes[record.type]}</strong></div><div><small>CHECK MADE</small><strong>{ukDateTime(record.observedAt)}</strong></div><div><small>SAVED</small><strong>{ukDateTime(record.savedAt)} by {record.recordedByName}</strong></div><div><small>PROCEDURE</small><strong>Awaiting HACCP approval</strong></div></div>
  {record.correctsRecordId&&<p className="h-notice">Correction of an earlier record. Reason: {record.correctionReason}</p>}
  {record.type==='TEMPERATURE'&&<p><strong>{record.equipment?.name}</strong>: {record.reading}°C · {limitLabel(record.equipment?.draftMin??null,record.equipment?.draftMax??null)} (as saved)</p>}
  {record.type==='CHECKLIST'&&<table className="h-table"><thead><tr><th>Check (version {record.checklist?.version})</th><th>Answer</th></tr></thead><tbody>{record.answers?.map(a=><tr key={a.itemId}><td>{a.section&&<small>{a.section}</small>}{a.label}</td><td>{a.answer==='YES_NO'?(a.value==='YES'?'Yes':a.value==='NO'?'No':'—'):a.value||'—'} {a.exception&&<Tag tone="red">Follow-up</Tag>}</td></tr>)}</tbody></table>}
  {record.type==='DELIVERY_TEMPERATURE'&&<><p>Order {record.delivery?.orderId} · {record.delivery?.supplierName}{record.delivery?.probeName?` · Probe: ${record.delivery.probeName}`:''}</p>
   <table className="h-table"><thead><tr><th>Item</th><th>Storage</th><th className="number">Reading</th></tr></thead><tbody>{record.delivery?.lines.map(l=><tr key={l.lineId}><td>{l.name}</td><td>{storageLabels[l.storage]}</td><td className="number">{l.reading}°C {l.exception&&<Tag tone="red">Outside draft limit</Tag>}</td></tr>)}</tbody></table></>}
  {record.exception&&<div className="ks-exception"><strong>Needs follow-up</strong><ul>{record.exceptionReasons.map(r=><li key={r}>{r}</li>)}</ul><p>Done straight away: {record.immediateAction}</p></div>}
  {record.notes&&<p>Notes: {record.notes}</p>}
 </div>;
}

export function ActionPanel({action:initial,canNote,canClose,onChanged}:{action:CorrectiveAction;canNote:boolean;canClose:boolean;onChanged:(a:CorrectiveAction)=>void}){
 const run=useAction(),[action,setAction]=useState(initial),[text,setText]=useState('');
 useEffect(()=>setAction(initial),[initial]);
 const update=(close:boolean)=>void run.run(async()=>{const result=await ks({action:close?'ks-action-close':'ks-action-note',id:action.id,expectedVersion:action.version,text});setAction(result.action);setText('');onChanged(result.action);},close?'Corrective action closed.':'Note added.');
 return <div className="ks-action">
  <div className="ks-row"><strong>{action.title}</strong><Tag tone={action.status==='OPEN'?'amber':'green'}>{action.status==='OPEN'?'Open':'Closed'}</Tag></div>
  <ol className="ks-events">{action.events.map((e,i)=><li key={i}><small>{ukDateTime(e.at)} · {e.byName} · {e.kind==='OPENED'?'Opened':e.kind==='CLOSED'?'Closed':'Note'}</small><p>{e.text}</p></li>)}</ol>
  {action.status==='OPEN'&&(canNote||canClose)&&<div className="ks-action-form">
   <Field label={canClose?'Note or outcome':'Add a note'}><textarea rows={2} maxLength={1000} value={text} onChange={e=>setText(e.target.value)}/></Field>
   <div className="h-actions">{canNote&&<Button variant="secondary" busy={run.busy} disabled={!text.trim()} onClick={()=>update(false)}>Add note</Button>}{canClose&&<Button busy={run.busy} disabled={!text.trim()} onClick={()=>update(true)}>Close with this outcome</Button>}</div>
   {canClose&&<small className="h-muted">Closing records the follow-up. It does not release food or approve a procedure.</small>}
  </div>}
  {run.feedback}
 </div>;
}

export function RecordDetail({id,permissions,onClose,onCorrect}:{id:string;permissions:string[];onClose:()=>void;onCorrect?:(r:KitchenRecord)=>void}){
 const [data,setData]=useState<{record:KitchenRecord;corrections:KitchenRecord[];review:Review|null;action:CorrectiveAction|null}|null>(null),[notes,setNotes]=useState(''),load=useAction(),review=useAction();
 const refresh=()=>void load.run(async()=>setData(await ks({action:'ks-record-get',id})),'');
 useEffect(refresh,[id]);
 const r=data?.record;
 return <Modal title={r?recordTitle(r):'Kitchen record'} wide onClose={onClose}>
  {!data?<>{load.feedback}{!load.error&&<p role="status">Loading record…</p>}</>:<>
   <RecordBody record={r!}/>
   {data.corrections.length>0&&<section className="ks-subsection"><h3>Corrections</h3>{data.corrections.map(c=><RecordBody key={c.id} record={c}/>)}</section>}
   {data.action&&<section className="ks-subsection"><h3>Corrective action</h3><ActionPanel action={data.action} canNote={permissions.includes('record_kitchen_checks')} canClose={permissions.includes('review_kitchen_records')} onChanged={a=>setData(d=>d&&{...d,action:a})}/></section>}
   <section className="ks-subsection"><h3>Manager review</h3>
    {data.review?<p><Tag tone="green">Reviewed</Tag> {ukDateTime(data.review.reviewedAt)} by {data.review.reviewedByName}{data.review.notes?`: ${data.review.notes}`:''}</p>
     :permissions.includes('review_kitchen_records')?<><Field label="Review notes (optional)"><input value={notes} maxLength={1000} onChange={e=>setNotes(e.target.value)}/></Field><Button busy={review.busy} onClick={()=>void review.run(async()=>{await ks({action:'ks-review',recordId:id,notes});refresh();},'Review recorded.')}>Mark as reviewed</Button><small className="h-muted"> Review is not food release or HACCP approval.</small></>
     :<p className="h-muted">Not reviewed yet.</p>}
    {review.feedback}
   </section>
   <div className="h-dialog-foot">{onCorrect&&!r!.correctsRecordId&&r!.type!=='DELIVERY_TEMPERATURE'&&permissions.includes('record_kitchen_checks')&&<Button variant="secondary" onClick={()=>onCorrect(r!)}>Add a correction</Button>}{r!.type==='DELIVERY_TEMPERATURE'&&<small className="h-muted">Delivery readings are corrected from the order’s delivery report.</small>}<Button onClick={onClose}>Close</Button></div>
  </>}
 </Modal>;
}
