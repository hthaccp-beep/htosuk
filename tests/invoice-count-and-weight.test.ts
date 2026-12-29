import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractionCase,extractionFixture} from './fixtures/invoice-extraction.ts';
import {attachInvoiceExtraction,invoiceExtractionDraft,weightPricedRow,type ExtractedInvoiceRow} from '../shared/invoice-extraction.ts';
import {confirmWeightMatch,confirmExtraInvoiceRow,hasConfirmedExtraReview,hasConfirmedUnitReview} from '../shared/invoice-unit-review.ts';
import {buildSimpleInvoiceTable} from '../shared/simple-invoice-table.ts';
import {invoiceIssueList} from '../shared/invoice-issue-list.ts';
import {lineDiscrepancy} from '../shared/invoice-case.ts';

// 29 Dec 2026, owner's Four Seasons invoice: HOFUN | 2 | 10.00 | 1.65 | 16.50 was shown as "2 at £10.00".
const row=(v:Partial<ExtractedInvoiceRow>):ExtractedInvoiceRow=>({page:1,row:1,code:null,description:'HOFUN',unit:null,quantity:2,unitPrice:10,netAmount:16.5,vatRate:0,orderReference:null,uncertain:[],...v});
function hofun(printed=row({})){
 const base=extractionCase();base.supplierName='Four Seasons';base.receipt={...base.receipt,issues:[]};
 base.lines=[{...base.lines[0],name:'Ho Fun',code:'',unit:'Unit',ordered:2,received:2,expectedPrice:undefined}];
 const fx=extractionFixture();fx.supplier='Four Seasons';fx.branch=base.branchName;fx.documentType='INVOICE';fx.orderReferences=[];fx.rows=[printed];fx.net=16.5;fx.vat=0;fx.gross=16.5;
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}
const list=(r:any)=>{const t=buildSimpleInvoiceTable(r,[]);return invoiceIssueList(t.ordered.map(o=>({...o,mark:'FOLLOW' as const})),t.unmatched.map(u=>({...u,mark:'FOLLOW' as const})),{readingDone:true});};

test('the weight read as the price is worked out from the printed amount',()=>{
 const r=weightPricedRow(row({}));
 assert.deepEqual([r.quantity,r.unit,r.unitPrice,r.netAmount,r.printedCount,r.weightWorkedOut],[10,'kg',1.65,16.5,2,true]);
 const own=weightPricedRow(row({weightQuantity:10,unitPrice:1.65}));
 assert.deepEqual([own.quantity,own.unit,own.unitPrice,own.weightQuantity,own.weightWorkedOut],[10,'kg',1.65,null,undefined]);
});

test('rows that add up, are unclear, or do not work out exactly are left as read',()=>{
 for(const r of [row({unitPrice:8.25}),row({netAmount:null}),row({quantity:null}),row({netAmount:25}),row({unit:'Box'}),row({unitPrice:7}),row({orderedQuantity:3}),row({weightQuantity:10,unitPrice:1.7}),row({weightQuantity:10,unitPrice:1.65,weightUnit:'litre'})])assert.equal(weightPricedRow(r),r);
});

test('the card asks about 10 kg at £1.65 and one tap settles it',()=>{
 const record=hofun(),item=list(record).items.find(i=>i.name==='Ho Fun')!;
 assert.match(item.problems.join(' '),/2, weighing 10 kg × £1\.65 per kg = £16\.50/);assert.match(item.problems.join(' '),/check it on the invoice/);
 assert.equal(item.confirm?.byWeight,true);assert.equal(item.figures?.perWeight,'kg');assert.equal(item.figures?.billed,10);assert.equal(item.figures?.billedPrice,1.65);
 assert.equal(invoiceExtractionDraft(record)!.extracted.rows[0].unitPrice,10,'the saved AI reading is untouched');
 const done=confirmWeightMatch(record,{page:1,row:1,lineId:record.lines[0].id},'x','2026-12-29T15:00:00Z'),line=done.lines[0];
 assert.deepEqual([line.invoiceQuantity,line.invoicePrice,line.billedPerWeight],[10,1.65,'kg']);
 assert.equal(hasConfirmedUnitReview(done,1,1),true);assert.equal(lineDiscrepancy({...done,lines:[{...line,expectedPrice:1.65}]},{...line,expectedPrice:1.65}).totalPence,0);
 assert.equal(list(done).items.some(i=>i.confirm),false);
});

test('leaving such a row unmatched still counts as decided',()=>{
 const record=hofun(row({description:'MYSTERY'}));
 const done=confirmExtraInvoiceRow(record,{page:1,row:1,decision:'LEAVE_UNMATCHED',reason:'not ours'},'x','2026-12-29T15:00:00Z');
 assert.equal(hasConfirmedExtraReview(done,1,1),true);
});
