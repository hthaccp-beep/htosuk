import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyInvoiceCommand,staffCase,assertInvoiceScanAccess} from '../server/invoice-case-validation.ts';
import {activeDocuments} from '../shared/invoice-case.ts';
import {invoiceReceiptSummary,staffInvoiceStatus} from '../shared/invoice-receipt-summary.ts';
import {sampleDraft,sampleOwner,sampleReviewed,sampleStaff} from './fixtures/invoice-workflow.ts';
const AT='2026-12-11T08:00:00.000Z';
let n=0;const cmd=(r:any,kind:string,extra:any={})=>({kind,requestId:`remove-test-${++n}`,expectedVersion:r.version,...extra});

test('staff remove a wrong upload before submitting; it is kept with the reason and leaves the report',()=>{
 const r=sampleDraft();r.receipt.documentIds=[r.documents[0].id];
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:r.documents[0].id,reason:'OTHER'}),sampleStaff,{},AT),/short reason/);
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:r.documents[0].id,reason:'NOPE'}),sampleStaff,{},AT),/Choose why/);
 const next=applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:r.documents[0].id,reason:'WRONG',note:'Order sheet'}),sampleStaff,{},AT);
 assert.equal(next.documents.length,1);assert.equal(next.documents[0].removed?.reason,'WRONG');assert.equal(next.documents[0].removed?.note,'Order sheet');
 assert.deepEqual(next.receipt.documentIds,[]);assert.equal(activeDocuments(next).length,0);
 assert.match(next.audit.at(-1)!.details,/Removed "SAMPLE-invoice.pdf": Not the invoice/);
 assert.throws(()=>applyInvoiceCommand(next,cmd(next,'remove-document',{documentId:r.documents[0].id,reason:'WRONG'}),sampleStaff,{},AT),/Choose a document/);
 assert.throws(()=>assertInvoiceScanAccess(sampleOwner,{},next,r.documents[0].id),/was removed/);
});

test('after submitting only Accounts can remove; the AI reading of that document is cleared',()=>{
 const r=sampleReviewed();r.extraction={state:'READY',warnings:[],draft:{documentId:r.documents[0].id}};
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:r.documents[0].id,reason:'WRONG'}),sampleStaff,{},AT),/with Accounts/);
 const next=applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:r.documents[0].id,reason:'BLURRY'}),sampleOwner,{},AT);
 assert.equal(next.invoiceDocumentId,'');assert.equal((next.extraction as any).draft,undefined);assert.match(next.extraction.warnings[0],/new upload will be read/);
 assert.equal(next.documents[0].removed?.byName,'Sample Accounts');
 assert.equal(invoiceReceiptSummary(next.id,next).documents,0);
});

test('Accounts can ask the branch; the branch sees the note, fixes and submits again',()=>{
 const r=sampleReviewed();
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'ask-branch',{note:''}),sampleOwner,{},AT),/what the branch should do/);
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'ask-branch',{note:'x'}),sampleStaff,{},AT),/access/);
 const back=applyInvoiceCommand(r,cmd(r,'ask-branch',{note:'Please upload the invoice, not the order sheet.'}),sampleOwner,{},AT);
 assert.equal(back.status,'DRAFT');assert.equal(back.receipt.submittedAt,undefined);assert.equal(back.returnedToBranch?.note,'Please upload the invoice, not the order sheet.');
 assert.equal((staffCase(back) as any).returnedToBranch.note,'Please upload the invoice, not the order sheet.');
 assert.equal(staffInvoiceStatus(invoiceReceiptSummary(back.id,back)).label,'Sent back by Accounts · please fix');
 // The branch can now remove the wrong photo and submit again.
 const removed=applyInvoiceCommand(back,cmd(back,'remove-document',{documentId:back.documents[0].id,reason:'WRONG'}),sampleStaff,{},AT);
 const withNew={...removed,documents:[...removed.documents,{...removed.documents[0],id:'right-invoice',removed:undefined}]};delete (withNew.documents[1] as any).removed;
 const again=applyInvoiceCommand(withNew,cmd(withNew,'submit-receipt',{receipt:{...withNew.receipt,documentIds:['right-invoice'],readable:true,checkedByName:'Sam'}}),sampleStaff,{},AT);
 assert.equal(again.status,'REVIEW');assert.equal(again.returnedToBranch,undefined);assert.match(again.audit.at(-1)!.details,/submitted again/);
});

test('a document behind a prepared claim cannot be removed, and the branch cannot be asked',()=>{
 const r=sampleReviewed();r.claim={id:'c',revision:1,state:'DRAFT',recipient:'',subject:'',message:'',lines:[]} as any;
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:r.documents[0].id,reason:'WRONG'}),sampleOwner,{},AT),/claim was prepared/);
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'ask-branch',{note:'x'}),sampleOwner,{},AT),/claim has been prepared/);
});

test('Accounts can remove a later invoice; staff cannot; credit notes are never removed here',()=>{
 const r=sampleDraft();const base=r.documents[0];
 r.documents.push({...base,id:'later-1',kind:'LATER_INVOICE',name:'later.pdf'},{...base,id:'credit-1',kind:'CREDIT',name:'credit.pdf'});
 assert.throws(()=>applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:'later-1',reason:'WRONG'}),sampleStaff,{},AT),/Ask Accounts/);
 const next=applyInvoiceCommand(r,cmd(r,'remove-document',{documentId:'later-1',reason:'DUPLICATE'}),sampleOwner,{},AT);
 assert.equal(next.documents.find(d=>d.id==='later-1')?.removed?.reason,'DUPLICATE');
 assert.throws(()=>applyInvoiceCommand(next,cmd(next,'remove-document',{documentId:'credit-1',reason:'WRONG'}),sampleOwner,{},AT),/Choose a document/);
});
