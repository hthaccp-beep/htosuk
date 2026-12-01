import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sampleReviewed,sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';
import {pendingApprovals} from '../shared/invoice-case.ts';

const scope={branchIds:['sample-putney'],supplierIds:['sample-foods']};
const accounts={id:'sample-accounts',active:true,role:'STAFF',...scope,permissionMode:'CUSTOM',customPermissions:['review_invoices','view_prices']};
const accountsApprover={id:'sample-accounts-approver',active:true,role:'STAFF',...scope,permissionMode:'CUSTOM',customPermissions:['review_invoices','view_prices','approve_invoice_credits']};
const manager={id:'sample-manager',active:true,role:'MANAGER',...scope,permissionMode:'CUSTOM',customPermissions:['view_prices','approve_invoice_credits']};
const otherBranchManager={...manager,id:'sample-manager-elsewhere',branchIds:['another-branch']};

function setup(){
 const record=sampleReviewed();delete (record as any).claim;record.credits=[];record.status='REVIEW';
 const memory=invoiceMemoryStore([['_invoice_cases/'+record.id,record],...[sampleOwner,sampleStaff,accounts,accountsApprover,manager,otherBranchManager].map(u=>['users/'+u.id,u] as [string,any]),['settings/role_permissions',{map:{}}]]);
 const get=()=>structuredClone(memory.data.get('_invoice_cases/'+record.id));
 const call=(body:any,uid:string)=>invoiceCaseAction(memory.db,uid,{caseId:record.id,...body},true);
 const command=(kind:string,uid:string,payload:any={})=>call({action:'invoice-case-command',command:{kind,requestId:randomUUID(),expectedVersion:get().version,...payload}},uid);
 const put=(r:any)=>memory.data.set('_invoice_cases/'+record.id,r);
 return {get,call,command,put};
}

test('a claim prepared by Accounts waits for a separate approver',async()=>{
 const f=setup();
 await f.command('prepare-claim',accounts.id);
 assert.equal(f.get().claim.state,'DRAFT');assert.equal(f.get().claim.preparedBy,accounts.id);
 assert.equal(pendingApprovals(f.get()).claim?.preparedBy,accounts.id);
 await assert.rejects(()=>f.command('approve-claim',accounts.id),/approver/);
 await assert.rejects(()=>f.command('approve-claim',sampleStaff.id),/approver/);
 await assert.rejects(()=>f.command('approve-claim',otherBranchManager.id),/approver/);
 const list=await f.call({action:'invoice-case-approvals'},manager.id);
 assert.deepEqual(list.records.map((r:any)=>r.id),[f.get().id]);
 const seen=await f.call({action:'invoice-case-get'},manager.id);assert.ok(seen.record.claim.lines.length>0);assert.ok(seen.record.lines[0].expectedPrice!=null);
 await assert.rejects(()=>f.command('save-review',manager.id,{}),/access/);
 await f.command('approve-claim',manager.id);
 assert.equal(f.get().claim.state,'APPROVED');assert.equal(f.get().claim.approvedBy,manager.id);
 assert.equal((await f.call({action:'invoice-case-approvals'},manager.id)).records.length,0);
});

test('nobody except the owner approves a claim they prepared themselves',async()=>{
 const f=setup();
 await f.command('prepare-claim',accountsApprover.id);
 await assert.rejects(()=>f.command('approve-claim',accountsApprover.id),/Another approver/);
 await f.command('approve-claim',manager.id);assert.equal(f.get().claim.state,'APPROVED');
 const g=setup();
 await g.command('prepare-claim',sampleOwner.id);await g.command('approve-claim',sampleOwner.id);
 assert.equal(g.get().claim.approvedBy,sampleOwner.id);
});

test('an approver can send a claim back to Accounts with a reason',async()=>{
 const f=setup();
 await f.command('prepare-claim',accounts.id);
 await assert.rejects(()=>f.command('return-claim',manager.id,{reason:''}),/sent back/);
 await f.command('return-claim',manager.id,{reason:'Rice price was agreed by phone; remove it.'});
 assert.equal(f.get().claim,undefined);assert.equal(f.get().status,'REVIEW');
 assert.match(f.get().audit.at(-1).details,/Rice price was agreed by phone/);
});

test('only approvers can list approvals',async()=>{
 const f=setup();
 await assert.rejects(()=>f.call({action:'invoice-case-approvals'},accounts.id),/Approver permission/);
 await assert.rejects(()=>f.call({action:'invoice-case-approvals'},sampleStaff.id),/Approver permission/);
});

test('a credit note recorded by Accounts needs a separate approver, who can also send it back',async()=>{
 const f=setup();
 await f.command('prepare-claim',accounts.id);await f.command('approve-claim',manager.id);
 const sent=f.get();sent.claim.state='SENT';sent.status='WAITING_CREDIT';f.put(sent);
 const record=async(reference:string)=>{
  const cur=f.get();
  const up=await f.call({action:'invoice-case-upload',expectedVersion:cur.version,kind:'CREDIT',name:reference+'.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-1.4\nFictional credit '+reference).toString('base64')},accounts.id);
  const line=f.get().claim.lines[0];
  await f.command('record-credit',accounts.id,{reference,documentId:up.documentId,invoiceReference:cur.invoiceReference,supplierId:cur.supplierId,lines:[{lineId:line.lineId,netPence:100}],vatPence:0,grossPence:100,verified:true});
  return f.get().credits.at(-1);
 };
 let credit=await record('SAMPLE-CN-1');
 assert.equal(credit.recordedBy,accounts.id);assert.equal(f.get().status,'CREDIT_REVIEW');
 assert.equal((await f.call({action:'invoice-case-approvals'},manager.id)).records.length,1);
 await f.command('return-credit',manager.id,{creditId:credit.id,reason:'Credit note shows the wrong invoice number.'});
 assert.equal(f.get().credits.length,0);assert.equal(f.get().status,'WAITING_CREDIT');
 credit=await record('SAMPLE-CN-2');
 await assert.rejects(()=>f.command('approve-credit',accounts.id,{creditId:credit.id}),/approver/);
 await f.command('approve-credit',manager.id,{creditId:credit.id});
 assert.equal(f.get().credits[0].status,'APPROVED');assert.equal(f.get().credits[0].approvedBy,manager.id);
});
