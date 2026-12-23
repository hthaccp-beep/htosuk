import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {storedInvoiceReader} from '../server/invoice-reader-connection.ts';
import {invoiceReadJobId} from '../server/invoice-case-reader.ts';
import {loadStoredInvoicePreparation} from '../server/invoice-preparation-storage.ts';
import {setInvoiceFileStoreForTests,type InvoiceFileStore} from '../server/invoice-file-store.ts';
import {invoiceFileMoveAction} from '../server/invoice-file-move.ts';
import {uploadInvoicePreparation} from '../shared/invoice-preparation.ts';
import type {PreparedInvoiceJob} from '../server/invoice-section-jobs.ts';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sectionSample} from './fixtures/invoice-sections.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';

// 9.113 (owner, 23 Dec 2026): move invoice files saved in the database before 9.111 into Firebase Storage.
function png(seed=0){
 const crc=(b:Buffer)=>{let c=0xffffffff;for(const v of b){c^=v;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;}return(c^0xffffffff)>>>0;};
 const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(body));return Buffer.concat([head,body,tail]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(64,0);ihdr.writeUInt32BE(64,4);ihdr[8]=8;ihdr[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc((64*3+1)*64,seed))),chunk('IEND',Buffer.alloc(0))]);
}
function fakeStore(opts:{failSaves?:boolean;corruptLoads?:boolean}={}){
 const files=new Map<string,Buffer>();
 const store:InvoiceFileStore={
  async save(path,bytes){if(opts.failSaves)throw new Error('bucket does not exist');files.set(path,Buffer.from(bytes));},
  async load(path){const b=files.get(path);if(!b)throw new Error('No such object');if(opts.corruptLoads&&!path.includes('_check'))return Buffer.concat([b,Buffer.from('x')]);return Buffer.from(b);},
  async remove(path){files.delete(path);},
 };
 return {store,files};
}
/** Two old invoices saved the pre-9.111 way (database parts, plus sealed AI pictures for the first). */
async function oldInvoices(){
 setInvoiceFileStoreForTests(null);
 const {record,bundle}=sectionSample(false,false);record.documents=[];
 const memory=invoiceMemoryStore([['_invoice_cases/'+record.id,record],['users/'+sampleOwner.id,sampleOwner],['users/'+sampleStaff.id,sampleStaff],['settings/role_permissions',{map:{}}],['_invoice_read_jobs/budget-offline',{approved:true,capPence:500,allocatedPence:0}]]);
 const reader=async(s:any)=>({data:bundle.results.find(r=>r.id===s.id)!.data,chargePence:1,usage:{inputTokens:10,outputTokens:10,estimatedUsd:.0001}});
 const call=(body:any,uid=sampleOwner.id)=>invoiceCaseAction(memory.db,uid,{caseId:record.id,...body},true,storedInvoiceReader(memory.db,'offline',reader));
 const ids:string[]=[];let version=record.version,first='';
 for(const seed of [0,7]){
  const bytes=png(seed),base64=bytes.toString('base64'),hash=createHash('sha256').update(bytes).digest('hex');
  const up=await call({action:'invoice-case-upload',expectedVersion:version,kind:seed?'LATER_INVOICE':'INVOICE',name:`OLD-${seed}.png`,mime:'image/png',base64});
  version=up.record.version;ids.push(up.documentId);
  if(!seed){first=base64;const plan:PreparedInvoiceJob={documentHash:hash,confirmed:true,revision:'photo-sections-v1',sections:bundle.plan.map(s=>({...s,width:64,height:64,sha256:hash,base64,reservePence:1}))};
   await uploadInvoicePreparation(call,{caseId:record.id,documentId:up.documentId,expectedVersion:version},plan);}
 }
 return {memory,call,ids,record,first,hash:createHash('sha256').update(png(0)).digest('hex')};
}
const partsOf=(m:any,id:string)=>[...m.data.keys()].filter((k:string)=>k.startsWith('_invoice_case_documents/'+id+'/')&&k.includes('/parts/'));
async function runAll(db:any,uid=sampleOwner.id){let r:any;for(let i=0;i<20;i++){r=await invoiceFileMoveAction(db,uid,{action:'invoice-case-files-move'});if(r.state.done)break;}return r;}
afterEach(()=>setInvoiceFileStoreForTests(undefined));

