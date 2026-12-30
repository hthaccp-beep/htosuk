import {StaffReportSummary} from './StaffUploadSummary';
import {tr} from './i18n';
import {PAPER_NOTE,isPaperIssue,recentCheckedByNames,rememberCheckedByName} from './staffQuickReport';
import {useInvoiceUploadPending} from './InvoiceUploadPreview';
import {LaterDeliveries} from './LaterDeliveries';
import {DeliveryTemperatures,type DeliveryChecksHandle} from './DeliveryTemperatures';
import type {PreparedPhoto} from './photoPreparation';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {useCheckWorkflow} from './CheckWorkflow';
import {StaffScanCapture,type ScanState,type StaffScanHandle} from './StaffScanCapture';
import type {OrderRecord} from '../../types';
import {returnLabels,type ReceiptReport,type ReceiptStatus,type ReceiptIssue} from '../../shared/invoice-case';
import {Button,Modal,Tag,StillToDo,day,shortId} from './ui';
import {withDeliverySlot} from '../../utils/deliveryScheduler';
import {InvoiceField as Field,useInvoiceCase,useInvoiceDraftGuard,DocumentUpload,CaseDocuments,DocumentManager,RemovedDocuments} from './InvoiceCaseCommon';
import {activeDocuments} from '../../shared/invoice-case';
import {correctionAccess,STAFF_CORRECTION_DAYS} from '../../shared/report-correction';
import {useAppStore} from '../../store';
import './invoice-cases.css';

const staffStatuses:Record<ReceiptStatus,string>={RECEIVED:'Received',OUT_OF_STOCK:'Out of stock',MISSING:'Missing',DAMAGED:'Damaged',INCORRECT:'Incorrect',OTHER:'Other'};
const quantityLabels:Record<ReceiptIssue['kind'],string>={MISSING:'Qty missing',DAMAGED:'Qty damaged',INCORRECT:'Qty incorrect',OUT_OF_STOCK:'Qty out of stock',OTHER:'Quantity'};
const noteHints:Record<ReceiptIssue['kind'],string>={MISSING:'e.g. Two bags were not delivered',DAMAGED:'e.g. Bottles broken in one case',INCORRECT:'e.g. Wrong size or product supplied',OUT_OF_STOCK:'e.g. Supplier confirmed no stock',OTHER:'e.g. A page is missing from the paperwork'};

