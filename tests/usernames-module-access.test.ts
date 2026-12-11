// Usernames, Orders / HACCP / Menu ticks and 6-digit PINs (owner, 7 Dec 2026). Offline only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {moduleOpen,moduleDecision,currentTicks,cleanTicks,deliveryTemperatureUser,tickedModules} from '../shared/workspace-access.ts';
import {signInAddress,usernameProblem,passwordProblem,pinAllowed,isPin,loginLabel,USERNAME_LOGIN_DOMAIN} from '../shared/login-rules.ts';
import {checkUserActionPermission} from '../server/order-authorization.ts';
import {canReviewInvoices,canApproveInvoiceCredits} from '../shared/invoice-case.ts';
import {createUserAdminHandler,type UserDoc,type UserAdminDependencies} from '../server/user-admin-service.ts';

const staff = (extra: Record<string, unknown> = {}) => ({id: 's', role: 'STAFF', active: true, branchId: 'b', ...extra}) as any;

test('people without ticks keep the access they had before ticks', () => {
  assert.deepEqual(currentTicks(staff()), ['orders']);
  assert.deepEqual(currentTicks({role: 'GM'}), ['orders', 'kitchen', 'menu']);
  assert.equal(tickedModules(staff()), null);
  assert.equal(checkUserActionPermission(staff(), 'place_orders'), true);
  assert.equal(checkUserActionPermission(staff(), 'view_kitchen_safety'), false);
});

test('the owner is never limited by ticks', () => {
  const owner = {id: 'o', role: 'CREATOR', active: true, workspaces: ['kitchen']};
  assert.equal(moduleOpen(owner, 'orders'), true);
  assert.equal(checkUserActionPermission(owner as any, 'place_orders'), true);
  assert.equal(canReviewInvoices(owner as any), true);
});

test('a HACCP-only porter records checks but cannot order, review or set up', () => {
  const porter = staff({workspaces: ['kitchen']});
  assert.equal(moduleOpen(porter, 'orders'), false);
  assert.equal(moduleOpen(porter, 'kitchen'), true);
  assert.equal(checkUserActionPermission(porter, 'place_orders'), false);
  assert.equal(checkUserActionPermission(porter, 'scan_invoices'), false);
  assert.equal(checkUserActionPermission(porter, 'view_kitchen_safety'), true);
  assert.equal(checkUserActionPermission(porter, 'record_kitchen_checks'), true);
  assert.equal(checkUserActionPermission(porter, 'review_kitchen_records'), false);
  assert.equal(checkUserActionPermission(porter, 'manage_kitchen_safety'), false);
  assert.equal(checkUserActionPermission(porter, 'view_menu_recipes'), false);
});

test('unticking a workspace switches off permissions the role would give, even for a GM', () => {
  const gm = {id: 'g', role: 'GM', active: true, workspaces: ['orders']};
  assert.equal(checkUserActionPermission(gm as any, 'approve_price_changes'), true);
  assert.equal(checkUserActionPermission(gm as any, 'view_kitchen_safety'), false);
  assert.equal(checkUserActionPermission(gm as any, 'view_menu_recipes'), false);
  const accounts = staff({role: 'ACCOUNTS', workspaces: ['kitchen'], permissionMode: 'CUSTOM', customPermissions: ['review_invoices', 'approve_invoice_credits']});
  assert.equal(canReviewInvoices(accounts), false);
  assert.equal(canApproveInvoiceCredits(accounts), false);
  assert.equal(canReviewInvoices({...accounts, workspaces: ['orders']}), true);
});

test('ticks never add review or approval powers and leave shared permissions to the role', () => {
  assert.equal(moduleDecision(staff({workspaces: ['kitchen', 'menu']}), 'approve_menu_allergens'), undefined);
  assert.equal(moduleDecision(staff({workspaces: ['kitchen', 'menu']}), 'view_menu_recipes'), true);
  assert.equal(moduleDecision(staff({workspaces: ['kitchen']}), 'admin_access'), undefined);
  assert.equal(moduleDecision(staff({workspaces: ['kitchen']}), 'view_prices'), undefined);
});

test('Orders staff still record delivery temperatures without the HACCP tick', () => {
  const roles = {STAFF: ['place_orders', 'view_kitchen_safety', 'record_kitchen_checks']};
  const orderer = staff({workspaces: ['orders']});
  assert.equal(checkUserActionPermission(orderer, 'record_kitchen_checks', roles), false);
  assert.equal(checkUserActionPermission(deliveryTemperatureUser(orderer), 'record_kitchen_checks', roles), true);
  const porter = staff({workspaces: ['kitchen']});
  assert.equal(deliveryTemperatureUser(porter), porter);
});

