import type {SimpleOrderedRow,SimpleTableMark,SimpleUnmatchedRow} from './simple-invoice-table.ts';
import {sameUnit} from './invoice-supplier-memory.ts';

/** Problem groups, in the order Accounts sees them. */
export type InvoiceIssueGroup='CONFIRM'|'QTY'|'PRICE'|'EXTRA'|'CHECK';
export const issueGroupTitles:Record<InvoiceIssueGroup,string>={
 CONFIRM:'New supplier wording: confirm once',
 QTY:'Short, missing or damaged',
 PRICE:'Price different from agreed',
 EXTRA:'Billed but not ordered',
 CHECK:'Other checks',
};
export const issueGroupOrder:InvoiceIssueGroup[]=['CONFIRM','QTY','PRICE','EXTRA','CHECK'];

/** Ordered / Received / Billed for one line: the three-way check in one place. */
export interface IssueFigures {ordered:number;unit:string;received?:number;billed?:number;agreedPrice?:number;billedPrice?:number}

/** One plain-English problem for Accounts, built from the same rows as the full check table. */
export interface InvoiceIssueItem {
 id:string;
 kind:'ORDERED'|'EXTRA';
 group:InvoiceIssueGroup;
 lineId?:string;
 name:string;
 problems:string[];
 mark:SimpleTableMark;
 estimatePence:number;
 figures?:IssueFigures;
 /** First-time pairing of supplier wording with an ordered item. quick = one tap can confirm it. */
 confirm?:{page:number;row:number;wording:string;quick:boolean};
 /** Billed above the agreed price: Accounts may propose the new price after accepting it. */
 priceRise?:{agreed:number;billed:number};
}

const pounds=(value:number)=>'£'+value.toFixed(2);
const staffWords=/^(Damage|Missing|Out of stock|Incorrect)/;

type OrderedInput=Pick<SimpleOrderedRow,'id'|'lineId'|'orderProductName'|'orderPrice'|'orderQty'|'orderUnit'|'receivePrice'|'receiveQty'|'receiveBilledQty'|'priceDiffers'|'qtyDiffers'|'codeDiffers'|'nameDiffers'|'unitNote'|'statusLabel'|'creditEstimatePence'>&Partial<Pick<SimpleOrderedRow,'packNote'|'needsMatchConfirm'|'matchReading'|'orderProductId'|'receiveProductId'>>&{mark:SimpleTableMark};
type ExtraInput=Pick<SimpleUnmatchedRow,'id'|'receiveProductName'|'receivePrice'|'receiveQty'|'receiveUnit'|'lineAmountPence'>&{mark:SimpleTableMark;matchedOpt?:{name:string}};

/** One tap is safe only when the printed row is plain: quantity × price = amount, and the unit is missing or the same. */
export function quickConfirmable(reading:NonNullable<SimpleOrderedRow['matchReading']>,orderUnit:string){
 if(reading.quantity==null||reading.price==null||reading.amount==null)return false;
 if(Math.round(reading.quantity*reading.price*100)!==Math.round(reading.amount*100))return false;
 const unit=reading.unit&&reading.unit!=='Unit unclear'?reading.unit:'';
 return !unit||sameUnit(unit,orderUnit);
}

