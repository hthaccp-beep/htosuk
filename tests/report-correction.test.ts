import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyInvoiceCommand,staffCase} from '../server/invoice-case-validation.ts';
import {activeDocuments,type InvoiceCase} from '../shared/invoice-case.ts';
import {correctionAccess,STAFF_CORRECTION_DAYS} from '../shared/report-correction.ts';
import {invoiceReceiptSummary,staffInvoiceStatus} from '../shared/invoice-receipt-summary.ts';
import {documentDisplayName} from '../shared/invoice-document-name.ts';
import {autoReadDocumentId} from '../shared/invoice-auto-read.ts';
import {deliveryFromCase} from '../shared/stock.ts';
import {sampleOwner,sampleReviewed,sampleStaff} from './fixtures/invoice-workflow.ts';
const SENT='2026-12-30T11:00:00.000Z',days=(n:number)=>new Date(Date.parse(SENT)+n*86400000).toISOString();
const GM={...sampleOwner,id:'gm',role:'GM',allBranches:true,allSuppliers:true,branchIds:['sample-putney'],supplierIds:['sample-foods']};
let n=0;const cmd=(r:any,kind:string,extra:any={})=>({kind,requestId:`correct-test-${++n}`,expectedVersion:r.version,...extra});
const sent=()=>{const r=sampleReviewed();r.receipt.submittedAt=SENT;r.receipt.checkedByName='AH LOO';return r;};
const start=(r:InvoiceCase,user:any=sampleStaff,at=days(1))=>applyInvoiceCommand(r,cmd(r,'correct-report'),user,{},at);
const send=(r:InvoiceCase,receipt:any={},extra:any={},at=days(1))=>applyInvoiceCommand(r,cmd(r,'submit-receipt',{receipt:{...r.receipt,readable:true,checkedByName:'AH LOO',...receipt},...extra}),sampleStaff,{},at);
const withDoc=(r:InvoiceCase,id='right-invoice',kind:any='INVOICE'):InvoiceCase=>({...r,documents:[...r.documents,{...r.documents[0],id,kind,name:id+'.pdf',sha256:id,uploadedAt:days(1)}]});

test('staff can correct for 7 days, then only the GM or owner',()=>{
 assert.equal(STAFF_CORRECTION_DAYS,7);
 assert.ok(start(sent(),sampleStaff,days(6.9)).correction);
 assert.throws(()=>start(sent(),sampleStaff,days(7.1)),/7 days .* have passed\. Ask the GM or owner/);
 assert.ok(start(sent(),GM,days(60)).correction);assert.ok(start(sent(),sampleOwner,days(60)).correction);
 assert.throws(()=>start(sent(),{...sampleStaff,branchIds:['other']}),/access/);
 assert.throws(()=>start(sent(),{...sampleStaff,customPermissions:[]}),/access/);
});

test('approved, claimed and later-delivery reports stay locked, for the owner too, with the next step',()=>{
 const approved=sent();approved.status='APPROVED';assert.match(correctionAccess(approved,sampleOwner,days(1)).reason!,/reopen the invoice/);
 assert.throws(()=>start(approved,sampleOwner),/approved and locked/);
 const claimed=sent();claimed.claim={id:'c',revision:1,state:'DRAFT',recipient:'',subject:'',message:'',lines:[]} as any;claimed.status='CLAIM_DRAFT';
 assert.throws(()=>start(claimed,sampleOwner),/supplier claim/);
 // Staff never receive the claim itself, so the status must be enough for the screen.
 assert.equal(correctionAccess(staffCase(claimed) as any,sampleStaff,days(1)).allowed,false);
 const later=sent();later.laterDeliveryIds=['x'];assert.throws(()=>start(later),/later delivery/);
});

