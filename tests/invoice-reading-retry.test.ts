import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {storedInvoiceReader} from '../server/invoice-reader-connection.ts';
import {invoiceReadJobId,readingStopReason,MAX_READING_RETRIES,STALLED_READING_MS} from '../server/invoice-case-reader.ts';
import {uploadInvoicePreparation} from '../shared/invoice-preparation.ts';
import type {PreparedInvoiceJob} from '../server/invoice-section-jobs.ts';
import {aiFailureText} from '../shared/invoice-ai-failure.ts';
import {backgroundReadLimits} from '../server/invoice-background-read.ts';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sectionSample} from './fixtures/invoice-sections.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';

function png(){
 const crc=(b:Buffer)=>{let c=0xffffffff;for(const v of b){c^=v;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;}return(c^0xffffffff)>>>0;};
 const chunk=(type:string,data:Buffer)=>{const body=Buffer.concat([Buffer.from(type),data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(body));return Buffer.concat([head,body,tail]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(64,0);ihdr.writeUInt32BE(64,4);ihdr[8]=8;ihdr[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc((64*3+1)*64))),chunk('IEND',Buffer.alloc(0))]);
}
const accountsUser={id:'sample-accounts',active:true,role:'STAFF',displayName:'Accounts',branchIds:['sample-putney'],supplierIds:['sample-foods'],permissionMode:'CUSTOM',customPermissions:['review_invoices','view_prices']};
/** A fake AI that fails the sections listed in failOn (once each). */
async function setup(failOn:string[]=[]){
 const {record,bundle}=sectionSample(false,false);record.documents=[];
 const memory=invoiceMemoryStore([['_invoice_cases/'+record.id,record],['users/'+sampleOwner.id,sampleOwner],['users/sample-accounts',accountsUser],['users/'+sampleStaff.id,sampleStaff],['settings/role_permissions',{map:{}}],['_invoice_read_jobs/budget-offline',{approved:true,capPence:500,allocatedPence:0}]]);
 const calls:string[]=[],failing=new Set(failOn);
 const reader=async(s:any)=>{calls.push(s.id);if(failing.delete(s.id))throw new Error('provider timeout');return {data:bundle.results.find(r=>r.id===s.id)!.data,chargePence:1,usage:{inputTokens:10,outputTokens:10,estimatedUsd:.0001}};};
 const call=(body:any,uid=sampleOwner.id)=>invoiceCaseAction(memory.db,uid,{caseId:record.id,...body},true,storedInvoiceReader(memory.db,'offline',reader));
 const bytes=png(),base64=bytes.toString('base64'),hash=createHash('sha256').update(bytes).digest('hex');
 const upload=await call({action:'invoice-case-upload',expectedVersion:record.version,kind:'INVOICE',name:'SAMPLE.png',mime:'image/png',base64});
 const identity={caseId:record.id,documentId:upload.documentId,expectedVersion:upload.record.version};
 const plan:PreparedInvoiceJob={documentHash:hash,confirmed:true,revision:'photo-sections-v1',sections:bundle.plan.map(s=>({...s,width:64,height:64,sha256:hash,base64,reservePence:1}))};
 await uploadInvoicePreparation(call,identity,plan);
 const jobKey='_invoice_read_jobs/'+invoiceReadJobId(record.id,hash);
 return {call,identity,plan,calls,memory,jobKey,read:()=>call({action:'invoice-case-read',...identity,documentIds:[identity.documentId]})};
}

