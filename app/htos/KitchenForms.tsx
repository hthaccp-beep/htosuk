import React,{createContext,useContext,useEffect,useState,useSyncExternalStore} from 'react';
import {tr} from './i18n';
import {Button,Field,Modal,StillToDo,Tag,useAction} from './ui';
import {ks,ksSave,kitchenQueue,flushKitchenQueue,newRequestId,localNow,toIso,ukDateTime,ukTime,SAFETY_NOTE} from './kitchenApi';
import {useAppStore} from '../../store';
import {ChoiceTiles,ReadingDial,StepForm,rememberFood,type Step} from './LeafeKit';
import {photoNeed,deliveryConditions,answerException,limitLabel,outsideDraft,recordTypes,storageLabels,equipmentKinds,processKinds,coolingSteps,AWAITING_HACCP,readingTypes,sessions,probeOutcomes,packagingLabels,thawingLabels,receiptDecisions,actionStage,actionStages,washMethods,parasiteMethods,parasiteFreezeOk,PH_BUFFERS,
  type ReadingType,type Session,type ProbeOutcome,type ActionStage,
  type Checklist,type CoolingBatch,type CorrectiveAction,type Equipment,type KitchenRecord,type ProcessKind,type ProcessLimits,type Review} from '../../shared/kitchen-safety';

/** Photo rule per role (stage 3), set in Branch settings. Outside HACCP (Orders deliveries) the form passes its own copy. */
export const PhotoRulesContext=createContext<Record<string,string>|undefined>(undefined);
export function usePhotoNeed(exception:boolean,rules?:Record<string,string>){
 const fromSetup=useContext(PhotoRulesContext),role=useAppStore(s=>s.currentUser?.role);
 return photoNeed(rules||fromSetup,role,exception);
}
/** The same photo rule as usePhotoNeed, for a page with many rows (a group on Daily tasks). */
export function usePhotoRule(){
 const fromSetup=useContext(PhotoRulesContext),role=useAppStore(s=>s.currentUser?.role);
 return (exception:boolean)=>photoNeed(fromSetup,role,exception);
}
export const photoMissing='Add a photo before saving. A photo is required for your role.';
export function SafetyNote(){return <p className="ks-safety" role="note">{SAFETY_NOTE}</p>;}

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

/** Last step of every quick form: optional comment, the follow-up box when something is wrong, and the extra details. */
function FinishStep({notes,setNotes,observed,setObserved,exception,concern,setConcern,immediate,setImmediate,reasons,photos,setPhotos,summary,extra}:{notes:string;setNotes:(v:string)=>void;observed:string;setObserved:(v:string)=>void;exception:boolean;concern:boolean;setConcern:(v:boolean)=>void;immediate:string;setImmediate:(v:string)=>void;reasons:string[];photos:NewPhoto[];setPhotos:(p:NewPhoto[])=>void;summary:React.ReactNode;extra?:React.ReactNode}){
 const need=usePhotoNeed(exception||concern);
 return <>
  <div className={`lf-summary ${exception?'bad':''}`}>{summary}</div>
  <Field label="Add a comment (optional)"><textarea rows={3} maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Anything a manager should know"/></Field>
  <ExceptionFields exception={exception} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} reasons={reasons}/>
  {need==='REQUIRED'&&<PhotoPicker photos={photos} setPhotos={setPhotos} required/>}
  <details className="lf-more"><summary>More details: time{need==='OPTIONAL'?', photos':''}{extra?' and more':''}</summary>
   <Field label="Time the check was made" hint="Change this if you are entering a check made earlier."><input type="datetime-local" required value={observed} onChange={e=>setObserved(e.target.value)}/></Field>
   {extra}
   {need==='OPTIONAL'&&<PhotoPicker photos={photos} setPhotos={setPhotos}/>}
  </details>
  <SafetyNote/>
 </>;
}
export const needsAction='Describe what you did straight away before saving.';

export function TemperatureForm({branchId,equipment,slot='',correcting,onClose,onSaved,progress}:{branchId:string;equipment:Equipment;slot?:string;correcting?:KitchenRecord;onClose:()=>void;onSaved:(r?:KitchenRecord)=>void;progress?:string}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [observed,setObserved]=useState(localNow),[reading,setReading]=useState(''),[readingType,setReadingType]=useState<ReadingType|''>(correcting?.readingType||'AIR'),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState(''),[photos,setPhotos]=useState<NewPhoto[]>([]);
 const value=reading.trim()===''?null:Number(reading);
 const outside=value!=null&&Number.isFinite(value)&&outsideDraft(value,equipment.draftMin,equipment.draftMax);
 const frozen=equipment.kind==='FREEZER',hot=equipment.kind==='HOT_HOLD'||equipment.kind==='DISHWASHER';
 const need=usePhotoNeed(outside||concern);
 const save=()=>{void action.run(async()=>{
  if((outside||concern)&&immediate.trim().length<3)throw new Error(needsAction);
  if(need==='REQUIRED'&&!photos.length&&!correcting)throw new Error(photoMissing);
  const result=await ksSave({action:'ks-record',requestId,record:{type:'TEMPERATURE',branchId,equipmentId:equipment.id,slot,observedAt:toIso(observed),reading:value,readingType,notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason,photos:photoBody(photos)}},`${equipment.name}: ${value}°C`);
  onSaved(result.record);
 },'Temperature saved.');};
 return <StepForm title={`${correcting?'Correct':'Record'} temperature · ${equipment.name}${progress?` (${progress})`:''}`} busy={action.busy} feedback={action.feedback} onClose={onClose} onSubmit={save} steps={[
  {title:'Reading',ready:value!=null&&Number.isFinite(value)&&!!readingType&&(!correcting||reason.trim().length>0),hint:'Set the reading first.',body:<>
   <p className="h-muted">{equipmentKinds[equipment.kind]}{equipment.location?` · ${equipment.location}`:''}</p>
   <CorrectionField correcting={correcting} reason={reason} setReason={setReason}/>
   <ReadingDial label="Temperature" value={reading} setValue={setReading} lo={frozen?-30:hot?0:-5} hi={frozen?0:hot?100:15} start={frozen?-18:hot?80:3} min={equipment.draftMin} max={equipment.draftMax} limitText={limitLabel(equipment.draftMin,equipment.draftMax)}/>
   <div className="lf-chips" role="radiogroup" aria-label="What did you measure?">{Object.entries(readingTypes).map(([k,v])=><label key={k} className={readingType===k?'on':''}><input type="radio" name="readingType" checked={readingType===k} onChange={()=>setReadingType(k as ReadingType)}/>{v}</label>)}</div>
  </>},
  {title:'Comment and submit',body:<FinishStep notes={notes} setNotes={setNotes} observed={observed} setObserved={setObserved} exception={outside} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} photos={photos} setPhotos={setPhotos}
   reasons={outside?[`${value}°C is outside the draft limit (awaiting HACCP approval).`]:[]} summary={<><strong>{equipment.name}</strong><span>{value}°C · {readingType?readingTypes[readingType]:''}</span></>}/>},
 ]}/>;
}

