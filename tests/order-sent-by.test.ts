import {test} from 'node:test';
import assert from 'node:assert/strict';
import {saveOrderEntry} from '../server/order-entry-service.ts';
import {orderOwner,orderPeople,orderedByText} from '../shared/order-people.ts';
import {renderPurchaseOrderEmail} from '../shared/order-email-template.ts';
import {generateWhatsAppLink} from '../utils/whatsapp.ts';
import {orderWithoutPrices} from '../shared/price-visibility.ts';

const now=new Date('2026-10-11T12:00:00Z');
const supplier:any={id:'supplier',name:'Kitchen',active:true,allBranches:true,deliveryRules:{default:[0,1,2,3,4,5,6]},email:'supplier@example.test'};
const branch:any={id:'branch',name:'Ordering branch',active:true,contactPerson:'Branch Manager'};
const staff:any={id:'staff',displayName:'Ken',active:true,role:'STAFF',branchId:'branch'};
const manager:any={id:'manager',displayName:'Mei',active:true,role:'MANAGER',branchId:'branch'};
const item:any={productId:'rice',productNameSnapshot:'Rice',caseQty:1,packQty:0,casePriceSnapshot:10,packPriceSnapshot:2,vatRate:0};
const base:any={id:'order',branchId:'branch',supplierId:'supplier',orderedByUserId:'staff',createdAt:now.toISOString(),deliveryDate:'2026-10-14',items:[item],manualItems:[],comments:''};
function database(){
 const data:Record<string,any>={'users/staff':staff,'users/manager':manager,'branches/branch':branch,'suppliers/supplier':supplier,'products/rice':{id:'rice',name:'Rice',supplierId:'supplier',active:true,casePrice:10,packPrice:2}};
 const tx={get:async(r:any)=>({data:()=>data[r.path],exists:!!data[r.path]}),set:(r:any,v:any)=>{data[r.path]=v;}};
 return {data,collection:(c:string)=>({doc:(id:string)=>({path:c+'/'+id})}),runTransaction:async(fn:any)=>fn(tx)};
}

test('placing an order saves who sent it from their own login',async()=>{
 const db=database();
 await saveOrderEntry(db,'staff',{mode:'create',order:{...base,status:'PLACED',orderedByEnteredName:'Ken'}},now);
 const saved=db.data['orders/order'];
 assert.equal(saved.sentByUserId,'staff');assert.equal(saved.sentByNameSnapshot,'Ken');assert.equal(saved.sentAt,now.toISOString());
 assert.equal(orderedByText(saved),'Ken');
});

test('a draft keeps no sender; a manager sending it is shown beside the creator',async()=>{
 const db=database();
 await saveOrderEntry(db,'staff',{mode:'create',order:{...base,status:'DRAFT'}},now);
 assert.equal(db.data['orders/order'].sentByUserId,undefined);
 await saveOrderEntry(db,'manager',{mode:'edit',expectedRevision:1,order:{...base,status:'PLACED',orderedByEnteredName:'Mei'}},now);
 const saved=db.data['orders/order'];
 assert.equal(saved.orderedByNameSnapshot,'Ken');assert.equal(saved.sentByNameSnapshot,'Mei');
 assert.deepEqual(orderPeople(saved),{createdBy:'Ken',sentBy:'Mei'});
 assert.equal(orderedByText({...saved,orderedByEnteredName:undefined}),'Ken (sent by Mei)','orders from before 9.65');
 assert.deepEqual(orderOwner(saved),{name:'Mei',typed:true,signedInAs:'',startedBy:'Ken'});
 assert.equal(orderWithoutPrices(saved).sentByNameSnapshot,'Mei','staff without price access still see who sent it');
});

test('older orders with no sender still show the person who ordered',()=>{
 assert.equal(orderedByText({orderedByUserId:'a',orderedByNameSnapshot:'Ken'}),'Ken');
 assert.equal(orderedByText({}),'');
});

test('Ordered by is internal: supplier email and WhatsApp never show it',()=>{
 const order:any={...base,status:'PLACED',branchNameSnapshot:'Ordering branch',supplierNameSnapshot:'Kitchen',orderedByNameSnapshot:'Ken',sentByUserId:'manager',sentByNameSnapshot:'Mei',orderedByEnteredName:'Kenny Lee'};
 const html=renderPurchaseOrderEmail(order,branch,supplier);
 assert.doesNotMatch(html,/Ordered by|Kenny Lee|sent by/);
 assert.match(html,/<strong>Contact Person:<\/strong> Branch Manager/);
 const text=decodeURIComponent(generateWhatsAppLink(order,branch,'07700900000').split('text=')[1]);
 assert.doesNotMatch(text,/Ordered by|Kenny Lee|sent by/);
});

test('the name typed on Review order is saved and shown as Ordered by',async()=>{
 const db=database();
 await saveOrderEntry(db,'staff',{mode:'create',order:{...base,status:'PLACED',orderedByEnteredName:'  Kenny\u0007  Lee '}},now);
 const saved=db.data['orders/order'];
 assert.equal(saved.orderedByEnteredName,'Kenny Lee');
 assert.equal(orderedByText(saved),'Kenny Lee');
 assert.deepEqual(orderOwner(saved),{name:'Kenny Lee',typed:true,signedInAs:'Ken',startedBy:''});
 assert.equal(orderWithoutPrices(saved).orderedByEnteredName,'Kenny Lee');
});

test('typed name: too long is refused, drafts ignore it, sending without a name is refused',async()=>{
 const db=database();
 await assert.rejects(saveOrderEntry(db,'staff',{mode:'create',order:{...base,status:'PLACED',orderedByEnteredName:'x'.repeat(81)}},now),/at most 80/);
 await saveOrderEntry(db,'staff',{mode:'create',order:{...base,status:'DRAFT',orderedByEnteredName:'Ken'}},now);
 assert.equal(db.data['orders/order'].orderedByEnteredName,undefined);
 await saveOrderEntry(db,'manager',{mode:'edit',expectedRevision:1,order:{...base,status:'PLACED',orderedByEnteredName:'mei'}},now);
 assert.deepEqual(orderOwner(db.data['orders/order']),{name:'mei',typed:true,signedInAs:'',startedBy:'Ken'});
 const other=database();
 for(const name of [undefined,'','   ',42]) await assert.rejects(saveOrderEntry(other,'staff',{mode:'create',order:{...base,status:'PLACED',orderedByEnteredName:name}},now),/Type your name/);
 assert.equal(other.data['orders/order'],undefined,'nothing is saved or sent without a name');
});

test('only an offline order queued before 9.65 may arrive without a typed name',async()=>{
 const later=new Date('2026-12-11T09:00:00Z');
 const db=database();
 await saveOrderEntry(db,'staff',{mode:'create',order:{...base,status:'PLACED',deliveryDate:'2026-12-14'},offline:{queuedAt:'2026-12-10T12:00:00Z'}},later);
 assert.equal(orderedByText(db.data['orders/order']),'Ken');
 const after=database();
 await assert.rejects(saveOrderEntry(after,'staff',{mode:'create',order:{...base,status:'PLACED',deliveryDate:'2026-12-14'},offline:{queuedAt:'2026-12-10T15:00:00Z'}},later),/Type your name/);
});
