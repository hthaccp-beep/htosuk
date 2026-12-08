// 8 Dec 2026: turning the internet off signed people out with "Your account is not active".
import test from 'node:test';
import assert from 'node:assert/strict';
import {OFFLINE_PROFILE,isOfflineProfile,profileStatus} from '../shared/profile-status.ts';

test('the offline marker is recognised in this window and as a copy relayed to another HTOS window', () => {
  assert.equal(profileStatus(OFFLINE_PROFILE), 'offline');
  assert.equal(profileStatus(structuredClone(OFFLINE_PROFILE)), 'offline');
  assert.equal(profileStatus(JSON.parse(JSON.stringify(OFFLINE_PROFILE))), 'offline');
});

test('only a real missing or switched-off profile signs someone out', () => {
  assert.equal(profileStatus(null), 'inactive');
  assert.equal(profileStatus(undefined), 'inactive');
  assert.equal(profileStatus({active: false, role: 'STAFF'}), 'inactive');
  assert.equal(profileStatus({active: true, role: 'STAFF'}), 'active');
});

test('a profile that happens to have an offline field is still checked normally', () => {
  assert.equal(isOfflineProfile({offline: true, active: false}), false);
  assert.equal(profileStatus({offline: true, active: false}), 'inactive');
  assert.equal(profileStatus({offline: true, active: true}), 'active');
});
