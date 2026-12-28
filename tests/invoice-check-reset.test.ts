import {test} from 'node:test';
import assert from 'node:assert/strict';
import {invoiceCheckResetAction} from '../server/invoice-check-reset.ts';
import {invoiceReadJobId} from '../server/invoice-case-reader.ts';
import {hasCheckWork} from '../shared/invoice-check-reset.ts';
import {attachInvoiceExtraction,invoiceExtractionDraft} from '../shared/invoice-extraction.ts';
import {invoiceFromSections} from '../shared/invoice-section-extraction.ts';
import {isReadOnlyAction} from '../shared/read-only-actions.ts';
import {createHash} from 'node:crypto';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sectionSample} from './fixtures/invoice-sections.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';

const hash='a'.repeat(64),document={id:'doc-1',kind:'INVOICE',name:'a.pdf',mime:'application/pdf',size:1,sha256:hash,uploadedAt:'',uploadedBy:'x'} as const;
const refKey=(supplier:string,ref:string)=>'_invoice_case_references/'+createHash('sha256').update(supplier+'|'+ref).digest('hex');
/** A part-checked invoice; read=true has a finished AI reading. */
function checked(id:string,read:boolean,reference='INV-'+id){
 const {record,bundle}=sectionSample(false,false);
 let r:any={...structuredClone(record),id,documents:[{...document}],status:'REVIEW'};r.receipt.documentIds=['doc-1'];r.receipt.submittedAt='2026-12-20T09:00:00Z';
 if(read)r=attachInvoiceExtraction(r,'doc-1',invoiceFromSections({...bundle,documentHash:hash},hash));
 r.version=7;r.invoiceReference=reference;r.invoiceDate='2026-12-20';r.invoiceDocumentId='doc-1';r.invoiceNetPence=100;r.invoiceVatPence=0;r.invoiceGrossPence=100;r.matchingVerified=true;r.notes='Rang supplier';
 r.lines=r.lines.map((l:any)=>({...l,invoiceQuantity:2,invoicePrice:3,reviewed:true,resolution:'ACCEPT',reason:'ok'}));
 r.extraction={...r.extraction,extraReviews:[{page:1,row:1}],documentConfirmed:{documentHash:hash,by:'x',at:'x'}};
 return r;
}
function store(cases:any[],extra:[string,any][]=[]){
 return invoiceMemoryStore([['users/'+sampleOwner.id,{...sampleOwner,active:true,role:'CREATOR'}],['users/'+sampleStaff.id,sampleStaff],...cases.flatMap(c=>[['_invoice_cases/'+c.id,c],...(c.invoiceReference?[[refKey(c.supplierId,c.invoiceReference.toUpperCase()),{caseId:c.id,value:c.invoiceReference}]]:[])] as [string,any][]),...extra]);
}
const call=(m:any,body:any,uid=sampleOwner.id)=>invoiceCheckResetAction(m.db,uid,body) as Promise<any>;
async function runAll(m:any){let cursor='',r:any;do{r=await call(m,{action:'invoice-case-reset-run',cursor});cursor=r.cursor;}while(!r.done);return r;}

test('reset clears the check but keeps delivery, documents, notes and the finished AI reading',async()=>{
 const a=checked('a',true),m=store([a]);
 assert.equal((await call(m,{action:'invoice-case-reset-status'})).toReset,1);
 assert.equal((await runAll(m)).last.reset,1);
 const r=m.data.get('_invoice_cases/a');
 assert.equal(hasCheckWork(r),false);assert.equal(r.version,8);
 assert.deepEqual(r.receipt,a.receipt);assert.deepEqual(r.documents,a.documents);assert.equal(r.notes,'Rang supplier');
 assert.deepEqual(r.lines.map((l:any)=>[l.id,l.ordered,l.received,l.expectedPrice]),a.lines.map((l:any)=>[l.id,l.ordered,l.received,l.expectedPrice]));
 assert.deepEqual(invoiceExtractionDraft(r)!.extracted,invoiceExtractionDraft(a)!.extracted);
 assert.equal(m.data.has(refKey(a.supplierId,'INV-A')),false,'the invoice number can be used again');
 assert.equal([...m.data.keys()].some(k=>k.startsWith('stock_branches')),false);
});

