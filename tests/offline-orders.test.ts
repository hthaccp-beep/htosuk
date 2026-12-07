import test from 'node:test';
import assert from 'node:assert/strict';
import {addPending,readPending,markDispatched,removePending,possibleDuplicates,orderText,dispatchLinks,orderSheetHtml,ukPhone} from '../shared/offline-orders.ts';
import {buildOrderPack,saveOrderPack,readOrderPack,clearOrderPack,ORDER_PACK_MAX_AGE_MS} from '../shared/order-pack.ts';
import {saveOrderEntry,readOfflineDetails} from '../server/order-entry-service.ts';

function memory(){const m=new Map<string,string>();return {m,getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},removeItem:(k:string)=>{m.delete(k);}};}
const order:any={id:'abcd1234-order',branchId:'branch',branchNameSnapshot:'Soho',supplierId:'supplier',supplierNameSnapshot:'Fresh Fish',orderedByUserId:'user',orderedByNameSnapshot:'Ann',createdAt:'2026-10-11T10:00:00Z',status:'PLACED',deliveryDate:'2026-10-13',
 items:[{productId:'rice',productNameSnapshot:'Rice',itemCodeSnapshot:'R1',caseQty:2,packQty:0,caseUnitSnapshot:'sack',packUnitSnapshot:'bag',casePriceSnapshot:10,packPriceSnapshot:2,vatRate:0}],manualItems:[{id:'m1',description:'Ginger <fresh>',caseQty:0,packQty:3}],comments:'Back door please'};

test('pending orders are kept per person, marked as sent another way, and removed', () => {
 const s=memory();
 addPending(s,'user',order,new Date('2026-10-11T10:00:00Z'));
 assert.equal(readPending(s,'other').length,0);
 markDispatched(s,'user',order.id,'SMS','Ann',new Date('2026-10-11T10:05:00Z'));
 const [p]=readPending(s,'user');
 assert.deepEqual(p.dispatch,{method:'SMS',at:'2026-10-11T10:05:00.000Z',byName:'Ann',queuedAt:'2026-10-11T10:00:00.000Z'});
 addPending(s,'user',order);// same order again replaces, never duplicates
 assert.equal(readPending(s,'user').length,1);
 removePending(s,'user',order.id);
 assert.equal(s.m.size,0);
});

test('order text lists every line with units, note and reference', () => {
 const text=orderText(order);
 assert.match(text,/ORDER from Soho/);
 assert.match(text,/- 2 sack x Rice \(R1\)/);
 assert.match(text,/- 3 unit x Ginger <fresh>/);
 assert.match(text,/Note: Back door please/);
 assert.match(text,/Ref: ABCD1234/);
});

test('send links use UK numbers, and a text still works with no number saved', () => {
 assert.equal(ukPhone('07700 900123'),'+447700900123');
 assert.equal(ukPhone('0044 20 7946 0000'),'+442079460000');
 const links=dispatchLinks(order,{mobileNumber:'07700900123',contactPhone:'020 7946 0000',email:'a@x.test, b@x.test'});
 assert.match(links.sms,/^sms:\+447700900123\?&body=ORDER%20from%20Soho/);
 assert.equal(links.call,'tel:+442079460000');
 assert.match(links.whatsapp,/^https:\/\/wa\.me\/447700900123\?text=/);
 assert.match(links.email,/^mailto:a%40x\.test\?subject=Order%20ABCD1234/);
 const bare=dispatchLinks(order,null);
 assert.match(bare.sms,/^sms:\?&body=/);
 assert.equal(bare.call,'');
});

test('printed sheet escapes names', () => {
 const html=orderSheetHtml(order,'Confirmed offline');
 assert.ok(html.includes('Ginger &lt;fresh&gt;'));
 assert.ok(!html.includes('<fresh>'));
});

test('same supplier, branch and delivery day already placed is flagged as a possible duplicate', () => {
 const p={order,queuedAt:'2026-10-11T10:00:00Z'};
 assert.equal(possibleDuplicates(p,[{...order,id:'other'}]).length,1);
 assert.equal(possibleDuplicates(p,[{...order,id:'other',deliveryDate:'2026-10-14'},{...order,id:'d',status:'DRAFT'},order]).length,0);
});

