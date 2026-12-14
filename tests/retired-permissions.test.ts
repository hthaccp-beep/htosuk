import test from 'node:test';
import assert from 'node:assert/strict';
import {AVAILABLE_PERMISSIONS,RETIRED_PERMISSIONS} from '../constants.ts';
import {validateRestoreRecord} from '../server/configuration-restore-service.ts';

test('ticks that never did anything are no longer offered in Roles & access', () => {
  const offered = AVAILABLE_PERMISSIONS.map(p => p.id as string);
  for (const id of RETIRED_PERMISSIONS) assert.equal(offered.includes(id), false, id);
  assert.equal(offered.includes('manage_departments'), true, 'Departments now has a screen, so its tick stays');
});

test('an older backup that still holds retired ticks restores, with those ticks dropped', () => {
  const restored = validateRestoreRecord('settings', {id: 'role_permissions', map: {MANAGER: ['place_orders', 'approve_orders', 'view_price_history']}});
  assert.deepEqual(restored.map.MANAGER, ['place_orders']);
  assert.throws(() => validateRestoreRecord('settings', {id: 'role_permissions', map: {MANAGER: ['made_up_tick']}}), /Unknown action permission/);
});
