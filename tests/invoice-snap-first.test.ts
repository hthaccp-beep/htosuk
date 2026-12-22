import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {rankOrdersForInvoice,confidentMatch,nameSimilarity,invoiceDateKey} from '../shared/invoice-order-match.ts';
import {identifyInvoicePhoto,cleanIdentity} from '../server/invoice-identify.ts';
import {processingStep,processingSummaries} from '../shared/invoice-receipt-summary.ts';
import {clickZoom,nextZoom} from '../app/htos/InvoiceViewer.tsx';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sampleStaff} from './fixtures/invoice-workflow.ts';

// Dext-style options 3 and 4 (owner, 22 Dec 2026).
const orders=[
 {id:'aaaa1111-0000-4000-8000-000000000001',supplierName:'T&S Enterprise (Atariya)',branchName:'HT4 Aldgate',deliveryDate:'2026-12-18',createdAt:'2026-12-17T10:00:00Z'},
 {id:'bbbb2222-0000-4000-8000-000000000002',supplierName:'Harro Foods Ltd',branchName:'HT4 Aldgate',deliveryDate:'2026-12-18',createdAt:'2026-12-17T11:00:00Z'},
 {id:'cccc3333-0000-4000-8000-000000000003',supplierName:'JFC (UK) Limited',branchName:'HT4 Aldgate',deliveryDate:'2026-12-19',createdAt:'2026-12-18T09:00:00Z'},
];

test('supplier names match despite Ltd, brackets and spacing',()=>{
 assert.ok(nameSimilarity('T & S ENTERPRISE LTD','T&S Enterprise (Atariya)')>=0.5);
 assert.ok(nameSimilarity('HARRO FOODS LIMITED','Harro Foods Ltd')>=0.9);
 assert.equal(nameSimilarity('Harro Foods','JFC (UK) Limited'),0);
});

test('common UK invoice dates are understood',()=>{
 assert.equal(invoiceDateKey('18/12/2026'),'2026-12-18');assert.equal(invoiceDateKey('18-12-26'),'2026-12-18');
 assert.equal(invoiceDateKey('18th Dec 2026'),'2026-12-18');assert.equal(invoiceDateKey('2026-12-18'),'2026-12-18');assert.equal(invoiceDateKey('soon'),null);
});

test('the right order is suggested from the supplier and date; unsure readings are not suggested',()=>{
 const ranked=rankOrdersForInvoice({supplier:'HARRO FOODS LIMITED',date:'18/12/2026',branch:'Hare & Tortoise Aldgate'},orders);
 assert.equal(ranked[0].order.supplierName,'Harro Foods Ltd');assert.equal(confidentMatch(ranked)?.order.id,orders[1].id);
 // Two open orders from the same supplier on the same day: no single suggestion, staff choose.
 const twice=[...orders,{...orders[1],id:'dddd4444-0000-4000-8000-000000000004'}];
 assert.equal(confidentMatch(rankOrdersForInvoice({supplier:'Harro Foods',date:'18/12/2026'},twice)),null);
 // Nothing read: no suggestion, list still ordered (newest delivery first).
 const none=rankOrdersForInvoice(null,orders);assert.equal(confidentMatch(none),null);assert.equal(none[0].order.id,orders[2].id);
 // The HTOS order number printed on the invoice decides it.
 assert.equal(confidentMatch(rankOrdersForInvoice({supplier:null,orderReferences:['PO AAAA1111']},orders))?.order.id,orders[0].id);
});

function png(width=64,height=64){
 const crc=(b:Buffer)=>{let c=0xffffffff;for(const v of b){c^=v;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;}return(c^0xffffffff)>>>0;};
 const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(body));return Buffer.concat([head,body,tail]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc((width*3+1)*height))),chunk('IEND',Buffer.alloc(0))]);
}
function store(extra:[string,any][]=[]){return invoiceMemoryStore([['users/'+sampleStaff.id,sampleStaff],['users/no-scan',{...sampleStaff,id:'no-scan',customPermissions:[]}],['users/left',{...sampleStaff,id:'left',active:false}],['settings/role_permissions',{map:{}}],...extra]);}

