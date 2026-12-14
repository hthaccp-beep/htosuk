import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_OFFICE_COPY,officeCopyFrom,parseOfficeCopy} from '../shared/office-copy.ts';
import {orderEmailRouting} from '../server/email-service.ts';

const branch={name:'Branch',email:'branch@example.test'},supplier={email:'supplier@example.test'};
const account={user:'branch@example.test',pass:'secret',host:'smtp.example.test',port:465,secure:true,cc:['audit@example.test']};
const env={SMTP_HOST:'smtp.example.test'};

test('no saved office copy means none: branches send from their own mailbox, info@ is no longer added',()=>{
  assert.equal(officeCopyFrom(undefined),DEFAULT_OFFICE_COPY);
  assert.equal(officeCopyFrom({}),DEFAULT_OFFICE_COPY);
  assert.equal(DEFAULT_OFFICE_COPY,'');
  assert.deepEqual(orderEmailRouting(branch,supplier,account,env).cc,['branch@example.test','audit@example.test']);
});
test('a saved office copy replaces the original address on order emails',()=>{
  assert.equal(officeCopyFrom({officeCopy:' Office@Example.Test '}),'office@example.test');
  assert.deepEqual(orderEmailRouting(branch,supplier,{...account,officeCc:'office@example.test'},env).cc,['branch@example.test','office@example.test','audit@example.test']);
});
test('an empty saved office copy means no office copy at all',()=>{
  assert.equal(officeCopyFrom({officeCopy:''}),'');
  assert.deepEqual(orderEmailRouting(branch,supplier,{...account,officeCc:''},env).cc,['branch@example.test','audit@example.test']);
});
test('a damaged saved value means no office copy, never a bad recipient',()=>{
  assert.equal(officeCopyFrom({officeCopy:'not an email'}),DEFAULT_OFFICE_COPY);
  assert.equal(officeCopyFrom({officeCopy:42}),DEFAULT_OFFICE_COPY);
  assert.deepEqual(orderEmailRouting(branch,supplier,{...account,officeCc:'a@b.test\r\nBcc: x@y.test'},env).cc,['branch@example.test','audit@example.test']);
});
test('the office copy is not repeated when it is also the supplier or the branch',()=>{
  assert.deepEqual(orderEmailRouting(branch,supplier,{...account,officeCc:'supplier@example.test'},env).cc,['branch@example.test','audit@example.test']);
  assert.deepEqual(orderEmailRouting(branch,supplier,{...account,officeCc:'branch@example.test'},env).cc,['branch@example.test','audit@example.test']);
});
test('what the owner types is checked before saving',()=>{
  assert.equal(parseOfficeCopy(' Office@Example.Test '),'office@example.test');
  assert.equal(parseOfficeCopy('  '),'');
  for(const bad of ['a@b.test, c@d.test','no-at-sign','a@b',42,null,'a@b.test\nBcc: x@y.test'])assert.throws(()=>parseOfficeCopy(bad as any));
});