export function StaffDeliveryReport({order,onClose,showOriginal=false,initialPhoto,queueNote}:{order:OrderRecord;onClose:()=>void;showOriginal?:boolean;/** Snap first (22 Dec 2026): the photo taken before the order was chosen. */initialPhoto?:File;/** Several invoices in one go: which one this is. */queueNote?:string}){
 const {record,setRecord,busy,error,run,command}=useInvoiceCase(order.id);
 const [todo,setTodo]=useState<string[]>([]),[details,setDetails]=useState(false),[recentNames,setRecentNames]=useState<string[]>(recentCheckedByNames);
 const currentUser=useAppStore(s=>s.currentUser);
 const checksRef=useRef<DeliveryChecksHandle>(null),[photoPages,setPhotoPages]=useState<PreparedPhoto[]>([]);
 const [draft,setDraft]=useState<ReceiptReport|null>(null),[dirty,setDirty]=useState(false),[kind,setKind]=useState<'INVOICE'|'DELIVERY'>('INVOICE'),[saved,setSaved]=useState(''),[checkedBy,setCheckedBy]=useState(''),[nameError,setNameError]=useState(''),[openItems,setOpenItems]=useState<Set<string>>(()=>new Set());
 useEffect(()=>{if(record&&!draft){setDraft(structuredClone(record.receipt));setOpenItems(new Set(record.receipt.issues.filter(i=>!isPaperIssue(i)).slice(0,1).map(i=>i.id)));setDetails(record.receipt.issues.some(i=>!isPaperIssue(i)));}},[record,draft]);
 const {uploadPending,uploadBusy,onUploadPending}=useInvoiceUploadPending();
 const request=useCheckWorkflow();
 // 9.85: the scan (pages, PDF, background upload) lives in StaffScanCapture; the report only waits for it on Save or Submit.
 const scanRef=useRef<StaffScanHandle>(null),[scan,setScan]=useState<ScanState>({busy:false,pending:false,message:'',error:''}),[finishing,setFinishing]=useState(false),[scanStatus,setScanStatus]=useState('');
 const onScanState=useCallback((s:ScanState)=>setScan(s),[]);
 // Documents the background upload added just now, which this render's draft may not show yet.
 const newDocs=useRef<string[]>([]);
 const prepDirty=scan.pending,scanBusy=scan.busy;
 useInvoiceDraftGuard(dirty||uploadPending||prepDirty,busy||uploadBusy||scanBusy);
 const change=(update:Partial<ReceiptReport>)=>{setDraft(d=>({...d!,...update}));setDirty(true);setSaved('');};
 // No Save draft button (owner, 23 Dec 2026): Close keeps the report (photos, choices, typed temperatures) and the list shows
 // "Not sent yet". Only if keeping fails does it ask before throwing work away.
 const [closing,setClosing]=useState(false),[closeWhenKept,setCloseWhenKept]=useState(false);
 // Close only after the kept report has rendered as saved, so the "leave this screen?" guard no longer asks.
 useEffect(()=>{if(closeWhenKept&&!dirty&&!prepDirty&&!scanBusy&&!busy){setCloseWhenKept(false);onClose();}},[closeWhenKept,dirty,prepDirty,scanBusy,busy,onClose]);
 const close=async()=>{
  if(busy||uploadBusy||closing)return;
  // Opened to correct, then closed without touching anything: put the report straight back.
  if(record?.correction&&startedAt.current===record.version&&!dirty&&!prepDirty&&!scanBusy&&!uploadPending){setClosing(true);const stopped=await stopCorrection().finally(()=>setClosing(false));if(stopped)setCloseWhenKept(true);return;}
  if(locked||!(dirty||prepDirty||scanBusy||checksRef.current?.hasEntries())){if(!uploadPending||window.confirm(tr('The selected photo is not uploaded yet. Close anyway?')))onClose();return;}
  setClosing(true);setSaved(tr('Keeping your report…'));
  try{
   let kept=true;
   if(checksRef.current?.hasEntries())kept=await checksRef.current.save();
   if(kept&&(dirty||prepDirty||scanBusy))kept=await save(false);
   if(kept)setCloseWhenKept(true);
   else if(window.confirm(tr('This report could not be kept (see the message above). Close anyway and lose the changes?')))onClose();
   else setSaved('');
  }finally{setClosing(false);}
 };
 // Correct a sent report (owner, 30 Dec 2026): opens the same form again. The server checks who may do it and until when.
 const startedAt=useRef<number|null>(null),[correctCopy,setCorrectCopy]=useState(true);
 const startCorrection=async()=>{
  const result=await command('correct-report');if(!result)return;
  startedAt.current=result.record.version;newDocs.current=[];setCorrectCopy(true);setScanStatus('');setTodo([]);setSaved('');setCheckedBy('');
  const receipt=structuredClone(result.record.receipt) as ReceiptReport;
  setDraft(receipt);setDirty(false);setDetails(true);setOpenItems(new Set(receipt.issues.filter(i=>!isPaperIssue(i)).map(i=>i.id)));
 };
 const stopCorrection=async():Promise<boolean>=>{
  const result=await command('cancel-correction');if(!result)return false;
  startedAt.current=null;newDocs.current=[];setDraft(structuredClone(result.record.receipt));setDirty(false);setTodo([]);setNameError('');setSaved(tr('Nothing was changed. The report is as you first sent it.'));return true;
 };
 /** After Submit (9.85): the server reads the scan in the background, so staff can close the screen. Staff never see invoice figures. */
 const readInBackground=async(submitted:{id:string;receipt:ReceiptReport},documentId:string|null|undefined)=>{
  if(!documentId||!submitted.receipt.documentIds.includes(documentId))return;
  try{await request({action:'invoice-case-read-background',caseId:submitted.id,documentId});setScanStatus('The AI is reading the invoice in the background. You can close this screen; Accounts will see the result.');}
  catch{setScanStatus(tr('Your report is submitted. Accounts will start the AI reading.'));}
 };
 const issue=(id:string,update:Partial<ReceiptIssue>)=>change({issues:draft!.issues.map(i=>i.id===id?{...i,...update}:i)});
 const toggle=(status:ReceiptStatus,checked:boolean)=>{
  const statuses=checked?status==='RECEIVED'?['RECEIVED'] as ReceiptStatus[]:[...draft!.statuses.filter(s=>s!=='RECEIVED'),status]:draft!.statuses.filter(s=>s!==status);
  change({statuses,issues:draft!.issues.filter(i=>statuses.includes(i.kind))});
 };
 /** The two big choices: everything arrived, or the shorts are written on the paper. */
 const chooseAll=()=>{change({statuses:['RECEIVED'],issues:[]});setDetails(false);setTodo([]);};
 const togglePaper=()=>{
  const on=draft!.issues.some(isPaperIssue);
  if(on){const issues=draft!.issues.filter(i=>!isPaperIssue(i));change({issues,statuses:draft!.statuses.filter(st=>st!=='OTHER'||issues.some(i=>i.kind==='OTHER'))});return;}
  change({statuses:[...draft!.statuses.filter(st=>st!=='RECEIVED'&&st!=='OTHER'),'OTHER'],issues:[...draft!.issues.filter(i=>draft!.statuses.includes('OTHER')?true:i.kind!=='OTHER'),{id:'paper-'+crypto.randomUUID(),kind:'OTHER',notes:PAPER_NOTE,documentIds:[]}]});setTodo([]);
 };
 const addIssue=(status:ReceiptIssue['kind'])=>{
  const id=crypto.randomUUID();change({issues:[...draft!.issues,{id,kind:status,notes:'',documentIds:[]}]});setOpenItems(old=>new Set([...old,id]));
 };
 const save=async(submit:boolean):Promise<boolean>=>{
  if(uploadPending)return false;
  // Checked by is typed every time (owner, 10 Dec 2026), like Ordered by. The server refuses a submit without it.
  const name=checkedBy.trim();
  // Everything still missing is listed at once (10 Dec 2026), not one message per press.
  if(submit){
   const missing:{text:string;focus:string}[]=[];
   if(!draft!.documentIds.length&&!scan.pending)missing.push({text:'take a photo of the invoice or delivery note',focus:''});
   if(!draft!.statuses.length)missing.push({text:'choose "Everything arrived" or "Shorts or problems"',focus:''});
   const empty=draft!.statuses.filter(st=>st!=='RECEIVED'&&!draft!.issues.some(i=>i.kind===st));
   if(empty.length)missing.push({text:tr('add an item for {list}',{list:empty.map(st=>tr(staffStatuses[st]).toLowerCase()).join(', ')}),focus:''});
   const unfinished=draft!.issues.filter(i=>i.kind!=='OTHER'&&!i.lineId);
   if(unfinished.length)missing.push({text:'select the ordered item for each problem',focus:''});
   if(!name)missing.push({text:'type your name in "Checked by"',focus:'ic-checked-by'});
   if(missing.length){
    setTodo(missing.map(m=>m.text));
    if(!name)setNameError(tr('Type your name in "Checked by" so everyone can see who checked this delivery.'));
    const first=missing.find(m=>m.focus);if(first&&missing[0].focus)document.getElementById(missing[0].focus)?.focus();
    return false;
   }
  }
  setTodo([]);setNameError('');
  // Wait for the scan to finish saving (it uploads in the background while staff fill in the report).
  if(scan.pending||scan.busy){setFinishing(true);const ok=await scanRef.current!.finish().finally(()=>setFinishing(false));if(!ok){setTodo(['finish saving the scanned pages (see the message under step 1)']);return false;}}
  // Temperatures typed in step 3 are saved by this same button (owner, 12 Dec 2026), before the report is sent.
  if(submit&&checksRef.current?.hasEntries()&&!await checksRef.current.save()){setTodo(['fix the delivery check (see the message in step 3)']);return false;}
  // The scan already warns about blurry or cut-off pages, so staff no longer tick "I can read every page" (owner, 12 Dec 2026).
  const latest={...draft!,documentIds:[...new Set([...draft!.documentIds,...newDocs.current])]};
  // A scan removed with Remove/Replace is never read.
  const ready=scanRef.current?.readyForReading(),readDoc=ready&&latest.documentIds.includes(ready)&&(!record?.correction||correctCopy)?ready:null,correcting=!!record?.correction;
  const result=await command(submit?'submit-receipt':'save-receipt',{...(submit&&correcting?{correctCopy}:{}),receipt:submit?{...latest,readable:true,checkedByName:name}:latest});
  if(result){newDocs.current=[];setDraft(structuredClone(result.record.receipt));setDirty(false);setSaved(submit?correcting?tr('Correction sent. Accounts sees what you changed.'):tr('Sent. Accounts will check it. Keep the paper invoice as usual for now.'):tr('Kept. Finish it later from the list.'));if(submit){rememberCheckedByName(name);setRecentNames(recentCheckedByNames());void readInBackground(result.record,readDoc);}return true;}
  return false;
 };
 const locked=!!record?.receipt.submittedAt,correction=record?.correction;
 const access=record&&locked?correctionAccess(record,currentUser,new Date().toISOString()):null;
 const addedCopy=!!correction&&(scan.pending||activeDocuments(record!).some(d=>(d.kind==='INVOICE'||d.kind==='DELIVERY')&&!correction.documentIds.includes(d.id)));
 const when=(iso:string)=>new Date(iso).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'});
 return <Modal title={tr('Upload document & report delivery')} wide className="ic-compact-dialog ic-staff-report" onClose={()=>void close()}>
  <div className="ic-intro"><div><h3>{order.branchNameSnapshot}</h3><p>{order.supplierNameSnapshot} · #{shortId(order.id)} · {tr('Delivery {date}',{date:withDeliverySlot(day(order.deliveryDate),order.deliverySlot)})}</p></div>{locked&&<Tag>{tr('Submitted for checking')}</Tag>}</div>
  {queueNote&&<p role="status" className="h-notice ic-queue-note">{queueNote}</p>}
  {error&&<p role="alert" className="h-notice error">{error}</p>}
  {saved&&<p role="status" className="h-notice">{saved}</p>}
  {record?.returnedToBranch&&<div role="alert" className="h-notice error ic-sent-back"><strong>{tr('Accounts sent this report back to you')}</strong><p>{record.returnedToBranch.note}</p><small>{record.returnedToBranch.byName||'Accounts'}, {new Date(record.returnedToBranch.at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'})}. Fix it below (Replace or Remove a wrong photo, add the right one), then submit again.</small></div>}
  {!record||!draft?<p role="status">{error?tr('Your report has not been changed.'):tr('Loading delivery report…')}</p>:<>
   {(locked||activeDocuments(record).some(d=>d.kind==='INVOICE'||d.kind==='DELIVERY'))&&<StaffReportSummary record={record}/>}
   {access&&<div className="ic-correct-report">{access.allowed?<><Button variant="secondary" busy={busy} onClick={()=>void startCorrection()}>{tr('Correct this report')}</Button><small>{access.until?tr('Wrong photo or quantity? You can correct it until {date}.',{date:when(access.until)}):tr('Wrong photo or quantity? You can correct it until the invoice is approved.')}</small></>:<small>{tr(access.reason!,{n:STAFF_CORRECTION_DAYS})}</small>}</div>}
   {correction&&<div role="status" className="h-notice ic-sent-back"><strong>{tr('You are correcting a report that was already sent')}</strong><p>{tr('Change what is wrong below, type your name, then press Send correction. Until then Accounts waits for you.')}</p><div className="ic-row"><Button variant="secondary" disabled={busy||uploadBusy||scanBusy} onClick={()=>{if(startedAt.current===record.version&&!dirty&&!prepDirty||window.confirm(tr('Stop correcting and keep the report as it was first sent?')))void stopCorrection();}}>{tr('Keep it as it was')}</Button></div></div>}
   <details className="ic-original-report" open={!locked||showOriginal}><summary hidden={!locked}>{tr('View saved delivery report')}</summary>{locked&&<CaseDocuments record={record} ids={activeDocuments(record).filter(d=>['INVOICE','DELIVERY','EVIDENCE','ORIGINAL'].includes(d.kind)).map(d=>d.id)}/>}{locked&&<RemovedDocuments record={record}/>}<fieldset disabled={busy||locked} className="ic-fieldset">
    <section className="ic-section">
     <h3>{tr('1. Photo of the invoice')}</h3>
     {!locked&&<div className="ic-upload-grid">
      {/* Nearly every photo is an invoice, so there is no type list; the invoice price check still needs to know if it is not one (owner, 26 Dec 2026). */}
      <label className="ic-delivery-note-tick"><input type="checkbox" checked={kind==='DELIVERY'} disabled={uploadPending||scanBusy} onChange={e=>setKind(e.target.checked?'DELIVERY':'INVOICE')}/><span>{tr('This is a delivery note, not an invoice')}</span></label>
      <StaffScanCapture ref={scanRef} record={record} kind={kind} initialPhoto={startedAt.current===null?initialPhoto:undefined} label={tr('Photograph or upload document')} disabled={busy} onRecord={setRecord} onState={onScanState} onPages={setPhotoPages}
       onDocument={id=>{newDocs.current=[...newDocs.current,id];setDraft(d=>d&&{...d,documentIds:[...new Set([...d.documentIds,id])]});setDirty(true);setSaved('');}}/>
     </div>}
     {correction&&(addedCopy?<label className="ic-delivery-note-tick ic-correct-copy"><input type="checkbox" checked={correctCopy} onChange={e=>setCorrectCopy(e.target.checked)}/><span><strong>{tr('This is the correct copy')}</strong> {tr('Accounts checks this one. The earlier copy is kept. Untick if it is only an extra page.')}</span></label>:<p className="ic-step-note">{tr('Wrong invoice? Add the correct one above. The earlier copy is kept, unless you press Remove.')}</p>)}
     {!locked&&<DocumentManager record={record} kinds={['INVOICE','DELIVERY']} command={command} busy={busy} onRemoved={(id,replace)=>{
      const removed=record.documents.find(d=>d.id===id);
      newDocs.current=newDocs.current.filter(v=>v!==id);scanRef.current?.forget(id);setPhotoPages([]);
      change({documentIds:draft.documentIds.filter(v=>v!==id),readable:false});
      if(replace){if(removed&&(removed.kind==='INVOICE'||removed.kind==='DELIVERY'))setKind(removed.kind);setSaved(tr('Removed. Now take a photo or upload the right document above.'));window.setTimeout(()=>document.querySelector('.ic-upload-grid')?.scrollIntoView({behavior:'smooth',block:'center'}),40);}
      else setSaved(tr('Removed. It is kept under “Removed documents” for the record.'));
     }}/>}
     {!locked&&<RemovedDocuments record={record}/>}
     {!locked&&<p className="ic-step-note">{draft.documentIds.length>0||scan.pending?tr('Every page in, including the totals? If a page is blurry or cut off, press Replace and take it again.'):tr('Write any shorts on the paper invoice as usual, then take a photo of every page.')}</p>}
    </section>
    <section className="ic-section">
     <h3>{tr('2. What arrived?')}</h3>
     {!locked&&<div className="ic-quick-choice" role="group" aria-label={tr('What arrived?')}>
      <button type="button" className={draft.statuses.length===1&&draft.statuses[0]==='RECEIVED'?'selected':''} aria-pressed={draft.statuses.length===1&&draft.statuses[0]==='RECEIVED'} onClick={chooseAll}><strong>{tr('Everything arrived')}</strong><small>{tr('Nothing short or wrong')}</small></button>
      <button type="button" className={draft.issues.some(isPaperIssue)?'selected':''} aria-pressed={draft.issues.some(isPaperIssue)} onClick={togglePaper}><strong>{tr('Shorts or problems')}</strong><small>{tr('Written on the paper invoice. Accounts reads them from the photo.')}</small></button>
     </div>}
     {!locked&&<Button variant="quiet" className="ic-details-toggle" aria-expanded={details} onClick={()=>setDetails(v=>!v)}>{details?tr('Hide item details'):tr('Add item details (optional)')}</Button>}
     {(details||locked)&&<>
     <div className="ic-status-options">{Object.entries(staffStatuses).map(([key,label])=><label key={key} className={draft.statuses.includes(key as ReceiptStatus)?'selected':''}><input type="checkbox" checked={draft.statuses.includes(key as ReceiptStatus)} onChange={e=>toggle(key as ReceiptStatus,e.target.checked)}/>{tr(label)}</label>)}</div>
     <p className="ic-step-note">{tr('Optional: choose the problem and the item, so Accounts does not need to read it from the paper.')}</p>
     {(Object.keys(staffStatuses) as ReceiptStatus[]).filter((s):s is ReceiptIssue['kind']=>s!=='RECEIVED'&&draft.statuses.includes(s)).map(status=><section key={status} className="ic-issue-group">
      <div className="ic-row"><h4>{staffStatuses[status]}{status==='OTHER'?'':' items'}</h4><Button variant="secondary" onClick={()=>addIssue(status)}>{tr(status==='OTHER'?'Add description':'Add item')}</Button></div>
      {status==='OUT_OF_STOCK'&&<p className="ic-step-note">{tr('Select the item only: none arrived and the supplier confirmed no stock. Use Missing if some arrived.')}</p>}
      {draft.issues.filter(i=>i.kind===status).map((i,index)=>{
       const line=record.lines.find(l=>l.id===i.lineId);
       return <details className="ic-issue ic-report-item" key={i.id} open={openItems.has(i.id)} onToggle={e=>{const open=e.currentTarget.open;setOpenItems(old=>{if(old.has(i.id)===open)return old;const next=new Set(old);if(open)next.add(i.id);else next.delete(i.id);return next;});}}>
        <summary><span>{line?.name||(status==='OTHER'?tr('Other issue'):tr('Select item {n}',{n:index+1}))}</span><span className="ic-item-summary">{i.quantity!=null?i.quantity+' '+(line?.unit||'')+' '+staffStatuses[status].toLowerCase():status==='OTHER'?i.notes:'Enter quantity'}</span></summary>
        <div className="ic-item-fields">
         {status!=='OTHER'&&<div className="ic-item-grid">
          <Field label={tr('Ordered item')}><select value={i.lineId||''} onChange={e=>issue(i.id,{lineId:e.target.value,documentIds:[],quantity:status==='OUT_OF_STOCK'?record.lines.find(l=>l.id===e.target.value)?.ordered:undefined})}><option value="">{tr('Select an item')}</option>{record.lines.map(l=><option key={l.id} value={l.id}>{l.name} · {l.ordered} {l.unit} ordered</option>)}</select></Field>
          {status==='OUT_OF_STOCK'?<div className="ic-stock-summary">{line?<><strong>{locked?i.quantity:line.ordered} {line.unit} not supplied</strong><small>{locked?tr('Saved original report'):'0 received · quantity recorded automatically'}</small>{!locked&&i.quantity!==line.ordered&&<small role="alert">{tr('This earlier draft has a partial quantity. Use Missing, or select the item again for full out of stock.')}</small>}</>:<small>{tr('Select an item to record its full quantity.')}</small>}</div>:<Field label={tr(quantityLabels[status])+(line?' ('+line.unit+')':'')}><input type="number" inputMode="decimal" min="0" max={line?.ordered} step="1" value={i.quantity??''} onChange={e=>issue(i.id,{quantity:e.target.value===''?undefined:Number(e.target.value)})}/></Field>}
         </div>}
         {status==='MISSING'&&line&&<small>{tr('Enter how many are missing, not how many arrived.')} {tr('{qty} {unit} ordered.',{qty:line.ordered,unit:line.unit})}</small>}
         <div className={status==='DAMAGED'||status==='INCORRECT'?'ic-item-grid':'ic-note-row'}>
          <Field label={tr('Note / reason')}><textarea rows={2} value={i.notes} maxLength={2000} placeholder={noteHints[status]} onChange={e=>issue(i.id,{notes:e.target.value})}/></Field>
          {['DAMAGED','INCORRECT'].includes(status)&&<Field label={tr('What happened to these items?')}><select value={i.outcome||''} onChange={e=>issue(i.id,{outcome:e.target.value as ReceiptIssue['outcome']})}><option value="">{tr('Choose an outcome')}</option>{Object.entries(returnLabels).map(([key,label])=><option key={key} value={key}>{tr(label)}</option>)}</select></Field>}
         </div>
         {status==='INCORRECT'&&<Field label={tr('What actually arrived?')}><input value={i.actualItem||''} onChange={e=>issue(i.id,{actualItem:e.target.value})}/></Field>}
         {i.lineId&&status==='DAMAGED'&&!locked&&<DocumentUpload onPendingChange={onUploadPending} record={record} run={run} kind="EVIDENCE" lineId={i.lineId} label={tr('Damage photo (optional)')} compact onUploaded={id=>issue(i.id,{documentIds:[...new Set([...i.documentIds,id])]})}/>}
         {!!i.documentIds.length&&<CaseDocuments record={record} ids={i.documentIds}/>}
         {!locked&&<div className="ic-item-actions"><Button variant="quiet" onClick={()=>change({issues:draft.issues.filter(v=>v.id!==i.id)})}>{tr('Remove item')}</Button><Button variant="secondary" onClick={()=>setOpenItems(old=>{const next=new Set(old);next.delete(i.id);return next;})}>{tr('Collapse item')}</Button></div>}
        </div>
       </details>;
      })}
     </section>)}
     </>}
    </section>
   </fieldset></details>
   <DeliveryTemperatures orderId={order.id} handle={locked?undefined:checksRef} photoPages={locked?undefined:photoPages}/>
   {draft.notes&&<details className="ic-saved-note"><summary>{tr('Previously saved delivery note')}</summary><p>{draft.notes}</p></details>}
   {locked&&<><p className="ic-step-note">{tr('Original report preserved. Accounts approval is separate.')}</p><LaterDeliveries record={record} disabled={busy||dirty} onChanged={async()=>{await run({action:'invoice-case-get'});}}/></>}
   {scanStatus&&<p role="status" className="ic-staff-scan-status">{scanStatus}</p>}
   {!locked&&<section className="ic-section ic-checked-by"><h3>{tr('4. Your name')}</h3>{recentNames.length>0&&<div className="ic-recent-names" role="group" aria-label={tr('Tap your name')}><span>{tr('Tap your name:')}</span>{recentNames.map(n=><button type="button" key={n} className={checkedBy.trim()===n?'selected':''} aria-pressed={checkedBy.trim()===n} onClick={()=>{setCheckedBy(n);setNameError('');setTodo(t=>t.filter(x=>!x.includes('Checked by')));}}>{n}</button>)}</div>}<Field required label={recentNames.length?tr('Or type your name'):tr('Checked by (your name)')} hint={tr('Needed to send. Shown inside HTOS only, never to the supplier.')}><input id="ic-checked-by" value={checkedBy} required maxLength={80} autoComplete="name" placeholder={tr('Type your name')} aria-invalid={!!nameError} onChange={e=>{setCheckedBy(e.target.value);setNameError('');}}/></Field>{nameError&&<p role="alert" className="h-notice error">{nameError}</p>}</section>}
   <StillToDo items={todo} required tried/>
   {uploadPending&&<p role="status" className="ic-step-note">{tr('Finish uploading or cancel the selected file before saving the report.')}</p>}<div className="h-dialog-foot"><Button variant="secondary" busy={closing} onClick={()=>void close()}>{tr(locked?'Close':'Close (kept for later)')}</Button>{!locked&&<><Button busy={busy||finishing} disabled={uploadPending} onClick={()=>void save(true)}>{finishing?tr('Finishing upload…'):correction?tr('Send correction'):'Send'}</Button></>}</div>
  </>}
 </Modal>;
}
