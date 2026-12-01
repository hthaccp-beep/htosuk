import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderActionHandler } from '../api/admin/order-action.ts';

// Offline only: an in-memory Firestore stand-in. No emulator, no network, no live database.
// Transactions buffer writes and apply them only when the callback resolves, like Firestore,
// so a refused action must leave both the order and the audit log untouched.

type Store = Map<string, Record<string, any>>;

function fakeFirestore(seed: Record<string, Record<string, any>>) {
  const store: Store = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  const ref = (collection: string, id: string) => ({ path: `${collection}/${id}`, id });
  const db = {
    collection: (name: string) => ({ doc: (id: string) => ref(name, id) }),
    async runTransaction(fn: (tx: any) => Promise<unknown>) {
      const writes: Array<() => void> = [];
      const tx = {
        async get(r: { path: string; id: string }) {
          const data = store.get(r.path);
          return { exists: data !== undefined, id: r.id, data: () => (data === undefined ? undefined : structuredClone(data)) };
        },
        update(r: { path: string }, patch: Record<string, any>) {
          writes.push(() => {
            const current = store.get(r.path);
            if (!current) throw new Error('NOT_FOUND ' + r.path);
            store.set(r.path, { ...current, ...patch });
          });
        },
        create(r: { path: string }, data: Record<string, any>) {
          writes.push(() => {
            if (store.has(r.path)) throw new Error('ALREADY_EXISTS ' + r.path);
            store.set(r.path, structuredClone(data));
          });
        },
      };
      const result = await fn(tx);
      for (const write of writes) write();
      return result;
    },
  };
  const auth = {
    async verifyIdToken(token: string, checkRevoked: boolean) {
      assert.equal(checkRevoked, true, 'order actions must check token revocation');
      const uid = token.startsWith('token-') ? token.slice(6) : '';
      if (!uid) throw new Error('invalid token');
      return { uid };
    },
  };
  return { store, services: { db, auth } as any };
}

function auditEntries(store: Store) {
  return [...store.entries()].filter(([path]) => path.startsWith('_audit_logs/')).map(([path, value]) => ({ path, value }));
}

function mockResponse() {
  const state = { statusCode: 200, headers: {} as Record<string, string>, body: undefined as any };
  const res: any = {
    setHeader(name: string, value: string) { state.headers[name] = value; return res; },
    status(code: number) { state.statusCode = code; return res; },
    json(data: unknown) { state.body = data; return res; },
  };
  return { res, state };
}

const manager = {
  username: 'manager@example.test',
  displayName: 'Putney Manager',
  role: 'MANAGER',
  active: true,
  branchId: 'putney',
  branchIds: ['putney'],
  allBranches: false,
  allSuppliers: true,
};
const staff = { ...manager, username: 'staff@example.test', displayName: 'Putney Staff', role: 'STAFF' };
const placedOrder = {
  status: 'PLACED',
  branchId: 'putney',
  supplierId: 'supplier-a',
  orderedByUserId: 'staff-1',
  createdAt: '2026-11-01T09:00:00.000Z',
  branchNameSnapshot: 'Putney',
  supplierNameSnapshot: 'Supplier A',
  orderedByNameSnapshot: 'Putney Staff',
  items: [],
};

function seed(extra: Record<string, Record<string, any>> = {}) {
  return {
    'users/manager-1': manager,
    'users/staff-1': staff,
    'orders/order-1': placedOrder,
    ...extra,
  };
}

async function call(services: any, uid: string, body: Record<string, unknown>) {
  const handler = createOrderActionHandler(() => services);
  const { res, state } = mockResponse();
  await handler({ method: 'POST', headers: { authorization: `Bearer token-${uid}` }, body } as any, res);
  return state;
}

test('Cancelling a placed order writes exactly one ORDER_CANCELLED audit entry for the signed-in user', async () => {
  const { store, services } = fakeFirestore(seed());
  const before = Date.now();
  const state = await call(services, 'manager-1', { action: 'cancel', orderId: 'order-1' });
  assert.equal(state.statusCode, 200);
  assert.deepEqual(state.body, { success: true });
  assert.equal(state.headers['Cache-Control'], 'no-store');

  const order = store.get('orders/order-1')!;
  assert.equal(order.status, 'CANCELLED');
  assert.equal(order.cancelledByUserId, 'manager-1');
  assert.ok(Date.parse(order.cancelledAt) >= before - 1000);

  const entries = auditEntries(store);
  assert.equal(entries.length, 1);
  const [{ path, value }] = entries;
  assert.equal(path, `_audit_logs/${value.id}`, 'audit document id matches the entry id');
  assert.equal(value.action, 'ORDER_CANCELLED');
  assert.equal(value.entityType, 'ORDER');
  assert.equal(value.entityId, 'order-1');
  assert.equal(value.branchId, 'putney');
  assert.equal(value.userId, 'manager-1', 'the actor comes from the verified token, not the request body');
  assert.equal(value.userEmail, 'manager@example.test');
  assert.equal(value.userName, 'Putney Manager');
  assert.deepEqual(value.details, {});
  assert.ok(!Number.isNaN(Date.parse(value.timestamp)));
});