export function ChecklistForm({branchId,checklist,slot='',correcting,onClose,onSaved}:{branchId:string;checklist:Checklist;slot?:string;correcting?:KitchenRecord;onClose:()=>void;onSaved:(r?:KitchenRecord)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [answers,setAnswers]=useState<Record<string,string>>({}),[observed,setObserved]=useState(localNow),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState(''),[photos,setPhotos]=useState<NewPhoto[]>([]);
 const flagged=checklist.items.filter(i=>answerException(i,answers[i.id]||''));
 const [remarks,setRemarks]=useState<Record<string,string>>({});
 const need=usePhotoNeed(flagged.length>0||concern);
 const set=(id:string,value:string)=>setAnswers(a=>({...a,[id]:value}));
 const yesNo=checklist.items.filter(i=>i.answer==='YES_NO');
 const missing=checklist.items.filter(i=>i.required&&!answers[i.id]);
 const save=()=>{void action.run(async()=>{
  if((flagged.length>0||concern)&&immediate.trim().length<3)throw new Error(needsAction);
  if(need==='REQUIRED'&&!photos.length&&!correcting)throw new Error(photoMissing);
  const ids=[...new Set([...Object.keys(answers),...Object.keys(remarks).filter(k=>remarks[k].trim())])];
  const result=await ksSave({action:'ks-record',requestId,record:{type:'CHECKLIST',branchId,checklistId:checklist.id,checklistVersion:checklist.version,slot,observedAt:toIso(observed),
   answers:ids.map(itemId=>({itemId,value:answers[itemId]||'',...(remarks[itemId]?.trim()?{remark:remarks[itemId].trim()}:{})})),notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason,photos:photoBody(photos)}},checklist.name);
  onSaved(result.record);
 },'Checklist saved.');};
 const done=checklist.items.filter(i=>answers[i.id]).length;
 return <StepForm title={`${correcting?'Correct':''} ${checklist.name}`.trim()} busy={action.busy} feedback={action.feedback} onClose={onClose} onSubmit={save} steps={[
  {title:'Tasks',ready:missing.length===0&&(!correcting||reason.trim().length>0),hint:`${missing.length} required ${missing.length===1?'task is':'tasks are'} not answered yet.`,body:<>
   <p className="h-muted">Version {checklist.version} · Procedure awaiting HACCP approval · {done} of {checklist.items.length} done</p>
   <CorrectionField correcting={correcting} reason={reason} setReason={setReason}/>
   {yesNo.length>1&&<div className="h-actions"><Button type="button" variant="quiet" onClick={()=>setAnswers(a=>{const n={...a};for(const i of yesNo)if(!n[i.id])n[i.id]=i.expected;return n;})}>Mark the rest as expected</Button></div>}
   <ChecklistTasks checklist={checklist} answers={answers} set={set} remarks={remarks} setRemarks={setRemarks}/>
  </>},
  {title:'Comment and submit',body:<FinishStep notes={notes} setNotes={setNotes} observed={observed} setObserved={setObserved} exception={flagged.length>0} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} photos={photos} setPhotos={setPhotos}
   reasons={flagged.map(i=>`${i.label}: ${answers[i.id]==='NO'?'No':answers[i.id]==='YES'?'Yes':answers[i.id]}`)} summary={<><strong>{checklist.name}</strong><span>{done} of {checklist.items.length} tasks answered{flagged.length?` · ${flagged.length} need follow-up`:''}</span></>}/>},
 ]}/>;
}

