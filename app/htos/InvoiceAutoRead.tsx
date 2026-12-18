import React,{useEffect,useRef,useState} from 'react';
import type {InvoiceCase} from '../../shared/invoice-case';
import {invoiceExtractionDraft,matchInvoiceExtraction} from '../../shared/invoice-extraction';
import {readInvoiceToEnd} from '../../shared/invoice-auto-read';
import {aiFailureText} from '../../shared/invoice-ai-failure';

type AutoReadView='CHECKING'|'READING'|'BACKGROUND'|'BACKGROUND_SLOW'|'DONE'|'NEEDS_SCAN'|'OFF'|'STOPPED'|'PAUSED'|'NONE';

/** The original invoice (or delivery note) the AI should read for this case. */
export function autoReadDocumentId(record:InvoiceCase){
 const originals=record.documents.filter(d=>!d.removed&&(d.kind==='INVOICE'||d.kind==='DELIVERY'));
 return (record.invoiceDocumentId&&originals.some(d=>d.id===record.invoiceDocumentId)?record.invoiceDocumentId:'')
  ||invoiceExtractionDraft(record)?.documentId
  ||originals.find(d=>record.receipt.documentIds.includes(d.id)&&d.kind==='INVOICE')?.id
  ||originals.find(d=>record.receipt.documentIds.includes(d.id))?.id
  ||originals[0]?.id||'';
}

/** True when AI figures exist and Accounts has not entered any invoice figures yet. */
export function shouldAutoFillFromDraft(record:InvoiceCase){
 const saved=invoiceExtractionDraft(record);
 if(!saved||record.status==='APPROVED'||record.claim||record.laterReceipts?.some(r=>r.status==='APPROVED'))return false;
 if(record.invoiceNetPence!=null||record.invoiceGrossPence!=null||record.lines.some(l=>l.invoicePrice!=null||l.invoiceQuantity!=null))return false;
 try{return matchInvoiceExtraction(record,saved.documentId,saved.extracted).rows.some(r=>r.mayUseFigures);}catch{return false;}
}

/** Plain words for why the AI stopped (18 Dec 2026), so Accounts know what to do next. */
export const readingStopText:Record<string,string>={
 BUDGET:'This month\'s AI reading allowance is used up. The owner can raise it in Settings > Accounts.',
 AI:'The AI service did not answer properly for one part of the invoice.',
 DOCUMENT:'The invoice file could not be opened for reading.',
 SCAN:'The cleaned-up scan is missing or changed.',
 CUT_OFF:'The reading took too long and was cut off.',
 OTHER:'Something went wrong while reading.',
};
/** How often and how long the page checks a reading that runs in the background. */
export const backgroundPoll={everyMs:8000,maxChecks:45};

/**
 * Starts or continues the AI reading as soon as Accounts opens the invoice, then fills
 * blank invoice figures from it once. No button presses; everything stays a draft for Accounts.
 * 18 Dec 2026: when the server is already reading in the background the page waits for it instead of
 * showing "stopped"; a saved result is recovered without a new AI call; a stopped reading says why and
 * can be started again by hand (Try again).
 */