test('a wrong quantity is corrected: Accounts sees was/now and rechecks only that item',()=>{
 const before=sent(),open=start(before);
 assert.equal(open.receipt.submittedAt,undefined);assert.equal(open.status,'REVIEW');
 assert.equal(staffInvoiceStatus(invoiceReceiptSummary(open.id,open)).label,'Correction not sent yet');
 assert.throws(()=>send(open),/Nothing has been changed/);
 const next=send(open,{issues:open.receipt.issues.map(i=>i.id==='missing-rice'?{...i,quantity:4}:i)});
 assert.equal(next.receipt.submittedAt,SENT,'the time limit does not start again');assert.equal(next.correction,undefined);
 assert.deepEqual(next.corrections![0].changes,['Sample rice: was 2 bags missing, now 4 bags missing']);
 assert.equal(next.lines[0].received,6);assert.equal(next.lines[0].reviewed,false);assert.equal(next.lines[0].resolution,'PENDING');
 assert.equal(next.lines[0].invoiceQuantity,10,'billed figures stay');assert.equal(next.lines[1].reviewed,true);
 assert.equal(next.matchingVerified,false);assert.equal(next.invoiceReference,'DEMO-INV-001');
 const stock=deliveryFromCase(next)!;assert.equal(stock.id,deliveryFromCase(before)!.id);assert.equal(stock.at,SENT);assert.equal(stock.lines[0].cases,6);
});

test('the correct copy is added and the earlier one is kept; the check starts again on the correct copy',()=>{
 const r=sent();r.extraction={state:'NEEDS_REVIEW',warnings:[],draft:{documentId:r.documents[0].id} as any};
 const open=withDoc(start(r)),next=send(open,{documentIds:[...open.receipt.documentIds,'right-invoice']},{correctCopy:true});
 assert.deepEqual(activeDocuments(next).map(d=>[d.id,d.copy]),[['right-invoice','CORRECT'],[r.documents[0].id,'EARLIER']]);
 assert.match(documentDisplayName(next,next.documents[1]),/Correct copy/);assert.match(documentDisplayName(next,next.documents[0]),/Earlier copy/);
 assert.equal(next.invoiceDocumentId,'right-invoice');assert.equal(autoReadDocumentId(next),'right-invoice');
 assert.equal(next.extraction.draft,undefined);assert.equal(next.invoiceReference,'');assert.equal(next.lines[0].invoicePrice,undefined);
 // An extra page only: nothing is relabelled and the figures stay.
 const page=withDoc(start(sent()),'page-2'),extra=send(page,{documentIds:[...page.receipt.documentIds,'page-2']},{correctCopy:false});
 assert.ok(extra.documents.every(d=>!d.copy));assert.equal(extra.invoiceReference,'DEMO-INV-001');assert.deepEqual(extra.corrections![0].changes,['Extra page or document added']);
});

test('stopping a correction puts the report back exactly, for staff and Accounts',()=>{
 const r=sent(),open=start(r);
 const removed=applyInvoiceCommand(open,cmd(open,'remove-document',{documentId:r.documents[0].id,reason:'WRONG'}),sampleStaff,{},days(1));
 const messy=withDoc(removed);
 for(const user of [sampleStaff,sampleOwner]){
  const back=applyInvoiceCommand(messy,cmd(messy,'cancel-correction'),user,{},days(2));
  assert.deepEqual(back.receipt,r.receipt);assert.equal(back.correction,undefined);assert.deepEqual(activeDocuments(back).map(d=>d.id),[r.documents[0].id]);
 }
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'cancel-correction'),sampleStaff,{},days(1)),/not being corrected/);
});

test('while the branch corrects, Accounts cannot approve, claim or save the check',()=>{
 const open=start(sent());
 for(const kind of ['approve-invoice','prepare-claim','save-review','hold','ask-branch'])assert.throws(()=>applyInvoiceCommand(open,cmd(open,kind,{reason:'x',owner:'y',note:'z'}),sampleOwner,{},days(1)),/branch is correcting/,kind);
});
