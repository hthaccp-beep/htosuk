import {activeDocuments,type CaseStatus,type InvoiceCase,type ReceiptReport,type ReportCorrection} from './invoice-case.ts';

/** How long staff may correct a delivery report after sending it (owner, 30 Dec 2026). Owner and GM have no time limit. */
export const STAFF_CORRECTION_DAYS=7;
/** Only invoices still being checked. Approved invoices, claims, credits and later deliveries stay locked. */
export const stillCheckingStatuses:readonly CaseStatus[]=['CHECKING','REVIEW','HOLD'];

type Checked=Pick<InvoiceCase,'status'|'receipt'>&Partial<InvoiceCase>;
/** Accounts has not approved, claimed or credited anything on this invoice yet. */
export function stillBeingChecked(r:Checked):boolean{
 return stillCheckingStatuses.includes(r.status)&&!!r.receipt.submittedAt&&!r.claim&&!r.credits?.length&&!r.replacements?.length&&!r.laterReceipts?.length&&!r.laterDeliveryIds?.length;
}
export const correctionEnds=(submittedAt:string)=>new Date(Date.parse(submittedAt)+STAFF_CORRECTION_DAYS*86400000).toISOString();
export const hasNoCorrectionLimit=(user:{role?:string}|null|undefined)=>user?.role==='CREATOR'||user?.role==='GM';

/** Whether this person can correct the sent report now; if not, the reason and what to do next. Used by the screen and the server. */
export function correctionAccess(record:Checked,user:{role?:string}|null|undefined,now:string):{allowed:boolean;until?:string;reason?:string}{
 const at=record.receipt.submittedAt;
 if(!at)return {allowed:false,reason:'This report has not been sent yet, so you can still change it.'};
 if(record.status==='APPROVED')return {allowed:false,reason:'This invoice is already approved, so the report is locked. Ask the GM or owner to reopen the invoice first.'};
 if(record.laterReceipts?.length||record.laterDeliveryIds?.length)return {allowed:false,reason:'A later delivery is already recorded for this order, so the report is locked. Ask Accounts to correct it.'};
 if(!stillBeingChecked(record))return {allowed:false,reason:'Accounts has already started a supplier claim from this report, so it is locked. Ask Accounts to correct it.'};
 if(hasNoCorrectionLimit(user))return {allowed:true};
 const until=correctionEnds(at);
 return Date.parse(now)<=Date.parse(until)?{allowed:true,until}:{allowed:false,until,reason:'The {n} days to correct this report have passed. Ask the GM or owner to correct it.'};
}

const words:Record<string,string>={MISSING:'missing',DAMAGED:'damaged',INCORRECT:'incorrect',OUT_OF_STOCK:'out of stock'};
const lineText=(receipt:ReceiptReport,lineId:string,unit:string)=>receipt.issues.filter(i=>i.lineId===lineId&&i.kind!=='OTHER').map(i=>`${i.quantity??'?'} ${unit} ${words[i.kind]}`).sort().join(', ')||'all arrived';
/** Everything recorded about one item, so a changed note or outcome also counts as a change. */
const lineKey=(receipt:ReceiptReport,lineId:string)=>JSON.stringify(receipt.issues.filter(i=>i.lineId===lineId).map(i=>[i.kind,i.quantity,i.notes,i.actualItem||'',i.outcome||'',[...i.documentIds].sort()]).sort());
const otherText=(receipt:ReceiptReport)=>receipt.issues.filter(i=>i.kind==='OTHER').map(i=>i.notes).join('; ');

/** What changed between the report first sent and the corrected one, in plain words for Accounts. */
export function describeCorrection(record:Pick<InvoiceCase,'lines'|'documents'>,correction:ReportCorrection,next:ReceiptReport){
 const before=correction.receipt,changedLines=new Set<string>(),changes:string[]=[];
 for(const l of record.lines)if(lineKey(before,l.id)!==lineKey(next,l.id)){
  changedLines.add(l.id);const a=lineText(before,l.id,l.unit),b=lineText(next,l.id,l.unit);
  changes.push(a===b?`${l.name}: details changed (${b})`:`${l.name}: was ${a}, now ${b}`);
 }
 const a=otherText(before),b=otherText(next);
 if(a!==b)changes.push(`Other note: was "${a||'none'}", now "${b||'none'}"`);
 const isOriginal=(d:{kind:string})=>d.kind==='INVOICE'||d.kind==='DELIVERY';
 const newDocuments=activeDocuments(record).filter(d=>isOriginal(d)&&!correction.documentIds.includes(d.id));
 const removed=record.documents.filter(d=>isOriginal(d)&&d.removed&&correction.documentIds.includes(d.id));
 if(removed.length)changes.push(`${removed.length} earlier ${removed.length===1?'photo or file':'photos or files'} removed`);
 if((before.checkedByName||'')!==(next.checkedByName||''))changes.push(`Checked by: was ${before.checkedByName||'blank'}, now ${next.checkedByName||'blank'}`);
 return {changes,changedLines,newDocuments,removedDocuments:removed};
}