export function orderedIssue(r:OrderedInput):InvoiceIssueItem|null{
 const problems:string[]=[];
 const figures:IssueFigures={ordered:r.orderQty,unit:r.orderUnit,...(r.receiveQty!=null?{received:r.receiveQty}:{}),...(r.receiveBilledQty!=null?{billed:r.receiveBilledQty}:{}),...(r.orderPrice!=null?{agreedPrice:r.orderPrice}:{}),...(r.receivePrice!=null?{billedPrice:r.receivePrice}:{})};
 let group:InvoiceIssueGroup|undefined;
 let confirm:InvoiceIssueItem['confirm'];
 if(r.needsMatchConfirm&&r.matchReading){
  const m=r.matchReading,quick=quickConfirmable(m,r.orderUnit);
  const unitPrinted=m.unit&&m.unit!=='Unit unclear'?` ${m.unit}`:'';
  const billed=m.quantity!=null&&m.price!=null?`: ${m.quantity}${unitPrinted} at ${pounds(m.price)}`:'';
  const packed=r.packNote&&r.receiveBilledQty!=null&&r.receivePrice!=null?` That is ${r.receiveBilledQty} ${r.orderUnit} at ${pounds(r.receivePrice)} (${r.packNote.replace(/^.*· /,'')}).`:'';
  problems.push(`Invoice says "${m.name}"${billed}.${packed} Is this your ${r.orderProductName} (${r.orderUnit})?`+(quick?'':packed?' Confirm the pack size once in scan review and it is remembered for next time.':' Check this row in scan review, because the unit or amount needs a closer look.'));
  confirm={page:m.page,row:m.row,wording:m.name,quick};
  group='CONFIRM';
 }
 if(r.qtyDiffers){
  const parts=[`ordered ${r.orderQty}`];
  if(r.receiveQty!=null&&r.receiveQty!==r.orderQty)parts.push(`received ${r.receiveQty}`);
  if(r.receiveBilledQty!=null)parts.push(`billed ${r.receiveBilledQty}`);
  const staff=r.statusLabel.split(' · ').filter(p=>staffWords.test(p)).map(p=>p.replace(/\s*\((\d+(?:\.\d+)?)\)/,' $1').toLowerCase());
  problems.push(`Quantity: ${parts.join(', ')} ${r.orderUnit}`.trim()+(staff.length?`. Staff reported: ${staff.join(', ')}`:''));
  group??='QTY';
 }
 if(r.priceDiffers&&r.orderPrice!=null&&r.receivePrice!=null){
  problems.push(`Billed ${pounds(r.receivePrice)} each, agreed price ${pounds(r.orderPrice)}`);
  group??='PRICE';
 }
 if(r.codeDiffers){
  problems.push(r.orderProductId&&r.receiveProductId?`Product code on the invoice (${r.receiveProductId}) is different from the order (${r.orderProductId})`:'Product code on the invoice is different from the order');
  group??='CHECK';
 }
 if(r.unitNote&&!confirm){problems.push(r.unitNote);group??='CHECK';}
 if(!problems.length&&r.mark==='FOLLOW'){problems.push('Marked for follow-up');group='CHECK';}
 if(!problems.length||!group)return null;
 const priceRise=r.priceDiffers&&r.orderPrice!=null&&r.receivePrice!=null&&r.receivePrice>r.orderPrice?{agreed:r.orderPrice,billed:r.receivePrice}:undefined;
 return {id:r.id,kind:'ORDERED',group,lineId:r.lineId,name:r.orderProductName,problems,mark:r.mark,estimatePence:r.mark==='FOLLOW'&&!confirm?r.creditEstimatePence:0,figures,...(confirm?{confirm}:{}),...(priceRise?{priceRise}:{})};
}

export function extraIssue(u:ExtraInput):InvoiceIssueItem{
 const billed=u.receiveQty!=null&&u.receivePrice!=null?`: billed ${u.receiveQty} ${u.receiveUnit} at ${pounds(u.receivePrice)}`.replace(/ +at/,' at'):'';
 const problems=[u.matchedOpt?`Not on the order; matched to supplier item ${u.matchedOpt.name}`:`On the invoice but not on the order${billed}`];
 return {id:u.id,kind:'EXTRA',group:'EXTRA',name:u.receiveProductName,problems,mark:u.mark,estimatePence:u.mark==='FOLLOW'?u.lineAmountPence:0};
}

export function invoiceIssueList(ordered:OrderedInput[],extras:ExtraInput[]){
 const items=[...ordered.map(orderedIssue).filter((i):i is InvoiceIssueItem=>!!i),...extras.map(extraIssue)];
 const open=items.filter(i=>i.mark==='FOLLOW'||!!i.confirm);
 const groups=issueGroupOrder.map(group=>({group,title:issueGroupTitles[group],items:items.filter(i=>i.group===group)})).filter(g=>g.items.length);
 return {items,groups,openCount:open.length,acceptedCount:items.length-open.length,estimatePence:open.reduce((s,i)=>s+i.estimatePence,0),allMatched:items.length===0,confirmCount:items.filter(i=>i.confirm).length};
}
