import type {SimpleOrderedRow,SimpleTableMark,SimpleUnmatchedRow} from './simple-invoice-table.ts';
import {isWeightUnit,sameUnit} from './invoice-supplier-memory.ts';

/** Problem groups, in the order Accounts sees them. */
export type InvoiceIssueGroup='CONFIRM'|'QTY'|'PRICE'|'EXTRA'|'NOT_READ'|'NOT_BILLED'|'CHECK';
export const issueGroupTitles:Record<InvoiceIssueGroup,string>={
 CONFIRM:'New supplier wording: confirm once',
 QTY:'Short, missing or damaged',
 PRICE:'Price different from agreed',
 EXTRA:'Billed but not ordered',
 NOT_READ:'Not read from the invoice yet',
 NOT_BILLED:'On the order but not found on the invoice',
 CHECK:'Other checks',
};
export const issueGroupOrder:InvoiceIssueGroup[]=['CONFIRM','QTY','PRICE','EXTRA','NOT_READ','NOT_BILLED','CHECK'];

/** 20 Dec 2026: once the AI has read the invoice, an ordered item with no invoice line is "not found", not "not read yet". */
export interface IssueListOptions {readingDone?:boolean}

/** Ordered / Received / Billed for one line: the three-way check in one place. */
export interface IssueFigures {ordered:number;unit:string;received?:number;billed?:number;agreedPrice?:number;billedPrice?:number;
 /** Charged by weight: billed is a weight in this unit (e.g. 26.55 kg) and the prices are per that unit. */
 perWeight?:string}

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
 confirm?:{page:number;row:number;wording:string;quick:boolean;byWeight?:boolean};
 /**
  * 19 Dec 2026: an invoice line that is not on the order but is probably an ordered item the invoice did not
  * match (e.g. "070 - SALMON Farmed (10 fillets)" for "Salmon Fillet Farmed"). Accounts answers Yes / No on the card.
  */
 pair?:{lineId:string;lineName:string;lineUnit:string;page:number;row:number;byWeight:boolean;sameUnit:boolean};
 /** Where an extra line is on the invoice, so Accounts can say which ordered item it is ("This is…", 20 Dec 2026). */
 source?:{page:number;row:number};
 /** Product code differs: ours (catalogue / order) and theirs (printed on the invoice). */
 codeDiff?:{ours:string;theirs:string};
 /** The ordered item's invoice line is probably the extra line with this wording (shown on the Not read card). */
 pairedWith?:string;
 /** Billed above the agreed price: Accounts may propose the new price after accepting it. */
 priceRise?:{agreed:number;billed:number};
}

const pounds=(value:number)=>'£'+value.toFixed(2);
const staffWords=/^(Damage|Missing|Out of stock|Incorrect)/;

type OrderedInput=Pick<SimpleOrderedRow,'id'|'lineId'|'orderProductName'|'orderPrice'|'orderQty'|'orderUnit'|'receivePrice'|'receiveQty'|'receiveBilledQty'|'priceDiffers'|'qtyDiffers'|'codeDiffers'|'nameDiffers'|'unitNote'|'statusLabel'|'creditEstimatePence'>&Partial<Pick<SimpleOrderedRow,'packNote'|'needsMatchConfirm'|'matchReading'|'orderProductId'|'receiveProductId'|'billedPerWeight'>>&{mark:SimpleTableMark};
type ExtraInput=Pick<SimpleUnmatchedRow,'id'|'receiveProductName'|'receivePrice'|'receiveQty'|'receiveUnit'|'lineAmountPence'>&Partial<Pick<SimpleUnmatchedRow,'page'|'row'|'suggestedLineId'|'savedDecision'>>&{mark:SimpleTableMark;matchedOpt?:{name:string}};

/** One tap is safe only when the printed row is plain: quantity × price = amount, and the unit is missing or the same. */
export function quickConfirmable(reading:NonNullable<SimpleOrderedRow['matchReading']>,orderUnit:string){
 if(reading.quantity==null||reading.price==null||reading.amount==null)return false;
 if(Math.round(reading.quantity*reading.price*100)!==Math.round(reading.amount*100))return false;
 const unit=reading.unit&&reading.unit!=='Unit unclear'?reading.unit:'';
 return !unit||sameUnit(unit,orderUnit);
}

/** A row priced per kg (or other weight) for an item HTOS orders by count, whose printed amount adds up. */
export function weightConfirmable(reading:NonNullable<SimpleOrderedRow['matchReading']>,orderUnit:string){
 if(!isWeightUnit(reading.unit)||isWeightUnit(orderUnit))return false;
 if(reading.quantity==null||reading.price==null||reading.amount==null)return false;
 return Math.round(reading.quantity*reading.price*100)===Math.round(reading.amount*100);
}
function weightSentence(m:{quantity?:number;price?:number;amount?:number;unit:string;count?:number}){
 const u=m.unit.toLowerCase();
 return `${m.count!=null?m.count+', weighing ':''}${m.quantity} ${u} × ${pounds(m.price!)} per ${u} = ${pounds(m.amount!)}`;
}