test('tick lists from the browser are cleaned', () => {
  assert.deepEqual(cleanTicks(['menu', 'orders']), ['orders', 'menu']);
  assert.deepEqual(cleanTicks([]), []);
  assert.equal(cleanTicks(['orders', 'settings']), null);
  assert.equal(cleanTicks('orders'), null);
});

test('usernames become a hidden address and emails pass through', () => {
  assert.equal(signInAddress(' Sam.Soho '), `sam.soho@${USERNAME_LOGIN_DOMAIN}`);
  assert.equal(signInAddress('GM@Company.com'), 'gm@company.com');
  assert.equal(loginLabel({username: `kp.soho@${USERNAME_LOGIN_DOMAIN}`}), 'kp.soho');
  assert.equal(loginLabel({username: 'gm@company.com'}), 'gm@company.com');
  for (const ok of ['sam.soho', 'kp1', 'chef_soho-2']) assert.equal(usernameProblem(ok), null, ok);
  for (const bad of ['ab', '.sam', 'sam.', 'sam..soho', 'sam soho', 'sam@soho', 'x'.repeat(31)]) assert.ok(usernameProblem(bad), bad);
});

test('PINs are 6 digits and only for people without manager powers', () => {
  assert.equal(isPin('123456'), true);
  assert.equal(isPin('12345'), false);
  assert.equal(passwordProblem('482913', true), null);
  assert.ok(passwordProblem('482913', false));
  assert.ok(passwordProblem('12345678', false), 'number-only passwords are PINs in disguise');
  assert.ok(passwordProblem('1234567', true));
  assert.ok(passwordProblem('short1', true));
  assert.equal(passwordProblem('kitchen-door', false), null);
  assert.equal(pinAllowed('GM', () => false), false);
  assert.equal(pinAllowed('CREATOR', () => false), false);
  assert.equal(pinAllowed('STAFF', p => p === 'place_orders'), true);
  assert.equal(pinAllowed('STAFF', p => p === 'admin_access'), false);
  assert.equal(pinAllowed('STAFF', p => p === 'review_invoices'), false);
});

// ---------- Staff settings server ----------
function harness(seed: Record<string, UserDoc>) {
  const users = new Map(Object.entries(seed));
  const auth = new Map<string, any>([...users].map(([id, u]) => [id, {email: u.username}]));
  const deps: UserAdminDependencies = {
    verifyToken: async token => ({uid: token}),
    getUser: async uid => users.has(uid) ? {...users.get(uid)!} : undefined,
    createUserAuth: async params => {
      if ([...auth.values()].some(a => a.email === params.email)) throw Object.assign(new Error('taken'), {code: 'auth/email-already-exists'});
      const uid = 'new' + auth.size; auth.set(uid, {...params}); return {uid};
    },
    updateUserAuth: async (uid, params) => { auth.set(uid, {...auth.get(uid), ...params}); },
    revokeUserTokens: async () => {},
    deleteUserAuth: async uid => { auth.delete(uid); },
    createUserProfile: async (uid, data) => { users.set(uid, {...data}); },
    updateUserProfile: async (uid, patch) => { users.set(uid, {...users.get(uid)!, ...patch}); },
    deleteUserProfile: async uid => { users.delete(uid); },
    getRolePermissions: async () => undefined,
  } as UserAdminDependencies;
  const handler = createUserAdminHandler(deps);
  async function call(token: string, action: string, data: Record<string, unknown>) {
    let status = 200, body: any;
    const res: any = {setHeader() {}, status(c: number) { status = c; return res; }, json(d: any) { body = d; return d; }, end() {}};
    await handler({method: 'POST', headers: {authorization: `Bearer ${token}`}, body: {action, data}}, res);
    return {status, body};
  }
  return {users, auth, call};
}
const SEED: Record<string, UserDoc> = {
  owner: {id: 'owner', username: 'owner@test.example', displayName: 'Owner', role: 'CREATOR', branchId: '', active: true},
  gm: {id: 'gm', username: 'gm@test.example', displayName: 'GM', role: 'GM', branchId: '', active: true},
  mgr: {id: 'mgr', username: 'mgr@test.example', displayName: 'Manager', role: 'MANAGER', branchId: 'soho', active: true, workspaces: ['orders', 'kitchen']},
};
const newStaff = (extra: Record<string, unknown>) => ({displayName: 'Kim', role: 'STAFF', branchId: 'soho', branchIds: ['soho'], ...extra});

