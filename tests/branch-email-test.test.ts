import test from 'node:test';
import assert from 'node:assert/strict';
import {branchTestEmail,testEmailFailure} from '../server/branch-email-test.ts';

test('the test email goes from the branch mailbox to itself only', () => {
  const mail = branchTestEmail('Bloomsbury\r\nBcc: x@example.test', 'branch@example.test', new Date('2026-12-14T20:30:00Z'));
  assert.deepEqual(mail.to, ['branch@example.test']);
  assert.equal(mail.from.address, 'branch@example.test');
  assert.equal(/[\r\n]/.test(mail.subject), false);
  assert.match(mail.text, /No supplier received this message/);
});

test('mail server failures are explained in plain words without server details', () => {
  assert.match(testEmailFailure({code: 'EAUTH', response: '535 secret detail'}), /Check the mailbox password/);
  assert.match(testEmailFailure({code: 'ENOTFOUND'}), /SMTP server name could not be found/);
  assert.match(testEmailFailure({code: 'ETIMEDOUT'}), /did not answer/);
  assert.equal(testEmailFailure(new Error('535 secret detail')).includes('secret'), false);
});
