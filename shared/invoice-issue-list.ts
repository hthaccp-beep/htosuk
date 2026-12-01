import type {SimpleOrderedRow,SimpleTableMark,SimpleUnmatchedRow} from './simple-invoice-table.ts';

/** One plain-English problem for Accounts, built from the same rows as the full check table. */
export interface InvoiceIssueItem {
 id:string;
 kind:'ORDERED'|'EXTRA';
 name:string;
 problems:string[];
 mark:SimpleTableMark;
 estimatePence:number;
}

const pounds=(value:number)=>'£'+value.toFixed(2);
const staffWords=/^(Damage|Missing|Out of stock|Incorrect)/;

type OrderedInput=Pick<SimpleOrderedRow,'id'|'orderProductName'|'orderPrice'|'orderQty'|'orderUnit'|'receivePrice'|'receiveQty'|'receiveBilledQty'|'priceDiffers'|'qtyDiffers'|'codeDiffers'|'nameDiffers'|'unitNote'|'statusLabel'|'creditEstimatePence'>&{mark:SimpleTableMark};
type ExtraInput=Pick<SimpleUnmatchedRow,'id'|'receiveProductName'|'receivePrice'|'receiveQty'|'receiveUnit'|'lineAmountPence'>&{mark:SimpleTableMark;matchedOpt?:{name:string}};

export function orderedIssue(r:OrderedInput):InvoiceIssueItem|null{
 const problems:string[]=[];
 if(r.priceDiffers&&r.orderPrice!=null&&r.receivePrice!=null)problems.push(`Billed ${pounds(r.receivePrice)} each, agreed price ${pounds(r.orderPrice)}`);
 if(r.qtyDiffers){
  const parts=[`ordered ${r.orderQty}`];
  if(r.receiveQty!=null&&r.receiveQty!==r.orderQty)parts.push(`received ${r.receiveQty}`);
  if(r.receiveBilledQty!=null)parts.push(`billed ${r.receiveBilledQty}`);
  const staff=r.statusLabel.split(' · ').filter(p=>staffWords.test(p)).map(p=>p.replace(/\s*\((\d+(?:\.\d+)?)\)/,' $1').toLowerCase());
  problems.push(`Quantity: ${parts.join(', ')} ${r.orderUnit}`.trim()+(staff.length?`. Staff reported: ${staff.join(', ')}`:''));
 }
 if(r.codeDiffers||r.nameDiffers)problems.push('Product code or name on the invoice is different from the order');
 if(r.unitNote)problems.push(r.unitNote);
 if(!problems.length&&r.mark==='FOLLOW')problems.push('Marked for follow-up');
 if(!problems.length)return null;
 return {id:r.id,kind:'ORDERED',name:r.orderProductName,problems,mark:r.mark,estimatePence:r.mark==='FOLLOW'?r.creditEstimatePence:0};
}

export function extraIssue(u:ExtraInput):InvoiceIssueItem{
 const billed=u.receiveQty!=null&&u.receivePrice!=null?`: billed ${u.receiveQty} ${u.receiveUnit} at ${pounds(u.receivePrice)}`.replace(/ +at/,' at'):'';
 const problems=[u.matchedOpt?`Not on the order; matched to supplier item ${u.matchedOpt.name}`:`On the invoice but not on the order${billed}`];
 return {id:u.id,kind:'EXTRA',name:u.receiveProductName,problems,mark:u.mark,estimatePence:u.mark==='FOLLOW'?u.lineAmountPence:0};
}

export function invoiceIssueList(ordered:OrderedInput[],extras:ExtraInput[]){
 const items=[...ordered.map(orderedIssue).filter((i):i is InvoiceIssueItem=>!!i),...extras.map(extraIssue)];
 const open=items.filter(i=>i.mark==='FOLLOW');
 return {items,openCount:open.length,acceptedCount:items.length-open.length,estimatePence:open.reduce((s,i)=>s+i.estimatePence,0),allMatched:items.length===0};
}