test('owner creates a HACCP-only porter with a username and a PIN', async () => {
  const h = harness(SEED);
  const r = await h.call('owner', 'create', newStaff({loginName: 'KP.Soho', password: '482913', workspaces: ['kitchen']}));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const profile = h.users.get(r.body.uid)!;
  assert.equal(profile.username, `kp.soho@${USERNAME_LOGIN_DOMAIN}`);
  assert.equal(profile.loginName, 'kp.soho');
  assert.equal(profile.pinLogin, true);
  assert.deepEqual(profile.workspaces, ['kitchen']);
  assert.equal(h.auth.get(r.body.uid).email, `kp.soho@${USERNAME_LOGIN_DOMAIN}`);
  const again = await h.call('owner', 'create', newStaff({loginName: 'kp.soho', password: '111222', workspaces: ['kitchen']}));
  assert.equal(again.status, 400);
  assert.match(again.body.error, /username is already in use/);
});

test('ordinary ordering staff may use a PIN; GMs and approvers may not', async () => {
  const h = harness(SEED);
  assert.equal((await h.call('owner', 'create', newStaff({loginName: 'sam.soho', password: '204816', workspaces: ['orders']}))).status, 200);
  const gm = await h.call('owner', 'create', {displayName: 'New GM', role: 'GM', email: 'newgm@test.example', password: '204816', workspaces: ['orders', 'kitchen', 'menu']});
  assert.equal(gm.status, 400);
  assert.match(gm.body.error, /6-digit PIN is only for kitchen and ordering staff/);
  const approver = await h.call('owner', 'create', newStaff({loginName: 'acc.one', password: '204816', workspaces: ['orders'], permissionMode: 'CUSTOM', customPermissions: ['review_invoices']}));
  assert.equal(approver.status, 400);
  const short = await h.call('owner', 'create', newStaff({loginName: 'sam.two', password: 'abc123', workspaces: ['orders']}));
  assert.equal(short.status, 400);
  const bad = await h.call('owner', 'create', newStaff({loginName: 'a b', password: '204816', workspaces: ['orders']}));
  assert.equal(bad.status, 400);
});

test('a PIN user cannot be given manager powers without a full password in the same save', async () => {
  const h = harness(SEED);
  const {body} = await h.call('owner', 'create', newStaff({loginName: 'kp.soho', password: '482913', workspaces: ['kitchen']}));
  const promote = await h.call('owner', 'update', {id: body.uid, permissionMode: 'CUSTOM', customPermissions: ['review_kitchen_records']});
  assert.equal(promote.status, 400);
  assert.match(promote.body.error, /signs in with a PIN/);
  const withPassword = await h.call('owner', 'update', {id: body.uid, permissionMode: 'CUSTOM', customPermissions: ['review_kitchen_records'], password: 'fridge-door-7'});
  assert.equal(withPassword.status, 200, JSON.stringify(withPassword.body));
  assert.equal(h.users.get(body.uid)!.pinLogin, false);
});

test('managers give only workspaces they can open, never Menu, and nobody changes their own ticks', async () => {
  const h = harness(SEED);
  const ok = await h.call('mgr', 'create', newStaff({loginName: 'kp.two', password: '482913', workspaces: ['kitchen']}));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const menu = await h.call('mgr', 'create', newStaff({loginName: 'chef.two', password: '482913', workspaces: ['kitchen', 'menu']}));
  assert.equal(menu.status, 403);
  const self = await h.call('mgr', 'update', {id: 'mgr', workspaces: ['orders', 'kitchen', 'menu']});
  assert.equal(self.status, 403);
  const same = await h.call('mgr', 'update', {id: 'mgr', workspaces: ['orders', 'kitchen'], displayName: 'Manager A'});
  assert.equal(same.status, 200);
  const gm = await h.call('gm', 'update', {id: ok.body.uid, workspaces: ['kitchen', 'menu']});
  assert.equal(gm.status, 200);
  assert.deepEqual(h.users.get(ok.body.uid)!.workspaces, ['kitchen', 'menu']);
});

test('an existing email user can be moved to a username', async () => {
  const h = harness({...SEED, kim: {id: 'kim', username: 'kim@test.example', displayName: 'Kim', role: 'STAFF', branchId: 'soho', active: true}});
  const r = await h.call('owner', 'update', {id: 'kim', loginName: 'kim.soho'});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.users.get('kim')!.username, `kim.soho@${USERNAME_LOGIN_DOMAIN}`);
  assert.equal(h.auth.get('kim').email, `kim.soho@${USERNAME_LOGIN_DOMAIN}`);
  assert.equal(h.users.get('kim')!.workspaces, undefined, 'a save without ticks leaves access as it was');
});

test('the HACCP tick still lets Orders staff record delivery temperatures (9.84)', () => {
  const roles = {STAFF: ['place_orders']};
  const both = staff({workspaces: ['orders', 'kitchen']});
  assert.equal(checkUserActionPermission(deliveryTemperatureUser(both), 'record_kitchen_checks', roles), true);
  assert.equal(checkUserActionPermission(deliveryTemperatureUser(staff({workspaces: ['orders']})), 'record_kitchen_checks', roles), false);
});
