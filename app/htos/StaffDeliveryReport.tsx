import {StaffReportSummary} from './StaffUploadSummary';
import {useInvoiceUploadPending} from './InvoiceUploadPreview';
import {LaterDeliveries} from './LaterDeliveries';
import {DeliveryTemperatures} from './DeliveryTemperatures';
import React,{useEffect,useState} from 'react';
import {InvoicePhotoPreparation} from './InvoicePhotoPreparation';
import {useCheckWorkflow} from './CheckWorkflow';
import {saveScanAndRead} from '../../shared/invoice-auto-read';
import type {PreparedInvoiceJob} from '../../server/invoice-section-jobs';
import type {OrderRecord} from '../../types';
import {returnLabels,type ReceiptReport,type ReceiptStatus,type ReceiptIssue} from '../../shared/invoice-case';
import {Button,Modal,Tag} from './ui';
import {InvoiceField as Field,useInvoiceCase,useInvoiceDraftGuard,DocumentUpload,CaseDocuments,DocumentManager,RemovedDocuments} from './InvoiceCaseCommon';
import {activeDocuments} from '../../shared/invoice-case';
import './invoice-cases.css';

const staffStatuses:Record<ReceiptStatus,string>={RECEIVED:'Received',OUT_OF_STOCK:'Out of stock',MISSING:'Missing',DAMAGED:'Damaged',INCORRECT:'Incorrect',OTHER:'Other'};
const quantityLabels:Record<ReceiptIssue['kind'],string>={MISSING:'Qty missing',DAMAGED:'Qty damaged',INCORRECT:'Qty incorrect',OUT_OF_STOCK:'Qty out of stock',OTHER:'Quantity'};
const noteHints:Record<ReceiptIssue['kind'],string>={MISSING:'e.g. Two bags were not delivered',DAMAGED:'e.g. Bottles broken in one case',INCORRECT:'e.g. Wrong size or product supplied',OUT_OF_STOCK:'e.g. Supplier confirmed no stock',OTHER:'e.g. A page is missing from the paperwork'};

