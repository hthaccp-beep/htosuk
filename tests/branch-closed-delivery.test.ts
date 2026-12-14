import test from 'node:test';
import assert from 'node:assert/strict';
import {branchClosedReason,validateBranchDelivery} from '../utils/deliveryScheduler.ts';
import {mobileDeliveryDates} from '../app/htos/mobileDeliveryDates.ts';

const hours=(closedDay:number)=>Array.from({length:7},(_,i)=>({closed:i===closedDay,open:'',close:''}));
const supplier={id:'s',name:'Supplier',active:true,deliveryRules:{},deliverySchedules:{default:'Order by 10pm'}} as any;
const now=new Date('2026-12-14T10:00:00Z'); // Monday

test('a date in the branch closed dates cannot take a delivery, and the reason says where to change it',()=>{
  const reason=branchClosedReason({name:'Bloomsbury',closedDates:['2026-12-16']},'2026-12-16');
  assert.match(reason,/Bloomsbury is closed on/);assert.match(reason,/Days & departments/);
  assert.equal(branchClosedReason({name:'Bloomsbury',closedDates:['2026-12-16']},'2026-12-17'),'');
});

test('a weekday marked Closed in opening hours cannot take a delivery; blank hours never block',()=>{
  assert.match(branchClosedReason({name:'Ealing',openingHours:hours(3)},'2026-12-16'),/closed on Wednesdays/);
  assert.equal(branchClosedReason({name:'Ealing',openingHours:hours(3)},'2026-12-17'),'');
  assert.equal(branchClosedReason({name:'Ealing'},'2026-12-16'),'');
  assert.equal(branchClosedReason(null,'2026-12-16'),'');
});

test('supplier rules are checked first, then the branch closed days',()=>{
  assert.equal(validateBranchDelivery('2026-12-16',supplier,{id:'b',name:'B'},now).valid,true);
  const closed=validateBranchDelivery('2026-12-16',supplier,{id:'b',name:'B',closedDates:['2026-12-16']},now);
  assert.equal(closed.valid,false);assert.match(closed.error||'',/B is closed/);
  assert.match(validateBranchDelivery('2026-12-14',supplier,{id:'b',closedDates:['2026-12-14']},now).error||'',/Same-day/);
});

test('the date list on the order screen leaves out closed days',()=>{
  const all=mobileDeliveryDates(supplier,'b',now).map(d=>d.value);
  const open=mobileDeliveryDates(supplier,'b',now,{closedDates:['2026-12-16']}).map(d=>d.value);
  assert.ok(all.includes('2026-12-16'));assert.equal(open.includes('2026-12-16'),false);assert.equal(open.length,all.length-1);
});
