import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_OFFICE_COPY,officeCopyFrom,parseOfficeCopy} from '../shared/office-copy.ts';
import {accountsEmailFrom,parseAccountsEmail,accountsEmailFor,accountsReadyRows} from '../shared/office-copy.ts';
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

test('group Accounts email: saved list is cleaned, typed list is checked', () => {
  assert.deepEqual(accountsEmailFrom({accountsEmail: [' Accounts@Example.test ', 'bad', 'accounts@example.test']}), ['accounts@example.test']);
  assert.deepEqual(accountsEmailFrom(undefined), []);
  assert.deepEqual(parseAccountsEmail('a@example.test, B@example.test,'), ['a@example.test', 'b@example.test']);
  assert.deepEqual(parseAccountsEmail('  '), []);
  assert.throws(() => parseAccountsEmail('accounts@'), /not a complete email address/);
  assert.throws(() => parseAccountsEmail('a@x.test,b@x.test,c@x.test,d@x.test,e@x.test,f@x.test'), /at most 5/);
});

test('a branch uses its own Accounts email if it has one, otherwise the group address', () => {
  assert.deepEqual(accountsEmailFor(['own@example.test'], ['group@example.test']), ['own@example.test']);
  assert.deepEqual(accountsEmailFor([], ['group@example.test']), ['group@example.test']);
  assert.deepEqual(accountsEmailFor(undefined, []), []);
});

test('ready check says in plain words what each branch still needs for claim emails', () => {
  const rows = accountsReadyRows([
    {id: 'b1', name: 'Zeta', email: 'zeta@example.test', active: true},
    {id: 'b2', name: 'Alpha', email: 'alpha@example.test', active: true},
    {id: 'b3', name: 'No email', email: '', active: true},
    {id: 'b4', name: 'Closed', email: 'c@example.test', active: false},
    {id: 'b5', name: 'Moved', email: 'new@example.test', active: true},
  ], {b1: {user: 'zeta@example.test'}, b5: {user: 'old@example.test', accountsCc: ['own@example.test']}}, []);
  assert.deepEqual(rows.map(r => r.name), ['Alpha', 'Moved', 'No email', 'Zeta']);
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepEqual(by.b1.todo, ['save an Accounts email']);
  assert.deepEqual(by.b2.todo, ['set up the branch mailbox', 'save an Accounts email']);
  assert.deepEqual(by.b3.todo, ['add the Branch Email', 'save an Accounts email']);
  assert.match(by.b5.todo[0], /login no longer matches/);
  assert.deepEqual(by.b5.accounts, ['own@example.test']);
  const withGroup = accountsReadyRows([{id: 'b1', name: 'Zeta', email: 'zeta@example.test'}], {b1: {user: 'ZETA@example.test'}}, ['group@example.test']);
  assert.equal(withGroup[0].ready, true);
  assert.deepEqual(withGroup[0].accounts, ['group@example.test']);
});

test('"Replies also go to": a supplier reply reaches the branch mailbox and the named people; none saved leaves it unchanged', () => {
  assert.equal(orderEmailRouting(branch, supplier, account, env).replyTo, 'branch@example.test');
  const route = orderEmailRouting(branch, supplier, {...account, replyAlso: ['manager@example.test', 'branch@example.test', 'chef@example.test']}, env);
  assert.equal(route.replyTo, 'branch@example.test, manager@example.test, chef@example.test');
  assert.deepEqual(route.cc, orderEmailRouting(branch, supplier, account, env).cc);
});
