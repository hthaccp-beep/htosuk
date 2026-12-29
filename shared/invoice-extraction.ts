import {confirmedBlankReview,isBlankRowCandidate} from './invoice-blank-review.ts';
import type {InvoiceCase} from './invoice-case.ts';
import {invoiceUnitKey,isWeightUnit,knownBranchName,knownSupplierName,rememberedByWeight,rememberedFor,sameWording} from './invoice-supplier-memory.ts';
import {orderReference as shortOrderReference} from './order-reference.ts';

/** Document facts only. Null means unreadable/not printed, never zero. */
export interface ExtractedInvoiceRow {
 page:number; row:number; code:string|null; description:string; unit:string|null;
 quantity:number|null; unitPrice:number|null; netAmount:number|null; vatRate:number|null;
 orderReference:string|null; uncertain:string[];
 sourceSection?:string; sourceRow?:number;
 /** Separate printed columns; never convert pack quantity into weight. Optional for older drafts. */
 orderedQuantity?:number|null; weightQuantity?:number|null; weightUnit?:string|null; priceUnit?:string|null;
 /** Set only while matching (29 Dec 2026): the printed count next to a separate weight column, e.g. 2 for "2 | 10.00 kg". */
 printedCount?:number|null;
 /** The weight column was worked out from the printed amount, not read as a weight. Accounts must check the scan. */
 weightWorkedOut?:true;
}
export interface ExtractedInvoice {
 documentType:'INVOICE'|'DELIVERY_NOTE'|'CREDIT_NOTE'|'UNKNOWN';
 reference:string|null; date:string|null; supplier:string|null; branch:string|null;
 orderReferences:string[]; currency:string|null; priceBasis:'NET'|'GROSS'|'UNKNOWN';
 rows:ExtractedInvoiceRow[]; net:number|null; vat:number|null; gross:number|null;
 adjustment:number|null; warnings:string[];
 layout?:'TABLE'|'PREPRINTED_LIST'|'UNKNOWN';
 blankRows?:ExtractedInvoiceRow[]; readingMethod?:'SECTIONS'; sectionIds?:string[];
 customerName?:string|null; supplierOrderReferences?:string[];
 linkedInvoiceReference?:string|null; linkedInvoiceDate?:string|null;
 /** Printed subtotal BEFORE adjustment. net always means the printed payable net AFTER adjustment. */
 netBeforeAdjustment?:number|null;
}
export interface MatchedInvoiceRow {
 source:ExtractedInvoiceRow; lineId?:string; candidateIds:string[];
 warnings:string[]; mayUseFigures:boolean; unitReviewRequired?:boolean; blankReviewRequired?:boolean; blankConfirmed?:boolean;
}
export interface InvoiceExtractionDraft {
 schemaVersion:1; documentId:string; documentHash:string; extracted:ExtractedInvoice;
 rows:MatchedInvoiceRow[]; warnings:string[]; unmatchedOrderLineIds:string[];
}
const nullableString={type:['string','null']};
const nullableNumber={type:['number','null']};
const stringArray={type:'array',items:{type:'string'}};
const object=(properties:Record<string,unknown>)=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
export const invoiceExtractionSchema=object({
 documentType:{type:'string',enum:['INVOICE','DELIVERY_NOTE','CREDIT_NOTE','UNKNOWN']},
 reference:nullableString,date:nullableString,supplier:nullableString,branch:nullableString,
 layout:{type:'string',enum:['TABLE','PREPRINTED_LIST','UNKNOWN']},customerName:nullableString,supplierOrderReferences:stringArray,
 linkedInvoiceReference:nullableString,linkedInvoiceDate:nullableString,netBeforeAdjustment:nullableNumber,
 orderReferences:stringArray,currency:nullableString,priceBasis:{type:'string',enum:['NET','GROSS','UNKNOWN']},
 rows:{type:'array',items:object({page:{type:'integer'},row:{type:'integer'},code:nullableString,description:{type:'string'},unit:nullableString,quantity:nullableNumber,orderedQuantity:nullableNumber,weightQuantity:nullableNumber,weightUnit:nullableString,priceUnit:nullableString,unitPrice:nullableNumber,netAmount:nullableNumber,vatRate:nullableNumber,orderReference:nullableString,uncertain:stringArray})},
 net:nullableNumber,vat:nullableNumber,gross:nullableNumber,adjustment:nullableNumber,warnings:stringArray,
});
const invalid=():never=>{throw new Error('The invoice reader returned invalid or incomplete document data. Review the original; no figures were applied.');};
function boundedText(v:unknown,nullable=false):string|null {if(v===null&&nullable)return null;if(typeof v!=='string'||v.length>1000)return invalid();return v.trim();}
function strings(v:unknown):string[]{if(!Array.isArray(v)||v.length>80)return invalid();return v.map(x=>boundedText(x) as string);}
function numeric(v:unknown,signed=false):number|null {if(v===null)return null;if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1000000||(!signed&&v<0))return invalid();return v;}
function dateValue(v:unknown):string|null {const date=boundedText(v,true);if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))return invalid();return date;}
export function parseInvoiceExtraction(value:unknown):ExtractedInvoice {
 const v=value as Record<string,unknown>;
 if(!v||!['INVOICE','DELIVERY_NOTE','CREDIT_NOTE','UNKNOWN'].includes(String(v.documentType))||!['NET','GROSS','UNKNOWN'].includes(String(v.priceBasis))||!Array.isArray(v.rows)||v.rows.length>400)return invalid();
 const date=dateValue(v.date);
 const layout=v.layout??'UNKNOWN';if(!['TABLE','PREPRINTED_LIST','UNKNOWN'].includes(String(layout)))return invalid();
 const parseRows=(values:unknown[])=>values.map((raw:unknown)=>{const r=raw as Record<string,unknown>;if(!r||!Number.isInteger(r.page)||Number(r.page)<1||Number(r.page)>100||!Number.isInteger(r.row)||Number(r.row)<1||Number(r.row)>1000)return invalid();
  if(r.sourceRow!==undefined&&(!Number.isInteger(r.sourceRow)||Number(r.sourceRow)<1||Number(r.sourceRow)>1000))return invalid();
  return {...(r.sourceSection!==undefined?{sourceSection:boundedText(r.sourceSection) as string}:{}),...(r.sourceRow!==undefined?{sourceRow:Number(r.sourceRow)}:{}),page:Number(r.page),row:Number(r.row),code:boundedText(r.code,true),description:boundedText(r.description) as string,unit:boundedText(r.unit,true),quantity:numeric(r.quantity),unitPrice:numeric(r.unitPrice),netAmount:numeric(r.netAmount),vatRate:numeric(r.vatRate),orderReference:boundedText(r.orderReference,true),uncertain:strings(r.uncertain),orderedQuantity:numeric(r.orderedQuantity??null),weightQuantity:numeric(r.weightQuantity??null),weightUnit:boundedText(r.weightUnit??null,true),priceUnit:boundedText(r.priceUnit??null,true)};
 });
 const rows=parseRows(v.rows);
 if(v.blankRows!==undefined&&(!Array.isArray(v.blankRows)||v.blankRows.length>400))return invalid();
 const blankRows=parseRows((v.blankRows||[]) as unknown[]);
 if(rows.length+blankRows.length>400||blankRows.some(r=>[r.quantity,r.orderedQuantity,r.weightQuantity,r.unitPrice,r.netAmount].some(n=>n!==null)||r.uncertain.length))return invalid();
 const allRows=[...rows,...blankRows];
 if(new Set(allRows.map(r=>r.page+':'+r.row)).size!==allRows.length)return invalid();
 if(v.readingMethod!==undefined&&v.readingMethod!=='SECTIONS')return invalid();
 const sectionIds=v.sectionIds===undefined?undefined:strings(v.sectionIds);
 // Customer PO cells often list multiple references separated by commas; keep distinct IDs.
 const orderReferences=[...new Set(strings(v.orderReferences).flatMap(ref=>ref.split(',').map(s=>s.trim()).filter(Boolean)))];
 if(orderReferences.length>80)return invalid();
 return {...(v.readingMethod==='SECTIONS'?{readingMethod:'SECTIONS' as const,sectionIds}:{}),...(v.blankRows!==undefined?{blankRows}:{}),documentType:v.documentType as ExtractedInvoice['documentType'],reference:boundedText(v.reference,true),date,supplier:boundedText(v.supplier,true),branch:boundedText(v.branch,true),currency:boundedText(v.currency,true),priceBasis:v.priceBasis as ExtractedInvoice['priceBasis'],orderReferences,rows,net:numeric(v.net),vat:numeric(v.vat),gross:numeric(v.gross),adjustment:numeric(v.adjustment,true),warnings:strings(v.warnings),layout:layout as ExtractedInvoice['layout'],customerName:boundedText(v.customerName??null,true),supplierOrderReferences:v.supplierOrderReferences===undefined?[]:strings(v.supplierOrderReferences),linkedInvoiceReference:boundedText(v.linkedInvoiceReference??null,true),linkedInvoiceDate:dateValue(v.linkedInvoiceDate??null),netBeforeAdjustment:numeric(v.netBeforeAdjustment??null)};
}
const norm=(v:string|null|undefined)=>(v||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
// Plurals only. A box, pack, bag, piece and kg are NOT interchangeable.
const unitAliases:Record<string,string>={bags:'bag',cases:'case',packs:'pack',units:'unit',pieces:'piece',bottles:'bottle',kilograms:'kg',kilogram:'kg'};
const unit=(v:string|null)=>unitAliases[norm(v)]||norm(v);
const pence=(v:number)=>Math.round(v*100);
/** HTOS order ids are UUIDs; the purchase order shows their first 8 characters. Anything else is the supplier's own number. */
const htosLikeReference=(ref:string)=>{const v=ref.trim().replace(/^#/,'');return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)||/^(?=.*[a-f])[0-9a-f]{8}$/i.test(v);};
const sameOrderReference=(orderId:string,ref:string)=>{const v=norm(ref.replace(/^\s*#/,''));return norm(orderId)===v||norm(shortOrderReference(orderId))===v;};
/**
 * OURS: one of this invoice's HTOS orders. OTHER_ORDER: looks like a different HTOS order.
 * SUPPLIER: the supplier's own sales/order number (10 Dec 2026). It must not stop items matching,
 * otherwise every row became "billed but not ordered" and the claim became the whole invoice.
 */
export function orderReferenceKind(record:Pick<InvoiceCase,'orderIds'>,ref:string):'OURS'|'OTHER_ORDER'|'SUPPLIER'{
 if(record.orderIds.some(id=>sameOrderReference(id,ref)))return 'OURS';
 return htosLikeReference(ref)?'OTHER_ORDER':'SUPPLIER';
}
const companyNoise=/\b(ltd|limited|plc|llp|co|company|uk|the|and|foods?|trading|wholesale|t\/a|sample)\b/g;
const placeNoise=/\b(hare|tortoise|h ?& ?t|ht|ltd|limited|restaurant|restaurants|branch|the|and|sample)\b/g;
const letters=(v:string,noise:RegExp)=>norm(v).replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').replace(noise,' ').replace(/\s+/g,' ').trim();
const agrees=(printed:string,expected:string,noise:RegExp)=>{
 const a=letters(printed,noise),b=letters(expected,noise);if(!a||!b)return true;
 const ja=a.replace(/ /g,''),jb=b.replace(/ /g,'');if(ja.includes(jb)||jb.includes(ja))return true;
 const words=b.split(' ').filter(w=>w.length>2);return words.length>0&&words.every(w=>a.includes(w));
};
/**
 * Plain-English problems when the document clearly names another supplier or branch (10 Dec 2026).
 * Missing names are not a problem here; small wording differences (Ltd, "Hare & Tortoise", capitals) are ignored.
 */
/**
 * The printed supplier name when it clearly differs from the order's supplier and Accounts has not yet
 * confirmed it as one of that supplier's names (19 Dec 2026: "Yes, this is the same supplier").
 */
export function documentSupplierMismatch(record:Pick<InvoiceCase,'supplierName'>&Partial<Pick<InvoiceCase,'extraction'>>,extracted:Pick<ExtractedInvoice,'supplier'>):string|null{
 if(!extracted.supplier||agrees(extracted.supplier,record.supplierName,companyNoise))return null;
 if(record.extraction&&knownSupplierName(record as Pick<InvoiceCase,'extraction'>,extracted.supplier))return null;
 return extracted.supplier;
}

/** Accounts confirmed this read document is the invoice although the AI was not sure (19 Dec 2026). */
export function documentConfirmedAsInvoice(record:Partial<Pick<InvoiceCase,'extraction'>>,documentHash:string|undefined){
 const c=record.extraction?.documentConfirmed;
 return !!c&&!!documentHash&&c.documentHash===documentHash;
}

/**
 * The printed branch / customer name when it clearly differs from the order's branch (20 Dec 2026). The branch
 * code counts as the branch ("Hare and Tortoise 4" = code HT4), and so does a name Accounts confirmed once.
 */
export function documentBranchMismatch(record:Pick<InvoiceCase,'branchName'>&Partial<Pick<InvoiceCase,'extraction'|'branchId'>>&{branchCode?:string},extracted:Pick<ExtractedInvoice,'branch'|'customerName'>):string|null{
 const place=[extracted.branch,extracted.customerName].filter((v):v is string=>!!v&&!!v.trim());
 if(!place.length)return null;
 const ours=[record.branchName,record.branchCode].filter((v):v is string=>!!v&&!!v.trim());
 if(place.some(v=>ours.some(o=>agrees(v,o,placeNoise))))return null;
 if(record.extraction&&record.branchId&&place.some(v=>knownBranchName(record as Pick<InvoiceCase,'extraction'|'branchId'>,v)))return null;
 return place[0];
}

export function documentIdentityProblems(record:Pick<InvoiceCase,'supplierName'|'branchName'>&Partial<Pick<InvoiceCase,'extraction'|'branchId'>>&{branchCode?:string},extracted:Pick<ExtractedInvoice,'supplier'|'branch'|'customerName'>):string[]{
 const problems:string[]=[];
 if(documentSupplierMismatch(record,extracted))problems.push(`The document is from "${extracted.supplier}", but this order is with ${record.supplierName}.`);
 const place=documentBranchMismatch(record,extracted);
 if(place)problems.push(`The document is for "${place}", but this order is for ${record.branchName}.`);
 return problems;
}

/**
 * 29 Dec 2026 (owner, Four Seasons "HOFUN 2 | 10.00 | 1.65 | 16.50"): some suppliers print a count AND a weight, and
 * charge weight × price per kg. The weight then is the billed quantity, handled like any other item charged by weight.
 * 1. The weight was read in its own column and weight × price is the printed amount.
 * 2. The weight was read as the price: count × "price" is not the amount, but amount ÷ "price" is an exact price in
 *    pence. Marked weightWorkedOut, so it is only ever a question for Accounts until they confirm it once.
 * The saved reading is not changed; anything that does not add up exactly is left as it was read.
 */
export function weightPricedRow(r:ExtractedInvoiceRow):ExtractedInvoiceRow{
 const {quantity:count,unitPrice,netAmount}=r;
 if(count===null||unitPrice===null||netAmount===null||!(count>0&&unitPrice>0&&netAmount>0)||pence(count*unitPrice)===pence(netAmount))return r;
 if(r.weightQuantity!=null){
  const weightUnit=r.weightUnit||'kg';
  if(!isWeightUnit(weightUnit)||r.priceUnit&&unit(r.priceUnit)!==unit(weightUnit)||pence(r.weightQuantity*unitPrice)!==pence(netAmount))return r;
  return {...r,quantity:r.weightQuantity,unit:weightUnit,weightQuantity:null,weightUnit:null,priceUnit:null,printedCount:count};
 }
 if(r.unit||r.priceUnit||r.orderedQuantity!=null||netAmount>=count*unitPrice)return r;
 const price=netAmount/unitPrice;
 if(Math.abs(price*100-Math.round(price*100))>1e-6)return r;
 return {...r,quantity:unitPrice,unit:'kg',unitPrice:Math.round(price*100)/100,printedCount:count,weightWorkedOut:true};
}

export function matchInvoiceExtraction(record:InvoiceCase,documentId:string,input:unknown):InvoiceExtractionDraft {
 const extracted=parseInvoiceExtraction(input),document=record.documents.find(d=>d.id===documentId&&['INVOICE','DELIVERY'].includes(d.kind));
 if(!document)throw new Error('Choose an original invoice or delivery note linked to this review.');
 const warnings=[...extracted.warnings];
 const identityProblems=documentIdentityProblems(record,extracted);
 const identity=!!extracted.supplier&&!!(extracted.branch||extracted.customerName)&&!identityProblems.length;
 // Accounts can confirm a document the AI was unsure about is the invoice; only for a document uploaded as an invoice.
 const isInvoice=extracted.documentType==='INVOICE'||document.kind==='INVOICE'&&documentConfirmedAsInvoice(record,document.sha256);
 if(identityProblems.length)warnings.push('Different supplier or branch on the document: '+identityProblems.join(' '));
 else if(!identity)warnings.push('Confirm supplier and branch: the document names are missing or do not exactly match this order.');
 const references=[...new Set([...extracted.orderReferences,...extracted.rows.map(r=>r.orderReference).filter((x):x is string=>!!x)])];
 const foreignReference=references.some(ref=>orderReferenceKind(record,ref)!=='OURS');
 if(references.some(ref=>orderReferenceKind(record,ref)==='OTHER_ORDER'))warnings.push('This document includes another or unrecognised order reference. Allocate its rows before using figures.');
 const supplierNumbers=references.filter(ref=>orderReferenceKind(record,ref)==='SUPPLIER');
 if(supplierNumbers.length)warnings.push(`Supplier's own order number on the document (${supplierNumbers.slice(0,3).join(', ')}): kept for information, not used to match items.`);
 if(references.length>1)warnings.push('Multiple order references: keep every row and allocate it to its original order.');
 if(!references.length)warnings.push('No readable order reference: confirm the order manually.');
 if(!isInvoice)warnings.push('This is not a confirmed invoice. Delivery quantities do not establish an invoice charge.');
 if(isInvoice&&document.kind!=='INVOICE')warnings.push('Document was uploaded as a delivery note; Accounts must confirm its document type.');
 if(extracted.currency!=='GBP'||extracted.priceBasis!=='NET')warnings.push('Confirm currency and net/VAT price basis before comparing prices.');
 if(!extracted.reference||!extracted.date)warnings.push('Invoice reference or date needs review.');
 const chargedRows=extracted.rows.filter(r=>!confirmedBlankReview(record,documentId,r));
 let totalsSafe=true;
 if([extracted.net,extracted.vat,extracted.gross].some(v=>v===null)){totalsSafe=false;warnings.push('Totals are missing or unreadable; do not infer them.');}
 else if(pence(extracted.net!)+pence(extracted.vat!)!==pence(extracted.gross!)){totalsSafe=false;warnings.push('Net plus VAT does not equal the printed gross total.');}
 if(extracted.net!==null&&chargedRows.every(r=>r.netAmount!==null)){
  const total=chargedRows.reduce((sum,r)=>sum+pence(r.netAmount!),0)+pence(extracted.adjustment??0);
  if(total!==pence(extracted.net)){totalsSafe=false;warnings.push('Printed line amounts plus the printed adjustment do not equal the net total.');}
 }else{totalsSafe=false;warnings.push('Some line amounts or the net total are unreadable; review the original.');}
 if(extracted.netBeforeAdjustment!=null&&extracted.net!==null&&pence(extracted.netBeforeAdjustment)+pence(extracted.adjustment??0)!==pence(extracted.net)){totalsSafe=false;warnings.push('The printed subtotal and adjustment do not agree with the payable net.');}
 if(extracted.layout==='PREPRINTED_LIST')warnings.push('Preprinted product list: manually verify row alignment before using figures, even when totals agree.');
 if(extracted.adjustment)warnings.push('Document-wide discount or charge: Accounts must allocate it before using figures.');
 const rows:MatchedInvoiceRow[]=extracted.rows.map(printed=>{
  const source=weightPricedRow(printed);
  if(isBlankRowCandidate(source)){
   const confirmed=confirmedBlankReview(record,documentId,source);
   return {source,candidateIds:[],mayUseFigures:false,unitReviewRequired:false,blankReviewRequired:!confirmed,blankConfirmed:!!confirmed,warnings:confirmed?['Accounts confirmed this original row is blank and not charged. Delivery and out-of-stock status are unchanged.']:[...source.uncertain,'Check the original: confirm this row is blank and not charged, or keep it on hold.']};
  }
  // Same code, same wording once supplier formatting is ignored, or wording Accounts confirmed before for this supplier.
  // A supplier's own order number on the row is ignored for matching; only HTOS order numbers split rows by order.
  const rowReference=source.orderReference?orderReferenceKind(record,source.orderReference):null;
  const sameOrder=(l:InvoiceCase['lines'][number])=>!rowReference||rowReference==='SUPPLIER'||rowReference==='OURS'&&sameOrderReference(l.orderId,source.orderReference!);
  const remembered=record.lines.filter(l=>sameOrder(l)&&!!rememberedFor(record,source,l));
  const candidates=remembered.length?remembered:record.lines.filter(l=>(source.code?!!l.code&&norm(l.code)===norm(source.code):norm(l.name)===norm(source.description)||sameWording(l.name,source.description))&&sameOrder(l));
  const exact=remembered.length?remembered:candidates.filter(l=>!!source.unit&&unit(l.unit)===unit(source.unit)),line=exact.length===1?exact[0]:undefined;
  const notes=[...source.uncertain];
  if(source.weightWorkedOut)notes.push(`Weight worked out from the printed amount: ${source.quantity} kg × £${source.unitPrice!.toFixed(2)}. The AI first read ${printed.quantity} at £${printed.unitPrice!.toFixed(2)}. Check the original.`);
  if(!line)notes.push(candidates.length?'Ambiguous product or unit/pack mismatch; no conversion assumed.':'No exact product match; select the correct order item.');
  if(source.quantity===null)notes.push('Quantity unreadable or absent.');
  if(source.unitPrice===null)notes.push('Unit price unreadable or absent.');
  const amountSafe=source.quantity!==null&&(source.quantity===0||source.unitPrice!==null&&source.quantity*source.unitPrice<=1000000);
  if(!amountSafe&&source.quantity!==null&&source.unitPrice!==null)notes.push('Billed line amount exceeds the review limit; check the reading.');
  const arithmeticSafe=source.quantity!==null&&source.netAmount!==null&&(source.quantity===0?pence(source.netAmount)===0:source.unitPrice!==null&&pence(source.quantity*source.unitPrice)===pence(source.netAmount));
  if(!arithmeticSafe)notes.push('Quantity × unit price differs from the printed net line amount or is unknown; check weights, discounts and rounding.');
  const weightSafe=source.weightQuantity==null&&(!source.priceUnit||!!source.unit&&unit(source.priceUnit)===unit(source.unit));
  if(!weightSafe)notes.push('Separate quantity, weight or price-unit columns need manual allocation; no conversion assumed.');
  if(line){
   if(line.expectedPrice==null)notes.push('No agreed price in the sent order; Accounts must verify a dated approved price.');
   else if(source.unitPrice!==null&&source.unitPrice!==line.expectedPrice)notes.push('Price differs from the sent order.');
   if(source.quantity!==null&&source.quantity!==line.ordered)notes.push('Quantity differs from the sent order.');
   if(line.received!=null&&source.quantity!==null&&source.quantity!==line.received)notes.push('Document quantity differs from staff received quantity.');
   if(record.receipt.issues.some(i=>i.lineId===line.id&&['DAMAGED','INCORRECT'].includes(i.kind)))notes.push('Staff reported damaged or incorrect goods; Accounts must review the charge.');
  }
  return {source,unitReviewRequired:!line||!weightSafe,...(line?{lineId:line.id}:{}),candidateIds:candidates.map(l=>l.id),warnings:notes,mayUseFigures:!!line&&identity&&!foreignReference&&references.length===1&&!!extracted.reference&&!!extracted.date&&isInvoice&&document.kind==='INVOICE'&&extracted.currency==='GBP'&&extracted.priceBasis==='NET'&&!source.uncertain.length&&amountSafe&&arithmeticSafe&&weightSafe&&totalsSafe&&extracted.layout!=='PREPRINTED_LIST'&&!extracted.adjustment};
 });
 for(const row of rows)if(row.lineId&&rows.filter(r=>r.lineId===row.lineId).length>1){row.mayUseFigures=false;row.warnings.push('Repeated product rows retained separately, including zero-price rows. Allocate before using figures.');}
 const unmatchedOrderLineIds=record.lines.filter(l=>!rows.some(r=>r.lineId===l.id)).map(l=>l.id);
 if(unmatchedOrderLineIds.length)warnings.push('Some ordered items have no document match. Absence from the document does not prove out of stock.');
 return {schemaVersion:1,documentId,documentHash:document.sha256,extracted,rows,warnings:[...new Set(warnings)],unmatchedOrderLineIds};
}

/** Server-owned draft: never approves, changes expected prices or overwrites reviewed figures. */
export function attachInvoiceExtraction(record:InvoiceCase,documentId:string,input:unknown):InvoiceCase {
 if(!record.receipt.submittedAt||record.status==='APPROVED'||record.claim||record.laterReceipts?.some(r=>r.status==='APPROVED'))throw new Error('This review is not open for automatic invoice reading.');
 const draft=matchInvoiceExtraction(record,documentId,input);
 const memory=(record.extraction as {supplierMemory?:unknown}).supplierMemory;
 const names=record.extraction.supplierNames,places=record.extraction.branchNames;
 return {...record,extraction:{state:'NEEDS_REVIEW',warnings:['AI draft — check against the original before approval.',...draft.warnings],draft,...(Array.isArray(memory)&&memory.length?{supplierMemory:memory as never}:{}),...(Array.isArray(names)&&names.length?{supplierNames:names}:{}),...(Array.isArray(places)&&places.length?{branchNames:places}:{})}};
}

export function invoiceExtractionDraft(record:InvoiceCase):InvoiceExtractionDraft|null {
 const draft=record.extraction.draft as InvoiceExtractionDraft|undefined;
 return draft?.schemaVersion===1&&Array.isArray(draft.rows)&&draft.extracted?draft:null;
}

/** Accounts requests this explicitly. Only blanks are filled; human decisions stay pending. */
export function useInvoiceExtractionFigures(record:InvoiceCase):InvoiceCase {
 const saved=invoiceExtractionDraft(record);
 if(!saved||record.documents.find(d=>d.id===saved.documentId)?.sha256!==saved.documentHash)throw new Error('Read the current original document before using its draft.');
 if(record.claim||record.laterReceipts?.some(r=>r.status==='APPROVED'))throw new Error('Existing claims or approved replacements lock the invoice figures.');
 const draft=matchInvoiceExtraction(record,saved.documentId,saved.extracted);
 if(!draft.rows.some(r=>r.mayUseFigures))throw new Error('No unambiguous draft rows are available. Review the original and enter the figures manually.');
 const lines=record.lines.map(line=>{
  const row=draft.rows.find(r=>r.lineId===line.id&&r.mayUseFigures);
  if(!row||line.reviewed)return line;
  // A remembered "charged by weight" item (19 Dec 2026) keeps its weight and price per kg, marked as such.
  const perWeight=!line.billedPerWeight&&line.invoiceQuantity==null&&rememberedByWeight(record,row.source,line)?invoiceUnitKey(row.source.unit):undefined;
  return {...line,invoiceQuantity:line.invoiceQuantity??row.source.quantity??undefined,invoicePrice:line.invoicePrice??row.source.unitPrice??undefined,reviewed:false,...(perWeight?{billedPerWeight:perWeight}:{})};
 });
 const d=draft.extracted;
 // The original identity is never replaced, and totals remain subject to independent review.
 if(record.invoiceDocumentId&&record.invoiceDocumentId!==draft.documentId)throw new Error('The draft belongs to a different invoice document. Review it separately.');
 if(record.invoiceReference&&record.invoiceReference!==d.reference)throw new Error('The draft invoice reference differs from the saved review.');
 return {...record,lines,invoiceDocumentId:draft.documentId,invoiceReference:record.invoiceReference||d.reference||'',invoiceDate:record.invoiceDate||d.date||'',
  invoiceNetPence:record.invoiceNetPence??(d.net===null?undefined:pence(d.net)),invoiceVatPence:record.invoiceVatPence??(d.vat===null?undefined:pence(d.vat)),invoiceGrossPence:record.invoiceGrossPence??(d.gross===null?undefined:pence(d.gross)),matchingVerified:false,totalsVerified:false};
}