test('finding the order: staff only, daily limit, photo checked, nothing saved but the count',async()=>{
 const m=store(),base64=png().toString('base64');let reads=0;
 const reader=async()=>{reads++;return {supplier:'HARRO FOODS LIMITED',customerName:'Hare & Tortoise',branch:'Aldgate',reference:'INV-77',date:'18/12/2026',orderReferences:['PO 1'],documentType:'INVOICE',extra:'ignored'};};
 const r=await identifyInvoicePhoto(m.db,sampleStaff.id,{base64},reader,()=>'2026-12-22T10:00:00Z');
 assert.equal(r.identity.supplier,'HARRO FOODS LIMITED');assert.equal((r.identity as any).extra,undefined);
 assert.equal(m.data.get('_invoice_identify_usage/2026-12-22').count,1);
 assert.deepEqual([...m.data.keys()].filter(k=>k.startsWith('_invoice_cases')||k.startsWith('_invoice_case_documents')),[]);
 await assert.rejects(()=>identifyInvoicePhoto(m.db,'no-scan',{base64},reader),/does not upload/);
 await assert.rejects(()=>identifyInvoicePhoto(m.db,'left',{base64},reader),/does not upload/);
 await assert.rejects(()=>identifyInvoicePhoto(m.db,sampleStaff.id,{base64:'not a photo!'},reader),/JPG/);
 await assert.rejects(()=>identifyInvoicePhoto(m.db,sampleStaff.id,{base64:Buffer.from('hello world, not an image').toString('base64')},reader),/JPG/);
 const full=store([['_invoice_identify_usage/2026-12-22',{count:300}]]);
 await assert.rejects(()=>identifyInvoicePhoto(full.db,sampleStaff.id,{base64},reader,()=>'2026-12-22T11:00:00Z'),/limit/);
 // AI off or failing: a plain message, and staff choose from the list.
 await assert.rejects(()=>identifyInvoicePhoto(m.db,sampleStaff.id,{base64},undefined),/Choose the order/);
 await assert.rejects(()=>identifyInvoicePhoto(m.db,sampleStaff.id,{base64},async()=>{throw new Error('HTTP 500');}),/Choose the order/);
 assert.equal(reads,1);
});

test('identity answers are trimmed to short plain text',()=>{
 const c=cleanIdentity({supplier:'  A\u0000B  ',reference:'x'.repeat(200),orderReferences:['1',null,5,'2'],documentType:'PROMPT'});
 assert.equal(c.supplier,'A B');assert.equal(c.reference!.length,60);assert.deepEqual(c.orderReferences,['1','2']);assert.equal(c.documentType,'UNKNOWN');
});

test('processing list: Reading while the AI reads, Done after, With Accounts when not read; last day only',()=>{
 const now=Date.parse('2026-12-22T12:00:00Z');
 const s=(id:string,stage:any,at='2026-12-22T11:00:00Z')=>({id,receipt:'SUBMITTED' as const,status:'REVIEW' as any,progress:{stage},submittedAt:at});
 assert.equal(processingStep(s('a','READING')),'READING');assert.equal(processingStep(s('a','QUEUED')),'READING');
 assert.equal(processingStep(s('a','READY')),'DONE');assert.equal(processingStep(s('a','CHECK_ITEMS')),'DONE');
 assert.equal(processingStep(s('a','FAILED')),'WITH_ACCOUNTS');assert.equal(processingStep({id:'d',receipt:'DRAFT',status:null}),null);
 const list=processingSummaries([s('old','READY','2026-12-20T11:00:00Z'),s('first','READY','2026-12-22T09:00:00Z'),s('second','READING')],now);
 assert.deepEqual(list.map(x=>x.id),['second','first']);
});

test('clicking the invoice zooms in a step, and from the largest size back to fit',()=>{
 assert.equal(clickZoom(1),1.25);assert.equal(clickZoom(4),1);assert.equal(nextZoom(1,-1),0.75);
});

test('several invoices in one go: two photos for one order are flagged as pages of one invoice',async()=>{
 const {duplicateChoices,MAX_SNAPS}=await import('../app/htos/SnapFirstInvoice.tsx');
 assert.deepEqual([...duplicateChoices(['a','b','a',''])],['a']);assert.equal(duplicateChoices(['a','b','']).size,0);assert.equal(MAX_SNAPS,10);
});