export function InvoiceAutoRead({record,locked,blocked,request,onRecord,fillFromDraft,onReadingChange,onOpenScan,onTypeByHand,pollMs=backgroundPoll.everyMs}:{
 record:InvoiceCase;
 locked:boolean;
 blocked:boolean;
 request:(body:any)=>Promise<any>;
 onRecord:(next:InvoiceCase)=>void;
 fillFromDraft:()=>Promise<unknown>;
 onReadingChange:(reading:boolean)=>void;
 onOpenScan:()=>void;
 onTypeByHand?:()=>void;
 pollMs?:number;
}){
 const [view,setView]=useState<AutoReadView>('CHECKING'),[progress,setProgress]=useState(''),[reason,setReason]=useState(''),[canRetry,setCanRetry]=useState(false),[failure,setFailure]=useState<ReturnType<typeof aiFailureText>>(null),[retrying,setRetrying]=useState(false),[retryError,setRetryError]=useState('');
 const started=useRef(''),filled=useRef(''),alive=useRef(true),version=useRef(record.version),hereRuns=useRef(0);
 version.current=record.version;
 const documentId=autoReadDocumentId(record),hasDraft=!!invoiceExtractionDraft(record);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;onReadingChange(false);};},[onReadingChange]);

 const stop=(status:any)=>{setReason(status?.reason||'');setFailure(aiFailureText(status?.detail));setCanRetry(!!status?.canRetry);setView('STOPPED');};
 /** Read on this screen until done. A refusal usually means the server is reading it right now. */
 const readHere=async(isActive:()=>boolean)=>{
  hereRuns.current++;setView('READING');onReadingChange(true);
  try{
   const outcome=await readInvoiceToEnd(request,{caseId:record.id,documentId,expectedVersion:version.current},(completed,total)=>{if(alive.current)setProgress(`${completed} of ${total} parts done`);});
   if(!isActive()||!alive.current)return;
   if(outcome.state==='COMPLETE'&&outcome.record){setView('DONE');onRecord(outcome.record);return;}
   if(outcome.state==='COMPLETE'){await finishFromServer(isActive);return;}
   if(outcome.state==='PAUSED'){setView('PAUSED');return;}
   await follow(isActive);
  }catch{
   if(isActive()&&alive.current)await follow(isActive);
  }finally{
   if(alive.current)onReadingChange(false);
  }
 };
 const finishFromServer=async(isActive:()=>boolean)=>{
  const got=await request({action:'invoice-case-get',caseId:record.id}).catch(()=>null);
  if(!isActive()||!alive.current)return;
  if(got?.record&&invoiceExtractionDraft(got.record)){setView('DONE');onRecord(got.record);}else setView('NONE');
 };
 /** Look at the saved state and act on it: wait, recover, continue or say why it stopped. */
 const follow=async(isActive:()=>boolean)=>{
  for(let check=0;check<backgroundPoll.maxChecks;check++){
   const status=await request({action:'invoice-case-reading-status',caseId:record.id,documentId}).catch(()=>null);
   if(!isActive()||!alive.current)return;
   if(!status){stop(null);return;}
   if(!status.enabled){setView('OFF');return;}
   if(status.state==='COMPLETE'){await finishFromServer(isActive);return;}
   if(status.canRecover){
    // The AI finished but the invoice changed meanwhile: use the saved result, no new AI call.
    const got=await request({action:'invoice-case-reading-recover',caseId:record.id,documentId,expectedVersion:version.current}).catch(()=>null);
    if(!isActive()||!alive.current)return;
    if(got?.record){setView('DONE');onRecord(got.record);}else stop(status);
    return;
   }
   if(status.state==='FAILED_OR_UNCERTAIN'||status.state==='STALLED'){stop(status);return;}
   if(status.state==='RUNNING'){
    setView('BACKGROUND');
    if(status.total)setProgress(`${status.completed||0} of ${status.total} parts done`);
    await new Promise(r=>setTimeout(r,pollMs));
    if(!isActive()||!alive.current)return;
    continue;
   }
   // Read on this screen at most twice per visit, so a refusal can never loop.
   if(status.canRead&&hereRuns.current<2){await readHere(isActive);return;}
   if(status.state==='PAUSED'){setView('PAUSED');return;}
   setView(status.canPrepare?'NEEDS_SCAN':'NONE');return;
  }
  if(isActive()&&alive.current)setView('BACKGROUND_SLOW');
 };

 useEffect(()=>{
  const key=record.id+'|'+documentId;
  if(!documentId){setView('NONE');return;}
  if(started.current===key)return;
  started.current=key;
  if(hasDraft){setView('DONE');return;}
  if(locked||!record.receipt.submittedAt){setView('NONE');return;}
  let active=true;
  void follow(()=>active);
  return()=>{active=false;};
  // Start once per case and document; later record updates must not start another paid read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[record.id,documentId]);

 useEffect(()=>{
  if(blocked||locked||filled.current===record.id||!shouldAutoFillFromDraft(record))return;
  filled.current=record.id;
  void fillFromDraft();
 },[record,blocked,locked,fillFromDraft]);

 const retry=async()=>{
  setRetrying(true);setRetryError('');
  try{
   await request({action:'invoice-case-reading-retry',caseId:record.id,documentId});
   hereRuns.current=0;
   await readHere(()=>true);
  }catch(e){setRetryError(e instanceof Error?e.message:'The AI could not be started again.');}
  finally{if(alive.current)setRetrying(false);}
 };
 const byHand=onTypeByHand&&<> <button type="button" className="ic-simple-inline-action" onClick={onTypeByHand}>Type the figures from the scan →</button></>;

 const text:Record<AutoReadView,React.ReactNode>={
  CHECKING:'Checking the invoice scan…',
  READING:<>AI is reading the invoice and comparing it with the order{progress?` (${progress})`:''}. Keep this page open.</>,
  BACKGROUND:<>AI is reading the invoice in the background{progress?` (${progress})`:''}. This page fills in by itself when it finishes.</>,
  BACKGROUND_SLOW:<>AI is still reading the invoice in the background. Open this invoice again in a few minutes.{byHand}</>,
  DONE:'AI has read the invoice and compared it with the order. Please check the result below.',
  NEEDS_SCAN:<>The photo has not been cropped yet, so the AI cannot read it. <button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>Crop the photo and start the AI →</button></>,
  OFF:<>AI reading is switched off. Type the invoice figures from the scan.{byHand}</>,
  STOPPED:<>
   <strong>AI reading stopped before it finished.</strong> {failure?failure.text:readingStopText[reason]||readingStopText.OTHER} No figures were changed.{' '}
   {canRetry
    ?<button type="button" className="ic-auto-read-retry" disabled={retrying||blocked} title={blocked?'Save or discard your changes first.':undefined} onClick={()=>void retry()}>{retrying?'Starting…':'Try again'}</button>
    :<button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>Open scan review →</button>}
   {byHand}
   {blocked&&canRetry&&<small> Save or discard your changes first, then press Try again.</small>}
   {retryError&&<small role="alert" className="ic-auto-read-error"> {retryError}</small>}
   {failure&&<small className="ic-auto-read-code"> (AI service answer: {failure.code})</small>}
  </>,
  PAUSED:<>AI reading paused part-way. <button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>Continue in scan review →</button></>,
  NONE:hasDraft?'AI has read the invoice.':!documentId?'No invoice has been uploaded yet.':locked?'This invoice is past the checking stage, so the AI does not read it again.':!record.receipt.submittedAt?'Waiting for staff to submit the delivery report.':<>AI reading is not available for this document. Compare it with the scan by hand.{byHand}</>,
 };
 return <p className={`ic-auto-read is-${view.toLowerCase()}`} role="status" aria-live="polite">{text[view]}</p>;
}