test('a stopped reading says why, and Accounts can start it again keeping finished parts',async()=>{
 const f=await setup(['items-1']);
 await f.read();// header done
 await assert.rejects(f.read,/Invoice reading stopped/);
 let status=await f.call({action:'invoice-case-reading-status',...f.identity});
 assert.equal(status.state,'FAILED_OR_UNCERTAIN');assert.equal(status.reason,'AI');assert.equal(status.canRetry,true);
 // A second read is still refused: no automatic paid retry.
 await assert.rejects(f.read,/already been submitted/);
 // Staff cannot restart it.
 await assert.rejects(()=>f.call({action:'invoice-case-reading-retry',...f.identity},sampleStaff.id),/Accounts|delivery report/);
 const retried=await f.call({action:'invoice-case-reading-retry',...f.identity});
 assert.equal(retried.reading.state,'PAUSED');assert.equal(retried.reading.completed,1);
 assert.equal(f.memory.data.get(f.jobKey).retries,1);
 let last:any;for(let i=0;i<f.plan.sections.length-1;i++)last=await f.read();
 assert.ok(last.record.extraction.draft,'reading finished after Try again');
 // The finished header was not read twice; the failed rows section was read again once.
 assert.equal(f.calls.filter(id=>id==='header').length,1);
 assert.equal(f.calls.filter(id=>id==='items-1').length,2);
 assert.equal(f.memory.data.get(f.jobKey).state,'COMPLETE');
 await assert.rejects(()=>f.call({action:'invoice-case-reading-retry',...f.identity}),/not stopped/);
});

test('Try again is limited, and a reading cut off mid-run can be restarted',async()=>{
 const f=await setup();
 await f.read();
 // Simulate a run killed by the platform: the job stays RUNNING for ever.
 const job=f.memory.data.get(f.jobKey);f.memory.data.set(f.jobKey,{...job,state:'RUNNING',startedAt:new Date(Date.now()-STALLED_READING_MS-1000).toISOString()});
 let status=await f.call({action:'invoice-case-reading-status',...f.identity});
 assert.equal(status.state,'STALLED');assert.equal(status.reason,'CUT_OFF');assert.equal(status.canRetry,true);
 // A fresh RUNNING job is not "stopped".
 f.memory.data.set(f.jobKey,{...job,state:'RUNNING',startedAt:new Date().toISOString()});
 status=await f.call({action:'invoice-case-reading-status',...f.identity});assert.equal(status.state,'RUNNING');assert.equal(status.canRetry,false);
 await assert.rejects(()=>f.call({action:'invoice-case-reading-retry',...f.identity}),/not stopped/);
 // Used-up retries.
 f.memory.data.set(f.jobKey,{...job,state:'FAILED_OR_UNCERTAIN',reason:'AI',retries:MAX_READING_RETRIES});
 status=await f.call({action:'invoice-case-reading-status',...f.identity},'sample-accounts');assert.equal(status.canRetry,false);
 await assert.rejects(()=>f.call({action:'invoice-case-reading-retry',...f.identity},'sample-accounts'),/Type the figures/);
 // The owner can always start it again, e.g. after topping up the AI account.
 status=await f.call({action:'invoice-case-reading-status',...f.identity});assert.equal(status.canRetry,true);
 const again=await f.call({action:'invoice-case-reading-retry',...f.identity});assert.equal(again.reading.state,'PAUSED');
});

test('plain stop reasons and background runs that fit inside the 120 s limit',()=>{
 assert.equal(readingStopReason(new Error('Reading budget reached. Completed sections are saved.')),'BUDGET');
 assert.equal(readingStopReason(new Error('Section reading stopped. Completed sections and uncertain usage are retained; no automatic retry.')),'AI');
 assert.equal(readingStopReason(new Error('Document unavailable.')),'DOCUMENT');
 assert.equal(readingStopReason(new Error('Save the prepared photo before starting the reading.')),'SCAN');
 assert.equal(readingStopReason(new Error('x')),'OTHER');
 // Last section may start at runMs and take up to 90 s; Vercel stops the function at 120 s.
 assert.ok(backgroundReadLimits.runMs+90000<120000);
});

test('the page is told what the AI service answered for the failed part',async()=>{
 const f=await setup(['items-1']);
 await f.read();await assert.rejects(f.read,/Invoice reading stopped/);
 const key=f.jobKey+'/sections/state',state=f.memory.data.get(key);
 state.sections.find((x:any)=>x.id==='items-1').failure={httpStatus:429,phase:'REQUEST',errorCode:'insufficient_quota',elapsedMs:300};
 const status=await f.call({action:'invoice-case-reading-status',...f.identity});
 assert.deepEqual(status.detail,{httpStatus:429,phase:'REQUEST',errorCode:'insufficient_quota',elapsedMs:300});
 assert.match(aiFailureText(status.detail)!.text,/no credit left/);
});
