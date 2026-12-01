import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { accountsFromAuthExport, auditProfileKeys, formatReport, profilesFromBackup } from '../server/user-profile-key-audit.ts';

// Synthetic data only. The check reads local export files and never connects to Firebase.

const kinds = (report: ReturnType<typeof auditProfileKeys>) => report.findings.map(f => f.kind).sort();

test('Profiles keyed by sign-in UID produce no findings', () => {
  const report = auditProfileKeys(
    [{ id: 'uid-a', username: 'a@example.test', role: 'GM', active: true }, { id: 'uid-b', username: 'b@example.test', role: 'STAFF', active: true }],
    [{ localId: 'uid-a', email: 'a@example.test' }, { localId: 'uid-b', email: 'B@Example.test' }],
  );
  assert.equal(report.keyedCorrectly, 2);
  assert.deepEqual(report.findings, []);
  assert.match(formatReport(report), /Nobody loses user admin access/);
});

test('A profile stored under another ID with the same email is flagged once, with its role', () => {
  const report = auditProfileKeys(
    [{ id: 'legacy-manager', username: 'Manager@Example.test', role: 'MANAGER', active: true }],
    [{ localId: 'uid-m', email: 'manager@example.test' }],
  );
  assert.deepEqual(report.findings, [{ kind: 'PROFILE_UNDER_OTHER_ID', uid: 'uid-m', email: 'manager@example.test', profileId: 'legacy-manager', role: 'MANAGER', active: true }]);
  assert.match(formatReport(report), /1 profile\(s\) need attention/);
});

test('Sign-ins without profiles and profiles without sign-ins are reported separately', () => {
  const report = auditProfileKeys(
    [{ id: 'uid-a', username: 'a@example.test', active: true }, { id: 'old-doc', username: 'gone@example.test', role: 'STAFF', active: false }],
    [{ localId: 'uid-a', email: 'a@example.test' }, { localId: 'uid-x', email: 'x@example.test' }, { localId: 'uid-d', email: 'd@example.test', disabled: true }],
  );
  assert.deepEqual(kinds(report), ['NO_PROFILE', 'PROFILE_WITHOUT_SIGN_IN']);
  assert.equal(report.findings.find(f => f.kind === 'NO_PROFILE')?.uid, 'uid-x', 'disabled sign-ins are not reported');
  assert.match(formatReport(report), /No profile is stored under the wrong ID/);
});

test('The exact shape the removed fallback matched (username equal to a UID) is flagged', () => {
  const report = auditProfileKeys(
    [{ id: 'uid-a', username: 'a@example.test', active: true }, { id: 'doc-9', username: 'uid-a', role: 'GM', active: true }],
    [{ localId: 'uid-a', email: 'a@example.test' }],
  );
  assert.ok(kinds(report).includes('USERNAME_IS_A_UID'));
  assert.equal(report.findings.find(f => f.kind === 'USERNAME_IS_A_UID')?.profileId, 'doc-9');
});

test('Parsers accept an HTOS full backup and a Firebase Auth export, and reject anything else', () => {
  assert.deepEqual(
    profilesFromBackup({ type: 'htos-full-backup', data: { users: [{ id: 'u1', username: 'a@example.test', role: 'GM', active: true, branchIds: ['x'] }, { username: 'no-id' }] } }),
    [{ id: 'u1', username: 'a@example.test', displayName: undefined, role: 'GM', active: true }],
  );
  assert.deepEqual(accountsFromAuthExport({ users: [{ localId: 'u1', email: 'a@example.test', passwordHash: 'x' }, { email: 'no-id' }] }), [{ localId: 'u1', email: 'a@example.test', disabled: false }]);
  assert.throws(() => profilesFromBackup({ data: {} }), /data\.users/);
  assert.throws(() => accountsFromAuthExport({}), /users array/);
});

test('The command-line check reads only local files and exits 1 when a profile needs attention', () => {
  const dir = mkdtempSync(join(tmpdir(), 'htos-profile-keys-'));
  try {
    const backup = join(dir, 'backup.json'), accounts = join(dir, 'accounts.json');
    writeFileSync(backup, JSON.stringify({ type: 'htos-full-backup', data: { users: [{ id: 'uid-a', username: 'a@example.test', active: true }] } }));
    writeFileSync(accounts, JSON.stringify({ users: [{ localId: 'uid-a', email: 'a@example.test' }] }));
    const env = { PATH: process.env.PATH, HOME: process.env.HOME }; // no Firebase credentials or project settings
    const run = () => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/check-user-profile-keys.ts', backup, accounts], { encoding: 'utf8', env });
    let result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Nobody loses user admin access/);

    writeFileSync(accounts, JSON.stringify({ users: [{ localId: 'uid-new', email: 'a@example.test' }] }));
    result = run();
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /PROFILE_UNDER_OTHER_ID/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('User admin still looks up the signed-in profile only by UID (no username fallback)', () => {
  const source = readFileSync('api/admin/users.ts', 'utf8');
  assert.doesNotMatch(source, /where\(\s*['"]username['"]/, 'a username lookup would let a profile be matched by a field the owner can edit');
  assert.match(source, /collection\('users'\)\.doc\(uid\)\.get\(\)/);
});
