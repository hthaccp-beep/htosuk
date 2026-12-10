import test from 'node:test';
import assert from 'node:assert/strict';
import {hasEarlyAccess,availableWorkspaces,homeFor,workspaceForPath,KITCHEN_SECTIONS,WORKSPACES,lastWorkspace,wasteInHaccp} from '../app/htos/workspaces';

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
  assert.deepEqual(Object.values(WORKSPACES).map(w => w.name), ['HTOS Orders','HTOS HACCP','HTOS Menu']);
  // One flow (owner, 9 Dec 2026): Daily tasks is the only staff page in the menu; HACCP setup is the one setup page.
  assert.deepEqual(KITCHEN_SECTIONS.filter(s => !s.hidden).map(s => s.id), ['today','allergens','waste','scores','records','actions','documents','setup','eho','pack','manual','overview']);
  // The older pages still open from old links, so nothing breaks.
  assert.deepEqual(KITCHEN_SECTIONS.filter(s => s.hidden).map(s => s.id), ['start','cooking','cooling','checklists','record','forms','deliveries']);
  assert.equal(KITCHEN_SECTIONS.find(s => s.id === 'setup')?.label, 'HACCP setup');
  assert.deepEqual([...new Set(KITCHEN_SECTIONS.map(s => s.group))], ['routines','intelligence','manager']);
  assert.deepEqual(KITCHEN_SECTIONS.filter(s => !s.online && !s.hidden).map(s => s.id), ['today'], 'Daily tasks works offline');
});

test('remembering the last workspace never throws without browser storage', () => {
  assert.equal(lastWorkspace(), null);
});

test('Kitchen Safety and Menu are owner and GM only for now', () => {
  assert.equal(hasEarlyAccess('CREATOR'), true);
  assert.equal(hasEarlyAccess('GM'), true);
  for (const role of ['BRANCH_MANAGER','STAFF','ACCOUNTS','', null, undefined]) assert.equal(hasEarlyAccess(role as any), false, String(role));
});

test('waste log sits in HACCP for people who can open it, and stays in Stock for everyone else', () => {
  assert.equal(KITCHEN_SECTIONS.find(s => s.id === 'waste')?.permission, 'view_stock');
  assert.equal(wasteInHaccp('CREATOR'), true);
  assert.equal(wasteInHaccp('GM'), true);
  assert.equal(wasteInHaccp('BRANCH_MANAGER'), false);
  assert.equal(wasteInHaccp(undefined), false);
});
