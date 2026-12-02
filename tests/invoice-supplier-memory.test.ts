import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';
import {extractionCase,extractionFixture} from './fixtures/invoice-extraction.ts';
import {attachInvoiceExtraction,invoiceExtractionDraft,matchInvoiceExtraction} from '../shared/invoice-extraction.ts';
import {sameWording,wordingKey,supplierMemory} from '../shared/invoice-supplier-memory.ts';
import {buildSimpleInvoiceTable} from '../shared/simple-invoice-table.ts';
import {invoiceIssueList} from '../shared/invoice-issue-list.ts';
import {withinPriceTolerance} from '../shared/invoice-check-settings.ts';
import {mergeSupplierMemory} from '../server/invoice-supplier-memory-store.ts';

const scope={branchIds:['sample-putney'],supplierIds:['sample-foods']};
const accounts={id:'sample-accounts',active:true,role:'STAFF',...scope,permissionMode:'CUSTOM',customPermissions:['review_invoices','view_prices']};

/** A Four Seasons style invoice: supplier's own wording with a Chinese name, no unit printed, no codes. */
function supplierWordingCase(id='sample-wording-1'){
 const base={...extractionCase(),id,orderIds:[id]};
 base.lines=base.lines.map(l=>({...l,orderId:id}));
 const fx=extractionFixture();
 fx.orderReferences=[id];
 fx.rows=fx.rows.map((r,i)=>({...r,orderReference:id,code:null,...(i===1?{description:r.description.toUpperCase()+' 面条',unit:null}:{})}));
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}

function setup(records:any[]){
 const memory=invoiceMemoryStore([...records.map(r=>['_invoice_cases/'+r.id,r] as [string,any]),...[sampleOwner,sampleStaff,accounts].map(u=>['users/'+u.id,u] as [string,any]),['settings/role_permissions',{map:{}}]]);
 const get=(id:string)=>structuredClone(memory.data.get('_invoice_cases/'+id));
 const call=(id:string,body:any,uid:string)=>invoiceCaseAction(memory.db,uid,{caseId:id,...body},true);
 const command=(id:string,kind:string,uid:string,payload:any={})=>call(id,{action:'invoice-case-command',command:{kind,requestId:randomUUID(),expectedVersion:get(id).version,...payload}},uid);
 return {memory,get,call,command};
}

test('supplier formatting, translations and plurals do not count as a different product name',()=>{
 assert.equal(wordingKey('AVOCADO 牛油果'),'avocado');
 assert.ok(sameWording('PRAWNS 21/25','Prawn 21/25'));
 assert.ok(sameWording('Round Lettuce.','ROUND LETTUCE 圆生菜'));
 assert.ok(!sameWording('Small Asparagus','Asparagus'));
 assert.ok(!sameWording('Prawn 21/25','Prawn 16/20'));
 assert.equal(wordingKey('牛油果'),'牛油果');
});

test('first time: the AI pairs supplier wording with the ordered item and asks Accounts once',()=>{
 const record=supplierWordingCase();
 const row=matchInvoiceExtraction(record,record.documents[0].id,invoiceExtractionDraft(record)!.extracted).rows[1];
 assert.equal(row.lineId,undefined);assert.deepEqual(row.candidateIds,[record.lines[1].id]);assert.equal(row.unitReviewRequired,true);
 const table=buildSimpleInvoiceTable(record,[]);
 const noodles=table.ordered[1];
 assert.equal(noodles.needsMatchConfirm,true);assert.equal(noodles.nameDiffers,false);
 const list=invoiceIssueList(table.ordered.map(r=>({...r,mark:r.defaultMark})),[]);
 const item=list.items.find(i=>i.lineId===record.lines[1].id)!;
 assert.equal(item.group,'CONFIRM');assert.equal(item.confirm?.quick,true);
 assert.match(item.problems[0],/Invoice says ".*面条".*Is this your/);
});

test('Accounts confirms once; the next invoice from the same supplier matches by itself',async()=>{
 const first=supplierWordingCase('sample-wording-1'),second=supplierWordingCase('sample-wording-2');
 const f=setup([first,second]);
 await assert.rejects(()=>f.command(first.id,'confirm-supplier-match',sampleStaff.id,{page:1,row:2,lineId:first.lines[1].id}),/access/);
 const result=await f.command(first.id,'confirm-supplier-match',accounts.id,{page:1,row:2,lineId:first.lines[1].id});
 const line=result.record.lines[1];
 assert.equal(line.invoiceQuantity,first.lines[1].ordered);assert.equal(line.invoicePrice,first.lines[1].expectedPrice);
 assert.equal(result.record.audit.at(-1).action,'confirm-supplier-match');
 const stored=f.memory.data.get('_invoice_supplier_memory/'+first.supplierId);
 assert.ok(stored.entries.some((e:any)=>e.key.startsWith('name:')&&e.productId===first.lines[1].productId&&e.invoiceUnit===''));
 // Second invoice: memory is applied when Accounts opens it; no question this time.
 const opened=(await f.call(second.id,{action:'invoice-case-get'},accounts.id)).record;
 const row=matchInvoiceExtraction(opened,opened.documents[0].id,invoiceExtractionDraft(opened)!.extracted).rows[1];
 assert.equal(row.lineId,second.lines[1].id);assert.equal(row.unitReviewRequired,false);
 assert.equal(buildSimpleInvoiceTable(opened,[]).ordered[1].needsMatchConfirm,false);
 // Staff never receive the supplier memory.
 const staffView=(await f.call(second.id,{action:'invoice-case-get'},sampleStaff.id)).record;
 assert.equal(staffView.extraction,undefined);
 // Forgetting removes it from the supplier memory too.
 const key=supplierMemory(opened)[0].key;
 await f.command(second.id,'forget-supplier-match',accounts.id,{key});
 assert.equal(f.memory.data.get('_invoice_supplier_memory/'+first.supplierId).entries.length,0);
});