/** The tasks of one checklist, ticked on the page. Used by the checklist form and by a group of checklists on Daily tasks. */
export function ChecklistTasks({checklist,answers,set,remarks,setRemarks}:{checklist:Checklist;answers:Record<string,string>;set:(id:string,value:string)=>void;remarks:Record<string,string>;setRemarks:(f:(r:Record<string,string>)=>Record<string,string>)=>void}){
 // A remark on any line (stage 3): tap "Remark" under the task to add one.
 const [remarking,setRemarking]=useState<string[]>([]);
 const remarkBox=(id:string,label:string)=>remarking.includes(id)||remarks[id]?<input className="lf-remark" aria-label={`Remark on ${label}`} maxLength={300} placeholder="Remark" value={remarks[id]||''} autoFocus={!remarks[id]} onChange={e=>setRemarks(r=>({...r,[id]:e.target.value}))}/>
  :<button type="button" className="lf-remark-add" onClick={()=>setRemarking(l=>[...l,id])}>+ Remark</button>;
 const sections=[...new Set(checklist.items.map(i=>i.section||''))];
 return <>
   {sections.map(section=><fieldset key={section} className="ks-section lf-tasks"><legend>{section||'Tasks'}</legend>
    {checklist.items.filter(i=>(i.section||'')===section).map(item=>{const v=answers[item.id]||'',bad=answerException(item,v);
     if(item.answer==='YES_NO')return <div key={item.id} className={`lf-task ${v?(bad?'bad':'ok'):''}`}>
      <button type="button" className="lf-task-main" aria-pressed={v===item.expected} onClick={()=>set(item.id,v===item.expected?'':item.expected)}>
       <span className="lf-tick" aria-hidden="true">{v?(bad?'✕':'✓'):''}</span><span>{item.label}{item.supplement&&<Tag tone="amber">Supplement</Tag>}{!item.required&&<small> Optional</small>}</span>
      </button>
      <button type="button" className={`lf-task-no ${v&&v!==item.expected?'on':''}`} onClick={()=>set(item.id,item.expected==='YES'?'NO':'YES')}>{item.expected==='YES'?'No':'Yes'}</button>
      {remarkBox(item.id,item.label)}
     </div>;
     return <div key={item.id} className={`lf-task lf-task-input ${bad?'bad':v?'ok':''}`}><span>{item.label}{!item.required&&<small> Optional</small>}{(item.answer==='NUMBER'||item.answer==='TEMPERATURE')&&<small className="h-muted lf-limit">{limitLabel(item.draftMin,item.draftMax,item.answer==='TEMPERATURE'?'°C':'')}</small>}</span>
      {item.answer==='TEXT'?<input aria-label={item.label} maxLength={500} value={v} onChange={e=>set(item.id,e.target.value)}/>:<input aria-label={item.label} type="number" inputMode="decimal" step="0.1" value={v} onChange={e=>set(item.id,e.target.value)}/>}{remarkBox(item.id,item.label)}</div>;})}
   </fieldset>)}
 </>;
}

