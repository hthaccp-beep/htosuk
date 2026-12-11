import React,{useEffect,useRef,useState} from 'react';
import type {InvoiceCase} from '../../shared/invoice-case';
import {invoiceExtractionDraft,matchInvoiceExtraction} from '../../shared/invoice-extraction';
import {readInvoiceToEnd} from '../../shared/invoice-auto-read';

type AutoReadView='CHECKING'|'READING'|'DONE'|'NEEDS_SCAN'|'OFF'|'STOPPED'|'PAUSED'|'NONE';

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

/**
 * Starts or continues the AI reading as soon as Accounts opens the invoice, then fills
 * blank invoice figures from it once. No button presses; everything stays a draft for Accounts.
 */
export function InvoiceAutoRead({record,locked,blocked,request,onRecord,fillFromDraft,onReadingChange,onOpenScan}:{
 record:InvoiceCase;
 locked:boolean;
 blocked:boolean;
 request:(body:any)=>Promise<any>;
 onRecord:(next:InvoiceCase)=>void;
 fillFromDraft:()=>Promise<unknown>;
 onReadingChange:(reading:boolean)=>void;
 onOpenScan:()=>void;
}){
 const [view,setView]=useState<AutoReadView>('CHECKING'),[progress,setProgress]=useState('');
 const started=useRef(''),filled=useRef(''),alive=useRef(true);
 const documentId=autoReadDocumentId(record),hasDraft=!!invoiceExtractionDraft(record);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;onReadingChange(false);};},[onReadingChange]);

 useEffect(()=>{
  const key=record.id+'|'+documentId;
  if(!documentId){setView('NONE');return;}
  if(started.current===key)return;
  started.current=key;
  if(hasDraft){setView('DONE');return;}
  if(locked||!record.receipt.submittedAt){setView('NONE');return;}
  let active=true;
  (async()=>{
   try{
    const status=await request({action:'invoice-case-reading-status',caseId:record.id,documentId});
    if(!active||!alive.current)return;
    if(!status?.enabled){setView('OFF');return;}
    if(status.state==='FAILED_OR_UNCERTAIN'||status.canRecover){setView('STOPPED');return;}
    if(!status.canRead){setView(status.canPrepare?'NEEDS_SCAN':status.state==='RUNNING'?'READING':'NONE');return;}
    setView('READING');onReadingChange(true);
    if(status.total)setProgress(`${status.completed||0} of ${status.total} parts done`);
    const outcome=await readInvoiceToEnd(request,{caseId:record.id,documentId,expectedVersion:record.version},(completed,total)=>{if(alive.current)setProgress(`${completed} of ${total} parts done`);});
    if(!alive.current)return;
    if(outcome.state==='COMPLETE'&&outcome.record){setView('DONE');onRecord(outcome.record);}
    else setView(outcome.state==='PAUSED'?'PAUSED':'STOPPED');
   }catch{
    if(active&&alive.current)setView('STOPPED');
   }finally{
    if(alive.current)onReadingChange(false);
   }
  })();
  return()=>{active=false;};
  // Start once per case and document; later record updates must not start another paid read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[record.id,documentId]);

 useEffect(()=>{
  if(blocked||locked||filled.current===record.id||!shouldAutoFillFromDraft(record))return;
  filled.current=record.id;
  void fillFromDraft();
 },[record,blocked,locked,fillFromDraft]);

 const text:Record<AutoReadView,React.ReactNode>={
  CHECKING:'Checking the invoice scan…',
  READING:<>AI is reading the invoice and comparing it with the order{progress?` (${progress})`:''}. Keep this page open.</>,
  DONE:'AI has read the invoice and compared it with the order. Please check the result below.',
  NEEDS_SCAN:<>The photo has not been cropped yet, so the AI cannot read it. <button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>Crop the photo and start the AI →</button></>,
  OFF:'AI reading is switched off. Enter the invoice figures by hand under Show full details.',
  STOPPED:<>AI reading stopped before it finished. No figures were changed. <button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>Open scan review →</button></>,
  PAUSED:<>AI reading paused part-way. <button type="button" className="ic-simple-inline-action" onClick={onOpenScan}>Continue in scan review →</button></>,
  NONE:hasDraft?'AI has read the invoice.':!documentId?'No invoice has been uploaded yet.':locked?'This invoice is past the checking stage, so the AI does not read it again.':!record.receipt.submittedAt?'Waiting for staff to submit the delivery report.':'AI reading is not available for this document. Compare it with the scan by hand.',
 };
 return <p className={`ic-auto-read is-${view.toLowerCase()}`} role="status" aria-live="polite">{text[view]}</p>;
}
