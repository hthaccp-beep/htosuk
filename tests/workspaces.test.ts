import test from 'node:test';
import assert from 'node:assert/strict';
import {hasEarlyAccess,availableWorkspaces,homeFor,workspaceForPath,KITCHEN_SECTIONS,WORKSPACES,lastWorkspace} from '../app/htos/workspaces';

test('pages belong to the right workspace', () => {
  assert.equal(workspaceForPath('/'), null);
  assert.equal(workspaceForPath('/settings'), null);
  for (const path of ['/overview','/new-order','/checklists','/orders','/deliveries','/checks','/stock','/reports','/catalogue-prices']) assert.equal(workspaceForPath(path), 'orders', path);
  assert.equal(workspaceForPath('/kitchen'), 'kitchen');
  assert.equal(workspaceForPath('/kitchen/'), 'kitchen');
  assert.equal(workspaceForPath('/menu'), 'menu');
});

test('people with one workspace skip the picker', () => {
  assert.deepEqual(availableWorkspaces({orders:false,kitchen:true,menu:false}), ['kitchen']);
  assert.equal(homeFor(['kitchen']), '/kitchen');
  assert.equal(homeFor(['menu']), '/menu');
  assert.equal(homeFor(['orders']), '/overview');
});

test('people with several workspaces see the picker in a fixed order', () => {
  assert.deepEqual(availableWorkspaces({menu:true,kitchen:true,orders:true}), ['orders','kitchen','menu']);
  assert.equal(homeFor(['orders','kitchen']), null);
  assert.equal(homeFor([]), null);
});

test('workspace names and kitchen sections stay as agreed', () => {
  assert.deepEqual(Object.values(WORKSPACES).map(w => w.name), ['HTOS Orders','HTOS Kitchen Safety','HTOS Menu & Recipes']);
  // Same order and groups as the KitchenOS validation site (owner, 2 Dec 2026).
  assert.deepEqual(KITCHEN_SECTIONS.map(s => s.id), ['overview','today','forms','cooling','record','deliveries','actions','records','pack','documents','allergens','scores','setup']);
  assert.deepEqual([...new Set(KITCHEN_SECTIONS.map(s => s.group))], ['kitchen','manage']);
  assert.deepEqual(KITCHEN_SECTIONS.filter(s => !s.online).map(s => s.id), ['today','forms','record'], 'only Daily HACCP, HACCP forms and Temperatures & pH work offline');
});

test('remembering the last workspace never throws without browser storage', () => {
  assert.equal(lastWorkspace(), null);
});

test('Kitchen Safety and Menu & Recipes are owner and GM only for now', () => {
  assert.equal(hasEarlyAccess('CREATOR'), true);
  assert.equal(hasEarlyAccess('GM'), true);
  for (const role of ['BRANCH_MANAGER','STAFF','ACCOUNTS','', null, undefined]) assert.equal(hasEarlyAccess(role as any), false, String(role));
});