export function recordTitle(r:KitchenRecord){return r.type==='CHECKLIST'?r.checklist?.name||'Checklist':r.type==='TEMPERATURE'?`${r.equipment?.name}: ${r.reading}°C`:r.type==='PROCESS'?processTitle(r):`Delivery · ${r.delivery?.supplierName||''}`;}
function processTitle(r:KitchenRecord){const p=r.process!;return p.kind==='RICE_PH'?`Sushi rice ${p.batch} · pH ${p.reading}, ${p.reading2}°C`:p.kind==='PROBE_CALIBRATION'?`Probe check · ${p.probeName}`:p.kind==='COOLING'?`Cooling ${p.product} · ${coolingSteps[p.step||'START'].toLowerCase()} ${p.reading}°C`:p.kind==='FOOD_WASHING'?`Food washing ${p.product} · ${p.method}`:p.kind==='PH_CALIBRATION'?`pH meter check · ${p.method}`:p.kind==='PARASITE_FREEZE'?`Parasite freezing ${p.product}${p.reading!=null?` · ${p.reading}°C`:` · ${p.method}`}`:`${processKinds[p.kind]} ${p.product}: ${p.reading}°C`;}
export function RecordBody({record}:{record:KitchenRecord}){
 return <div className="ks-record-body">
  <div className="h-review-meta"><div><small>TYPE</small><strong>{recordTypes[record.type]}</strong></div><div><small>CHECK MADE</small><strong>{ukDateTime(record.observedAt)}</strong></div><div><small>SAVED</small><strong>{ukDateTime(record.savedAt)} by {record.recordedByName}</strong></div><div><small>PROCEDURE</small><strong>Awaiting HACCP approval</strong></div></div>
  {record.correctsRecordId&&<p className="h-notice">Correction of an earlier record. Reason: {record.correctionReason}</p>}
  {record.type==='TEMPERATURE'&&<p><strong>{record.equipment?.name}</strong>: {record.reading}°C{record.readingType?` (${readingTypes[record.readingType].toLowerCase()})`:''} · {limitLabel(record.equipment?.draftMin??null,record.equipment?.draftMax??null)} (as saved)</p>}
  {record.type==='CHECKLIST'&&<table className="h-table"><thead><tr><th>Check (version {record.checklist?.version})</th><th>Answer</th></tr></thead><tbody>{record.answers?.map(a=><tr key={a.itemId}><td>{a.section&&<small>{a.section}</small>}{a.label}</td><td>{a.answer==='YES_NO'?(a.value==='YES'?'Yes':a.value==='NO'?'No':'—'):a.value||'—'} {a.exception&&<Tag tone="red">Follow-up</Tag>}{a.remark&&<small className="ks-remark">Remark: {a.remark}</small>}</td></tr>)}</tbody></table>}
  {record.type==='DELIVERY_TEMPERATURE'&&<><p>{record.delivery?.unplanned?'Not ordered in HTOS':`Order ${record.delivery?.orderId}`} · {record.delivery?.supplierName}{record.delivery?.probeName?` · Probe: ${record.delivery.probeName}`:''}</p>
   <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Item</th><th>Storage</th><th className="number">Reading</th><th>Condition</th><th>Batch</th><th>Use-by</th><th>Packaging</th><th>Thawing</th><th>Decision</th></tr></thead><tbody>{record.delivery?.lines.map(l=><tr key={l.lineId}><td>{l.name}{l.exception&&<> <Tag tone="red">Follow-up</Tag></>}</td><td>{storageLabels[l.storage]}</td><td className="number">{l.reading}°C{l.fromPhoto&&<small className="h-muted" title="Read by the AI from the handwriting on the invoice photo and checked by staff before saving"><br/>from photo, checked</small>}</td><td>{l.condition?.length?l.condition.map(c=>deliveryConditions[c]).join(', '):'—'}{l.remark&&<small className="ks-remark">{l.remark}</small>}</td><td>{l.batch||'—'}</td><td>{l.useBy||'—'}</td><td>{l.packaging?packagingLabels[l.packaging]:'—'}</td><td>{l.thawing?thawingLabels[l.thawing]:'—'}</td><td>{l.decision?receiptDecisions[l.decision]:'—'}</td></tr>)}</tbody></table></div></>}
  {record.type==='PROCESS'&&record.process&&<table className="h-table"><tbody>
   <tr><th>Process</th><td>{processKinds[record.process.kind]}{record.process.step?` · ${coolingSteps[record.process.step]}`:''}</td></tr>
   {record.process.product&&<tr><th>Food</th><td>{record.process.product}{record.process.batch?` · batch ${record.process.batch}`:''}{record.process.method?` · ${record.process.method}`:''}</td></tr>}
   {record.process.kind==='RICE_PH'&&<><tr><th>Session</th><td>{record.process.session}</td></tr><tr><th>Acidified</th><td>{record.process.acidifiedAt?ukDateTime(record.process.acidifiedAt):'—'}</td></tr><tr><th>pH</th><td>{record.process.reading} · {record.process.method}{record.process.calibrationRef?` · calibration ${record.process.calibrationRef}`:''}</td></tr></>}
   {record.process.kind==='PROBE_CALIBRATION'&&record.process.method&&<tr><th>Reference method</th><td>{record.process.method}</td></tr>}
   {record.process.kind==='PROBE_CALIBRATION'&&record.process.outcome&&<tr><th>Outcome</th><td>{probeOutcomes[record.process.outcome]}</td></tr>}
   {record.process.kind==='FOOD_WASHING'&&<tr><th>Washed with</th><td>{record.process.method}</td></tr>}
   {record.process.kind==='PH_CALIBRATION'&&<><tr><th>pH meter</th><td>{record.process.method}</td></tr><tr><th>pH {PH_BUFFERS.neutral} buffer</th><td>{record.process.reading}</td></tr><tr><th>pH {PH_BUFFERS.acid} buffer</th><td>{record.process.reading2}</td></tr>{record.process.outcome&&<tr><th>Outcome</th><td>{probeOutcomes[record.process.outcome]}</td></tr>}</>}
   {record.process.kind==='PARASITE_FREEZE'&&<>{record.process.startedAt&&<tr><th>Into the freezer</th><td>{ukDateTime(record.process.startedAt)}{record.process.elapsedMinutes!=null?` · ${Math.floor(record.process.elapsedMinutes/60)} h ${record.process.elapsedMinutes%60} min frozen`:''}</td></tr>}{record.process.reading!=null&&<tr><th>Freezer temperature</th><td>{record.process.reading}°C</td></tr>}{record.process.evidence&&<tr><th>Supplier evidence</th><td>{record.process.evidence}</td></tr>}<tr><th>FSA treatment</th><td>-20°C or colder for 24 hours, or -35°C or colder for 15 hours</td></tr></>}
   {record.process.kind==='SOUS_VIDE'&&record.process.reading2!=null&&<tr><th>Water bath</th><td>{record.process.reading2}°C</td></tr>}
   {!['RICE_PH','FOOD_WASHING','PH_CALIBRATION','PARASITE_FREEZE'].includes(record.process.kind)&&<tr><th>{record.process.kind==='PROBE_CALIBRATION'?'Iced water':'Reading'}</th><td>{record.process.reading}°C{record.process.elapsedMinutes!=null&&record.process.step!=='START'?` after ${record.process.elapsedMinutes} minutes`:''}</td></tr>}
   {record.process.reading2!=null&&record.process.kind!=='PH_CALIBRATION'&&<tr><th>{record.process.kind==='RICE_PH'?'Rice temperature':'Boiling water'}</th><td>{record.process.reading2}°C</td></tr>}
   {record.process.probeName&&<tr><th>Probe</th><td>{record.process.probeName}</td></tr>}
   {record.process.kind!=='PARASITE_FREEZE'&&<tr><th>Draft limit (as saved)</th><td>{record.process.kind==='PH_CALIBRATION'?(record.process.draftTolerance==null?'No draft tolerance set':`±${record.process.draftTolerance} pH`):record.process.kind==='RICE_PH'?(record.process.draftMax==null?'No draft pH maximum set':`pH at most ${record.process.draftMax}`):record.process.kind==='PROBE_CALIBRATION'?(record.process.draftTolerance==null?'No draft tolerance set':`±${record.process.draftTolerance}°C`):record.process.kind==='COOLING'?`${record.process.draftMax==null?'No target set':`Target ${record.process.draftMax}°C`}${record.process.draftMaxMinutes==null?'':` within ${record.process.draftMaxMinutes} minutes`}`:record.process.draftMin==null?'No draft minimum set':`At least ${record.process.draftMin}°C`} · {AWAITING_HACCP}</td></tr>}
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
    <StillToDo items={[!text.trim()&&'write a short note of what was done',canClose&&stage==='AWAITING_REVIEW'&&sentBy===me&&'another manager must close it, because you sent it for review']}/>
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

/** Opened from a Daily tasks line (stage 2): the task's slot, the planned food, the rice session, or the items staff may pick from. */
type PlanTask = {slot:string;product?:string;session?:Session;choices?:string[]};
type ProcessMode = {kind:Exclude<ProcessKind,'COOLING'>}|{kind:'COOLING';step:'START'}|{kind:'COOLING';step:'CHECK'|'FINAL';batch:CoolingBatch};
/** Dial range, starting value and draft limits for each kind of food reading. */
function dialFor(kind:ProcessKind,L:ProcessLimits){
 switch(kind){
  case 'COOKING':return {lo:0,hi:100,start:75,min:L.cookingMin,max:null as number|null,label:'Core temperature',limit:L.cookingMin==null?'No draft minimum set':`At least ${L.cookingMin}°C`};
  case 'REHEATING':return {lo:0,hi:100,start:75,min:L.reheatingMin,max:null,label:'Core temperature',limit:L.reheatingMin==null?'No draft minimum set':`At least ${L.reheatingMin}°C`};
  case 'HOT_HOLDING':return {lo:0,hi:100,start:63,min:L.hotHoldMin,max:null,label:'Food temperature',limit:L.hotHoldMin==null?'No draft minimum set':`At least ${L.hotHoldMin}°C`};
  case 'COLD_HOLDING':return {lo:-5,hi:20,start:5,min:null,max:L.coldHoldMax,label:'Food temperature',limit:L.coldHoldMax==null?'No draft maximum set':`At most ${L.coldHoldMax}°C`};
  case 'COOLING':return {lo:0,hi:100,start:60,min:null,max:L.coolingTargetMax,label:'Core temperature',limit:`${L.coolingTargetMax==null?'No draft target set':`Target ${L.coolingTargetMax}°C`}${L.coolingMaxMinutes==null?'':` within ${L.coolingMaxMinutes} minutes`}`};
  case 'SOUS_VIDE':return {lo:0,hi:100,start:60,min:null,max:null,label:'Core temperature',limit:'No draft limit set'};
  case 'VACUUM_PACKING':return {lo:-5,hi:30,start:3,min:null,max:null,label:'Food temperature when packed',limit:'No draft limit set'};
  case 'PROBE_CALIBRATION':return {lo:-5,hi:5,start:0,min:L.probeTolerance==null?null:-L.probeTolerance,max:L.probeTolerance,label:'Iced water reading',limit:L.probeTolerance==null?'No draft tolerance set':`0°C ±${L.probeTolerance}°C`};
  default:return {lo:-5,hi:100,start:20,min:null,max:null,label:'Food temperature',limit:'No draft limit set'};
 }
}
export function ProcessForm({branchId,mode,probes,limits,correcting,plan,onClose,onSaved}:{branchId:string;mode:ProcessMode;probes:Equipment[];limits:ProcessLimits;correcting?:KitchenRecord;plan?:PlanTask;onClose:()=>void;onSaved:(r?:KitchenRecord)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const batch=mode.kind==='COOLING'&&mode.step!=='START'?mode.batch:null;
 const [product,setProduct]=useState(correcting?.process?.product||plan?.product||''),[batchNo,setBatchNo]=useState(correcting?.process?.batch||''),[method,setMethod]=useState('');
 const [probeId,setProbe]=useState(correcting?.process?.probeId||''),[value,setValue]=useState(''),[value2,setValue2]=useState('');
 const [session,setSession]=useState<Session|''>(correcting?.process?.session||plan?.session||''),[acidified,setAcidified]=useState(''),[calibrationRef,setCalibrationRef]=useState(''),[outcome,setOutcome]=useState<ProbeOutcome|''>('');
 const rice=mode.kind==='RICE_PH',probe=mode.kind==='PROBE_CALIBRATION',washing=mode.kind==='FOOD_WASHING',phcal=mode.kind==='PH_CALIBRATION',parasite=mode.kind==='PARASITE_FREEZE';
 const [startedAt,setStartedAt]=useState(''),[evidence,setEvidence]=useState('');
 // Cooking, reheating and every cooling reading record the temperature and its time on the same screen (owner, 5 Dec 2026).
 const cooked=mode.kind==='COOKING'||mode.kind==='REHEATING'||mode.kind==='COOLING'||!!plan&&(mode.kind==='HOT_HOLDING'||mode.kind==='COLD_HOLDING');
 const inHouse=parasite&&method==='FROZEN_IN_HOUSE';
 const [observed,setObserved]=useState(localNow),[notes,setNotes]=useState(''),[concern,setConcern]=useState(false),[immediate,setImmediate]=useState(''),[reason,setReason]=useState(''),[photos,setPhotos]=useState<NewPhoto[]>([]);
 const n=value===''?null:Number(value),n2=value2===''?null:Number(value2);
 const frozenHours=inHouse&&startedAt&&observed?(Date.parse(toIso(observed))-Date.parse(toIso(startedAt)))/3600000:null;
 const elapsed=batch?Math.round((Date.parse(toIso(observed))-Date.parse(batch.startedAt))/60000):0;
 const reasons:string[]=[];
 if(n!=null&&Number.isFinite(n)){
  if(mode.kind==='COOKING'&&outsideDraft(n,limits.cookingMin,null))reasons.push(`${n}°C is below the draft cooking minimum.`);
  if(mode.kind==='REHEATING'&&outsideDraft(n,limits.reheatingMin,null))reasons.push(`${n}°C is below the draft reheating minimum.`);
  if(mode.kind==='HOT_HOLDING'&&outsideDraft(n,limits.hotHoldMin,null))reasons.push(`${n}°C is below the draft hot holding minimum.`);
  if(mode.kind==='COLD_HOLDING'&&outsideDraft(n,null,limits.coldHoldMax))reasons.push(`${n}°C is above the draft cold holding maximum.`);
  if(rice&&limits.riceMaxPh!=null&&n>limits.riceMaxPh)reasons.push(`pH ${n} is above the draft maximum of ${limits.riceMaxPh}.`);
  if(batch&&mode.kind==='COOLING'&&batch.steps.length&&n>batch.steps[batch.steps.length-1].reading)reasons.push(`Temperature went up since the last reading (${batch.steps[batch.steps.length-1].reading}°C).`);
  if(phcal&&limits.phTolerance!=null&&(Math.abs(n-PH_BUFFERS.neutral)>limits.phTolerance||n2!=null&&Math.abs(n2-PH_BUFFERS.acid)>limits.phTolerance))reasons.push('A buffer reading is outside the draft pH tolerance.');
  if(inHouse&&frozenHours!=null&&!parasiteFreezeOk(n,frozenHours))reasons.push(`${n}°C for ${Math.max(0,Math.floor(frozenHours))} hours does not meet the FSA parasite treatment. Do not serve raw.`);
  if(probe&&outcome==='HELD')reasons.push('Probe held for a manager to check.');
  if(probe&&outcome==='REMOVED')reasons.push('Probe removed from use.');
  if(probe&&limits.probeTolerance!=null&&(Math.abs(n)>limits.probeTolerance||n2!=null&&Math.abs(n2-100)>limits.probeTolerance))reasons.push('A reading is outside the draft probe tolerance.');
  if(batch&&outsideDraft(n,null,limits.coolingTargetMax)&&(mode.kind==='COOLING'&&mode.step==='FINAL'||limits.coolingMaxMinutes!=null&&elapsed>limits.coolingMaxMinutes))reasons.push(`${n}°C after ${elapsed} minutes is outside the draft cooling target.`);
 }
 if(phcal&&outcome==='HELD')reasons.push('pH meter held for a manager to check.');
 if(phcal&&outcome==='REMOVED')reasons.push('pH meter removed from use.');
 const need=usePhotoNeed(reasons.length>0||concern);
 const title=mode.kind==='COOLING'?(mode.step==='START'?'Begin cooling':`${coolingSteps[mode.step]} reading · ${batch!.product}`):`${correcting?'Correct ':''}${processKinds[mode.kind]}`;
 const save=()=>{void action.run(async()=>{
  if((reasons.length||concern)&&immediate.trim().length<3)throw new Error(needsAction);
  if(need==='REQUIRED'&&!photos.length&&!correcting)throw new Error(photoMissing);
  const process=mode.kind==='COOLING'?{kind:'COOLING',step:mode.step,coolingId:batch?.id,expectedVersion:batch?.version,product,batch:batchNo,method,probeId,reading:n}:rice?{kind:'RICE_PH',batch:batchNo,session,acidifiedAt:acidified?toIso(acidified):'',method,calibrationRef,probeId,reading:n,reading2:n2}
   :probe?{kind:mode.kind,probeId,method,outcome,reading:n,reading2:n2}:phcal?{kind:mode.kind,method,outcome,reading:n,reading2:n2}
   :parasite?{kind:mode.kind,product,batch:batchNo,method,...(inHouse?{startedAt:startedAt?toIso(startedAt):'',reading:n,probeId}:{evidence})}:washing?{kind:mode.kind,product,batch:batchNo,method}:{kind:mode.kind,product,batch:batchNo,probeId,reading:n,reading2:mode.kind==='SOUS_VIDE'?n2:null};
  const body={action:'ks-record',requestId,record:{type:'PROCESS',branchId,slot:plan?.slot||'',observedAt:toIso(observed),process,notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason,photos:photoBody(photos)}};
  // Cooling steps depend on the batch's latest state, so they are never queued offline.
  const result=mode.kind==='COOLING'?await ks(body):await ksSave(body,title);
  if(product&&!batch)rememberFood(washing?'produce':'food',product);
  onSaved(result.record);
 },'Saved.');};
 const d=dialFor(mode.kind,limits);
 const probeSelect=<Field label={probe?'Probe being checked':rice?'Thermometer used (optional)':'Probe used (optional)'}><select required={probe} value={probeId} onChange={e=>setProbe(e.target.value)}><option value="">{probe?'Choose a probe':'Not recorded'}</option>{probes.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>;
 const correction=correcting&&<div className="h-notice"><p>Adding a correction. The original record stays as it is.</p><Field label="Why is a correction needed?"><input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></Field></div>;
 const steps:Step[]=[];
 // Step 1: pick what is being checked.
 if(phcal)steps.push({title:'Readings',ready:!!method.trim()&&n!=null&&n2!=null&&!!outcome&&(!correcting||!!reason.trim()),hint:'Name the meter, set both buffer readings and what happened to the meter.',body:<>{correction}
  <Field label="pH meter"><input required maxLength={120} value={method} onChange={e=>setMethod(e.target.value)} placeholder="e.g. Hanna sushi pH meter 1"/></Field>
  <p className="h-muted">Calibrate in fresh pH {PH_BUFFERS.neutral} buffer first, then pH {PH_BUFFERS.acid}. Rinse the electrode between buffers.</p>
  <div className="lf-two"><ReadingDial label={`pH ${PH_BUFFERS.neutral} buffer reads`} unit="" value={value} setValue={setValue} lo={6} hi={8} start={PH_BUFFERS.neutral} step={0.1} fine={0.01} min={limits.phTolerance==null?null:PH_BUFFERS.neutral-limits.phTolerance} max={limits.phTolerance==null?null:PH_BUFFERS.neutral+limits.phTolerance} limitText={limits.phTolerance==null?'No draft tolerance set':`${PH_BUFFERS.neutral} ±${limits.phTolerance}`}/>
   <ReadingDial label={`pH ${PH_BUFFERS.acid} buffer reads`} unit="" value={value2} setValue={setValue2} lo={3} hi={5} start={PH_BUFFERS.acid} step={0.1} fine={0.01} min={limits.phTolerance==null?null:PH_BUFFERS.acid-limits.phTolerance} max={limits.phTolerance==null?null:PH_BUFFERS.acid+limits.phTolerance} limitText={limits.phTolerance==null?'No draft tolerance set':`${PH_BUFFERS.acid} ±${limits.phTolerance}`}/></div>
  <div className="lf-chips" role="radiogroup" aria-label="What happened to the meter?">{Object.entries(probeOutcomes).map(([k,v])=><label key={k} className={outcome===k?'on':''}><input type="radio" name="outcome" checked={outcome===k} onChange={()=>setOutcome(k as ProbeOutcome)}/>{v}</label>)}</div></>});
 else if(probe)steps.push({title:'Pick the probe',ready:!!probeId,hint:'Choose the probe you are checking.',body:<>{correction}<ChoiceTiles value={probeId} onPick={id=>setProbe(id)} options={probes.map(p=>({id:p.id,label:p.name,icon:'🌡️',detail:p.location}))}/></>});
 // Owner, 5 Dec 2026: staff type the food name. The picture lists and options were too many and confusing.
 else if(!rice&&!batch&&!plan?.product)steps.push({title:washing?'Type the produce':'Type the food',ready:!!product.trim(),hint:'Type the name of the food.',body:<>{correction}
  {/* Staff choose days (stage 2): tap one of this method's items, or type another. */}
  {!!plan?.choices?.length&&<div className="lf-chips" role="radiogroup" aria-label="Items">{plan.choices.map(c=><label key={c} className={product===c?'on':''}><input type="radio" name="item" checked={product===c} onChange={()=>setProduct(c)}/>{c}</label>)}</div>}
  <Field label={washing?'Produce':'Food'}><input autoFocus required maxLength={120} value={product} onChange={e=>setProduct(e.target.value)} placeholder={washing?'e.g. Iceberg lettuce':parasite?'e.g. Salmon':'e.g. Chicken katsu'}/></Field></>});
 // Step 2: the reading.
 if(rice)steps.push({title:'Readings',ready:n!=null&&n2!=null&&!!batchNo.trim()&&!!session&&!!acidified&&!!method.trim()&&(!correcting||!!reason.trim()),hint:'Fill in the batch, session, times and both readings.',body:<>{correction}
  <div className="h-form-grid">
   <Field label="Batch"><input required maxLength={60} value={batchNo} onChange={e=>setBatchNo(e.target.value)} placeholder="e.g. Rice 2"/></Field>
   <div className="lf-chips" role="radiogroup" aria-label="Session">{Object.keys(sessions).map(k=><label key={k} className={session===k?'on':''}><input type="radio" name="session" checked={session===k} onChange={()=>setSession(k as Session)}/>{k}</label>)}</div>
   <Field label="Time the rice was acidified"><input type="datetime-local" required value={acidified} onChange={e=>setAcidified(e.target.value)}/></Field>
   <Field label="pH strips or meter used"><input required maxLength={120} value={method} onChange={e=>setMethod(e.target.value)} placeholder="e.g. pH meter 1"/></Field>
  </div>
  <div className="lf-two"><ReadingDial label="Measured pH" unit="" value={value} setValue={setValue} lo={3} hi={6} start={4.2} step={0.1} fine={0.01} min={null} max={limits.riceMaxPh} limitText={limits.riceMaxPh==null?'No draft pH maximum set':`At most pH ${limits.riceMaxPh}`}/>
   <ReadingDial label="Rice temperature" value={value2} setValue={setValue2} lo={0} hi={60} start={25} min={null} max={null} limitText="No draft limit set"/></div>
  <p className="h-muted">The pH target, the exactly-4.3 boundary, strips versus meter and holding conditions all await HACCP approval. No reading releases rice or sushi.</p></>});
 else if(parasite)steps.push({title:'How was it made safe?',ready:!!method&&(inHouse?!!startedAt&&n!=null&&Number.isFinite(n):evidence.trim().length>2)&&(!correcting||!!reason.trim()),hint:inHouse?'Enter the freezer times and temperature.':'Choose how, then name the supplier evidence.',body:<>
  {product&&<p className="lf-picked">Fish: <strong>{product}</strong></p>}
  <ChoiceTiles value={method} onPick={setMethod} options={Object.entries(parasiteMethods).map(([k,v])=>({id:k,label:v,icon:k==='FROZEN_IN_HOUSE'?'❄️':'📄'}))}/>
  {inHouse&&<><div className="h-form-grid" style={{marginTop:16}}><Field label="Went into the freezer"><input type="datetime-local" required value={startedAt} onChange={e=>setStartedAt(e.target.value)}/></Field>
   <Field label="Came out of the freezer"><input type="datetime-local" required value={observed} onChange={e=>setObserved(e.target.value)}/></Field></div>
   <ReadingDial label="Freezer temperature" value={value} setValue={setValue} lo={-45} hi={0} start={-20} min={null} max={-20} limitText="FSA: -20°C or colder for 24 hours, or -35°C or colder for 15 hours"/>
   {frozenHours!=null&&frozenHours>0&&<p className="h-muted">Frozen for {Math.floor(frozenHours)} h {Math.round((frozenHours%1)*60)} min.</p>}</>}
  {method&&!inHouse&&<Field label="Supplier evidence" hint="For example the specification, certificate or delivery note that says it was frozen or is exempt."><input required maxLength={200} value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="e.g. T&S spec Specs-070, delivery note 4512"/></Field>}</>});
 else if(washing)steps.push({title:'How was it washed?',ready:!!method,hint:'Choose how it was washed.',body:<ChoiceTiles value={method} onPick={setMethod} options={Object.entries(washMethods).map(([k,v])=>({id:k,label:v,icon:'💧'}))}/>});
 else if(!phcal)steps.push({title:mode.kind==='COOLING'&&mode.step==='START'?'Start temperature':'Reading',ready:n!=null&&Number.isFinite(n)&&(!probe||!!outcome)&&(!correcting||!!reason.trim()||probe),hint:probe?'Set the reading and what happened to the probe.':'Set the reading first.',body:<>
  {batch&&<div className="h-review-meta"><div><small>STARTED</small><strong>{ukDateTime(batch.startedAt)} at {batch.startReading}°C</strong></div><div><small>READINGS SO FAR</small><strong>{batch.steps.map(s=>`${s.reading}°C at ${ukTime(s.at)}`).join(' → ')}</strong></div></div>}
  {product&&!batch&&<p className="lf-picked">{processKinds[mode.kind]}: <strong>{product}</strong></p>}
  {/* Cooking records the temperature and the time together (owner, 5 Dec 2026). */}
  {cooked&&<Field label="Time the temperature was taken"><input type="datetime-local" required value={observed} onChange={e=>setObserved(e.target.value)}/></Field>}
  {batch&&<p className="h-muted">{elapsed} minutes since cooling started.</p>}
  <div className={probe||mode.kind==='SOUS_VIDE'?'lf-two':''}>
   <ReadingDial label={d.label} value={value} setValue={setValue} lo={d.lo} hi={d.hi} start={d.start} min={d.min} max={d.max} limitText={`${d.limit} · ${AWAITING_HACCP}`}/>
   {probe&&<ReadingDial label="Boiling water (optional)" value={value2} setValue={setValue2} lo={95} hi={105} start={100} min={limits.probeTolerance==null?null:100-limits.probeTolerance} max={limits.probeTolerance==null?null:100+limits.probeTolerance} limitText={limits.probeTolerance==null?'No draft tolerance set':`100°C ±${limits.probeTolerance}°C`}/>}
   {mode.kind==='SOUS_VIDE'&&<ReadingDial label="Water bath (optional)" value={value2} setValue={setValue2} lo={40} hi={95} start={60} min={null} max={null} limitText="No draft limit set"/>}
  </div>
  {probe&&<div className="lf-chips" role="radiogroup" aria-label="What happened to the probe?">{Object.entries(probeOutcomes).map(([k,v])=><label key={k} className={outcome===k?'on':''}><input type="radio" name="outcome" checked={outcome===k} onChange={()=>setOutcome(k as ProbeOutcome)}/>{v}</label>)}</div>}
 </>});
 // Step 3: comment and submit.
 const summary=<><strong>{batch?batch.product:probe?probes.find(p=>p.id===probeId)?.name:phcal?method:rice?`Sushi rice ${batchNo}`:product}</strong><span>{phcal?`pH ${value} and ${value2}`:parasite?(inHouse?`${value}°C`:parasiteMethods[method]||''):washing?washMethods[method]||'':rice?`pH ${value}, ${value2}°C`:`${value}°C${n2!=null&&!rice?` · ${probe?'boiling':'water bath'} ${value2}°C`:''}`}</span></>;
 const extra=<>
  {!probe&&!rice&&!batch&&!phcal&&<Field label={parasite?'Batch or delivery (optional)':'Batch (optional)'}><input maxLength={60} value={batchNo} onChange={e=>setBatchNo(e.target.value)}/></Field>}
  {!probe&&!washing&&!phcal&&(!parasite||inHouse)&&probeSelect}
  {probe&&<Field label="Reference method (optional)"><input maxLength={120} value={method} onChange={e=>setMethod(e.target.value)} placeholder="e.g. Iced water and boiling water"/></Field>}
  {mode.kind==='COOLING'&&mode.step==='START'&&<Field label="Cooling method (optional)"><input maxLength={120} value={method} onChange={e=>setMethod(e.target.value)} placeholder="e.g. Shallow trays in the walk-in"/></Field>}
  {rice&&<Field label="Meter calibration reference (optional)"><input maxLength={120} value={calibrationRef} onChange={e=>setCalibrationRef(e.target.value)}/></Field>}
 </>;
 steps.push({title:'Comment and submit',body:<>
  <FinishStep notes={notes} setNotes={setNotes} observed={observed} setObserved={setObserved} exception={reasons.length>0} concern={concern} setConcern={setConcern} immediate={immediate} setImmediate={setImmediate} reasons={reasons} photos={photos} setPhotos={setPhotos} summary={summary} extra={extra}/>
  {mode.kind==='COOLING'&&mode.step==='FINAL'&&<p className="h-muted">Finishing cooling records the last reading. It does not release the food or close any corrective action.</p>}
 </>});
 return <StepForm title={title} steps={steps} busy={action.busy} feedback={action.feedback} onClose={onClose} onSubmit={save}
  submitLabel={mode.kind==='COOLING'&&mode.step==='START'?'Begin cooling':mode.kind==='COOLING'&&mode.step==='FINAL'?'Save final reading':'Submit record'}/>;
}
export type {ProcessMode,PlanTask};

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
export function PhotoPicker({photos,setPhotos,required=false}:{photos:NewPhoto[];setPhotos:(p:NewPhoto[])=>void;required?:boolean}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const add=async(files:FileList|null)=>{if(!files?.length)return;setError('');setBusy(true);
  try{const next=[...photos];for(const f of Array.from(files).slice(0,3-photos.length))next.push(await shrink(f));setPhotos(next);}
  catch(e){setError(e instanceof Error?e.message:tr('Could not add the photo.'));}finally{setBusy(false);}};
 return <div className="ks-photos-field"><span className="ks-photos-label">{tr(required?'Photo required (up to 3)':'Photos (optional, up to 3)')}</span>
  <div className="ks-photos">{photos.map((p,i)=><figure key={i}><img src={p.preview} alt={`Photo ${i+1}`}/><button type="button" className="h-text-button" onClick={()=>setPhotos(photos.filter((_,j)=>j!==i))}>{tr('Remove')}</button></figure>)}
   {photos.length<3&&<label className="ks-photo-add">{tr(busy?'Adding…':'Add photo')}<input type="file" accept="image/jpeg,image/png" capture="environment" multiple onChange={e=>{void add(e.target.files);e.target.value='';}}/></label>}</div>
  <small className="h-muted">{tr('Photos are saved with the record and cannot be changed later.')}</small>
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
