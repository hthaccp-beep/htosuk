import type {InvoiceCase} from './invoice-case.ts';
import {documentBranchMismatch,documentConfirmedAsInvoice,documentSupplierMismatch,invoiceExtractionDraft,matchInvoiceExtraction,type ExtractedInvoiceRow} from './invoice-extraction.ts';
import {branchNames,forgetBranchName,rememberBranchName,forgetSupplierName,forgetWording,invoiceUnitKey,isWeightUnit,rememberSupplierName,rememberWording,sameUnit,supplierMemory,supplierNames} from './invoice-supplier-memory.ts';

export interface InvoiceUnitReview {documentHash:string;page:number;row:number;lineId:string;quantity:number;unitPrice:number;unit:string;reason:string;by:string;at:string;manualProductMatch?:boolean}
export interface InvoiceExtraReview {documentId:string;documentHash:string;page:number;row:number;source:string;decision:'LEAVE_UNMATCHED'|'SUPPLIER_ITEM';supplierProductId?:string;reason:string;by:string;at:string}
const extraSourceIdentity=(r:ExtractedInvoiceRow)=>JSON.stringify([r.page,r.row,r.code,r.description,r.unit,r.quantity,r.unitPrice,r.netAmount]);
export function currentUnitReviews(record:InvoiceCase){return record.extraction.unitReviews||[];}
export function currentExtraReviews(record:InvoiceCase){return record.extraction.extraReviews||[];}
export function hasConfirmedUnitReview(record:InvoiceCase,page:number,row:number):boolean {
 const saved=invoiceExtractionDraft(record);
 return !!saved&&record.documents.find(d=>d.id===saved.documentId)?.sha256===saved.documentHash&&currentUnitReviews(record).some(v=>{
  const line=record.lines.find(l=>l.id===v.lineId);
  return v.documentHash===saved.documentHash&&v.page===page&&v.row===row&&!!line&&line.invoiceQuantity===v.quantity&&line.invoicePrice===v.unitPrice&&line.unit===v.unit;
 });
}
export function hasConfirmedExtraReview(record:InvoiceCase,page:number,row:number):boolean {
 const saved=invoiceExtractionDraft(record);
 const doc=saved?record.documents.find(d=>d.id===saved.documentId):undefined;
 const extractedRow=saved?.extracted.rows.find(r=>r.page===page&&r.row===row);
 if(!saved||!doc||saved.documentHash!==doc.sha256||!extractedRow)return false;
 return currentExtraReviews(record).some(v=>v.documentId===doc.id&&v.documentHash===doc.sha256&&v.page===page&&v.row===row&&v.source===extraSourceIdentity(extractedRow)&&v.reason.trim().length>=5&&!!v.by&&!!v.at);
}
export function invoiceUnitReviewProblems(record:InvoiceCase):string[]{
 const saved=invoiceExtractionDraft(record);if(!saved)return [];
 if(record.documents.find(d=>d.id===saved.documentId)?.sha256!==saved.documentHash)return ['The invoice reading no longer matches its original document.'];
 let draft;try{draft=matchInvoiceExtraction(record,saved.documentId,saved.extracted);}catch{return ['The invoice reading is invalid; review the original before approval.'];}
 const pending=draft.rows.filter(r=>r.unitReviewRequired&&!hasConfirmedUnitReview(record,r.source.page,r.source.row)&&!(!r.lineId&&hasConfirmedExtraReview(record,r.source.page,r.source.row)));
 const blanks=draft.rows.filter(r=>r.blankReviewRequired).length;
 return [...(blanks?[`Review ${blanks} blank invoice row${blanks===1?'':'s'} against the original before approval.`]:[]),...(pending.length?[`Confirm units and price basis for ${pending.length} invoice row${pending.length===1?'':'s'} in the reading review.`]:[])];
}
/** Explicit Accounts decision on an extra/unmatched invoice row (leave unmatched or link supplier catalogue item). */
export function confirmExtraInvoiceRow(record:InvoiceCase,input:any,by:string,at:string,restore=false):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 const document=saved?record.documents.find(d=>d.id===saved.documentId):undefined;
 if(!saved||!document||saved.documentHash!==document.sha256)throw new Error('Read the current original document first.');
 if(!record.receipt.submittedAt||record.status==='APPROVED'||record.claim||record.laterReceipts?.some(r=>r.status==='APPROVED'))throw new Error('The original invoice figures are locked.');
 if(record.invoiceDocumentId&&record.invoiceDocumentId!==document.id)throw new Error('The reading belongs to a different invoice.');
 const draft=matchInvoiceExtraction(record,saved.documentId,saved.extracted);
 const row=draft.rows.find(r=>r.source.page===input.page&&r.source.row===input.row);
 if(!row||row.lineId)throw new Error('Select an extra unmatched invoice row.');
 const reason=typeof input.reason==='string'?input.reason.trim().slice(0,2000):'';
 if(!restore&&reason.length<5)throw new Error('Record a clear reason for how the extra invoice item was handled.');
 const decision=input.decision==='SUPPLIER_ITEM'?'SUPPLIER_ITEM':'LEAVE_UNMATCHED';
 const remaining=currentExtraReviews(record).filter(r=>r.documentId!==document.id||r.page!==row.source.page||r.row!==row.source.row);
 if(restore)return {...record,matchingVerified:false,totalsVerified:false,extraction:{...record.extraction,extraReviews:remaining}};
 const next:InvoiceExtraReview={
  documentId:document.id,
  documentHash:document.sha256,
  page:row.source.page,
  row:row.source.row,
  source:extraSourceIdentity(saved.extracted.rows.find(r=>r.page===row.source.page&&r.row===row.source.row)!),
  decision,
  ...(decision==='SUPPLIER_ITEM'&&typeof input.supplierProductId==='string'&&input.supplierProductId.trim()?{supplierProductId:input.supplierProductId.trim().slice(0,120)}:{}),
  reason,
  by,
  at,
 };
 return {...record,matchingVerified:false,totalsVerified:false,extraction:{...record.extraction,extraReviews:[...remaining,next]}};
}
/** Explicit Accounts decision with printed amount reconciliation, not an AI conversion or price approval. */
export function confirmInvoiceRowUnits(record:InvoiceCase,input:any,by:string,at:string):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 if(!saved||record.documents.find(d=>d.id===saved.documentId)?.sha256!==saved.documentHash)throw new Error('Read the current original document first.');
 if(!record.receipt.submittedAt||record.status==='APPROVED'||record.claim||record.laterReceipts?.some(r=>r.status==='APPROVED'))throw new Error('The original invoice figures are locked.');
 if(!(saved.extracted.documentType==='INVOICE'||documentConfirmedAsInvoice(record,saved.documentHash))||record.documents.find(d=>d.id===saved.documentId)?.kind!=='INVOICE')throw new Error('Delivery-note readings cannot establish invoice charges. If it is the invoice, press "Yes, this is the invoice" first.');
 if(record.invoiceDocumentId&&record.invoiceDocumentId!==saved.documentId)throw new Error('The reading belongs to a different invoice.');
 const draft=matchInvoiceExtraction(record,saved.documentId,saved.extracted),row=draft.rows.find(r=>r.source.page===input.page&&r.source.row===input.row);
 const line=record.lines.find(l=>l.id===input.lineId);
 if(!row?.unitReviewRequired||!line)throw new Error('Choose an item from this order for the flagged invoice row.');
 const manualProductMatch=!row.candidateIds.includes(line.id);
 if(manualProductMatch&&input.productConfirmed!==true)throw new Error('Confirm the product identity and pack against the selected order item.');
 const normalise=(value:string)=>value.trim().replace(/^#/,'').toUpperCase();
 if(manualProductMatch&&row.source.orderReference&&normalise(row.source.orderReference)!==normalise(line.orderId))throw new Error('The printed order reference differs. Resolve the document identity before allocating this row.');
 if(draft.rows.some(r=>r!==row&&(r.lineId===line.id||r.candidateIds.includes(line.id)))||currentUnitReviews(record).some(r=>r.lineId===line.id&&(r.page!==input.page||r.row!==input.row)))throw new Error('Repeated product rows need a separate allocation review; do not count them twice.');
 const quantity=input.quantity,unitPrice=input.unitPrice,reason=typeof input.reason==='string'?input.reason.trim():'';
 if(![quantity,unitPrice].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1000000)||quantity*unitPrice>1000000||reason.length<10||reason.length>2000)throw new Error('Enter valid invoice figures and explain the confirmed pack/weight and price basis.');
 if(row.source.netAmount===null||Math.round(quantity*unitPrice*100)!==Math.round(row.source.netAmount*100))throw new Error('Confirmed quantity × price must match the printed line amount. Keep unclear amounts on hold.');
 const confirmation:InvoiceUnitReview={documentHash:saved.documentHash,page:input.page,row:input.row,lineId:line.id,quantity,unitPrice,unit:line.unit,reason,by,at,...(manualProductMatch?{manualProductMatch:true}:{})};
 return {...record,matchingVerified:false,totalsVerified:false,extraction:{...record.extraction,unitReviews:[...currentUnitReviews(record).filter(r=>r.page!==input.page||r.row!==input.row),confirmation]},
  lines:record.lines.map(l=>l.id===line.id?{...l,invoiceQuantity:quantity,invoicePrice:unitPrice,reviewed:false,resolution:'PENDING',reason:''}:l)};
}

