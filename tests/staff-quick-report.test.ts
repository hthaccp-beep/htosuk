import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sampleDraft,sampleStaff} from './fixtures/invoice-workflow.ts';
import {applyInvoiceCommand} from '../server/invoice-case-validation.ts';
import {PAPER_NOTE,isPaperIssue,recentCheckedByNames,rememberCheckedByName} from '../app/htos/staffQuickReport.ts';

const send=(r:any)=>applyInvoiceCommand(r,{kind:'submit-receipt',receipt:{...r.receipt,readable:true,checkedByName:'Rajesh'},expectedVersion:r.version,requestId:crypto.randomUUID()},sampleStaff,{},'2026-12-12T10:00:00Z');

test('"Shorts or problems" written on the paper is sent as one Other issue that the server accepts', () => {
  const r=sampleDraft();r.receipt.readable=false;
  r.receipt.statuses=['OTHER'];r.receipt.issues=[{id:'paper-1',kind:'OTHER',notes:PAPER_NOTE,documentIds:[]}];
  const next=send(r);
  assert.deepEqual(next.receipt.statuses,['OTHER']);
  assert.equal(next.receipt.issues[0].notes,PAPER_NOTE);
  assert.equal(next.receipt.readable,true);
  assert.ok(isPaperIssue(next.receipt.issues[0]));
  assert.equal(isPaperIssue({id:'x',kind:'OTHER',notes:'Box wet',documentIds:[]}),false);
});

test('"Everything arrived" needs no readable tick from staff any more', () => {
  const r=sampleDraft();r.receipt.readable=false;r.receipt.statuses=['RECEIVED'];r.receipt.issues=[];
  assert.equal(send(r).receipt.checkedByName,'Rajesh');
});

test('recent names: newest first, no duplicates, at most 6, safe without storage', () => {
  const store=new Map<string,string>();
  (globalThis as any).localStorage={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v)};
  for(const n of ['Rajesh','Mei','  ','Tom','rajesh','A','B','C','D'])rememberCheckedByName(n);
  assert.deepEqual(recentCheckedByNames(),['D','C','B','A','rajesh','Tom']);
  (globalThis as any).localStorage={getItem:()=>{throw new Error('blocked');},setItem:()=>{throw new Error('blocked');}};
  assert.deepEqual(recentCheckedByNames(),[]);
  assert.doesNotThrow(()=>rememberCheckedByName('Mei'));
  delete (globalThis as any).localStorage;
});

test('a phone on the Upload & delivery list updates sooner, but never with a report open', async () => {
  const {onUploadList,UPLOAD_LIST_FORCE_AFTER,isOrdersScreen} = await import('../shared/update-safety.ts');
  assert.equal(onUploadList({path:'/checks',search:''}),true);
  assert.equal(onUploadList({path:'/checks',search:'?order=o1'}),false,'an open report keeps the normal protection');
  assert.equal(onUploadList({path:'/new-order',search:''}),false);
  assert.ok(UPLOAD_LIST_FORCE_AFTER<=10_000);
  assert.equal(isOrdersScreen('/checks'),true);
});
