import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';
import {extractionCase} from './fixtures/invoice-extraction.ts';
import {attachInvoiceExtraction,documentIdentityProblems,invoiceExtractionDraft,matchInvoiceExtraction,type ExtractedInvoice} from '../shared/invoice-extraction.ts';
import {lineDiscrepancy,invoiceCheckFlags} from '../shared/invoice-case.ts';
import {buildSimpleInvoiceTable} from '../shared/simple-invoice-table.ts';
import {invoiceIssueList} from '../shared/invoice-issue-list.ts';
import {supplierNameKey} from '../shared/invoice-supplier-memory.ts';

/**
 * 19 Dec 2026, owner's T&S test: the invoice prints the legal name "T & S Enterprises (London) Ltd", the AI was unsure
 * it is an invoice, salmon is ordered as 10 fillets but charged 26.55 kg × £9.80, and its wording differs from the order.
 */
const scope={branchIds:['sample-putney'],supplierIds:['sample-foods']};
const accounts={id:'sample-accounts',active:true,role:'STAFF',...scope,permissionMode:'CUSTOM',customPermissions:['review_invoices','view_prices']};
const LEGAL='T & S Enterprises (London) Ltd';

function tsCase(id:string,opts:{type?:ExtractedInvoice['documentType'];price?:number;salmonName?:string}={}){
 const base={...extractionCase(),id,orderIds:[id]};
 base.lines=base.lines.map(l=>({...l,orderId:id}));
 // Line 2 becomes the salmon: ordered and received by the fillet, agreed £9.80.
 base.lines[1]={...base.lines[1],name:'Salmon Fillet Farmed',code:'SAL1',unit:'fillet',ordered:10,received:10,expectedPrice:9.8};
 const price=opts.price??9.8;
 const rows=base.lines.map((l,i)=>i===1
  ?{page:1,row:2,code:null,description:opts.salmonName??'070 - SALMON Farmed (10 fillets) 56SSF1712',unit:'Kg',quantity:26.55,unitPrice:price,netAmount:Math.round(26.55*price*100)/100,vatRate:0,orderReference:id,uncertain:[]}
  :{page:1,row:i+1,code:l.code,description:l.name,unit:l.unit,quantity:l.received!,unitPrice:l.expectedPrice!,netAmount:Math.round(l.received!*l.expectedPrice!*100)/100,vatRate:0,orderReference:id,uncertain:[]});
 const net=Math.round(rows.reduce((s,r)=>s+r.netAmount*100,0))/100;
 const fx:ExtractedInvoice={documentType:opts.type??'DELIVERY_NOTE',reference:'TS-'+id,date:'2026-12-19',supplier:LEGAL,branch:base.branchName,orderReferences:[id],currency:'GBP',priceBasis:'NET',rows,net,vat:0,gross:net,adjustment:null,warnings:[]};
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}

function setup(records:any[]){
 const memory=invoiceMemoryStore([...records.map(r=>['_invoice_cases/'+r.id,r] as [string,any]),...[sampleOwner,sampleStaff,accounts].map(u=>['users/'+u.id,u] as [string,any]),['settings/role_permissions',{map:{}}]]);
 const get=(id:string)=>structuredClone(memory.data.get('_invoice_cases/'+id));
 const call=(id:string,body:any,uid:string)=>invoiceCaseAction(memory.db,uid,{caseId:id,...body},true);
 const command=(id:string,kind:string,uid:string,payload:any={})=>call(id,{action:'invoice-case-command',command:{kind,requestId:randomUUID(),expectedVersion:get(id).version,...payload}},uid);
 return {memory,get,call,command};
}
const issues=(record:any)=>{const t=buildSimpleInvoiceTable(record,[]);return invoiceIssueList(t.ordered.map(r=>({...r,mark:r.defaultMark})),t.unmatched.map(u=>({...u,mark:u.defaultMark})));};

