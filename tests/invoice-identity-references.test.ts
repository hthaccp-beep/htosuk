import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractionCase,extractionFixture} from './fixtures/invoice-extraction.ts';
import {matchInvoiceExtraction,documentIdentityProblems,orderReferenceKind} from '../shared/invoice-extraction.ts';
import {readingTodo} from '../shared/invoice-reading-todo.ts';

const match=(v:ReturnType<typeof extractionFixture>)=>{const r=extractionCase();return matchInvoiceExtraction(r,r.documents[0].id,v);};

test('a supplier order number on every row no longer turns ordered items into extras (10 Dec 2026)',()=>{
 const v=extractionFixture();v.orderReferences=['SO-88231'];v.rows.forEach(r=>r.orderReference='SO-88231');
 const d=match(v);
 assert.ok(d.rows.every(r=>!!r.lineId),'every printed row still matches its ordered item');
 assert.equal(d.unmatchedOrderLineIds.length,0);
 assert.ok(d.rows.every(r=>!r.mayUseFigures),'figures are still not copied automatically while a number is unknown');
 assert.match(d.warnings.join(' '),/Supplier's own order number on the document \(SO-88231\)/);
 assert.doesNotMatch(d.warnings.join(' '),/another or unrecognised order reference/);
});

test('another HTOS order number still keeps its rows apart',()=>{
 const v=extractionFixture();v.rows[0].orderReference='3f2a9c1b-0000-4000-8000-000000000000';
 const d=match(v);
 assert.equal(d.rows[0].lineId,undefined);
 assert.match(d.warnings.join(' '),/another or unrecognised order reference/);
});

test('the 8-character purchase order reference counts as this order',()=>{
 const r={orderIds:['a1b2c3d4-1111-4222-8333-444455556666']};
 assert.equal(orderReferenceKind(r,'A1B2C3D4'),'OURS');
 assert.equal(orderReferenceKind(r,'#a1b2c3d4'),'OURS');
 assert.equal(orderReferenceKind(r,'ffee0011'),'OTHER_ORDER');
 assert.equal(orderReferenceKind(r,'20931000'),'SUPPLIER','digits only is a supplier number');
 assert.equal(orderReferenceKind(r,'SO-88231'),'SUPPLIER');
});

test('normal wording differences in supplier and branch names are not problems',()=>{
 const r={supplierName:'Four Seasons',branchName:'Hare & Tortoise – Putney'};
 assert.deepEqual(documentIdentityProblems(r,{supplier:'FOUR SEASONS FOOD LTD',branch:'Hare and Tortoise Putney',customerName:null}),[]);
 assert.deepEqual(documentIdentityProblems(r,{supplier:'Four Seasons Ltd',branch:null,customerName:'H&T Ltd, 296 Upper Richmond Road, Putney SW15'}),[]);
 assert.deepEqual(documentIdentityProblems(r,{supplier:null,branch:null,customerName:null}),[],'missing names are not a wrong document');
});

test('another supplier or another branch is named in plain English',()=>{
 const r={supplierName:'Example Foods (sample)',branchName:'Putney (sample)'};
 const p=documentIdentityProblems(r,{supplier:'Other Foods Ltd',branch:'Wagamama Leeds',customerName:null});
 assert.equal(p.length,2);
 assert.match(p[0],/from "Other Foods Ltd", but this order is with Example Foods/);
 assert.match(p[1],/for "Wagamama Leeds", but this order is for Putney/);
 const v=extractionFixture();v.supplier='Other Foods Ltd';v.branch='Wagamama Leeds';
 const d=match(v);
 assert.ok(d.rows.every(row=>!row.mayUseFigures));
 const todo=readingTodo(d.warnings,false);
 assert.equal(todo[0].action,'Check this is the right invoice.');
});

import {staffInvoiceStatus} from '../shared/invoice-receipt-summary.ts';
import {historyInvoiceStatus} from '../app/htos/historyInvoiceStatus.ts';
import {filterInvoiceCases,invoiceTodoStatuses} from '../shared/invoice-case.ts';
import {loadInvoiceFilters} from '../shared/invoice-filter-state.ts';
import {sampleOrder} from './fixtures/invoice-workflow.ts';

test('staff see where the invoice is, not Accounts steps (10 Dec 2026)',()=>{
 const s=(v:any)=>({id:'o',receipt:'SUBMITTED' as const,status:null,documents:1,...v});
 assert.equal(staffInvoiceStatus(s({status:'REVIEW',progress:{stage:'CHECK_ITEMS',items:5}})).label,'With Accounts');
 assert.equal(staffInvoiceStatus(s({status:'WAITING_CREDIT'})).label,'Credit being chased');
 assert.equal(staffInvoiceStatus(s({status:'HOLD'})).label,'On hold with Accounts');
 assert.equal(staffInvoiceStatus(s({status:'APPROVED'})).label,'Invoice approved');
 assert.equal(staffInvoiceStatus(s({receipt:'DRAFT',status:'DRAFT'})).label,'Uploaded · report to finish');
 const summary=s({status:'REVIEW',progress:{stage:'CHECK_ITEMS',items:5}});
 assert.equal(historyInvoiceStatus(sampleOrder as any,summary,true,false,false).label,'With Accounts');
 assert.notEqual(historyInvoiceStatus(sampleOrder as any,summary,true,false,true).label,'With Accounts','Accounts keep their detailed words');
});

test('the Accounts inbox opens on To do: no staff drafts, no approved invoices',()=>{
 assert.equal(loadInvoiceFilters('someone').status,'TODO');
 const make=(status:string)=>({status,branchId:'b',supplierId:'s',invoiceReference:'',orderIds:[status],branchName:'',supplierName:''}) as any;
 const all=['DRAFT','REVIEW','HOLD','WAITING_CREDIT','APPROVED'].map(make);
 assert.deepEqual(filterInvoiceCases(all,{status:'TODO'}).map((r:any)=>r.status),['REVIEW','HOLD','WAITING_CREDIT']);
 assert.ok(!invoiceTodoStatuses.includes('APPROVED')&&!invoiceTodoStatuses.includes('DRAFT'));
 assert.ok(invoiceTodoStatuses.length<=30,'fits one Firestore "in" query');
});
