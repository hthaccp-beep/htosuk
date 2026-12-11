import test from 'node:test';
import assert from 'node:assert/strict';
import {readInvoiceInBackground,handOverUrl,backgroundReadLimits} from '../server/invoice-background-read.ts';
import {validatePreparationManifest} from '../server/invoice-preparation-storage.ts';
import {assertInvoiceScanAccess} from '../server/invoice-case-validation.ts';
import {validateInvoiceDocument} from '../server/invoice-case-service.ts';

const section=(id:string,kind:string,page:number)=>({id,kind,page,sha256:'a'.repeat(64),width:100,height:100,length:400,parts:1});
const manifest=(sections:any[])=>({documentHash:'b'.repeat(64),revision:'photo-sections-v1',confirmed:true,sections});

test('a scanned PDF can carry reading sections from several pages, header on page 1', () => {
  const m=validatePreparationManifest(manifest([section('header','header',1),section('p1-rows-1','rows',1),section('p2-rows-1','rows',2),section('totals','totals',2)]));
  assert.deepEqual(m.sections.map(s=>s.page),[1,1,2,2]);
  assert.throws(()=>validatePreparationManifest(manifest([section('header','header',2),section('r','rows',2),section('totals','totals',2)])));
  assert.throws(()=>validatePreparationManifest(manifest([section('header','header',1),section('r','rows',99),section('totals','totals',1)])));
});

test('hand-over only goes to this app\'s own address', () => {
  assert.equal(handOverUrl('htosuk.vercel.app'),'https://htosuk.vercel.app/api/admin/invoice-reading');
  assert.equal(handOverUrl('evil.example.com'),null);
  assert.equal(handOverUrl('htosuk.vercel.app.evil.com'),null);
  assert.equal(handOverUrl(undefined),null);
});

function fakeDb(version=3){return {collection:()=>({doc:()=>({get:async()=>({exists:true,data:()=>({version})})})})};}

test('background reading stops when a section fails and never retries it', async () => {
  let calls=0;
  const reader={resumable:true,read:async()=>{calls++;throw new Error('provider down');}};
  // invoiceCaseAction throws for a missing case in this fake database, which must end the run quietly.
  const outcome=await readInvoiceInBackground({db:fakeDb(),uid:'u',caseId:'c',documentId:'d',reader:reader as any,hop:0,handOver:async()=>true});
  assert.equal(outcome,'STOPPED');
  assert.ok(calls<=1);
});

test('background reading hands over before the time limit, at most maxHops times', async () => {
  let t=0;const now=()=>t;
  const handed:number[]=[];
  const db=fakeDb();
  // First loop check happens before any section, so with the clock past the limit it hands over straight away.
  t=backgroundReadLimits.runMs+1;let start=0;
  const outcome=await readInvoiceInBackground({db,uid:'u',caseId:'c',documentId:'d',reader:{} as any,hop:0,now:()=>{const v=start===0?0:now();start=1;return v;},handOver:async h=>{handed.push(h);return true;}});
  assert.equal(outcome,'HANDED_OVER');assert.deepEqual(handed,[1]);
  start=0;
  const last=await readInvoiceInBackground({db,uid:'u',caseId:'c',documentId:'d',reader:{} as any,hop:backgroundReadLimits.maxHops-1,now:()=>{const v=start===0?0:now();start=1;return v;},handOver:async()=>true});
  assert.equal(last,'STOPPED');
});

test('staff may prepare their own upload before submitting, but not someone else\'s', () => {
  const user={id:'s1',role:'STAFF',active:true,branchIds:['b1'],permissionMode:'CUSTOM',customPermissions:['scan_invoices','view_received_orders']};
  const record:any={id:'c',branchId:'b1',supplierId:'s',status:'DRAFT',receipt:{documentIds:[],statuses:[],issues:[]},documents:[{id:'own',kind:'INVOICE',uploadedBy:'s1'},{id:'other',kind:'INVOICE',uploadedBy:'s2'}]};
  let own:unknown;try{own=assertInvoiceScanAccess(user,{},record,'own');}catch(e){own=e;}
  let other:unknown;try{other=assertInvoiceScanAccess(user,{},record,'other');}catch(e){other=e;}
  assert.equal((other as Error).message,'Only documents in your delivery report can be scanned.');
  assert.equal(own,false);
  record.receipt.submittedAt='2026-12-11T10:00:00Z';
  assert.throws(()=>assertInvoiceScanAccess(user,{},record,'own'),/Only documents in your delivery report/);
});

test('the colour copy of a scanned page must be a photo', () => {
  const pdf=Buffer.from('%PDF-1.4 test').toString('base64');
  assert.throws(()=>validateInvoiceDocument({kind:'ORIGINAL',name:'x.pdf',mime:'application/pdf',base64:pdf}),/must be a photo/);
  const jpeg=Buffer.from([255,216,255,224,0,16]).toString('base64');
  assert.equal(validateInvoiceDocument({kind:'ORIGINAL',name:'x.jpg',mime:'image/jpeg',base64:jpeg}).mime,'image/jpeg');
});