test('a different printed unit is not confirmed with one tap',async()=>{
 const record=supplierWordingCase();
 const draft=invoiceExtractionDraft(record)!;draft.extracted.rows[1].unit='kg';
 const f=setup([record]);
 await assert.rejects(()=>f.command(record.id,'confirm-supplier-match',accounts.id,{page:1,row:2,lineId:record.lines[1].id}),/different from the order unit/);
});

test('memory merge keeps other products and replaces a re-confirmed key',()=>{
 const entry=(key:string,productId:string,at:string)=>({key,productId,orderUnit:'box',invoiceUnit:'',wording:key,productName:productId,by:'a',at});
 const full=[entry('name:a','p1','1'),entry('name:b','p2','1')];
 const before={extraction:{supplierMemory:[entry('name:a','p1','1')]}} as any;
 const after={extraction:{supplierMemory:[entry('name:a','p3','2')]}} as any;
 assert.deepEqual(mergeSupplierMemory(full,before,after)!.map(e=>e.productId),['p3','p2']);
 assert.equal(mergeSupplierMemory(full,before,before),null);
});

test('price rounding within the owner tolerance is not a problem',()=>{
 assert.ok(withinPriceTolerance(10,10.02,{priceTolerancePence:2,priceTolerancePercent:0}));
 assert.ok(!withinPriceTolerance(10,10.03,{priceTolerancePence:2,priceTolerancePercent:0}));
 assert.ok(withinPriceTolerance(10,10.1,{priceTolerancePence:2,priceTolerancePercent:1}));
 assert.ok(!withinPriceTolerance(10,10,{priceTolerancePence:2,priceTolerancePercent:0}));
 const base=extractionCase(),fx=extractionFixture();
 fx.rows[0].unitPrice=base.lines[0].expectedPrice!+0.01;fx.rows[0].netAmount=fx.rows[0].quantity!*fx.rows[0].unitPrice!;
 const record=attachInvoiceExtraction(base,base.documents[0].id,fx);
 const strict=buildSimpleInvoiceTable(record,[],{priceTolerancePence:0,priceTolerancePercent:0,autoApprove:false}).ordered[0];
 const loose=buildSimpleInvoiceTable(record,[],{priceTolerancePence:2,priceTolerancePercent:0,autoApprove:false}).ordered[0];
 assert.equal(strict.priceDiffers,true);assert.equal(loose.priceDiffers,false);assert.equal(loose.priceWithinTolerance,true);
});

test('only the owner or GM changes the check rules; Accounts can read them',async()=>{
 const f=setup([supplierWordingCase()]);
 const read=await invoiceCaseAction(f.memory.db,accounts.id,{action:'invoice-case-check-settings'},true);
 assert.deepEqual(read,{settings:{priceTolerancePence:2,priceTolerancePercent:0,autoApprove:false},canEdit:false});
 await assert.rejects(()=>invoiceCaseAction(f.memory.db,accounts.id,{action:'invoice-case-check-settings-save',settings:{priceTolerancePence:5}},true),/owner or GM/);
 const saved=await invoiceCaseAction(f.memory.db,sampleOwner.id,{action:'invoice-case-check-settings-save',settings:{priceTolerancePence:5,priceTolerancePercent:1,autoApprove:true}},true);
 assert.deepEqual(saved.settings,{priceTolerancePence:5,priceTolerancePercent:1,autoApprove:true});
 await assert.rejects(()=>invoiceCaseAction(f.memory.db,sampleStaff.id,{action:'invoice-case-check-settings'},true),/permission/);
});

test('Accounts is warned early when the invoice number is already recorded on another order',async()=>{
 const {createHash}=await import('node:crypto');
 const record=supplierWordingCase();
 const f=setup([record]);
 f.memory.data.set('_invoice_case_references/'+createHash('sha256').update(record.supplierId+'|SAMPLE-AI-001').digest('hex'),{caseId:'another-order',value:'SAMPLE-AI-001'});
 const hit=await f.call(record.id,{action:'invoice-case-reference-check',reference:'sample-ai-001'},accounts.id);
 assert.deepEqual(hit.duplicate,{caseId:'another-order',reference:'sample-ai-001'});
 assert.equal((await f.call(record.id,{action:'invoice-case-reference-check',reference:'OTHER-1'},accounts.id)).duplicate,null);
 await assert.rejects(()=>f.call(record.id,{action:'invoice-case-reference-check',reference:'SAMPLE-AI-001'},sampleStaff.id),/access/);
});
