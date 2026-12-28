import type {CaseStatus,InvoiceCase} from './invoice-case.ts';
import {attachInvoiceExtraction,invoiceExtractionDraft} from './invoice-extraction.ts';

/** Only invoices still being checked. Approved invoices, claims, credits and later deliveries are never reset. */
export const resettableStatuses:readonly CaseStatus[]=['CHECKING','REVIEW','HOLD'];
export function canResetInvoiceCheck(r:InvoiceCase):boolean{
 return resettableStatuses.includes(r.status)&&!!r.receipt.submittedAt&&!r.claim&&!r.credits.length&&!r.replacements.length&&!r.laterReceipts?.length&&!r.laterDeliveryIds?.length;
}

/** Something Accounts entered, ticked or decided, or figures copied from the AI reading. */
export function hasCheckWork(r:InvoiceCase):boolean{
 const x=r.extraction;
 return r.status!=='REVIEW'||!!(r.invoiceReference||r.invoiceDate||r.invoiceDocumentId||r.adjustmentPence||r.matchingVerified||r.totalsVerified||r.holdReason||r.holdOwner||r.holdUntil)
  ||[r.invoiceNetPence,r.invoiceVatPence,r.invoiceGrossPence].some(v=>v!=null)
  ||!!(x.unitReviews?.length||x.blankReviews?.length||x.extraReviews?.length||x.documentConfirmed)
  ||r.lines.some(l=>l.invoiceQuantity!=null||l.invoicePrice!=null||!!l.billedPerWeight||l.reviewed||l.resolution!=='PENDING'||!!l.reason);
}

/**
 * Clears the check, keeps the delivery report, received quantities, documents, notes, remembered supplier
 * wording and the finished AI reading (matched to the order again from scratch).
 */
export function resetInvoiceCheck(record:InvoiceCase,by:string,at:string):InvoiceCase{
 const draft=invoiceExtractionDraft(record);
 const next=structuredClone(record);
 next.lines=next.lines.map(({invoiceQuantity:_q,invoicePrice:_p,billedPerWeight:_w,...line})=>({...line,reviewed:false,resolution:'PENDING',reason:''}));
 delete next.invoiceNetPence;delete next.invoiceVatPence;delete next.invoiceGrossPence;
 Object.assign(next,{status:'REVIEW',invoiceReference:'',invoiceDate:'',invoiceDocumentId:'',adjustmentPence:0,matchingVerified:false,totalsVerified:false,holdReason:'',holdOwner:'',holdUntil:'',version:record.version+1,updatedAt:at});
 const {unitReviews:_u,blankReviews:_b,extraReviews:_e,documentConfirmed:_c,...extraction}=next.extraction;
 next.extraction=extraction;
 next.audit.push({at,by,action:'reset-check',details:'Owner cleared this check to start again. The delivery report, documents and finished AI reading were kept.'});
 return draft?attachInvoiceExtraction(next,draft.documentId,draft.extracted):next;
}
