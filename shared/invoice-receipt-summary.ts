import {invoiceProgress,invoiceStatusPresentation,type InvoiceProgress} from './invoice-review-status.ts';
import type {CaseStatus,InvoiceCase} from './invoice-case.ts';
export interface InvoiceReceiptSummary {id:string;receipt:'NOT_REPORTED'|'DRAFT'|'SUBMITTED';status:CaseStatus|null;documents?:number;progress?:InvoiceProgress;checkedBy?:string;/** Accounts sent the report back to the branch (11 Dec 2026). */sentBack?:boolean;/** The branch opened its sent report to correct it and has not sent it again (30 Dec 2026). */correcting?:boolean;/** When staff sent the report, for the Processing list (22 Dec 2026). */submittedAt?:string}
/** Deliberate allow-list: only document count, generic reading progress and the internal Checked by name; no prices, document contents, notes or Accounts decisions. */
export function invoiceReceiptSummary(id:string,record?:InvoiceCase):InvoiceReceiptSummary {
 return {id,receipt:record?(record.receipt.submittedAt?'SUBMITTED':'DRAFT'):'NOT_REPORTED',status:record?.status??null,...(record?.receipt.submittedAt?{progress:invoiceProgress(record),submittedAt:record.receipt.submittedAt}:{}),...(record?.receipt.checkedByName?{checkedBy:record.receipt.checkedByName}:{}),documents:record?.documents.filter(d=>!d.removed&&['INVOICE','DELIVERY'].includes(d.kind)).length||0,...(record?.returnedToBranch?{sentBack:true}:{}),...(record?.correction?{correcting:true}:{})};
}
export function receiptSummaryLabels(summary:InvoiceReceiptSummary|undefined){
 return {delivery:!summary?'Status unavailable':summary.receipt==='SUBMITTED'?'Submitted for checking':summary.receipt==='DRAFT'?'Draft':'Not reported',invoice:summary?.status==='APPROVED'?'Invoice approved':summary?.receipt==='SUBMITTED'?'Accounts review pending':'Awaiting delivery report'};
}

export function uploadSummaryLabel(summary:InvoiceReceiptSummary|undefined){
 if(!summary)return 'Status unavailable';
 if(summary.status==='APPROVED')return 'Invoice approved';
 if(summary.sentBack)return 'Sent back to the branch';
 if(summary.correcting)return 'Correction not sent yet';
 if(summary.receipt==='SUBMITTED')return invoiceStatusPresentation(summary.status,summary.progress).label;
 if((summary.documents||0)>0)return 'Uploaded · report to submit';
 return summary.receipt==='DRAFT'?'Report draft · no upload':'Not uploaded';
}

/**
 * Words for staff and branch managers (10 Dec 2026). They cannot act on Accounts steps such as
 * "Check invoice items", so after submitting they only see where the invoice is.
 */
export function staffInvoiceStatus(summary:InvoiceReceiptSummary|undefined):{label:string;tone:''|'amber'|'green'|'red'}{
 if(!summary)return {label:'Status unavailable',tone:''};
 if(summary.status==='APPROVED')return {label:'Invoice approved',tone:'green'};
 if(summary.sentBack)return {label:'Sent back by Accounts · please fix',tone:'red'};
 if(summary.correcting)return {label:'Correction not sent yet',tone:'amber'};
 if(summary.receipt!=='SUBMITTED'){
  if((summary.documents||0)>0)return {label:'Uploaded · report to finish',tone:'amber'};
  return {label:summary.receipt==='DRAFT'?'Report draft · no upload':'Not uploaded',tone:'amber'};
 }
 if(summary.status==='HOLD')return {label:'On hold with Accounts',tone:'red'};
 if(['CLAIM_DRAFT','WAITING_CREDIT','CREDIT_REVIEW','CREDIT_APPROVED'].includes(summary.status||''))return {label:'Credit being chased',tone:'amber'};
 return {label:'With Accounts',tone:''};
}

/**
 * Processing list (owner, 22 Dec 2026, Dext-style option 4): where a sent invoice is, in three steps.
 * Uploaded is always done once the report is sent (the upload finishes before Send completes).
 */
export type ProcessingStep='READING'|'DONE'|'WITH_ACCOUNTS';
export function processingStep(summary:InvoiceReceiptSummary|undefined):ProcessingStep|null{
 if(!summary||summary.receipt!=='SUBMITTED')return null;
 const stage=summary.progress?.stage;
 if(stage==='QUEUED'||stage==='READING')return 'READING';
 if(stage==='FAILED'||stage==='NOT_READ'||!stage)return 'WITH_ACCOUNTS';
 return 'DONE';
}
/** Sent in the last day, newest first. */
export function processingSummaries(summaries:InvoiceReceiptSummary[],now=Date.now()):InvoiceReceiptSummary[]{
 return summaries.filter(s=>s.receipt==='SUBMITTED'&&s.submittedAt&&now-Date.parse(s.submittedAt)<24*3600*1000).sort((a,b)=>String(b.submittedAt).localeCompare(String(a.submittedAt)));
}