/**
 * One-tap Accounts confirmation: "this printed row is that ordered item, in the unit we ordered".
 * Uses the printed quantity and price as they are (no conversion) and remembers the wording for this supplier.
 */
export function confirmSupplierMatch(record:InvoiceCase,input:any,by:string,at:string):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 if(!saved)throw new Error('Read the current original document first.');
 const draft=matchInvoiceExtraction(record,saved.documentId,saved.extracted);
 const row=draft.rows.find(r=>r.source.page===input?.page&&r.source.row===input?.row);
 const line=record.lines.find(l=>l.id===input?.lineId);
 if(!row||!line)throw new Error('Choose the invoice row and the ordered item it matches.');
 if(row.lineId&&row.lineId!==line.id&&!row.unitReviewRequired)throw new Error('This invoice row is already matched to another item.');
 const {quantity,unitPrice,netAmount}=row.source;
 if(quantity===null||unitPrice===null||netAmount===null)throw new Error('The quantity, price or line amount is not readable. Check this row in scan review.');
 if(row.source.weightQuantity!=null||row.source.priceUnit&&invoiceUnitKey(row.source.priceUnit)!==invoiceUnitKey(row.source.unit))throw new Error('This row is priced by weight or a different unit. Check it in scan review.');
 if(row.source.unit&&invoiceUnitKey(row.source.unit)&&!sameUnit(row.source.unit,line.unit)&&input.sameUnit!==true)throw new Error(`The invoice unit (${row.source.unit}) is different from the order unit (${line.unit}). Check it in scan review.`);
 const next=row.unitReviewRequired
  ?confirmInvoiceRowUnits(record,{page:row.source.page,row:row.source.row,lineId:line.id,quantity,unitPrice,productConfirmed:true,reason:`Accounts confirmed "${row.source.description.slice(0,120)}" is ${line.name.slice(0,120)}, invoiced in the ordered unit (${line.unit}).`},by,at)
  :record;
 return {...next,extraction:{...next.extraction,supplierMemory:rememberWording(supplierMemory(record),row.source,line,by,at)}};
}

