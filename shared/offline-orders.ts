// Orders confirmed with no internet. They wait on this device as "Pending (offline)" until they are
// either recorded as sent another way, or the person chooses how to send them once the internet is back.
// HTOS never sends a pending order by itself, so a supplier never gets the same order twice.
import type {OrderRecord,Supplier} from '../types.ts';
import {orderReference} from './order-reference.ts';
import {withDeliverySlot} from '../utils/deliveryScheduler.ts';

export type DispatchMethod='SMS'|'PHONE'|'PRINT'|'WHATSAPP'|'EMAIL_APP';
export type OfflineDispatch={method:DispatchMethod;at:string;byName:string;queuedAt:string};
export type PendingOrder={order:OrderRecord;queuedAt:string;dispatch?:OfflineDispatch;error?:string};

export const DISPATCH_LABEL:Record<DispatchMethod,string>={SMS:'text message',PHONE:'phone call',PRINT:'printed order',WHATSAPP:'WhatsApp',EMAIL_APP:'email from the phone'};
export const DISPATCH_METHODS=Object.keys(DISPATCH_LABEL) as DispatchMethod[];
/** An offline order must be recorded within 3 days, or it is treated as stale and needs a fresh order. */
export const OFFLINE_ORDER_MAX_AGE_MS=72*3600_000;

export type KeyValueStore={getItem(k:string):string|null;setItem(k:string,v:string):void;removeItem(k:string):void};
const key=(uid:string)=>`htos-offline-orders:${uid}`;

export function readPending(store:KeyValueStore,uid:string):PendingOrder[]{
 try{const v=JSON.parse(store.getItem(key(uid))||'[]');return Array.isArray(v)?v.filter(p=>p&&p.order&&typeof p.order.id==='string'):[];}catch{return [];}
}
export function writePending(store:KeyValueStore,uid:string,list:PendingOrder[]){
 if(list.length)store.setItem(key(uid),JSON.stringify(list));else store.removeItem(key(uid));
}
export function addPending(store:KeyValueStore,uid:string,order:OrderRecord,now=new Date()):PendingOrder{
 const list=readPending(store,uid).filter(p=>p.order.id!==order.id);
 const entry={order,queuedAt:now.toISOString()};
 writePending(store,uid,[...list,entry]);
 return entry;
}
export function markDispatched(store:KeyValueStore,uid:string,orderId:string,method:DispatchMethod,byName:string,now=new Date()){
 writePending(store,uid,readPending(store,uid).map(p=>p.order.id===orderId?{...p,dispatch:{method,at:now.toISOString(),byName,queuedAt:p.queuedAt},error:undefined}:p));
}
export function removePending(store:KeyValueStore,uid:string,orderId:string){writePending(store,uid,readPending(store,uid).filter(p=>p.order.id!==orderId));}
export function setPendingError(store:KeyValueStore,uid:string,orderId:string,error:string){writePending(store,uid,readPending(store,uid).map(p=>p.order.id===orderId?{...p,error}:p));}

/** Orders for the same branch, supplier and delivery day: the second one is flagged before it is recorded. */
export function possibleDuplicates(pending:PendingOrder,others:OrderRecord[]){
 const o=pending.order;
 return others.filter(x=>x.id!==o.id&&x.status==='PLACED'&&x.branchId===o.branchId&&x.supplierId===o.supplierId&&x.deliveryDate===o.deliveryDate&&(x.deliverySlot||'')===(o.deliverySlot||''));
}

const qty=(caseQty:number,packQty:number,caseUnit?:string,packUnit?:string)=>[caseQty>0?`${caseQty} ${caseUnit||'case'}`:'',packQty>0?`${packQty} ${packUnit||'unit'}`:''].filter(Boolean).join(' + ');
const ukDate=(iso:string)=>iso?new Date(iso+(iso.length===10?'T12:00:00':'')).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}):'ASAP';