/**
 * One plain sentence for why an item needs a look (18 Dec 2026), used on the Check result and in the
 * item table instead of "Marked for follow-up" or a status code.
 */
export function plainRowReason(r:Pick<SimpleOrderedRow,'orderQty'|'orderUnit'|'orderPrice'|'receiveQty'|'receiveBilledQty'|'receivePrice'|'priceDiffers'|'qtyDiffers'|'codeDiffers'|'unitNote'|'statusLabel'>&Partial<Pick<SimpleOrderedRow,'needsMatchConfirm'|'billedPerWeight'>>,opts:IssueListOptions={}):string{
 const parts:string[]=[];
 const notRead=r.receiveBilledQty==null&&r.receivePrice==null;
 if(r.receiveQty!=null&&r.receiveQty<r.orderQty)parts.push(`Short: received ${r.receiveQty} of ${r.orderQty} ${r.orderUnit}`);
 else if(r.receiveQty!=null&&r.receiveQty>r.orderQty)parts.push(`Received ${r.receiveQty}, ordered ${r.orderQty} ${r.orderUnit}`);
 const staff=r.statusLabel.split(' · ').filter(p=>/^(Damage|Out of stock|Incorrect)/.test(p)).map(p=>p.replace(/\s*\((\d+(?:\.\d+)?)\)/,' $1').toLowerCase());
 if(staff.length)parts.push('Staff reported '+staff.join(', '));
 if(notRead)parts.push(opts.readingDone?'Not found on the invoice: nothing billed for it':'Not read from the invoice yet: billed quantity and price unknown');
 else{
  if(r.billedPerWeight){if(r.receiveBilledQty!=null)parts.push(`Charged by weight: ${r.receiveBilledQty} ${r.billedPerWeight}`);}
  else if(r.receiveBilledQty!=null&&r.receiveQty!=null&&r.receiveBilledQty>r.receiveQty)parts.push(`Billed ${r.receiveBilledQty} but received ${r.receiveQty}`);
  else if(r.receiveBilledQty!=null&&r.receiveQty==null&&r.receiveBilledQty!==r.orderQty)parts.push(`Billed ${r.receiveBilledQty}, ordered ${r.orderQty}`);
  if(r.priceDiffers&&r.orderPrice!=null&&r.receivePrice!=null){const d=r.receivePrice-r.orderPrice;parts.push(`Price ${pounds(Math.abs(d))} ${d>0?'more':'less'} than agreed ${r.billedPerWeight?'per '+r.billedPerWeight:'each'}`);}
  else if(r.receivePrice==null)parts.push('Price not read from the invoice');
  else if(r.orderPrice==null)parts.push('No agreed price to compare');
 }
 if(r.codeDiffers)parts.push('Product code differs from the order');
 if(r.needsMatchConfirm)parts.push('Confirm the invoice wording is this item');
 else if(r.unitNote)parts.push(r.unitNote);
 return parts.join('. ')||'Matches the order';
}