/**
 * After Accounts confirms a row with a pack size ("1 Box = 20 Packet"), remember it for this supplier
 * so the next invoice offers the same conversion with one tap. Ignored unless the pack explains the figures.
 */
export function rememberConfirmedPack(record:InvoiceCase,input:any,by:string,at:string):InvoiceCase {
 const pack=input?.pack;
 if(typeof pack!=='number'||!Number.isFinite(pack)||pack<=1||pack>100000)return record;
 const saved=invoiceExtractionDraft(record);if(!saved)return record;
 const row=matchInvoiceExtraction(record,saved.documentId,saved.extracted).rows.find(r=>r.source.page===input.page&&r.source.row===input.row);
 const line=record.lines.find(l=>l.id===input.lineId);
 if(!row||!line||!row.source.unit||sameUnit(row.source.unit,line.unit)||row.source.quantity==null||typeof input.quantity!=='number')return record;
 // The pack must turn the printed quantity into the confirmed quantity, otherwise it is not remembered.
 if(Math.abs(input.quantity*pack-row.source.quantity)>1e-6)return record;
 return {...record,extraction:{...record.extraction,supplierMemory:rememberWording(supplierMemory(record),row.source,line,by,at,pack)}};
}

export function forgetSupplierMatch(record:InvoiceCase,input:any):InvoiceCase {
 if(typeof input?.key!=='string'||!supplierMemory(record).some(e=>e.key===input.key))throw new Error('That remembered wording was not found.');
 return {...record,extraction:{...record.extraction,supplierMemory:forgetWording(supplierMemory(record),input.key)}};
}

/**
 * 19 Dec 2026 (owner, T&S salmon and tuna): "this printed row is that ordered item, charged by weight".
 * The order is in fillets or boxes, the invoice charges per kg. The printed weight and price per kg are kept as they
 * are (quantity × price must equal the printed line amount), the line is marked as charged by weight so the weight is
 * never compared with the ordered count, and the wording is remembered for this supplier.
 */