test('Cancel audit entry survives a profile with no username or display name', async () => {
  const { store, services } = fakeFirestore(seed({ 'users/manager-1': { ...manager, username: undefined, displayName: undefined } }));
  const state = await call(services, 'manager-1', { action: 'cancel', orderId: 'order-1' });
  assert.equal(state.statusCode, 200);
  const [{ value }] = auditEntries(store);
  assert.equal(value.userEmail, '');
  assert.equal(value.userName, '');
  assert.equal(value.userId, 'manager-1');
});

test('Refused cancellations write no audit entry and leave the order unchanged', async () => {
  const cases: Array<{ name: string; uid: string; extra?: Record<string, Record<string, any>>; status: number }> = [
    { name: 'staff without cancel_orders', uid: 'staff-1', status: 403 },
    { name: 'manager outside the order branch', uid: 'manager-1', extra: { 'users/manager-1': { ...manager, branchId: 'soho', branchIds: ['soho'] } }, status: 403 },
    { name: 'inactive manager', uid: 'manager-1', extra: { 'users/manager-1': { ...manager, active: false } }, status: 403 },
    { name: 'role permissions remove cancel_orders from managers', uid: 'manager-1', extra: { 'settings/role_permissions': { map: { MANAGER: ['place_orders'] } } }, status: 403 },
    { name: 'signed-in account with no profile at users/{uid}', uid: 'nobody', status: 403 },
    { name: 'order already cancelled', uid: 'manager-1', extra: { 'orders/order-1': { ...placedOrder, status: 'CANCELLED' } }, status: 409 },
    { name: 'order still a draft', uid: 'manager-1', extra: { 'orders/order-1': { ...placedOrder, status: 'DRAFT' } }, status: 409 },
    { name: 'order does not exist', uid: 'manager-1', extra: { 'orders/order-1': undefined as any }, status: 403 },
  ];
  for (const c of cases) {
    const initial = seed(c.extra);
    for (const [key, value] of Object.entries(initial)) if (value === undefined) delete (initial as any)[key];
    const { store, services } = fakeFirestore(initial);
    const orderBefore = store.get('orders/order-1');
    const state = await call(services, c.uid, { action: 'cancel', orderId: 'order-1' });
    assert.equal(state.statusCode, c.status, c.name);
    assert.equal(auditEntries(store).length, 0, `${c.name}: no audit entry`);
    assert.deepEqual(store.get('orders/order-1'), orderBefore, `${c.name}: order unchanged`);
  }
});

test('Archiving and restoring a cancelled order each write one audit entry', async () => {
  const { store, services } = fakeFirestore(seed({ 'orders/order-1': { ...placedOrder, status: 'CANCELLED' } }));

  const archived = await call(services, 'manager-1', { action: 'archive', orderId: 'order-1' });
  assert.equal(archived.statusCode, 200);
  let order = store.get('orders/order-1')!;
  assert.equal(order.archived, true);
  assert.equal(order.archivedByUserId, 'manager-1');
  assert.ok(order.archivedAt);
  let entries = auditEntries(store).map(e => e.value);
  assert.deepEqual(entries.map(e => e.action), ['ORDER_ARCHIVED']);
  assert.equal(entries[0].entityId, 'order-1');
  assert.equal(entries[0].userId, 'manager-1');
  assert.equal(entries[0].branchId, 'putney');

  const restored = await call(services, 'manager-1', { action: 'restore', orderId: 'order-1' });
  assert.equal(restored.statusCode, 200);
  order = store.get('orders/order-1')!;
  assert.equal(order.archived, false);
  assert.equal(order.archivedAt, '');
  assert.equal(order.archivedByUserId, '');
  assert.equal(order.status, 'CANCELLED', 'restore only brings it back to the list; it stays cancelled');
  entries = auditEntries(store).map(e => e.value);
  assert.deepEqual(entries.map(e => e.action).sort(), ['ORDER_ARCHIVED', 'ORDER_RESTORED']);
  assert.ok(entries.every(e => e.entityType === 'ORDER' && e.userId === 'manager-1'));
});

