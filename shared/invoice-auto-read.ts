import {uploadInvoicePreparation} from './invoice-preparation.ts';
import {invoiceExtractionDraft} from './invoice-extraction.ts';
import {activeDocuments,type InvoiceCase} from './invoice-case.ts';
import type {PreparedInvoiceJob} from '../server/invoice-section-jobs.ts';

/** The original invoice (or delivery note) the AI should read for this case. */
export function autoReadDocumentId(record:InvoiceCase){
 const originals=activeDocuments(record).filter(d=>(d.kind==='INVOICE'||d.kind==='DELIVERY'));
 return (record.invoiceDocumentId&&originals.some(d=>d.id===record.invoiceDocumentId)?record.invoiceDocumentId:'')
  ||invoiceExtractionDraft(record)?.documentId
  ||originals.find(d=>record.receipt.documentIds.includes(d.id)&&d.kind==='INVOICE')?.id
  ||originals.find(d=>record.receipt.documentIds.includes(d.id))?.id
  ||originals[0]?.id||'';
}

export type AutoReadRequest=(body:any)=>Promise<any>;
export interface AutoReadIdentity {caseId:string;documentId:string;expectedVersion:number}
export interface AutoReadOutcome {state:'COMPLETE'|'PAUSED'|'STOPPED';record?:any;completed?:number;total?:number}

/**
 * Reads one prepared document to the end, one saved section per request.
 * The server refuses duplicate jobs and never retries a failed section, so this
 * loop only continues while the server reports PAUSED with progress.
 */
export async function readInvoiceToEnd(request:AutoReadRequest,identity:AutoReadIdentity,progress?:(completed:number,total:number)=>void,maxSteps=45):Promise<AutoReadOutcome>{
 let last:{completed?:number;total?:number}={};
 for(let step=0;step<maxSteps;step++){
  const result=await request({action:'invoice-case-read',caseId:identity.caseId,documentId:identity.documentId,documentIds:[identity.documentId],expectedVersion:identity.expectedVersion});
  if(!result)return {state:'STOPPED',...last};
  if(result.record)return {state:'COMPLETE',record:result.record};
  const reading=result.reading;
  if(reading?.state==='COMPLETE')return {state:'COMPLETE'};
  if(reading?.state!=='PAUSED')return {state:'STOPPED',...last};
  if(last.completed!=null&&reading.completed<=last.completed)return {state:'PAUSED',completed:reading.completed,total:reading.total};
  last={completed:reading.completed,total:reading.total};
  progress?.(reading.completed,reading.total);
 }
 return {state:'PAUSED',...last};
}

/** Staff path: save the cropped scan they confirmed, then let the AI read it straight away. */
export async function saveScanAndRead(request:AutoReadRequest,identity:AutoReadIdentity,plan:PreparedInvoiceJob,progress?:(message:string)=>void):Promise<AutoReadOutcome>{
 progress?.('Saving the cleaned-up scan…');
 await uploadInvoicePreparation(request,identity,plan,(saved,total)=>progress?.(`Saving the cleaned-up scan: ${saved} of ${total} parts`));
 progress?.('AI is reading the invoice…');
 return readInvoiceToEnd(request,identity,(completed,total)=>progress?.(`AI is reading the invoice: ${completed} of ${total} parts done`));
}