export function confirmWeightMatch(record:InvoiceCase,input:any,by:string,at:string):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 if(!saved)throw new Error('Read the current original document first.');
 const draft=matchInvoiceExtraction(record,saved.documentId,saved.extracted);
 const row=draft.rows.find(r=>r.source.page===input?.page&&r.source.row===input?.row);
 const line=record.lines.find(l=>l.id===input?.lineId);
 if(!row||!line)throw new Error('Choose the invoice row and the ordered item it matches.');
 if(!isWeightUnit(row.source.unit)||isWeightUnit(line.unit))throw new Error('This row is not charged by weight. Use "Yes, same item" or check it in scan review.');
 if(row.source.weightQuantity!=null)throw new Error('This row has a separate weight column. Check it in scan review.');
 const {quantity,unitPrice,netAmount}=row.source;
 if(quantity===null||unitPrice===null||netAmount===null)throw new Error('The weight, price or line amount is not readable. Check this row in scan review.');
 if(Math.round(quantity*unitPrice*100)!==Math.round(netAmount*100))throw new Error('Weight × price per kg does not equal the printed line amount. Check this row in scan review.');
 const unit=invoiceUnitKey(row.source.unit);
 let next=record;
 if(row.unitReviewRequired)next=confirmInvoiceRowUnits(record,{page:row.source.page,row:row.source.row,lineId:line.id,quantity,unitPrice,productConfirmed:true,reason:`Accounts confirmed "${row.source.description.slice(0,120)}" is ${line.name.slice(0,120)}, charged by weight: ${quantity} ${unit} at £${unitPrice.toFixed(2)} per ${unit}.`},by,at);
 else if(row.lineId!==line.id)throw new Error('This invoice row is already matched to another item.');
 else next={...record,matchingVerified:false,totalsVerified:false,lines:record.lines.map(l=>l.id===line.id?{...l,invoiceQuantity:quantity,invoicePrice:unitPrice,reviewed:false,resolution:'PENDING',reason:''}:l)};
 return {...next,lines:next.lines.map(l=>l.id===line.id?{...l,billedPerWeight:unit}:l),extraction:{...next.extraction,supplierMemory:rememberWording(supplierMemory(record),row.source,line,by,at,undefined,true)}};
}

/** "Yes, this is the same supplier": remember the printed supplier name for this HTOS supplier (19 Dec 2026). */
export function confirmSupplierName(record:InvoiceCase,by:string,at:string):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 if(!saved)throw new Error('Read the current original document first.');
 const printed=documentSupplierMismatch(record,saved.extracted);
 if(!printed)throw new Error('The supplier name on this invoice already matches.');
 return {...record,matchingVerified:false,extraction:{...record.extraction,supplierNames:rememberSupplierName(supplierNames(record),printed,by,at)}};
}

/** "Yes, this is our branch": remember how this supplier prints the order's branch (20 Dec 2026). */
export function confirmBranchName(record:InvoiceCase,by:string,at:string):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 if(!saved)throw new Error('Read the current original document first.');
 const printed=documentBranchMismatch(record,saved.extracted);
 if(!printed)throw new Error('The branch name on this invoice already matches.');
 return {...record,matchingVerified:false,extraction:{...record.extraction,branchNames:rememberBranchName(branchNames(record),printed,record.branchId,by,at)}};
}

export function forgetBranchNameCommand(record:InvoiceCase,input:any):InvoiceCase {
 if(typeof input?.key!=='string'||!branchNames(record).some(e=>e.key===input.key&&e.branchId===record.branchId))throw new Error('That remembered branch name was not found.');
 return {...record,matchingVerified:false,extraction:{...record.extraction,branchNames:forgetBranchName(branchNames(record),input.key,record.branchId)}};
}

export function forgetSupplierNameCommand(record:InvoiceCase,input:any):InvoiceCase {
 if(typeof input?.key!=='string'||!supplierNames(record).some(e=>e.key===input.key))throw new Error('That remembered supplier name was not found.');
 return {...record,matchingVerified:false,extraction:{...record.extraction,supplierNames:forgetSupplierName(supplierNames(record),input.key)}};
}

/**
 * "Yes, this is the invoice" when the AI was unsure (thought it was a delivery note). Only for a document uploaded as
 * an invoice; undo with undo:true until a claim is prepared. A new reading of another document needs a new answer.
 */
export function confirmInvoiceDocument(record:InvoiceCase,input:any,by:string,at:string):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 const doc=saved?record.documents.find(d=>d.id===saved.documentId):undefined;
 if(!saved||!doc||doc.sha256!==saved.documentHash||doc.removed)throw new Error('Read the current original document first.');
 if(input?.undo===true){const {documentConfirmed:_d,...rest}=record.extraction;return {...record,matchingVerified:false,totalsVerified:false,extraction:rest};}
 if(doc.kind!=='INVOICE')throw new Error('This document was uploaded as a delivery note. Ask the branch for the invoice.');
 if(saved.extracted.documentType==='INVOICE')throw new Error('The AI already read this as an invoice.');
 if(saved.extracted.documentType==='CREDIT_NOTE')throw new Error('This looks like a credit note. Add it under Credits instead.');
 return {...record,extraction:{...record.extraction,documentConfirmed:{documentHash:saved.documentHash,by,at}}};
}