export function orderedIssue(r:OrderedInput,opts:IssueListOptions={}):InvoiceIssueItem|null{
 const problems:string[]=[];
 const figures:IssueFigures={ordered:r.orderQty,unit:r.orderUnit,...(r.receiveQty!=null?{received:r.receiveQty}:{}),...(r.receiveBilledQty!=null?{billed:r.receiveBilledQty}:{}),...(r.orderPrice!=null?{agreedPrice:r.orderPrice}:{}),...(r.receivePrice!=null?{billedPrice:r.receivePrice}:{}),...(r.billedPerWeight?{perWeight:r.billedPerWeight}:{})};
 let group:InvoiceIssueGroup|undefined;
 let confirm:InvoiceIssueItem['confirm'];
 if(r.needsMatchConfirm&&r.matchReading){
  const m=r.matchReading,quick=quickConfirmable(m,r.orderUnit),byWeight=weightConfirmable(m,r.orderUnit);
  const unitPrinted=m.unit&&m.unit!=='Unit unclear'?` ${m.unit}`:'';
  const billed=m.quantity!=null&&m.price!=null?`: ${m.quantity}${unitPrinted} at ${pounds(m.price)}`:'';
  const packed=r.packNote&&r.receiveBilledQty!=null&&r.receivePrice!=null?` That is ${r.receiveBilledQty} ${r.orderUnit} at ${pounds(r.receivePrice)} (${r.packNote.replace(/^.*· /,'')}).`:'';
  if(byWeight)problems.push(`Invoice says "${m.name}": ${weightSentence(m)}. Is this your ${r.orderProductName}, charged by weight? You order it by ${r.orderUnit}; the supplier charges per ${m.unit.toLowerCase()}.${m.workedOut?' The weight was worked out from the total, so check it on the invoice first.':''}`);
  else problems.push(`Invoice says "${m.name}"${billed}.${packed} Is this your ${r.orderProductName} (${r.orderUnit})?`+(quick?'':packed?' Confirm the pack size once in scan review and it is remembered for next time.':' Check this row in scan review, because the unit or amount needs a closer look.'));
  confirm={page:m.page,row:m.row,wording:m.name,quick:quick||byWeight,...(byWeight?{byWeight:true}:{})};
  if(byWeight)figures.perWeight=m.unit.toLowerCase();
  group='CONFIRM';
 }
 // A weight-priced row awaiting "Yes, charged by weight": its kg figure is not a count, so only staff shortages count.
 const weightPending=!!confirm?.byWeight&&(r.receiveQty==null||r.receiveQty===r.orderQty)&&!r.statusLabel.split(' · ').some(p=>/^(Damage|Missing|Out of stock|Incorrect)/.test(p));
 if(r.qtyDiffers&&!weightPending){
  const parts=[`ordered ${r.orderQty}`];
  if(r.receiveQty!=null&&r.receiveQty!==r.orderQty)parts.push(`received ${r.receiveQty}`);
  if(r.receiveBilledQty!=null&&!r.billedPerWeight)parts.push(`billed ${r.receiveBilledQty}`);
  const staff=r.statusLabel.split(' · ').filter(p=>staffWords.test(p)).map(p=>p.replace(/\s*\((\d+(?:\.\d+)?)\)/,' $1').toLowerCase());
  problems.push(`Quantity: ${parts.join(', ')} ${r.orderUnit}`.trim()+(staff.length?`. Staff reported: ${staff.join(', ')}`:''));
  group??='QTY';
 }
 if(r.priceDiffers&&r.orderPrice!=null&&r.receivePrice!=null){
  problems.push(r.billedPerWeight?`Billed ${pounds(r.receivePrice)} per ${r.billedPerWeight}, agreed price ${pounds(r.orderPrice)} per ${r.billedPerWeight}`:`Billed ${pounds(r.receivePrice)} each, agreed price ${pounds(r.orderPrice)}`);
  group??='PRICE';
 }
 if(r.codeDiffers){
  problems.push(r.orderProductId&&r.receiveProductId?`Product code on the invoice (${r.receiveProductId}) is different from the order (${r.orderProductId})`:'Product code on the invoice is different from the order');
  group??='CHECK';
 }
 const codeDiff=r.codeDiffers&&r.orderProductId&&r.receiveProductId&&r.orderProductId!=='—'&&r.receiveProductId!=='—'?{ours:r.orderProductId,theirs:r.receiveProductId}:undefined;
 if(r.unitNote&&!confirm){problems.push(r.unitNote);group??='CHECK';}
 if(!problems.length&&r.mark==='FOLLOW'){
  const notRead=r.receiveBilledQty==null&&r.receivePrice==null;
  if(notRead&&opts.readingDone){
   const got=r.receiveQty!=null?`Staff received ${r.receiveQty} ${r.orderUnit}, but the`:'The';
   problems.push(`${got} invoice has no line for it, so nothing is billed. If the invoice shows it under another name, pick it with "This is…" under Billed but not ordered.`);
   group='NOT_BILLED';
  }else{
   problems.push(notRead?'Not read from the invoice yet: billed quantity and price unknown. Check the scan, or press Try again above.':plainRowReason(r,opts));
   group=notRead?'NOT_READ':'CHECK';
  }
 }
 if(!problems.length||!group)return null;
 const priceRise=r.priceDiffers&&r.orderPrice!=null&&r.receivePrice!=null&&r.receivePrice>r.orderPrice?{agreed:r.orderPrice,billed:r.receivePrice}:undefined;
 return {id:r.id,kind:'ORDERED',group,lineId:r.lineId,name:r.orderProductName,problems,mark:r.mark,estimatePence:r.mark==='FOLLOW'&&!confirm?r.creditEstimatePence:0,figures,...(confirm?{confirm}:{}),...(priceRise?{priceRise}:{}),...(codeDiff?{codeDiff}:{})};
}

