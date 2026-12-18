import type {SimpleOrderedRow,SimpleTableMark,SimpleUnmatchedRow} from './simple-invoice-table.ts';
import {sameUnit} from './invoice-supplier-memory.ts';

/** Problem groups, in the order Accounts sees them. */
export type InvoiceIssueGroup='CONFIRM'|'QTY'|'PRICE'|'EXTRA'|'NOT_READ'|'CHECK';
export const issueGroupTitles:Record<InvoiceIssueGroup,string>={
 CONFIRM:'New supplier wording: confirm once',
 QTY:'Short, missing or damaged',
 PRICE:'Price different from agreed',
 EXTRA:'Billed but not ordered',
 NOT_READ:'Not read from the invoice yet',
 CHECK:'Other checks',
};
export const issueGroupOrder:InvoiceIssueGroup[]=['CONFIRM','QTY','PRICE','EXTRA','NOT_READ','CHECK'];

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

/**
 * One plain sentence for why an item needs a look (18 Dec 2026), used on the Check result and in the
 * item table instead of "Marked for follow-up" or a status code.
 */
export function plainRowReason(r:Pick<SimpleOrderedRow,'orderQty'|'orderUnit'|'orderPrice'|'receiveQty'|'receiveBilledQty'|'receivePrice'|'priceDiffers'|'qtyDiffers'|'codeDiffers'|'unitNote'|'statusLabel'>&Partial<Pick<SimpleOrderedRow,'needsMatchConfirm'>>):string{
 const parts:string[]=[];
 const notRead=r.receiveBilledQty==null&&r.receivePrice==null;
 if(r.receiveQty!=null&&r.receiveQty<r.orderQty)parts.push(`Short: received ${r.receiveQty} of ${r.orderQty} ${r.orderUnit}`);
 else if(r.receiveQty!=null&&r.receiveQty>r.orderQty)parts.push(`Received ${r.receiveQty}, ordered ${r.orderQty} ${r.orderUnit}`);
 const staff=r.statusLabel.split(' · ').filter(p=>/^(Damage|Out of stock|Incorrect)/.test(p)).map(p=>p.replace(/\s*\((\d+(?:\.\d+)?)\)/,' $1').toLowerCase());
 if(staff.length)parts.push('Staff reported '+staff.join(', '));
 if(notRead)parts.push('Not read from the invoice yet: billed quantity and price unknown');
 else{
  if(r.receiveBilledQty!=null&&r.receiveQty!=null&&r.receiveBilledQty>r.receiveQty)parts.push(`Billed ${r.receiveBilledQty} but received ${r.receiveQty}`);
  else if(r.receiveBilledQty!=null&&r.receiveQty==null&&r.receiveBilledQty!==r.orderQty)parts.push(`Billed ${r.receiveBilledQty}, ordered ${r.orderQty}`);
  if(r.priceDiffers&&r.orderPrice!=null&&r.receivePrice!=null){const d=r.receivePrice-r.orderPrice;parts.push(`Price ${pounds(Math.abs(d))} ${d>0?'more':'less'} than agreed each`);}
  else if(r.receivePrice==null)parts.push('Price not read from the invoice');
  else if(r.orderPrice==null)parts.push('No agreed price to compare');
 }
 if(r.codeDiffers)parts.push('Product code differs from the order');
 if(r.needsMatchConfirm)parts.push('Confirm the invoice wording is this item');
 else if(r.unitNote)parts.push(r.unitNote);
 return parts.join('. ')||'Matches the order';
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
 if(!problems.length&&r.mark==='FOLLOW'){
  const notRead=r.receiveBilledQty==null&&r.receivePrice==null;
  problems.push(notRead?'Not read from the invoice yet: billed quantity and price unknown. Check the scan, or press Try again above.':plainRowReason(r));
  group=notRead?'NOT_READ':'CHECK';
 }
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