test('legal company name: warns once, Accounts confirms "same supplier", the next invoice does not warn',async()=>{
 const first=tsCase('ts-1'),second=tsCase('ts-2');
 assert.match(documentIdentityProblems(first,invoiceExtractionDraft(first)!.extracted).join(' '),/T & S Enterprises \(London\) Ltd/);
 assert.equal(supplierNameKey('T & S Enterprises (London) Ltd.'),supplierNameKey('T&S ENTERPRISES ltd'));
 const f=setup([first,second]);
 await assert.rejects(()=>f.command(first.id,'confirm-supplier-name',sampleStaff.id),/access/);
 const done=await f.command(first.id,'confirm-supplier-name',accounts.id);
 assert.equal(done.record.audit.at(-1).action,'confirm-supplier-name');
 assert.deepEqual(f.memory.data.get('_invoice_supplier_memory/'+first.supplierId).names.map((n:any)=>n.name),[LEGAL]);
 // Asking again is refused: nothing left to confirm.
 await assert.rejects(()=>f.command(first.id,'confirm-supplier-name',accounts.id),/already matches/);
 const opened=(await f.call(second.id,{action:'invoice-case-get'},accounts.id)).record;
 assert.deepEqual(documentIdentityProblems(opened,invoiceExtractionDraft(opened)!.extracted),[]);
 // Staff never see the remembered names.
 assert.equal((await f.call(second.id,{action:'invoice-case-get'},sampleStaff.id)).record.extraction,undefined);
 // Forget brings the warning back.
 const key=opened.extraction.supplierNames[0].key;
 await f.command(second.id,'forget-supplier-name',accounts.id,{key});
 assert.equal(f.memory.data.get('_invoice_supplier_memory/'+first.supplierId).names.length,0);
 const again=(await f.call(second.id,{action:'invoice-case-get'},accounts.id)).record;
 assert.equal(documentIdentityProblems(again,invoiceExtractionDraft(again)!.extracted).length,1);
});

test('salmon billed per kg shows once, as "Is this your Salmon Fillet Farmed, charged by weight?"',()=>{
 // 9.104: "fillets" = "fillet", so the invoice row is matched straight to the salmon and asked once, by weight.
 const record=tsCase('ts-3');
 const list=issues(record);
 assert.equal(list.items.filter(i=>i.kind==='EXTRA').length,0);
 const salmon=list.items.find(i=>i.lineId===record.lines[1].id)!;
 assert.equal(salmon.group,'CONFIRM');assert.equal(salmon.confirm?.byWeight,true);
 assert.match(salmon.problems[0],/Is this your Salmon Fillet Farmed, charged by weight\?/);
 // Wording that shares too little is still offered as a pair on the extra line, with the ordered item "not read".
 const odd=tsCase('ts-3b',{salmonName:'070 - SALMON Atlantic 56SSF1712'});
 const oddList=issues(odd);
 const extra=oddList.items.find(i=>i.kind==='EXTRA')!;
 assert.equal(extra.pair?.lineId,odd.lines[1].id);assert.equal(extra.pair?.byWeight,true);
 assert.match(extra.problems.join(' '),/charges per kg/);
 const unread=oddList.items.find(i=>i.lineId===odd.lines[1].id)!;
 assert.equal(unread.group,'NOT_READ');assert.match(unread.problems[0],/070 - SALMON Atlantic/);
});

test('delivery-note doubt blocks figures until Accounts says "Yes, this is the invoice"; weight match then has no false claim',async()=>{
 const record=tsCase('ts-4');
 const f=setup([record]);
 const pair={page:1,row:2,lineId:record.lines[1].id};
 await assert.rejects(()=>f.command(record.id,'confirm-weight-match',accounts.id,pair),/Yes, this is the invoice/);
 await f.command(record.id,'confirm-invoice-document',accounts.id);
 const saved=f.get(record.id);
 assert.equal(matchInvoiceExtraction(saved,saved.documents[0].id,invoiceExtractionDraft(saved)!.extracted).warnings.some(w=>/not a confirmed invoice/.test(w)),false);
 const result=await f.command(record.id,'confirm-weight-match',accounts.id,pair);
 const salmon=result.record.lines[1];
 assert.equal(salmon.billedPerWeight,'kg');assert.equal(salmon.invoiceQuantity,26.55);assert.equal(salmon.invoicePrice,9.8);
 const d=lineDiscrepancy(result.record,salmon);
 assert.deepEqual([d.known,d.totalPence,d.hasDifference],[true,0,false]);
 assert.ok(!invoiceCheckFlags(result.record).some(x=>/Quantity difference/.test(x)));
 const row=buildSimpleInvoiceTable(result.record,[]).ordered[1];
 assert.equal(row.qtyDiffers,false);assert.equal(row.priceDiffers,false);assert.equal(row.creditEstimatePence,0);assert.equal(row.billedPerWeight,'kg');
 assert.equal(issues(result.record).items.some(i=>i.lineId===salmon.id),false);
 // Remembered as charged by weight for this supplier.
 assert.ok(f.memory.data.get('_invoice_supplier_memory/'+record.supplierId).entries.some((e:any)=>e.byWeight===true&&e.invoiceUnit==='kg'&&e.productId===salmon.productId));
 // Undo of "this is the invoice" works until a claim exists.
 await f.command(record.id,'confirm-invoice-document',accounts.id,{undo:true});
 assert.equal(f.get(record.id).extraction.documentConfirmed,undefined);
});