export function extraIssue(u:ExtraInput,pair?:InvoiceIssueItem['pair']):InvoiceIssueItem{
 const billed=u.receiveQty!=null&&u.receivePrice!=null?`: billed ${u.receiveQty} ${u.receiveUnit} at ${pounds(u.receivePrice)}`.replace(/ +at/,' at'):'';
 const problems=[u.matchedOpt?`Not on the order; matched to supplier item ${u.matchedOpt.name}`:`On the invoice but not on the order${billed}`];
 if(pair)problems.push(pair.byWeight
  ?`It looks like your ${pair.lineName}, which you order by ${pair.lineUnit} but the supplier charges per ${u.receiveUnit.toLowerCase()}. Is it the same item?`
  :`It looks like your ${pair.lineName} (${pair.lineUnit}), which the invoice has not matched. Is it the same item?`);
 const source=!u.savedDecision&&!u.matchedOpt&&u.page!=null&&u.row!=null?{page:u.page,row:u.row}:undefined;
 return {id:u.id,kind:'EXTRA',group:'EXTRA',name:u.receiveProductName,problems,mark:u.mark,estimatePence:u.mark==='FOLLOW'?u.lineAmountPence:0,...(pair?{pair}:{}),...(source?{source}:{})};
}

const words=(v:string)=>new Set(v.toLowerCase().replace(/^\s*\d+\s*[-–]\s*/,'').split(/[^\p{L}\p{N}]+/u).filter(w=>w.length>2&&!/^\d+$/.test(w)).map(w=>w.replace(/(ies|es|s)$/,'')));
const shareWord=(a:string,b:string)=>{const x=words(b);return [...words(a)].some(w=>x.has(w));};
const notRead=(r:OrderedInput)=>r.receiveBilledQty==null&&r.receivePrice==null&&!r.needsMatchConfirm;

/**
 * Pairs an extra invoice line with an ordered item that has no invoice line yet: the matcher's best suggestion,
 * or the only unread ordered item when exactly one extra line is left. Only a question for Accounts, never applied.
 */
export function suggestPairs(ordered:OrderedInput[],extras:ExtraInput[]){
 const open=extras.filter(u=>!u.savedDecision&&!u.matchedOpt&&u.page!=null&&u.row!=null);
 const unread=ordered.filter(notRead);
 const pairs=new Map<string,NonNullable<InvoiceIssueItem['pair']>>();
 const used=new Set<string>();
 for(const u of open){
  let line=u.suggestedLineId?unread.find(r=>r.lineId===u.suggestedLineId):undefined;
  // The only extra line and the only unread item are offered as a pair only if their names share a word
  // (20 Dec 2026: "ROUND LECTUCE" is not the Watermelon that was not billed).
  if(!line&&open.length===1&&unread.length===1&&shareWord(u.receiveProductName,unread[0].orderProductName))line=unread[0];
  if(!line||used.has(line.lineId))continue;
  used.add(line.lineId);
  pairs.set(u.id,{lineId:line.lineId,lineName:line.orderProductName,lineUnit:line.orderUnit,page:u.page!,row:u.row!,byWeight:isWeightUnit(u.receiveUnit)&&!isWeightUnit(line.orderUnit),sameUnit:!u.receiveUnit||u.receiveUnit==='unit'||sameUnit(u.receiveUnit,line.orderUnit)});
 }
 return pairs;
}

export function invoiceIssueList(ordered:OrderedInput[],extras:ExtraInput[],opts:IssueListOptions={}){
 const pairs=suggestPairs(ordered,extras);
 const pairedName=new Map([...pairs].map(([extraId,p])=>[p.lineId,extras.find(u=>u.id===extraId)!.receiveProductName]));
 const orderedItems=ordered.map(r=>orderedIssue(r,opts)).filter((i):i is InvoiceIssueItem=>!!i).map(i=>{
  const name=i.lineId?pairedName.get(i.lineId):undefined;
  if(!name||(i.group!=='NOT_READ'&&i.group!=='NOT_BILLED'))return i;
  return {...i,pairedWith:name,problems:[`The invoice probably shows it as "${name}" under Billed but not ordered. Answer Yes there and both are sorted.`]};
 });
 const items=[...orderedItems,...extras.map(u=>extraIssue(u,pairs.get(u.id)))];
 const open=items.filter(i=>i.mark==='FOLLOW'||!!i.confirm);
 const groups=issueGroupOrder.map(group=>({group,title:issueGroupTitles[group],items:items.filter(i=>i.group===group)})).filter(g=>g.items.length);
 // Ordered items with no invoice line: the choices for "This is…" on an extra line (20 Dec 2026).
 const unbilledLines=ordered.filter(r=>notRead(r)&&!!r.lineId).map(r=>({lineId:r.lineId!,name:r.orderProductName,unit:r.orderUnit}));
 return {items,groups,unbilledLines,openCount:open.length,acceptedCount:items.length-open.length,estimatePence:open.reduce((s,i)=>s+i.estimatePence,0),allMatched:items.length===0,confirmCount:items.filter(i=>i.confirm).length};
}
