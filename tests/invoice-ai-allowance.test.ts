import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowanceMonth,ensureInvoiceReadingBudget,invoiceAllowanceSummary,monthlyBudgetId,resolveBudgetConfig,SECTION_RESERVE_PENCE,saveMonthlyAllowance} from '../server/invoice-reading-budget.ts';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {nextAllowanceStart} from '../app/htos/InvoiceAiAllowance.tsx';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';

const env={HTOS_INVOICE_READING_BUDGET_ID:'stage2'} as any;

test('the allowance starts again each London month',()=>{
 assert.equal(allowanceMonth(new Date('2026-12-31T23:30:00Z')),'2026-12');
 assert.equal(allowanceMonth(new Date('2027-01-01T00:00:00Z')),'2027-01');
 assert.equal(allowanceMonth(new Date('2026-06-30T23:30:00Z')),'2026-07');// BST
 assert.equal(monthlyBudgetId('stage2',new Date('2026-12-18T12:00:00Z')),'stage2-2026-12');
 assert.equal(nextAllowanceStart('2026-12'),'1 January');assert.equal(nextAllowanceStart('2027-03'),'1 April');
});

test('a used-up old budget no longer blocks reading: this month starts fresh with the approved limit',async()=>{
 const memory=invoiceMemoryStore([['_invoice_read_jobs/budget-stage2',{approved:true,capPence:200,allocatedPence:195}]]);
 const config=(await resolveBudgetConfig(memory.db,env))!;
 assert.deepEqual({id:config.id,capPence:config.capPence},{id:'stage2',capPence:200});
 const budget=await ensureInvoiceReadingBudget(memory.db,config,new Date('2026-12-18T22:00:00Z'));
 assert.equal(budget.allocatedPence,0);assert.equal(budget.capPence,200);
 assert.equal(memory.data.get('_invoice_read_jobs/budget-stage2').allocatedPence,195,'old budget untouched');
 // No approved budget at all: no allowance is invented.
 assert.equal(await resolveBudgetConfig(invoiceMemoryStore([]).db,env),null);
 assert.equal(await resolveBudgetConfig(invoiceMemoryStore([['_invoice_read_jobs/budget-stage2',{approved:false,capPence:200,allocatedPence:0}]]).db,env),null);
 assert.ok(SECTION_RESERVE_PENCE<=15);
});

test('owner sets the monthly limit; Accounts can see used and left but not change it',async()=>{
 const now=new Date();
 const memory=invoiceMemoryStore([['_invoice_read_jobs/budget-stage2',{approved:true,capPence:200,allocatedPence:0}],['users/'+sampleOwner.id,sampleOwner],['users/'+sampleStaff.id,sampleStaff],['settings/role_permissions',{map:{}}]]);
 const config=(await resolveBudgetConfig(memory.db,env))!;
 await ensureInvoiceReadingBudget(memory.db,config,now);memory.data.get('_invoice_read_jobs/budget-'+monthlyBudgetId('stage2',now)).allocatedPence=45;
 const call=(body:any,uid=sampleOwner.id)=>invoiceCaseAction(memory.db,uid,body,true,undefined,config);
 let summary=await call({action:'invoice-case-ai-allowance'});
 assert.equal(summary.usedPence,45);assert.equal(summary.limitPence,200);assert.equal(summary.leftPence,155);assert.equal(summary.canEdit,sampleOwner.role==='CREATOR');
 await assert.rejects(()=>call({action:'invoice-case-ai-allowance'},sampleStaff.id),/permission/);
 if(sampleOwner.role==='CREATOR'){
  summary=await call({action:'invoice-case-ai-allowance-save',monthlyLimitPence:2000});
  assert.equal(summary.limitPence,2000);assert.equal(summary.leftPence,1955);
  await assert.rejects(()=>call({action:'invoice-case-ai-allowance-save',monthlyLimitPence:999999}),/from £0 to £100/);
  // The new limit applies to the current month's allowance.
  const budget=await ensureInvoiceReadingBudget(memory.db,config,now);assert.equal(budget.capPence,2000);assert.equal(budget.allocatedPence,45);
 }
 await assert.rejects(()=>saveMonthlyAllowance(memory.db,'x',-1),/monthly limit/);
 assert.deepEqual(await invoiceAllowanceSummary(memory.db,null),{configured:false});
});