test('approved, claimed, credited, later-delivery and unsubmitted invoices are never touched',async()=>{
 const list=[{...checked('p',true),status:'APPROVED'},{...checked('q',true),claim:{state:'SENT',lines:[]}},{...checked('r',true),credits:[{id:'c'}]},{...checked('s',true),laterReceipts:[{status:'PENDING'}]},{...checked('t',true),status:'DRAFT'}];
 const m=store(list),before=structuredClone([...m.data].filter(([k])=>k.startsWith('_invoice_cases/')));
 assert.equal((await runAll(m)).last.reset,0);
 assert.deepEqual([...m.data].filter(([k])=>k.startsWith('_invoice_cases/')),before);
});

test('a stopped reading can start again keeping its finished parts; a running one is left alone',async()=>{
 const key=(id:string)=>'_invoice_read_jobs/'+invoiceReadJobId(id,hash),now=new Date().toISOString();
 const m=store([checked('a',false),checked('b',false),checked('c',false),checked('d',false)],[
  [key('a'),{caseId:'a',state:'FAILED_OR_UNCERTAIN',reason:'AI',retries:3}],[key('a')+'/sections/state',{sections:[{id:'header',state:'COMPLETE',data:1},{id:'rows',state:'UNCERTAIN',token:'t'}]}],
  [key('b'),{caseId:'b',state:'RUNNING',startedAt:now}],[key('c'),{caseId:'c',state:'COMPLETE',result:{draft:{x:1}}}],[key('d'),{caseId:'d',state:'RUNNING',startedAt:'2026-12-20T09:00:00Z'}]]);
 await runAll(m);
 assert.equal(m.data.get(key('a')).state,'PAUSED');assert.equal(m.data.get(key('a')).completed,1);
 assert.deepEqual(m.data.get(key('a')+'/sections/state').sections.map((s:any)=>s.state),['COMPLETE','PENDING']);
 assert.equal(m.data.get(key('b')).state,'RUNNING');assert.equal(m.data.get(key('c')).state,'RESULT_REQUIRES_RECOVERY');assert.equal(m.data.get(key('d')).state,'PAUSED');
});

test('undo puts back untouched invoices, keeps newer work, and never takes a number used elsewhere',async()=>{
 const cases=Array.from({length:33},(_,i)=>checked('n'+String(i).padStart(2,'0'),true)),m=store(cases);
 assert.equal((await runAll(m)).last.reset,33,'more than one batch');
 const opened=m.data.get('_invoice_cases/n01');m.data.set('_invoice_cases/n01',{...opened,version:opened.version+1,invoiceReference:'NEW'});
 m.data.set(refKey(cases[2].supplierId,'INV-N02'),{caseId:'other',value:'INV-n02'});
 let offset=0,restored=0,kept=0,r:any;do{r=await call(m,{action:'invoice-case-reset-undo',offset});offset=r.offset;restored+=r.restored;kept+=r.kept;}while(!r.done);
 assert.equal(restored,31);assert.equal(kept,2);
 const back=m.data.get('_invoice_cases/n00');
 assert.equal(back.version,9);assert.deepEqual(back.lines,cases[0].lines);assert.equal(back.invoiceReference,'INV-n00');assert.equal(back.audit.at(-1).action,'undo-reset-check');
 assert.equal(m.data.get(refKey(cases[0].supplierId,'INV-N00')).caseId,'n00');
 assert.equal(m.data.get('_invoice_cases/n01').invoiceReference,'NEW');assert.equal(m.data.get(refKey(cases[2].supplierId,'INV-N02')).caseId,'other');
});

test('an interrupted reset carries on in the same log, so all of it can be undone',async()=>{
 const m=store(Array.from({length:20},(_,i)=>checked('n'+String(i).padStart(2,'0'),true)));
 const first=await call(m,{action:'invoice-case-reset-run'});assert.equal(first.done,false);assert.equal(first.last.reset,15);
 assert.equal((await runAll(m)).last.reset,20);
});

test('only the owner can count, reset or undo',async()=>{
 const m=store([checked('a',true)]);
 for(const uid of [sampleStaff.id,'nobody'])for(const action of ['invoice-case-reset-status','invoice-case-reset-run','invoice-case-reset-undo'])await assert.rejects(call(m,{action},uid),/Only the owner/);
 assert.equal(isReadOnlyAction('invoice-case-reset-status'),true);assert.equal(isReadOnlyAction('invoice-case-reset-run'),false);
});