test('order pack keeps earlier suppliers, drops big fields, and is only for the same active person', () => {
 const s=memory();
 const user:any={id:'user',active:true,role:'STAFF',displayName:'Ann'};
 const base={currentUser:user,branches:[{id:'branch',name:'Soho'}] as any,suppliers:[{id:'a'},{id:'b'}] as any,categories:[],products:[{id:'p1',supplierId:'a',active:true,photo:'x'.repeat(5000)}] as any};
 const first=buildOrderPack(base,null,new Date('2026-10-11T10:00:00Z'))!;
 assert.equal((first.products[0] as any).photo,undefined);
 const second=buildOrderPack({...base,products:[{id:'p2',supplierId:'b',active:true}] as any},first,new Date('2026-10-11T11:00:00Z'))!;
 assert.deepEqual(second.products.map(p=>p.id).sort(),['p1','p2']);
 assert.ok(saveOrderPack(s,second));
 const now=Date.parse('2026-10-11T12:00:00Z');
 assert.equal(readOrderPack(s,'user',now)?.products.length,2);
 assert.equal(readOrderPack(s,'someone-else',now),null);
 assert.equal(readOrderPack(s,'user',Date.parse('2026-10-11T11:00:00Z')+ORDER_PACK_MAX_AGE_MS+1),null);
 assert.equal(buildOrderPack({...base,currentUser:{...user,active:false}},null),null);
 clearOrderPack(s);
 assert.equal(readOrderPack(s,'user',now),null);
});

// Server: recording an offline order
const now=new Date('2026-10-13T09:00:00Z');// delivery day: too late to order now, fine when confirmed offline yesterday
const supplier:any={id:'supplier',name:'Fresh Fish',active:true,allBranches:true,deliveryRules:{default:[0,1,2,3,4,5,6]},email:'s@x.test'};
function database(){
 const data:Record<string,any>={'users/user':{id:'user',displayName:'Ann',active:true,role:'STAFF',branchId:'branch'},'branches/branch':{id:'branch',name:'Soho',active:true},'suppliers/supplier':supplier,'products/rice':{id:'rice',name:'Rice',supplierId:'supplier',active:true,casePrice:12,packPrice:2}};
 const tx={get:async(r:any)=>({data:()=>data[r.path],exists:!!data[r.path]}),set:(r:any,v:any)=>{data[r.path]=v;}};
 return {data,collection:(c:string)=>({doc:(id:string)=>({path:c+'/'+id})}),runTransaction:async(fn:any)=>fn(tx)};
}
const line={productId:'rice',productNameSnapshot:'Rice',caseQty:1,packQty:0,casePriceSnapshot:10,packPriceSnapshot:2,vatRate:0};
const input={...order,id:'offline-1',items:[line],manualItems:[],comments:''};

test('offline order is checked against when it was confirmed, keeps current prices, and records how it was sent', async () => {
 const db=database();
 await assert.rejects(saveOrderEntry(db,'user',{mode:'create',order:input},now),/./);// online rules: delivery day already passed or prices changed
 const r=await saveOrderEntry(db,'user',{mode:'create',order:input,offline:{queuedAt:'2026-10-12T10:00:00Z',method:'SMS',at:'2026-10-12T10:02:00Z',byName:'Ann'}},now);
 assert.equal(r.order.status,'PLACED');
 assert.equal(r.order.createdAt,'2026-10-12T10:00:00.000Z');
 assert.deepEqual(r.order.offlineDispatch,{queuedAt:'2026-10-12T10:00:00.000Z',method:'SMS',at:'2026-10-12T10:02:00.000Z',byName:'Ann'});
 assert.equal(r.order.items[0].casePriceSnapshot,12);
 assert.equal(r.order.emailStatus,'SKIPPED');
 // Repeating the same request (for example after a dropped connection) does not record it twice.
 const again=await saveOrderEntry(db,'user',{mode:'create',order:input,offline:{queuedAt:'2026-10-12T10:00:00Z',method:'SMS',at:'2026-10-12T10:02:00Z',byName:'Ann'}},now);
 assert.equal(again.order.id,'offline-1');
});

test('offline details are validated', () => {
 assert.equal(readOfflineDetails(undefined,now),null);
 assert.throws(()=>readOfflineDetails({queuedAt:'2026-10-09T08:00:00Z'},now),/more than 3 days old/);
 assert.throws(()=>readOfflineDetails({queuedAt:'2026-10-14T08:00:00Z'},now),/Invalid offline order time/);
 assert.throws(()=>readOfflineDetails({queuedAt:'2026-10-12T08:00:00Z',method:'FAX',at:'2026-10-12T08:00:00Z',byName:'Ann'},now),/Invalid offline sending/);
 assert.deepEqual(readOfflineDetails({queuedAt:'2026-10-12T08:00:00Z'},now),{queuedAt:'2026-10-12T08:00:00.000Z'});
});
