import {test} from 'node:test';
import assert from 'node:assert/strict';
import {packConversion} from '../shared/simple-invoice-table.ts';
import {rememberWording,rememberedPackSize,sanitiseMemory} from '../shared/invoice-supplier-memory.ts';
import {readingTodo} from '../shared/invoice-reading-todo.ts';
import {documentDisplayName,documentDownloadName} from '../shared/invoice-document-name.ts';

const line=(over:any={})=>({id:'l1',orderId:'o1',productId:'p-nanohana',name:'NANOHANA - RAPE FLOWER',code:'R1330',unit:'Box',ordered:4,expectedPrice:28.4,reviewed:false,resolution:'PENDING',reason:'',...over}) as any;
const reading={name:'Nanohana - Rape flower 500g',unit:'Packet',code:'N500'};
const empty={extraction:{state:'READY',warnings:[]}} as any;

test('pack size: 80 Packet × £1.42 is 4 Box × £28.40 when the totals agree',()=>{
 const p=packConversion(empty,reading,line(),80,1.42,'Packet');
 assert.ok(p);assert.equal(p!.size,20);assert.equal(p!.quantity,4);assert.equal(p!.price,28.4);assert.equal(p!.saved,false);
 assert.match(p!.note,/1 Box = 20 Packet/);
});

test('pack size is never guessed when it would hide a real price or quantity difference',()=>{
 assert.equal(packConversion(empty,reading,line(),80,1.5,'Packet'),undefined,'price rise stays visible');
 assert.equal(packConversion(empty,reading,line(),70,1.42,'Packet'),undefined,'not a whole pack');
 assert.equal(packConversion(empty,reading,line({expectedPrice:undefined}),80,1.42,'Packet'),undefined,'no agreed price, no guess');
 assert.equal(packConversion(empty,reading,line(),4,28.4,'Box'),undefined,'same unit');
 assert.equal(packConversion(empty,reading,line(),80,1.42,'Unit unclear'),undefined,'unclear unit');
});

test('a saved pack size converts later invoices, even with no agreed price, and shows a price rise',()=>{
 const memory=rememberWording([],{code:'N500',description:reading.name,unit:'Packet'},line(),'accounts','2026-12-05',20);
 const rec={extraction:{state:'READY',warnings:[],supplierMemory:memory}} as any;
 assert.equal(rememberedPackSize(rec,{code:'N500',description:reading.name.toUpperCase(),unit:'Packet'},line()),20,'supplier capitals still match');
 const p=packConversion(rec,reading,line({expectedPrice:undefined}),60,1.47,'Packet');
 assert.equal(p!.quantity,3);assert.equal(p!.price,29.4);assert.equal(p!.saved,true);
 const rise=packConversion(rec,reading,line(),80,1.5,'Packet');
 assert.equal(rise!.price,30,'converted so the £1.60 per box rise is compared fairly');
 assert.equal(sanitiseMemory(memory)[0].perOrderUnit,20);
 assert.equal(sanitiseMemory([{...memory[0],perOrderUnit:-3}])[0].perOrderUnit,undefined);
 assert.equal(rememberWording([],{code:'N500',description:reading.name,unit:'Packet'},line(),'a','b')[0].perOrderUnit,undefined);
});

test('reading warnings become a numbered plan: to-dos first, delivery-note-only items as information',()=>{
 const warnings=['No readable order reference: confirm the order manually.','This is not a confirmed invoice. Delivery quantities do not establish an invoice charge.','Invoice reference or date needs review.','Some ordered items have no document match. Absence from the document does not prove out of stock.','Handwritten note near the total.'];
 const plan=readingTodo(warnings,true);
 assert.deepEqual(plan.map(p=>p.kind),['todo','todo','info','info','info']);
 assert.equal(plan[0].jump,'UPLOAD');assert.match(plan[0].action,/Upload the supplier invoice/);
 assert.equal(plan[1].jump,'ITEMS');
 assert.equal(plan[4].why,'Handwritten note near the total.');
 const invoice=readingTodo(['Invoice reference or date needs review.','Net plus VAT does not equal the printed gross total.'],false);
 assert.deepEqual(invoice.map(p=>[p.kind,p.jump]),[['todo','TOTALS'],['todo','TOTALS']]);
});

test('documents get clear names instead of image.jpg, numbered when there are two of a kind',()=>{
 const docs=[{id:'d1',kind:'DELIVERY',name:'image.jpg',mime:'image/jpeg',uploadedAt:'2026-11-19T09:00:00Z'},{id:'d2',kind:'DELIVERY',name:'image.jpg',mime:'image/jpeg',uploadedAt:'2026-11-19T09:05:00Z'},{id:'d3',kind:'INVOICE',name:'scan.pdf',mime:'application/pdf',uploadedAt:'2026-11-20T09:00:00Z'}] as any[];
 const record={supplierName:'Tazaki Foods',documents:docs};
 assert.equal(documentDisplayName(record,docs[0]),'Tazaki Foods – Delivery note – 19 Nov 2026 (1)');
 assert.equal(documentDisplayName(record,docs[1]),'Tazaki Foods – Delivery note – 19 Nov 2026 (2)');
 assert.equal(documentDisplayName(record,docs[2]),'Tazaki Foods – Invoice – 20 Nov 2026');
 assert.equal(documentDownloadName(record,docs[2]),'Tazaki Foods – Invoice – 20 Nov 2026.pdf');
});
