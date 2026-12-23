import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {storedInvoiceReader} from '../server/invoice-reader-connection.ts';
import {invoiceReadJobId} from '../server/invoice-case-reader.ts';
import {loadStoredInvoicePreparation} from '../server/invoice-preparation-storage.ts';
import {setInvoiceFileStoreForTests,loadInvoiceDocumentBase64,type InvoiceFileStore} from '../server/invoice-file-store.ts';
import {uploadInvoicePreparation} from '../shared/invoice-preparation.ts';
import type {PreparedInvoiceJob} from '../server/invoice-section-jobs.ts';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sectionSample} from './fixtures/invoice-sections.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';

// 9.111 (owner, 22 Dec 2026): one file per invoice, kept in Firebase Storage, with the database as a safe fallback.
function png(){
 const crc=(b:Buffer)=>{let c=0xffffffff;for(const v of b){c^=v;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;}return(c^0xffffffff)>>>0;};
 const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(body));return Buffer.concat([head,body,tail]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(64,0);ihdr.writeUInt32BE(64,4);ihdr[8]=8;ihdr[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc((64*3+1)*64))),chunk('IEND',Buffer.alloc(0))]);
}
function fakeStore(failSaves=false){
 const files=new Map<string,Buffer>(),saves:string[]=[];
 const store:InvoiceFileStore={
  async save(path,bytes){saves.push(path);if(failSaves)throw new Error('Storage not switched on');files.set(path,Buffer.from(bytes));},
  async load(path){const b=files.get(path);if(!b)throw new Error('No such object');return Buffer.from(b);},
  async remove(path){files.delete(path);},
 };
 return {store,files,saves};
}
async function setup(store:InvoiceFileStore|null){
 setInvoiceFileStoreForTests(store);
 const {record,bundle}=sectionSample(false,false);record.documents=[];
 const memory=invoiceMemoryStore([['_invoice_cases/'+record.id,record],['users/'+sampleOwner.id,sampleOwner],['users/'+sampleStaff.id,sampleStaff],['settings/role_permissions',{map:{}}],['_invoice_read_jobs/budget-offline',{approved:true,capPence:500,allocatedPence:0}]]);
 const calls:string[]=[],reader=async(s:any)=>{calls.push(s.id);return {data:bundle.results.find(r=>r.id===s.id)!.data,chargePence:1,usage:{inputTokens:10,outputTokens:10,estimatedUsd:.0001}};};
 const call=(body:any,uid=sampleOwner.id)=>invoiceCaseAction(memory.db,uid,{caseId:record.id,...body},true,storedInvoiceReader(memory.db,'offline',reader));
 const bytes=png(),base64=bytes.toString('base64'),hash=createHash('sha256').update(bytes).digest('hex');
 const upload=await call({action:'invoice-case-upload',expectedVersion:record.version,kind:'INVOICE',name:'SAMPLE.png',mime:'image/png',base64});
 const identity={caseId:record.id,documentId:upload.documentId,expectedVersion:upload.record.version};
 const plan:PreparedInvoiceJob={documentHash:hash,confirmed:true,revision:'photo-sections-v1',sections:bundle.plan.map(s=>({...s,width:64,height:64,sha256:hash,base64,reservePence:1}))};
 return {call,identity,plan,record,base64,hash,calls,memory};
}
afterEach(()=>setInvoiceFileStoreForTests(undefined));

test('a new upload is saved in Firebase Storage; the database keeps only where it is, and it opens as before',async()=>{
 const s=fakeStore(),f=await setup(s.store),key='_invoice_case_documents/'+f.identity.documentId,manifest=f.memory.data.get(key);
 assert.equal(manifest.storagePath,`invoice-documents/${f.record.id}/${f.identity.documentId}`);
 assert.equal(manifest.parts,0);
 assert.ok(![...f.memory.data.keys()].some(k=>k.startsWith(key+'/parts/')),'no file parts in the database');
 assert.equal(s.files.get(manifest.storagePath)!.toString('base64'),f.base64);
 const opened=await f.call({action:'invoice-case-document',documentId:f.identity.documentId});
 assert.equal(opened.base64,f.base64);assert.equal(opened.mime,'image/png');
});

test('if Storage is not switched on, the upload is saved in the database exactly as before',async()=>{
 const s=fakeStore(true),f=await setup(s.store),key='_invoice_case_documents/'+f.identity.documentId,manifest=f.memory.data.get(key);
 assert.equal(s.saves.length,1);assert.equal(manifest.storagePath,undefined);assert.equal(manifest.parts,1);
 assert.equal(f.memory.data.get(key+'/parts/0').base64,f.base64);
 assert.equal((await f.call({action:'invoice-case-document',documentId:f.identity.documentId})).base64,f.base64);
});

test('older invoices saved in the database still open when Storage is on',async()=>{
 const f=await setup(null);setInvoiceFileStoreForTests(fakeStore().store);
 assert.equal((await f.call({action:'invoice-case-document',documentId:f.identity.documentId})).base64,f.base64);
});

test('a changed or missing Storage file is never shown or read',async()=>{
 const s=fakeStore(),f=await setup(s.store),path=f.memory.data.get('_invoice_case_documents/'+f.identity.documentId).storagePath;
 s.files.set(path,Buffer.from('changed'));
 await assert.rejects(()=>f.call({action:'invoice-case-document',documentId:f.identity.documentId}),/integrity/);
 s.files.delete(path);
 await assert.rejects(()=>loadInvoiceDocumentBase64(f.memory.db,f.identity.documentId,{caseId:f.record.id,sha256:f.hash}));
 await assert.rejects(()=>loadInvoiceDocumentBase64(f.memory.db,f.identity.documentId,{caseId:'another-case',sha256:f.hash}),/not available/);
});

test('sealed AI pictures move to Storage, leave the database, and the AI still reads them',async()=>{
 const s=fakeStore(),f=await setup(s.store);
 await uploadInvoicePreparation(f.call,f.identity,f.plan);
 const keys=[...f.memory.data.keys()];
 assert.ok(!keys.some(k=>k.includes('/preparations/')&&k.includes('/parts/')),'AI picture parts deleted from the database');
 const aiFiles=[...s.files.keys()].filter(k=>k.includes('/ai/'));assert.equal(aiFiles.length,f.plan.sections.length);
 const loaded=await loadStoredInvoicePreparation(f.memory.db,f.identity.documentId,f.hash,invoiceReadJobId(f.record.id,f.hash));
 assert.equal(loaded.sections.length,f.plan.sections.length);assert.equal(loaded.sections[0].base64,f.base64);
 // The cleaned-up scan for Accounts and the AI reading both use the moved pictures.
 const {scan}=await f.call({action:'invoice-case-preparation-scan',...f.identity});assert.equal(scan.base64,f.base64);
 let last:any;for(let i=0;i<f.plan.sections.length;i++)last=await f.call({action:'invoice-case-read',...f.identity,documentIds:[f.identity.documentId]});
 assert.equal(f.calls.length,f.plan.sections.length);assert.ok(last.record.extraction.draft);
});

test('AI pictures stay in the database when Storage is unavailable',async()=>{
 const f=await setup(null);
 await uploadInvoicePreparation(f.call,f.identity,f.plan);
 assert.ok([...f.memory.data.keys()].some(k=>k.includes('/preparations/')&&k.includes('/parts/')));
 const loaded=await loadStoredInvoicePreparation(f.memory.db,f.identity.documentId,f.hash,invoiceReadJobId(f.record.id,f.hash));
 assert.equal(loaded.sections[0].base64,f.base64);
});