/** Plain text of the order, used for text messages, WhatsApp, email and reading out on the phone. */
export function orderText(order:OrderRecord){
 const lines=[`ORDER from ${order.branchNameSnapshot}`,`To: ${order.supplierNameSnapshot}`,`Delivery: ${withDeliverySlot(ukDate(order.deliveryDate||""),order.deliverySlot,true)}`,`Ref: ${orderReference(order.id)}`,''];
 for(const i of order.items)lines.push(`- ${qty(i.caseQty,i.packQty,i.caseUnitSnapshot,i.packUnitSnapshot)} x ${i.productNameSnapshot}${i.itemCodeSnapshot?` (${i.itemCodeSnapshot})`:''}`);
 for(const m of order.manualItems||[])lines.push(`- ${qty(m.caseQty,m.packQty,m.caseUnitSnapshot,m.packUnitSnapshot)} x ${m.description}`);
 if(order.comments?.trim())lines.push('',`Note: ${order.comments.trim()}`);
 lines.push('',`Ordered by ${order.orderedByNameSnapshot}`);
 return lines.join('\n');
}

export function ukPhone(raw?:string){
 const digits=String(raw||'').replace(/[^\d+]/g,'');
 if(!digits)return '';
 if(digits.startsWith('+'))return digits;
 if(digits.startsWith('00'))return '+'+digits.slice(2);
 if(digits.startsWith('0'))return '+44'+digits.slice(1);
 if(digits.startsWith('44'))return '+'+digits;
 return digits;
}

/** Links that hand the order to the phone's own apps. Text messages need only phone signal, not internet. */
export function dispatchLinks(order:OrderRecord,supplier?:Pick<Supplier,'mobileNumber'|'contactPhone'|'email'|'contactEmail'>|null){
 const text=orderText(order),body=encodeURIComponent(text);
 const mobile=ukPhone(supplier?.mobileNumber||supplier?.contactPhone),phone=ukPhone(supplier?.contactPhone||supplier?.mobileNumber);
 const email=String(supplier?.contactEmail||supplier?.email||'').split(',')[0].trim();
 return {
  text,
  sms:`sms:${mobile}?&body=${body}`,
  call:phone?`tel:${phone}`:'',
  whatsapp:mobile?`https://wa.me/${mobile.replace(/^\+/,'')}?text=${body}`:`https://wa.me/?text=${body}`,
  email:`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Order ${orderReference(order.id)} - ${order.branchNameSnapshot}`)}&body=${body}`,
  phoneLabel:phone,mobileLabel:mobile,emailLabel:email,
 };
}

/** A printable order sheet (opened in a new window and printed; works with no internet). */
export function orderSheetHtml(order:OrderRecord,pendingNote:string){
 const esc=(s:unknown)=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]!));
 const rows=[...order.items.map(i=>[i.productNameSnapshot,i.itemCodeSnapshot||'',qty(i.caseQty,i.packQty,i.caseUnitSnapshot,i.packUnitSnapshot)]),...(order.manualItems||[]).map(m=>[m.description,'',qty(m.caseQty,m.packQty,m.caseUnitSnapshot,m.packUnitSnapshot)])];
 return `<!doctype html><html><head><meta charset="utf-8"><title>Order ${esc(orderReference(order.id))}</title><style>body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:12px}td,th{border:1px solid #999;padding:6px;text-align:left}p{margin:2px 0}.note{margin-top:12px;padding:8px;border:1px dashed #999}</style></head><body>
<h1>Order from ${esc(order.branchNameSnapshot)}</h1><p><b>Supplier:</b> ${esc(order.supplierNameSnapshot)}</p><p><b>Delivery:</b> ${esc(withDeliverySlot(ukDate(order.deliveryDate||""),order.deliverySlot,true))}</p><p><b>Ref:</b> ${esc(orderReference(order.id))}</p><p><b>Ordered by:</b> ${esc(order.orderedByNameSnapshot)}</p>
<table><thead><tr><th>Item</th><th>Code</th><th>Quantity</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('')}</tbody></table>
${order.comments?.trim()?`<p class="note"><b>Note:</b> ${esc(order.comments)}</p>`:''}<p class="note">${esc(pendingNote)}</p></body></html>`;
}
