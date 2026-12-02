import React,{useEffect,useState,useSyncExternalStore} from 'react';
import {Button,Field,Modal,Tag,useAction} from './ui';
import {ks,ksSave,kitchenQueue,flushKitchenQueue,newRequestId,localNow,toIso,ukDateTime,SAFETY_NOTE} from './kitchenApi';
import {useAppStore} from '../../store';
import {answerException,limitLabel,outsideDraft,recordTypes,storageLabels,equipmentKinds,processKinds,coolingSteps,AWAITING_HACCP,readingTypes,sessions,probeOutcomes,packagingLabels,thawingLabels,receiptDecisions,actionStage,actionStages,
  type ReadingType,type Session,type ProbeOutcome,type ActionStage,
  type Checklist,type CoolingBatch,type CorrectiveAction,type Equipment,type KitchenRecord,type ProcessKind,type ProcessLimits,type Review} from '../../shared/kitchen-safety';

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

export function TemperatureForm({branchId,equipment,slot='',correcting,onClose,onSaved}:{branchId:string;equipment:Equipment;slot?:string;correcting?:KitchenRecord;onClose:()=>void;onSaved:(r?:KitchenRecord)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [observed,setObserved]=useState(localNow),[reading,setReading]=useState(''),[readingType,setReadingType]=useState<ReadingType|''>(correcting?.readingType||''),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState(''),[photos,setPhotos]=useState<NewPhoto[]>([]);
 const value=reading.trim()===''?null:Number(reading);
 const outside=value!=null&&Number.isFinite(value)&&outsideDraft(value,equipment.draftMin,equipment.draftMax);
 const save=(e:React.FormEvent)=>{e.preventDefault();void action.run(async()=>{
  if((outside||concern)&&immediate.trim().length<3)throw new Error('Describe what you did straight away before saving.');
  const result=await ksSave({action:'ks-record',requestId,record:{type:'TEMPERATURE',branchId,equipmentId:equipment.id,slot,observedAt:toIso(observed),reading:value,readingType,notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason,photos:photoBody(photos)}},`${equipment.name}: ${value}°C`);
  onSaved(result.record);
 },'Temperature saved.');};
 return <Modal title={`${correcting?'Correct':'Record'} temperature · ${equipment.name}`} wide className="ks-form-page" onClose={onClose}><form onSubmit={save}>
  <p className="h-muted">{equipmentKinds[equipment.kind]}{equipment.location?` · ${equipment.location}`:''} · {limitLabel(equipment.draftMin,equipment.draftMax)}</p>
  <CorrectionField correcting={correcting} reason={reason} setReason={setReason}/>
  <div className="h-form-grid"><Field label="Reading (°C)"><input type="number" inputMode="decimal" step="0.1" required value={reading} onChange={e=>setReading(e.target.value)} autoFocus/></Field>
   <Field label="What did you measure?" hint="Air, food and the unit’s setpoint are different readings."><select required value={readingType} onChange={e=>setReadingType(e.target.value as ReadingType)}><option value="">Choose…</option>{Object.entries(readingTypes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field></div>
  <ObservedAndNotes observed={observed} setObserved={setObserved} notes={notes} setNotes={setNotes}/>
  <ExceptionFields exception={outside} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} reasons={outside?[`${value}°C is outside the draft limit (awaiting HACCP approval).`]:[]}/>
  <PhotoPicker photos={photos} setPhotos={setPhotos}/>
  <SafetyNote/>{action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save temperature</Button></div>
 </form></Modal>;
}

export function ChecklistForm({branchId,checklist,slot='',correcting,onClose,onSaved}:{branchId:string;checklist:Checklist;slot?:string;correcting?:KitchenRecord;onClose:()=>void;onSaved:(r?:KitchenRecord)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [answers,setAnswers]=useState<Record<string,string>>({}),[observed,setObserved]=useState(localNow),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState(''),[photos,setPhotos]=useState<NewPhoto[]>([]);
 const flagged=checklist.items.filter(i=>answerException(i,answers[i.id]||''));
 const sections=[...new Set(checklist.items.map(i=>i.section||''))];
 const set=(id:string,value:string)=>setAnswers(a=>({...a,[id]:value}));
 const save=(e:React.FormEvent)=>{e.preventDefault();void action.run(async()=>{
  if((flagged.length>0||concern)&&immediate.trim().length<3)throw new Error('Describe what you did straight away before saving.');
  const result=await ksSave({action:'ks-record',requestId,record:{type:'CHECKLIST',branchId,checklistId:checklist.id,checklistVersion:checklist.version,slot,observedAt:toIso(observed),
   answers:Object.entries(answers).map(([itemId,value])=>({itemId,value})),notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason,photos:photoBody(photos)}},checklist.name);
  onSaved(result.record);
 },'Checklist saved.');};
 return <Modal title={`${correcting?'Correct':''} ${checklist.name}`.trim()} wide className="ks-form-page" onClose={onClose}><form onSubmit={save}>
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
  <PhotoPicker photos={photos} setPhotos={setPhotos}/>
  <SafetyNote/>{action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save checklist</Button></div>
 </form></Modal>;
}

export function recordTitle(r:KitchenRecord){return r.type==='CHECKLIST'?r.checklist?.name||'Checklist':r.type==='TEMPERATURE'?`${r.equipment?.name}: ${r.reading}°C`:r.type==='PROCESS'?processTitle(r):`Delivery · ${r.delivery?.supplierName||''}`;}
function processTitle(r:KitchenRecord){const p=r.process!;return p.kind==='RICE_PH'?`Sushi rice ${p.batch} · pH ${p.reading}, ${p.reading2}°C`:p.kind==='PROBE_CALIBRATION'?`Probe check · ${p.probeName}`:p.kind==='COOLING'?`Cooling ${p.product} · ${coolingSteps[p.step||'START'].toLowerCase()} ${p.reading}°C`:`${processKinds[p.kind]} ${p.product}: ${p.reading}°C`;}
export function RecordBody({record}:{record:KitchenRecord}){
 return <div className="ks-record-body">
  <div className="h-review-meta"><div><small>TYPE</small><strong>{recordTypes[record.type]}</strong></div><div><small>CHECK MADE</small><strong>{ukDateTime(record.observedAt)}</strong></div><div><small>SAVED</small><strong>{ukDateTime(record.savedAt)} by {record.recordedByName}</strong></div><div><small>PROCEDURE</small><strong>Awaiting HACCP approval</strong></div></div>
  {record.correctsRecordId&&<p className="h-notice">Correction of an earlier record. Reason: {record.correctionReason}</p>}
  {record.type==='TEMPERATURE'&&<p><strong>{record.equipment?.name}</strong>: {record.reading}°C{record.readingType?` (${readingTypes[record.readingType].toLowerCase()})`:''} · {limitLabel(record.equipment?.draftMin??null,record.equipment?.draftMax??null)} (as saved)</p>}
  {record.type==='CHECKLIST'&&<table className="h-table"><thead><tr><th>Check (version {record.checklist?.version})</th><th>Answer</th></tr></thead><tbody>{record.answers?.map(a=><tr key={a.itemId}><td>{a.section&&<small>{a.section}</small>}{a.label}</td><td>{a.answer==='YES_NO'?(a.value==='YES'?'Yes':a.value==='NO'?'No':'—'):a.value||'—'} {a.exception&&<Tag tone="red">Follow-up</Tag>}</td></tr>)}</tbody></table>}
  {record.type==='DELIVERY_TEMPERATURE'&&<><p>Order {record.delivery?.orderId} · {record.delivery?.supplierName}{record.delivery?.probeName?` · Probe: ${record.delivery.probeName}`:''}</p>
   <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Item</th><th>Storage</th><th className="number">Reading</th><th>Batch</th><th>Use-by</th><th>Packaging</th><th>Thawing</th><th>Decision</th></tr></thead><tbody>{record.delivery?.lines.map(l=><tr key={l.lineId}><td>{l.name}{l.exception&&<> <Tag tone="red">Follow-up</Tag></>}</td><td>{storageLabels[l.storage]}</td><td className="number">{l.reading}°C</td><td>{l.batch||'—'}</td><td>{l.useBy||'—'}</td><td>{l.packaging?packagingLabels[l.packaging]:'—'}</td><td>{l.thawing?thawingLabels[l.thawing]:'—'}</td><td>{l.decision?receiptDecisions[l.decision]:'—'}</td></tr>)}</tbody></table></div></>}
  {record.type==='PROCESS'&&record.process&&<table className="h-table"><tbody>
   <tr><th>Process</th><td>{processKinds[record.process.kind]}{record.process.step?` · ${coolingSteps[record.process.step]}`:''}</td></tr>
   {record.process.product&&<tr><th>Food</th><td>{record.process.product}{record.process.batch?` · batch ${record.process.batch}`:''}{record.process.method?` · ${record.process.method}`:''}</td></tr>}
   {record.process.kind==='RICE_PH'&&<><tr><th>Session</th><td>{record.process.session}</td></tr><tr><th>Acidified</th><td>{record.process.acidifiedAt?ukDateTime(record.process.acidifiedAt):'—'}</td></tr><tr><th>pH</th><td>{record.process.reading} · {record.process.method}{record.process.calibrationRef?` · calibration ${record.process.calibrationRef}`:''}</td></tr></>}
   {record.process.kind==='PROBE_CALIBRATION'&&record.process.method&&<tr><th>Reference method</th><td>{record.process.method}</td></tr>}
   {record.process.kind==='PROBE_CALIBRATION'&&record.process.outcome&&<tr><th>Outcome</th><td>{probeOutcomes[record.process.outcome]}</td></tr>}
   {record.process.kind!=='RICE_PH'&&<tr><th>{record.process.kind==='PROBE_CALIBRATION'?'Iced water':'Reading'}</th><td>{record.process.reading}°C{record.process.elapsedMinutes!=null&&record.process.step!=='START'?` after ${record.process.elapsedMinutes} minutes`:''}</td></tr>}
   {record.process.reading2!=null&&<tr><th>{record.process.kind==='RICE_PH'?'Rice temperature':'Boiling water'}</th><td>{record.process.reading2}°C</td></tr>}
   {record.process.probeName&&<tr><th>Probe</th><td>{record.process.probeName}</td></tr>}
   <tr><th>Draft limit (as saved)</th><td>{record.process.kind==='RICE_PH'?(record.process.draftMax==null?'No draft pH maximum set':`pH at most ${record.process.draftMax}`):record.process.kind==='PROBE_CALIBRATION'?(record.process.draftTolerance==null?'No draft tolerance set':`±${record.process.draftTolerance}°C`):record.process.kind==='COOLING'?`${record.process.draftMax==null?'No target set':`Target ${record.process.draftMax}°C`}${record.process.draftMaxMinutes==null?'':` within ${record.process.draftMaxMinutes} minutes`}`:record.process.draftMin==null?'No draft minimum set':`At least ${record.process.draftMin}°C`} · {AWAITING_HACCP}</td></tr>
  </tbody></table>}
  {record.exception&&<div className="ks-exception"><strong>Needs follow-up</strong><ul>{record.exceptionReasons.map(r=><li key={r}>{r}</li>)}</ul><p>Done straight away: {record.immediateAction}</p></div>}
  {record.notes&&<p>Notes: {record.notes}</p>}
  <RecordPhotos record={record}/>
 </div>;
}

export function ActionPanel({action:initial,canNote,canClose,onChanged}:{action:CorrectiveAction;canNote:boolean;canClose:boolean;onChanged:(a:CorrectiveAction)=>void}){
 const run=useAction(),[action,setAction]=useState(initial),[text,setText]=useState('');
 const me=useAppStore(s=>s.currentUser?.id);
 useEffect(()=>setAction(initial),[initial]);
 const stage=actionStage(action);
 const sentBy=[...action.events].reverse().find(e=>e.stage==='AWAITING_REVIEW')?.by;
 const update=(kind:'note'|'close'|'return'|ActionStage,done:string)=>void run.run(async()=>{
  const body:any={action:kind==='close'?'ks-action-close':'ks-action-note',id:action.id,expectedVersion:action.version,text};
  if(kind==='return')body.stage='RETURNED';else if(kind!=='note'&&kind!=='close')body.stage=kind;
  const result=await ks(body);setAction(result.action);setText('');onChanged(result.action);
 },done);
 const tone=stage==='CLOSED'?'green':stage==='AWAITING_REVIEW'?'':stage==='ON_HOLD'?'red':'amber';
 const label=(e:CorrectiveAction['events'][number])=>e.kind==='OPENED'?'Opened':e.kind==='CLOSED'?'Closed':e.kind==='RETURNED'?'Returned for more work':e.kind==='STAGE'&&e.stage?`Moved to ${actionStages[e.stage].toLowerCase()}`:'Note';
 return <div className="ks-action">
  <div className="ks-row"><strong>{action.title}</strong><Tag tone={tone}>{actionStages[stage]}</Tag></div>
  <ol className="ks-events">{action.events.map((e,i)=><li key={i}><small>{ukDateTime(e.at)} · {e.byName} · {label(e)}</small><p>{e.text}</p></li>)}</ol>
  {stage!=='CLOSED'&&(canNote||canClose)&&<div className="ks-action-form">
   <Field label="Note" hint="Every step needs a short note of what was done."><textarea rows={2} maxLength={1000} value={text} onChange={e=>setText(e.target.value)}/></Field>
   <div className="h-actions">
    {canNote&&<Button variant="secondary" busy={run.busy} disabled={!text.trim()} onClick={()=>update('note','Note added.')}>Add note</Button>}
    {canNote&&stage!=='AWAITING_REVIEW'&&stage!=='IN_PROGRESS'&&<Button variant="secondary" busy={run.busy} disabled={!text.trim()} onClick={()=>update('IN_PROGRESS','Moved to in progress.')}>In progress</Button>}
    {canNote&&stage!=='AWAITING_REVIEW'&&stage!=='ON_HOLD'&&<Button variant="secondary" busy={run.busy} disabled={!text.trim()} onClick={()=>update('ON_HOLD','Put on hold.')}>Put on hold</Button>}
    {canNote&&stage!=='AWAITING_REVIEW'&&<Button busy={run.busy} disabled={!text.trim()} onClick={()=>update('AWAITING_REVIEW','Sent for review.')}>Send for review</Button>}
    {canClose&&stage==='AWAITING_REVIEW'&&<Button variant="secondary" busy={run.busy} disabled={!text.trim()} onClick={()=>update('return','Returned for more work.')}>Return for more work</Button>}
    {canClose&&stage==='AWAITING_REVIEW'&&<Button busy={run.busy} disabled={!text.trim()||sentBy===me} onClick={()=>update('close','Corrective action closed.')}>Close with this outcome</Button>}
   </div>
   {stage==='AWAITING_REVIEW'&&canClose&&sentBy===me&&<small className="h-muted">You sent this for review, so someone else needs to close it.</small>}
   {stage==='AWAITING_REVIEW'&&!canClose&&<small className="h-muted">Waiting for a manager to review and close it.</small>}
   {canClose&&<small className="h-muted"> Closing records the follow-up. It does not release food or approve a procedure.</small>}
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

export function OfflineQueueBanner(){
 const queue=useSyncExternalStore(kitchenQueue.subscribe,kitchenQueue.get,kitchenQueue.get);
 const [busy,setBusy]=useState(false);
 useEffect(()=>{if(queue.length&&navigator.onLine)void flushKitchenQueue();},[]);
 if(!queue.length)return null;
 const failed=queue.filter(q=>q.error),waiting=queue.length-failed.length;
 return <div className="ks-queue" role="status">
  {waiting>0&&<div className="ks-row"><span><strong>{waiting} {waiting===1?'check is':'checks are'} saved on this device</strong> and will upload when you are back online. Keep this device until then.</span><Button variant="secondary" busy={busy} onClick={async()=>{setBusy(true);try{await flushKitchenQueue();}finally{setBusy(false);}}}>Upload now</Button></div>}
  {failed.map(q=><div key={q.id} className="ks-row ks-queue-failed"><span><strong>{q.label}</strong> (saved {ukDateTime(q.queuedAt)}) was not accepted: {q.error}</span><Button variant="quiet" onClick={()=>{if(window.confirm('Remove this unsent check from this device? It was never saved to HTOS.'))kitchenQueue.discard(q.id);}}>Remove</Button></div>)}
 </div>;
}

type ProcessMode = {kind:Exclude<ProcessKind,'COOLING'>}|{kind:'COOLING';step:'START'}|{kind:'COOLING';step:'CHECK'|'FINAL';batch:CoolingBatch};
export function ProcessForm({branchId,mode,probes,limits,correcting,onClose,onSaved}:{branchId:string;mode:ProcessMode;probes:Equipment[];limits:ProcessLimits;correcting?:KitchenRecord;onClose:()=>void;onSaved:(r?:KitchenRecord)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const batch=mode.kind==='COOLING'&&mode.step!=='START'?mode.batch:null;
 const [product,setProduct]=useState(correcting?.process?.product||''),[batchNo,setBatchNo]=useState(correcting?.process?.batch||''),[method,setMethod]=useState('');
 const [probeId,setProbe]=useState(correcting?.process?.probeId||''),[value,setValue]=useState(''),[value2,setValue2]=useState('');
 const [session,setSession]=useState<Session|''>(correcting?.process?.session||''),[acidified,setAcidified]=useState(''),[calibrationRef,setCalibrationRef]=useState(''),[outcome,setOutcome]=useState<ProbeOutcome|''>('');
 const rice=mode.kind==='RICE_PH',probe=mode.kind==='PROBE_CALIBRATION';
 const [observed,setObserved]=useState(localNow),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState(''),[photos,setPhotos]=useState<NewPhoto[]>([]);
 const n=value===''?null:Number(value),n2=value2===''?null:Number(value2);
 const elapsed=batch?Math.round((Date.parse(toIso(observed))-Date.parse(batch.startedAt))/60000):0;
 const reasons:string[]=[];
 if(n!=null&&Number.isFinite(n)){
  if(mode.kind==='COOKING'&&outsideDraft(n,limits.cookingMin,null))reasons.push(`${n}°C is below the draft cooking minimum.`);
  if(mode.kind==='REHEATING'&&outsideDraft(n,limits.reheatingMin,null))reasons.push(`${n}°C is below the draft reheating minimum.`);
  if(mode.kind==='HOT_HOLDING'&&outsideDraft(n,limits.hotHoldMin,null))reasons.push(`${n}°C is below the draft hot holding minimum.`);
  if(rice&&limits.riceMaxPh!=null&&n>limits.riceMaxPh)reasons.push(`pH ${n} is above the draft maximum of ${limits.riceMaxPh}.`);
  if(batch&&mode.kind==='COOLING'&&batch.steps.length&&n>batch.steps[batch.steps.length-1].reading)reasons.push(`Temperature went up since the last reading (${batch.steps[batch.steps.length-1].reading}°C).`);
  if(probe&&outcome==='HELD')reasons.push('Probe held for a manager to check.');
  if(probe&&outcome==='REMOVED')reasons.push('Probe removed from use.');
  if(mode.kind==='PROBE_CALIBRATION'&&limits.probeTolerance!=null&&(Math.abs(n)>limits.probeTolerance||n2!=null&&Math.abs(n2-100)>limits.probeTolerance))reasons.push('A reading is outside the draft probe tolerance.');
  if(batch&&outsideDraft(n,null,limits.coolingTargetMax)&&(mode.kind==='COOLING'&&mode.step==='FINAL'||limits.coolingMaxMinutes!=null&&elapsed>limits.coolingMaxMinutes))reasons.push(`${n}°C after ${elapsed} minutes is outside the draft cooling target.`);
 }
 const title=mode.kind==='COOLING'?(mode.step==='START'?'Start cooling':`${coolingSteps[mode.step]} reading · ${batch!.product}`):`${correcting?'Correct ':''}${processKinds[mode.kind]}`;
 const save=(e:React.FormEvent)=>{e.preventDefault();void action.run(async()=>{
  if((reasons.length||concern)&&immediate.trim().length<3)throw new Error('Describe what you did straight away before saving.');
  const process=mode.kind==='COOLING'?{kind:'COOLING',step:mode.step,coolingId:batch?.id,expectedVersion:batch?.version,product,batch:batchNo,method,probeId,reading:n}:rice?{kind:'RICE_PH',batch:batchNo,session,acidifiedAt:acidified?toIso(acidified):'',method,calibrationRef,probeId,reading:n,reading2:n2}
   :probe?{kind:mode.kind,probeId,method,outcome,reading:n,reading2:n2}:{kind:mode.kind,product,batch:batchNo,probeId,reading:n,reading2:n2};
  const body={action:'ks-record',requestId,record:{type:'PROCESS',branchId,observedAt:toIso(observed),process,notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason,photos:photoBody(photos)}};
  // Cooling steps depend on the batch's latest state, so they are never queued offline.
  const result=mode.kind==='COOLING'?await ks(body):await ksSave(body,title);
  onSaved(result.record);
 },'Saved.');};
 const limitText=rice?(limits.riceMaxPh==null?'No draft pH maximum set':`Draft pH maximum ${limits.riceMaxPh}`):mode.kind==='HOT_HOLDING'?(limits.hotHoldMin==null?'No draft minimum set':`Draft minimum ${limits.hotHoldMin}°C`):mode.kind==='COOKING'?(limits.cookingMin==null?'No draft minimum set':`Draft minimum ${limits.cookingMin}°C`):mode.kind==='REHEATING'?(limits.reheatingMin==null?'No draft minimum set':`Draft minimum ${limits.reheatingMin}°C`):mode.kind==='PROBE_CALIBRATION'?(limits.probeTolerance==null?'No draft tolerance set':`Draft tolerance ±${limits.probeTolerance}°C`):`${limits.coolingTargetMax==null?'No draft target set':`Draft target ${limits.coolingTargetMax}°C`}${limits.coolingMaxMinutes==null?'':` within ${limits.coolingMaxMinutes} minutes`}`;
 return <Modal title={title} wide className="ks-form-page" onClose={onClose}><form onSubmit={save}>
  <p className="h-muted">{limitText} · {AWAITING_HACCP}</p>
  {correcting&&<div className="h-notice"><p>Adding a correction. The original record stays as it is.</p><Field label="Why is a correction needed?"><input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></Field></div>}
  {batch&&<div className="h-review-meta"><div><small>STARTED</small><strong>{ukDateTime(batch.startedAt)} at {batch.startReading}°C</strong></div><div><small>READINGS SO FAR</small><strong>{batch.steps.map(s=>`${s.reading}°C`).join(' → ')}</strong></div></div>}
  {rice&&<><div className="h-form-grid">
    <Field label="Batch"><input required maxLength={60} value={batchNo} onChange={e=>setBatchNo(e.target.value)} placeholder="e.g. Rice 2"/></Field>
    <Field label="Session"><select required value={session} onChange={e=>setSession(e.target.value as Session)}><option value="">Choose…</option>{Object.keys(sessions).map(k=><option key={k} value={k}>{k}</option>)}</select></Field>
    <Field label="Time the rice was acidified"><input type="datetime-local" required value={acidified} onChange={e=>setAcidified(e.target.value)}/></Field>
   </div>
   <div className="h-form-grid">
    <Field label="Measured pH"><input type="number" step="0.01" min="0" max="14" inputMode="decimal" required value={value} onChange={e=>setValue(e.target.value)}/></Field>
    <Field label="Rice temperature (°C)"><input type="number" step="0.1" inputMode="decimal" required value={value2} onChange={e=>setValue2(e.target.value)}/></Field>
    <Field label="pH strips or meter used"><input required maxLength={120} value={method} onChange={e=>setMethod(e.target.value)} placeholder="e.g. pH meter 1"/></Field>
    <Field label="Meter calibration reference (optional)"><input maxLength={120} value={calibrationRef} onChange={e=>setCalibrationRef(e.target.value)}/></Field>
   </div>
   <p className="h-muted">The pH target, the exactly-4.3 boundary, strips versus meter and holding conditions all await HACCP approval. No reading releases rice or sushi.</p></>}
  {!probe&&!rice&&!batch&&<div className="h-form-grid"><Field label="Food"><input required maxLength={120} value={product} onChange={e=>setProduct(e.target.value)} placeholder="e.g. Chicken katsu"/></Field><Field label="Batch (optional)"><input maxLength={60} value={batchNo} onChange={e=>setBatchNo(e.target.value)}/></Field></div>}
  {probe&&<div className="h-form-grid"><Field label="Reference method (optional)"><input maxLength={120} value={method} onChange={e=>setMethod(e.target.value)} placeholder="e.g. Iced water and boiling water"/></Field>
   <Field label="What happened to the probe?"><select required value={outcome} onChange={e=>setOutcome(e.target.value as ProbeOutcome)}><option value="">Choose…</option>{Object.entries(probeOutcomes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field></div>}
  {mode.kind==='COOLING'&&mode.step==='START'&&<Field label="Cooling method (optional)"><input maxLength={120} value={method} onChange={e=>setMethod(e.target.value)} placeholder="e.g. Shallow trays in the walk-in"/></Field>}
  <div className="h-form-grid">
   {!rice&&<Field label={mode.kind==='PROBE_CALIBRATION'?'Iced water reading (°C)':mode.kind==='HOT_HOLDING'?'Food temperature (°C)':'Core temperature (°C)'}><input type="number" step="0.1" inputMode="decimal" required value={value} onChange={e=>setValue(e.target.value)} autoFocus/></Field>}
   {mode.kind==='PROBE_CALIBRATION'&&<Field label="Boiling water reading (°C, optional)"><input type="number" step="0.1" inputMode="decimal" value={value2} onChange={e=>setValue2(e.target.value)}/></Field>}
   <Field label={mode.kind==='PROBE_CALIBRATION'?'Probe being checked':rice?'Thermometer used (optional)':'Probe used (optional)'}><select required={mode.kind==='PROBE_CALIBRATION'} value={probeId} onChange={e=>setProbe(e.target.value)}><option value="">{mode.kind==='PROBE_CALIBRATION'?'Choose a probe':'Not recorded'}</option>{probes.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
  </div>
  <div className="h-form-grid"><Field label="Time of the reading"><input type="datetime-local" required value={observed} onChange={e=>setObserved(e.target.value)}/></Field><Field label="Notes (optional)"><input maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></Field></div>
  {mode.kind!=='COOLING'||mode.step!=='START'?<ExceptionFields exception={reasons.length>0} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} reasons={reasons}/>:null}
  <PhotoPicker photos={photos} setPhotos={setPhotos}/>
  {mode.kind==='COOLING'&&mode.step==='FINAL'&&<p className="h-muted">Finishing cooling records the last reading. It does not release the food or close any corrective action.</p>}
  <SafetyNote/>{action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>{mode.kind==='COOLING'&&mode.step==='START'?'Start cooling':mode.kind==='COOLING'&&mode.step==='FINAL'?'Save final reading':'Save'}</Button></div>
 </form></Modal>;
}
export type {ProcessMode};

export interface NewPhoto {mime:string;base64:string;preview:string}
/** Shrink a phone photo to at most 1600px and about 0.75 JPEG quality so it fits the 700 KB limit and the offline store. */
async function shrink(file:File):Promise<NewPhoto> {
 const url=URL.createObjectURL(file);
 try{
  const img=await new Promise<HTMLImageElement>((ok,fail)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>fail(new Error('This photo could not be read. Try a JPG or PNG.'));i.src=url;});
  for(const [max,q] of [[1600,0.75],[1200,0.65],[900,0.6]] as const){
   const scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));
   const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*scale);c.height=Math.round(img.naturalHeight*scale);
   c.getContext('2d')!.drawImage(img,0,0,c.width,c.height);
   const data=c.toDataURL('image/jpeg',q),base64=data.split(',')[1]||'';
   if(base64.length*3/4<=650*1024)return {mime:'image/jpeg',base64,preview:data};
  }
  throw new Error('This photo is too large. Try another one.');
 }finally{URL.revokeObjectURL(url);}
}
export const photoBody=(photos:NewPhoto[])=>photos.length?photos.map(p=>({mime:p.mime,base64:p.base64})):undefined;
export function PhotoPicker({photos,setPhotos}:{photos:NewPhoto[];setPhotos:(p:NewPhoto[])=>void}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const add=async(files:FileList|null)=>{if(!files?.length)return;setError('');setBusy(true);
  try{const next=[...photos];for(const f of Array.from(files).slice(0,3-photos.length))next.push(await shrink(f));setPhotos(next);}
  catch(e){setError(e instanceof Error?e.message:'Could not add the photo.');}finally{setBusy(false);}};
 return <div className="ks-photos-field"><span className="ks-photos-label">Photos (optional, up to 3)</span>
  <div className="ks-photos">{photos.map((p,i)=><figure key={i}><img src={p.preview} alt={`Photo ${i+1}`}/><button type="button" className="h-text-button" onClick={()=>setPhotos(photos.filter((_,j)=>j!==i))}>Remove</button></figure>)}
   {photos.length<3&&<label className="ks-photo-add">{busy?'Adding…':'Add photo'}<input type="file" accept="image/jpeg,image/png" capture="environment" multiple onChange={e=>{void add(e.target.files);e.target.value='';}}/></label>}</div>
  <small className="h-muted">Photos are saved with the record and cannot be changed later.</small>
  {error&&<div className="h-notice error" role="alert">{error}</div>}
 </div>;
}
export function RecordPhotos({record}:{record:KitchenRecord}){
 const [urls,setUrls]=useState<string[]|null>(null),load=useAction();
 if(!record.photos?.length)return null;
 return <div className="ks-subsection"><h3>Photos ({record.photos.length})</h3>
  {!urls?<Button variant="secondary" busy={load.busy} onClick={()=>void load.run(async()=>{const out:string[]=[];for(const p of record.photos!){const r=await ks({action:'ks-photo',id:p.id});out.push(`data:${p.mime};base64,${r.base64}`);}setUrls(out);},'')}>Show photos</Button>
   :<div className="ks-photos">{urls.map((u,i)=><a key={i} href={u} target="_blank" rel="noopener" download={`${record.id}-photo-${i+1}.jpg`}><img src={u} alt={`Photo ${i+1} for this record`}/></a>)}</div>}
  {load.feedback}
 </div>;
}
