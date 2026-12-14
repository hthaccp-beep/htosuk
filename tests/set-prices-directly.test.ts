import test from 'node:test';
import assert from 'node:assert/strict';
import {canSetPricesDirectly,withPriceTick} from '../shared/new-product-pricing.ts';
import {AVAILABLE_PERMISSIONS} from '../constants.ts';
import {FULL_PASSWORD_PERMISSIONS} from '../shared/login-rules.ts';
import {checkUserActionPermission} from '../server/order-authorization.ts';

test('owner and GM always set prices directly; others only with the tick', () => {
  assert.equal(canSetPricesDirectly({role: 'CREATOR', active: true}), true);
  assert.equal(canSetPricesDirectly({role: 'GM', active: true}), true);
  assert.equal(canSetPricesDirectly({role: 'MANAGER', active: true}), false);
  assert.equal(canSetPricesDirectly(withPriceTick({role: 'MANAGER', active: true}, true)), true);
  assert.equal(canSetPricesDirectly(withPriceTick({role: 'MANAGER', active: false}, true)), false);
});

test('a value saved on the profile never counts: the real permission check overwrites it', () => {
  const forged = {role: 'STAFF', active: true, setsPricesDirectly: true};
  assert.equal(canSetPricesDirectly(withPriceTick(forged, false)), false);
});

test('the tick is offered in Roles & access, needs a full password, and follows role and custom ticks', () => {
  assert.ok(AVAILABLE_PERMISSIONS.some(p => p.id === 'set_prices_directly'));
  assert.ok(FULL_PASSWORD_PERMISSIONS.includes('set_prices_directly'));
  const manager = {id: 'u1', role: 'MANAGER', active: true} as any;
  assert.equal(checkUserActionPermission(manager, 'set_prices_directly' as any, {MANAGER: ['manage_products']}), false);
  assert.equal(checkUserActionPermission(manager, 'set_prices_directly' as any, {MANAGER: ['manage_products', 'set_prices_directly']}), true);
});