test('old invoice files and their AI pictures move to Storage, leave the database, and still open',async()=>{
 const o=await oldInvoices();
 assert.ok(partsOf(o.memory,o.ids[0]).length>0,'starts in the database');
 const s=fakeStore();setInvoiceFileStoreForTests(s.store);
 const status=await invoiceFileMoveAction(o.memory.db,sampleOwner.id,{action:'invoice-case-files-status'});
 assert.equal(status.storage!.working,true);assert.ok(![...s.files.keys()].some(k=>k.includes('_check')),'the test file is removed');
 const r=await runAll(o.memory.db);
 assert.equal(r.state.done,true);assert.equal(r.state.moved,2);assert.equal(r.state.pictures,1);assert.deepEqual(r.state.problems,[]);assert.ok(r.state.freedBytes>0);
 for(const id of o.ids){assert.deepEqual(partsOf(o.memory,id),[]);const m=o.memory.data.get('_invoice_case_documents/'+id);assert.equal(m.parts,0);assert.equal(m.storagePath,`invoice-documents/${o.record.id}/${id}`);}
 assert.ok(o.memory.data.get('_invoice_case_documents/'+o.ids[0]).preparedId,'other record fields kept');
 assert.equal((await o.call({action:'invoice-case-document',documentId:o.ids[0]})).base64,o.first);
 const plan=await loadStoredInvoicePreparation(o.memory.db,o.ids[0],o.hash,invoiceReadJobId(o.record.id,o.hash));assert.equal(plan.sections[0].base64,o.first);
 // Running again finds nothing left to move.
 const again=await invoiceFileMoveAction(o.memory.db,sampleOwner.id,{action:'invoice-case-files-move'});
 assert.equal(again.state.moved,0);assert.equal(again.state.alreadyInStorage,2);
});

test('a file whose Storage copy does not match stays in the database and is listed',async()=>{
 const o=await oldInvoices(),s=fakeStore({corruptLoads:true});setInvoiceFileStoreForTests(s.store);
 const r=await runAll(o.memory.db);
 assert.equal(r.state.moved,0);assert.equal(r.state.problems.length,2);
 for(const id of o.ids){assert.ok(partsOf(o.memory,id).length>0);assert.equal(o.memory.data.get('_invoice_case_documents/'+id).storagePath,undefined);}
 assert.ok(![...s.files.keys()].some(k=>!k.includes('/ai/')),'bad copies removed from Storage');
 setInvoiceFileStoreForTests(null);
 assert.equal((await o.call({action:'invoice-case-document',documentId:o.ids[0]})).base64,o.first);
});

test('a damaged database file is never moved',async()=>{
 const o=await oldInvoices();o.memory.data.set('_invoice_case_documents/'+o.ids[1]+'/parts/0',{base64:png(9).toString('base64')});
 setInvoiceFileStoreForTests(fakeStore().store);
 const r=await runAll(o.memory.db);
 assert.equal(r.state.moved,1);assert.equal(r.state.problems.length,1);assert.equal(r.state.problems[0].documentId,o.ids[1]);
 assert.ok(partsOf(o.memory,o.ids[1]).length>0);
});

test('nothing moves when Storage is off, and only the owner can move files',async()=>{
 const o=await oldInvoices();setInvoiceFileStoreForTests(fakeStore({failSaves:true}).store);
 await assert.rejects(invoiceFileMoveAction(o.memory.db,sampleOwner.id,{action:'invoice-case-files-move'}),/Nothing was moved/);
 const status=await invoiceFileMoveAction(o.memory.db,sampleOwner.id,{action:'invoice-case-files-status'});assert.equal(status.storage!.working,false);
 setInvoiceFileStoreForTests(null);
 await assert.rejects(invoiceFileMoveAction(o.memory.db,sampleOwner.id,{action:'invoice-case-files-move'}),/not set up/);
 setInvoiceFileStoreForTests(fakeStore().store);
 await assert.rejects(invoiceFileMoveAction(o.memory.db,sampleStaff.id,{action:'invoice-case-files-move'}),/Only the owner/);
 for(const id of o.ids)assert.ok(partsOf(o.memory,id).length>0);
});