test('weight-priced item billed above the agreed price per kg claims only the price difference × weight',async()=>{
 const record=tsCase('ts-5',{type:'INVOICE',price:10.3});
 const f=setup([record]);
 const result=await f.command(record.id,'confirm-weight-match',accounts.id,{page:1,row:2,lineId:record.lines[1].id});
 const d=lineDiscrepancy(result.record,result.record.lines[1]);
 assert.equal(d.quantityPence,0);assert.equal(d.pricePence,Math.round(26.55*(10.3-9.8)*100));
 const item=issues(result.record).items.find(i=>i.lineId===record.lines[1].id)!;
 assert.equal(item.group,'PRICE');assert.match(item.problems.join(' '),/per kg/);
});

test('a row that is not charged by weight, or whose amount does not add up, is refused',async()=>{
 const record=tsCase('ts-6',{type:'INVOICE'});
 const draft=invoiceExtractionDraft(record)!;
 draft.extracted.rows[1].netAmount=999;
 const f=setup([record]);
 await assert.rejects(()=>f.command(record.id,'confirm-weight-match',accounts.id,{page:1,row:2,lineId:record.lines[1].id}),/does not equal the printed line amount/);
 await assert.rejects(()=>f.command(record.id,'confirm-weight-match',accounts.id,{page:1,row:1,lineId:record.lines[0].id}),/not charged by weight/);
});

test('next invoice from the same supplier: salmon matched by itself and filled as charged by weight',async()=>{
 const first=tsCase('ts-7',{type:'INVOICE'}),second=tsCase('ts-8',{type:'INVOICE'});
 const f=setup([first,second]);
 await f.command(first.id,'confirm-weight-match',accounts.id,{page:1,row:2,lineId:first.lines[1].id});
 const opened=(await f.call(second.id,{action:'invoice-case-get'},accounts.id)).record;
 const row=matchInvoiceExtraction(opened,opened.documents[0].id,invoiceExtractionDraft(opened)!.extracted).rows[1];
 assert.equal(row.lineId,second.lines[1].id);assert.equal(row.unitReviewRequired,false);
 await f.command(second.id,'confirm-supplier-name',accounts.id);
 const filled=await f.command(second.id,'use-extraction',accounts.id);
 const salmon=filled.record.lines[1];
 assert.equal(salmon.billedPerWeight,'kg');assert.equal(salmon.invoiceQuantity,26.55);
 assert.equal(lineDiscrepancy(filled.record,salmon).totalPence,0);
});

test('9.103: an approver reopens an approved invoice with a reason; Accounts alone cannot; a sent claim keeps it locked',async()=>{
 const approved={...tsCase('ts-9',{type:'INVOICE'}),status:'APPROVED' as const,approvedAt:'2026-12-19T10:00:00.000Z',approvedBy:'sample-accounts'};
 const sent={...tsCase('ts-10',{type:'INVOICE'}),status:'APPROVED' as const,claim:{id:'c1',revision:1,lines:[],recipient:'a@b.c',subject:'x',message:'x',state:'SENT' as const}};
 const f=setup([approved,sent]);
 await assert.rejects(()=>f.command(approved.id,'reopen-invoice',accounts.id,{reason:'price read wrong'}),/approver/);
 await assert.rejects(()=>f.command(approved.id,'reopen-invoice',sampleOwner.id,{reason:'no'}),/short reason/);
 const done=await f.command(approved.id,'reopen-invoice',sampleOwner.id,{reason:'salmon price read wrong'});
 assert.equal(done.record.status,'REVIEW');assert.equal(done.record.approvedAt,undefined);
 assert.match(done.record.audit.at(-1).details,/salmon price read wrong/);
 await assert.rejects(()=>f.command(approved.id,'reopen-invoice',sampleOwner.id,{reason:'again please'}),/Only an approved invoice/);
 await assert.rejects(()=>f.command(sent.id,'reopen-invoice',sampleOwner.id,{reason:'claim was sent'}),/stays locked/);
});