export function StaffDeliveryReport({order,onClose,showOriginal=false}:{order:OrderRecord;onClose:()=>void;showOriginal?:boolean}){
 const {record,busy,error,run,command}=useInvoiceCase(order.id);
 const [todo,setTodo]=useState<string[]>([]);
 const [draft,setDraft]=useState<ReceiptReport|null>(null),[dirty,setDirty]=useState(false),[kind,setKind]=useState<'INVOICE'|'DELIVERY'>('INVOICE'),[saved,setSaved]=useState(''),[checkedBy,setCheckedBy]=useState(''),[nameError,setNameError]=useState(''),[openItems,setOpenItems]=useState<Set<string>>(()=>new Set());
 useEffect(()=>{if(record&&!draft){setDraft(structuredClone(record.receipt));setOpenItems(new Set(record.receipt.issues.slice(0,1).map(i=>i.id)));}},[record,draft]);
 const {uploadPending,uploadBusy,onUploadPending}=useInvoiceUploadPending();
 const request=useCheckWorkflow();
 // Photos uploaded in this visit, so staff can crop and enhance them before the AI reads them.
 const [photos,setPhotos]=useState<{documentId:string;kind:'INVOICE'|'DELIVERY';file:File}[]>([]),[scans,setScans]=useState<Record<string,PreparedInvoiceJob>>({}),[prepDirty,setPrepDirty]=useState(false),[scanBusy,setScanBusy]=useState(false),[scanStatus,setScanStatus]=useState('');
 useInvoiceDraftGuard(dirty||uploadPending||prepDirty,busy||uploadBusy||scanBusy);
 const change=(update:Partial<ReceiptReport>)=>{setDraft(d=>({...d!,...update}));setDirty(true);setSaved('');};
 const close=()=>{if(!busy&&!uploadBusy&&(!scanBusy||window.confirm('The AI is still reading the invoice. Close anyway? Accounts can finish it later.'))&&(!(dirty||uploadPending||prepDirty)||window.confirm('Discard unsaved delivery report changes?')))onClose();};
 /** After submitting, save the cropped scan and let the AI read it straight away. Staff never see invoice figures. */
 const readSavedScan=async(submitted:{id:string;version:number;receipt:ReceiptReport})=>{
  const chosen=photos.filter(p=>scans[p.documentId]&&submitted.receipt.documentIds.includes(p.documentId)).sort((a,b)=>a.kind===b.kind?0:a.kind==='INVOICE'?-1:1)[0];
  if(!chosen){setScanStatus(photos.length?'The photo was not cropped, so Accounts will start the AI reading.':'');return;}
  setScanBusy(true);
  try{
   const outcome=await saveScanAndRead(request,{caseId:submitted.id,documentId:chosen.documentId,expectedVersion:submitted.version},scans[chosen.documentId],setScanStatus);
   setScanStatus(outcome.state==='COMPLETE'?'Done. The AI has read the invoice and Accounts will see the result.':'The scan is saved. Accounts will finish the AI reading.');
  }catch(e){setScanStatus('The scan could not be read now. Your report is submitted and Accounts can read it later. ('+(e as Error).message+')');}
  finally{setScanBusy(false);}
 };
 const issue=(id:string,update:Partial<ReceiptIssue>)=>change({issues:draft!.issues.map(i=>i.id===id?{...i,...update}:i)});
 const toggle=(status:ReceiptStatus,checked:boolean)=>{
  const statuses=checked?status==='RECEIVED'?['RECEIVED'] as ReceiptStatus[]:[...draft!.statuses.filter(s=>s!=='RECEIVED'),status]:draft!.statuses.filter(s=>s!==status);
  change({statuses,issues:draft!.issues.filter(i=>statuses.includes(i.kind))});
 };
 const addIssue=(status:ReceiptIssue['kind'])=>{
  const id=crypto.randomUUID();change({issues:[...draft!.issues,{id,kind:status,notes:'',documentIds:[]}]});setOpenItems(old=>new Set([...old,id]));
 };
 const save=async(submit:boolean)=>{
  if(uploadPending)return;
  // Checked by is typed every time (owner, 10 Dec 2026), like Ordered by. The server refuses a submit without it.
  const name=checkedBy.trim();
  // Everything still missing is listed at once (10 Dec 2026), not one message per press.
  if(submit){
   const missing:{text:string;focus:string}[]=[];
   if(!draft!.documentIds.length)missing.push({text:'upload a photo or file of the invoice or delivery note',focus:''});
   else if(!draft!.readable)missing.push({text:'tick "I can read every page"',focus:'ic-readable'});
   if(!draft!.statuses.length)missing.push({text:'choose what arrived (Received, or the problems)',focus:''});
   const empty=draft!.statuses.filter(st=>st!=='RECEIVED'&&!draft!.issues.some(i=>i.kind===st));
   if(empty.length)missing.push({text:'add an item for '+empty.map(st=>staffStatuses[st].toLowerCase()).join(', '),focus:''});
   const unfinished=draft!.issues.filter(i=>i.kind!=='OTHER'&&!i.lineId);
   if(unfinished.length)missing.push({text:'select the ordered item for each problem',focus:''});
   if(!name)missing.push({text:'type your name in "Checked by"',focus:'ic-checked-by'});
   if(missing.length){
    setTodo(missing.map(m=>m.text));
    if(!name)setNameError('Type your name in "Checked by" so everyone can see who checked this delivery.');
    const first=missing.find(m=>m.focus);if(first&&missing[0].focus)document.getElementById(missing[0].focus)?.focus();
    return;
   }
  }
  setTodo([]);setNameError('');
  const result=await command(submit?'submit-receipt':'save-receipt',{receipt:submit?{...draft,checkedByName:name}:draft});
  if(result){setDraft(structuredClone(result.record.receipt));setDirty(false);setSaved(submit?'Submitted for Accounts checking. This does not approve the invoice.':'Draft saved.');if(submit)void readSavedScan(result.record);}
 };
 const locked=!!record?.receipt.submittedAt;
 return <Modal title="Upload document & report delivery" wide className="ic-compact-dialog ic-staff-report" onClose={close}>
  <div className="ic-intro"><div><h3>{order.branchNameSnapshot}</h3><p>{order.supplierNameSnapshot} · {order.id}</p></div><Tag>{locked?'Submitted for checking':'Staff delivery report'}</Tag></div>
  {error&&<p role="alert" className="h-notice error">{error}</p>}
  {saved&&<p role="status" className="h-notice">{saved}</p>}
  {record?.returnedToBranch&&<div role="alert" className="h-notice error ic-sent-back"><strong>Accounts sent this report back to you</strong><p>{record.returnedToBranch.note}</p><small>{record.returnedToBranch.byName||'Accounts'}, {new Date(record.returnedToBranch.at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'})}. Fix it below (Replace or Remove a wrong photo, add the right one), then submit again.</small></div>}
  {!record||!draft?<p role="status">{error?'Your report has not been changed.':'Loading delivery report…'}</p>:<>
   {(locked||activeDocuments(record).some(d=>d.kind==='INVOICE'||d.kind==='DELIVERY'))&&<StaffReportSummary record={record}/>}
   <details className="ic-original-report" open={!locked||showOriginal}><summary hidden={!locked}>View saved delivery report</summary>{locked&&<CaseDocuments record={record} ids={activeDocuments(record).filter(d=>['INVOICE','DELIVERY','EVIDENCE'].includes(d.kind)).map(d=>d.id)}/>}{locked&&<RemovedDocuments record={record}/>}<fieldset disabled={busy||locked} className="ic-fieldset">
    <section className="ic-section">
     <h3>1. Upload invoice or delivery note</h3>
     {!locked&&<div className="ic-upload-grid">
      <Field label="Document type"><select value={kind} disabled={uploadPending} onChange={e=>setKind(e.target.value as 'INVOICE'|'DELIVERY')}><option value="INVOICE">Invoice</option><option value="DELIVERY">Delivery note</option></select></Field>
      <DocumentUpload confirmReadable={false} onPendingChange={onUploadPending} record={record} run={run} kind={kind} label="Photograph or upload document" compact onUploaded={id=>change({documentIds:[...new Set([...draft.documentIds,id])],readable:false})} onUploadedFile={(file,id)=>{if(['image/jpeg','image/png'].includes(file.type))setPhotos(old=>[...old.filter(p=>p.documentId!==id),{documentId:id,kind,file}]);}}/>
     </div>}
     {!locked&&<DocumentManager record={record} kinds={['INVOICE','DELIVERY']} command={command} busy={busy} onRemoved={(id,replace)=>{
      const removed=record.documents.find(d=>d.id===id);
      change({documentIds:draft.documentIds.filter(v=>v!==id),readable:false});setPhotos(old=>old.filter(p=>p.documentId!==id));
      if(replace){if(removed&&(removed.kind==='INVOICE'||removed.kind==='DELIVERY'))setKind(removed.kind);setSaved('Removed. Now take a photo or upload the right document above.');window.setTimeout(()=>document.querySelector('.ic-upload-grid')?.scrollIntoView({behavior:'smooth',block:'center'}),40);}
      else setSaved('Removed. It is kept under “Removed documents” for the record.');
     }}/>}
     {!locked&&<RemovedDocuments record={record}/>}
     {!locked&&photos.filter(p=>draft.documentIds.includes(p.documentId)).map(p=><div key={p.documentId} className="ic-staff-scan">
      {/* No "Use this scan" button any more (10 Dec 2026): the cleaned-up scan is kept automatically and read after Submit. */}
      <InvoicePhotoPreparation autoStart sampleFile={()=>Promise.resolve(p.file)} disabled={busy} onDirty={setPrepDirty}
       onPrepared={photo=>setScans(old=>({...old,[p.documentId]:photo.plan}))}/>
     </div>)}
     {draft.documentIds.length>0?<label className="h-check ic-readable-tick"><input id="ic-readable" type="checkbox" checked={draft.readable} onChange={e=>{change({readable:e.target.checked});setTodo([]);}}/>I can read every page: names, quantities, prices and totals. (If a page is missing or blurry, upload a clearer photo first.)</label>:!locked&&<p className="ic-step-note">Add a photo or file of the invoice or delivery note first. Then tick that every page is readable.</p>}
    </section>
    <section className="ic-section">
     <h3>2. Tell Accounts what arrived</h3>
     <div className="ic-status-options">{Object.entries(staffStatuses).map(([key,label])=><label key={key} className={draft.statuses.includes(key as ReceiptStatus)?'selected':''}><input type="checkbox" checked={draft.statuses.includes(key as ReceiptStatus)} onChange={e=>toggle(key as ReceiptStatus,e.target.checked)}/>{label}</label>)}</div>
     <p className="ic-step-note">Choose Received if everything arrived, or select the issues.</p>
     {(Object.keys(staffStatuses) as ReceiptStatus[]).filter((s):s is ReceiptIssue['kind']=>s!=='RECEIVED'&&draft.statuses.includes(s)).map(status=><section key={status} className="ic-issue-group">
      <div className="ic-row"><h4>{staffStatuses[status]}{status==='OTHER'?'':' items'}</h4><Button variant="secondary" onClick={()=>addIssue(status)}>Add {status==='OTHER'?'description':'item'}</Button></div>
      {status==='OUT_OF_STOCK'&&<p className="ic-step-note">Select the item only: none arrived and the supplier confirmed no stock. Use Missing if some arrived.</p>}
      {draft.issues.filter(i=>i.kind===status).map((i,index)=>{
       const line=record.lines.find(l=>l.id===i.lineId);
       return <details className="ic-issue ic-report-item" key={i.id} open={openItems.has(i.id)} onToggle={e=>{const open=e.currentTarget.open;setOpenItems(old=>{if(old.has(i.id)===open)return old;const next=new Set(old);if(open)next.add(i.id);else next.delete(i.id);return next;});}}>
        <summary><span>{line?.name||(status==='OTHER'?'Other issue':'Select item '+(index+1))}</span><span className="ic-item-summary">{i.quantity!=null?i.quantity+' '+(line?.unit||'')+' '+staffStatuses[status].toLowerCase():status==='OTHER'?i.notes:'Enter quantity'}</span></summary>
        <div className="ic-item-fields">
         {status!=='OTHER'&&<div className="ic-item-grid">
          <Field label="Ordered item"><select value={i.lineId||''} onChange={e=>issue(i.id,{lineId:e.target.value,documentIds:[],quantity:status==='OUT_OF_STOCK'?record.lines.find(l=>l.id===e.target.value)?.ordered:undefined})}><option value="">Select an item</option>{record.lines.map(l=><option key={l.id} value={l.id}>{l.name} · {l.ordered} {l.unit} ordered</option>)}</select></Field>
          {status==='OUT_OF_STOCK'?<div className="ic-stock-summary">{line?<><strong>{locked?i.quantity:line.ordered} {line.unit} not supplied</strong><small>{locked?'Saved original report':'0 received · quantity recorded automatically'}</small>{!locked&&i.quantity!==line.ordered&&<small role="alert">This earlier draft has a partial quantity. Use Missing, or select the item again for full out of stock.</small>}</>:<small>Select an item to record its full quantity.</small>}</div>:<Field label={quantityLabels[status]+(line?' ('+line.unit+')':'')}><input type="number" inputMode="decimal" min="0" max={line?.ordered} step="1" value={i.quantity??''} onChange={e=>issue(i.id,{quantity:e.target.value===''?undefined:Number(e.target.value)})}/></Field>}
         </div>}
         {status==='MISSING'&&line&&<small>Enter how many are missing, not how many arrived. {line.ordered} {line.unit} ordered.</small>}
         <div className={status==='DAMAGED'||status==='INCORRECT'?'ic-item-grid':'ic-note-row'}>
          <Field label="Note / reason"><textarea rows={2} value={i.notes} maxLength={2000} placeholder={noteHints[status]} onChange={e=>issue(i.id,{notes:e.target.value})}/></Field>
          {['DAMAGED','INCORRECT'].includes(status)&&<Field label="What happened to these items?"><select value={i.outcome||''} onChange={e=>issue(i.id,{outcome:e.target.value as ReceiptIssue['outcome']})}><option value="">Choose an outcome</option>{Object.entries(returnLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field>}
         </div>
         {status==='INCORRECT'&&<Field label="What actually arrived?"><input value={i.actualItem||''} onChange={e=>issue(i.id,{actualItem:e.target.value})}/></Field>}
         {i.lineId&&status==='DAMAGED'&&!locked&&<DocumentUpload onPendingChange={onUploadPending} record={record} run={run} kind="EVIDENCE" lineId={i.lineId} label="Damage photo (optional)" compact onUploaded={id=>issue(i.id,{documentIds:[...new Set([...i.documentIds,id])]})}/>}
         {!!i.documentIds.length&&<CaseDocuments record={record} ids={i.documentIds}/>}
         {!locked&&<div className="ic-item-actions"><Button variant="quiet" onClick={()=>change({issues:draft.issues.filter(v=>v.id!==i.id)})}>Remove item</Button><Button variant="secondary" onClick={()=>setOpenItems(old=>{const next=new Set(old);next.delete(i.id);return next;})}>Collapse item</Button></div>}
        </div>
       </details>;
      })}
     </section>)}
    </section>
   </fieldset></details>
   <DeliveryTemperatures orderId={order.id}/>
   {draft.notes&&<details className="ic-saved-note"><summary>Previously saved delivery note</summary><p>{draft.notes}</p></details>}
   {locked&&<><p className="ic-step-note">Original report preserved. Accounts approval is separate.</p><LaterDeliveries record={record} disabled={busy||dirty} onChanged={async()=>{await run({action:'invoice-case-get'});}}/></>}
   {scanStatus&&<p role="status" className="ic-staff-scan-status">{scanBusy&&'⏳ '}{scanStatus}</p>}
   {!locked&&<section className="ic-section ic-checked-by"><h3>4. Your name and submit</h3><Field label="Checked by (your name)" hint="Required to submit. Type your own name each time, also after Save draft (the name is not kept in a draft). Shown inside HTOS only, never to the supplier."><input id="ic-checked-by" value={checkedBy} required maxLength={80} autoComplete="name" placeholder="Type your name" aria-invalid={!!nameError} onChange={e=>{setCheckedBy(e.target.value);setNameError('');}}/></Field>{nameError&&<p role="alert" className="h-notice error">{nameError}</p>}</section>}
   {todo.length>0&&<p role="alert" className="h-notice error ic-staff-todo">Still to do before you can submit: {todo.join(' · ')}.</p>}
   {uploadPending&&<p role="status" className="ic-step-note">Finish uploading or cancel the selected file before saving the report.</p>}<div className="h-dialog-foot"><Button variant="secondary" onClick={close}>Close</Button>{!locked&&<><Button variant="secondary" busy={busy} disabled={uploadPending} onClick={()=>void save(false)}>Save draft</Button><Button busy={busy} disabled={uploadPending} onClick={()=>void save(true)}>Submit for checking</Button></>}</div>
  </>}
 </Modal>;
}