test('Repeating an archive or restore that is already in place is a no-op with no extra audit entry', async () => {
  const { store, services } = fakeFirestore(seed({ 'orders/order-1': { ...placedOrder, status: 'CANCELLED', archived: true, archivedAt: '2026-11-02T00:00:00.000Z', archivedByUserId: 'gm-1' } }));
  const before = structuredClone(store.get('orders/order-1'));
  const state = await call(services, 'manager-1', { action: 'archive', orderId: 'order-1' });
  assert.equal(state.statusCode, 200);
  assert.deepEqual(store.get('orders/order-1'), before);
  assert.equal(auditEntries(store).length, 0);

  const fresh = fakeFirestore(seed({ 'orders/order-1': { ...placedOrder, status: 'CANCELLED' } }));
  const restore = await call(fresh.services, 'manager-1', { action: 'restore', orderId: 'order-1' });
  assert.equal(restore.statusCode, 200);
  assert.equal(auditEntries(fresh.store).length, 0);
});

test('Refused archive or restore writes no audit entry', async () => {
  const cases: Array<{ name: string; uid: string; action: string; extra: Record<string, Record<string, any>>; status: number }> = [
    { name: 'archive a placed order', uid: 'manager-1', action: 'archive', extra: {}, status: 409 },
    { name: 'staff archive', uid: 'staff-1', action: 'archive', extra: { 'orders/order-1': { ...placedOrder, status: 'CANCELLED' } }, status: 403 },
    { name: 'manager on another branch restores', uid: 'manager-1', action: 'restore', extra: { 'orders/order-1': { ...placedOrder, status: 'CANCELLED', archived: true }, 'users/manager-1': { ...manager, branchId: 'soho', branchIds: ['soho'] } }, status: 403 },
    { name: 'manager outside supplier scope archives', uid: 'manager-1', action: 'archive', extra: { 'orders/order-1': { ...placedOrder, status: 'CANCELLED' }, 'users/manager-1': { ...manager, allSuppliers: false, supplierIds: ['supplier-b'] } }, status: 403 },
  ];
  for (const c of cases) {
    const { store, services } = fakeFirestore(seed(c.extra));
    const before = structuredClone(store.get('orders/order-1'));
    const state = await call(services, c.uid, { action: c.action, orderId: 'order-1' });
    assert.equal(state.statusCode, c.status, c.name);
    assert.equal(auditEntries(store).length, 0, `${c.name}: no audit entry`);
    assert.deepEqual(store.get('orders/order-1'), before, `${c.name}: order unchanged`);
  }
});

test('Malformed requests are rejected before any database access', async () => {
  const services = {
    auth: { verifyIdToken: async () => { throw new Error('must not verify'); } },
    db: { collection: () => { throw new Error('must not read'); }, runTransaction: async () => { throw new Error('must not read'); } },
  };
  const handler = createOrderActionHandler(() => services as any);
  const bad: Array<[any, number]> = [
    [{ method: 'GET', headers: { authorization: 'Bearer token-manager-1' }, body: { action: 'cancel', orderId: 'order-1' } }, 405],
    [{ method: 'POST', headers: {}, body: { action: 'cancel', orderId: 'order-1' } }, 401],
    [{ method: 'POST', headers: { authorization: 'Bearer token-manager-1' }, body: { action: 'delete', orderId: 'order-1' } }, 400],
    [{ method: 'POST', headers: { authorization: 'Bearer token-manager-1' }, body: { action: 'cancel', orderId: '../orders/x' } }, 400],
    [{ method: 'POST', headers: { authorization: 'Bearer token-manager-1' }, body: { action: 'cancel', orderId: 'order-1', userId: 'someone-else' } }, 400],
  ];
  for (const [req, status] of bad) {
    const { res, state } = mockResponse();
    await handler(req, res);
    assert.equal(state.statusCode, status, JSON.stringify(req.body));
  }
});

test('An invalid or revoked token is refused with no writes', async () => {
  const { store, services } = fakeFirestore(seed());
  const handler = createOrderActionHandler(() => services);
  const { res, state } = mockResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer not-a-token' }, body: { action: 'cancel', orderId: 'order-1' } } as any, res);
  assert.equal(state.statusCode, 401);
  assert.equal(store.get('orders/order-1')!.status, 'PLACED');
  assert.equal(auditEntries(store).length, 0);
});
