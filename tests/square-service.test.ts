import test from 'node:test';
import assert from 'node:assert/strict';
import {createFakeDb} from '../scripts/menu-fake-db.ts';
import {squareAction, squareCallback, squareToken} from '../server/square-service.ts';

// Synthetic accounts and Square answers only. No network.
const env = {SQUARE_APPLICATION_ID: 'sq0idp-test', SQUARE_APPLICATION_SECRET: 'sq0csp-test', HTOS_PUBLIC_URL: 'https://htos.example', HTOS_ENABLE_SQUARE: 'true'};
const on = {HTOS_ENABLE_SQUARE: 'true'};
function fixture() {
  const data = new Map<string, any>(Object.entries({
    'users/owner': {role: 'CREATOR', active: true, displayName: 'Test owner'},
    'users/gm': {role: 'GM', active: true, displayName: 'Test GM'},
    'branches/b1': {name: 'Test branch', active: true},
    'branches/b2': {name: 'Second branch', active: true},
  }));
  return {data, ...createFakeDb(data)};
}
function fakeSquare(calls: {url: string; init: any}[], expiresAt = '2099-01-01T00:00:00Z') {
  return (async (url: string, init: any) => {
    calls.push({url, init});
    const body = url.endsWith('/oauth2/token') ? {access_token: 'at-' + calls.length, refresh_token: 'rt-1', expires_at: expiresAt, merchant_id: 'M1'}
      : url.includes('/v2/merchants/') ? {merchant: {business_name: 'Test Restaurants Ltd'}}
      : url.endsWith('/v2/locations') ? {locations: [{id: 'L1', name: 'Test site', status: 'ACTIVE', address: {address_line_1: '1 Test St', locality: 'Town'}}, {id: 'L2', name: 'Closed site', status: 'INACTIVE'}]}
      : {};
    return new Response(JSON.stringify(body), {status: 200});
  }) as typeof fetch;
}

test('only the owner can manage Square, and connecting needs the app settings', async () => {
  const {db} = fixture();
  await assert.rejects(squareAction(db, 'gm', {action: 'square-status'}, env), /Only the workspace owner/);
  const status = await squareAction(db, 'owner', {action: 'square-status'}, on);
  assert.equal(status.configured, false); assert.equal(status.connected, false);
  assert.equal(status.redirectUrl, 'https://htosuk.vercel.app/square/callback');
  await assert.rejects(squareAction(db, 'owner', {action: 'square-connect-start'}, on), /SQUARE_APPLICATION_ID/);
});

test('connect asks Square for read-only access and the callback stores tokens out of client reach', async () => {
  const {db, data} = fixture();
  const start = await squareAction(db, 'owner', {action: 'square-connect-start'}, env);
  const url = new URL(start.url!);
  assert.equal(url.origin + url.pathname, 'https://connect.squareup.com/oauth2/authorize');
  assert.equal(url.searchParams.get('scope'), 'MERCHANT_PROFILE_READ ORDERS_READ ITEMS_READ');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://htos.example/square/callback');
  const state = url.searchParams.get('state')!;

  const calls: any[] = [];
  assert.deepEqual(await squareCallback(db, {state: 'wrong', code: 'c'}, env, fakeSquare(calls)), {redirect: '/settings?tab=square&square=expired'});
  assert.equal(calls.length, 0, 'a wrong state never reaches Square');
  assert.equal(data.has('integrations_private/square_oauth_state'), false, 'a state is single use');

  const again = new URL((await squareAction(db, 'owner', {action: 'square-connect-start'}, env)).url!).searchParams.get('state')!;
  assert.notEqual(again, state);
  const done = await squareCallback(db, {state: again, code: 'one-time-code'}, env, fakeSquare(calls));
  assert.equal(done.redirect, '/settings?tab=square&square=connected');
  const tokenCall = JSON.parse(calls[0].init.body);
  assert.equal(tokenCall.grant_type, 'authorization_code'); assert.equal(tokenCall.code, 'one-time-code');
  assert.equal(data.get('integrations_private/square').refreshToken, 'rt-1');

  const status: any = await squareAction(db, 'owner', {action: 'square-status'}, env);
  assert.equal(status.connected, true); assert.equal(status.settings.merchantName, 'Test Restaurants Ltd');
  assert.deepEqual(status.settings.locations.map((l: any) => [l.id, l.status]), [['L1', 'ACTIVE'], ['L2', 'INACTIVE']]);
  assert.equal(JSON.stringify(status).includes('at-'), false, 'tokens are never sent to the browser');
});

test('locations are matched to one branch each, and disconnect removes the tokens', async () => {
  const {db, data} = fixture();
  data.set('integrations_private/square', {accessToken: 'at', refreshToken: 'rt', expiresAt: '2099-01-01T00:00:00Z', merchantId: 'M1', connectedAt: '2026-12-06T19:00:00Z', connectedByName: 'Test owner'});
  const calls: any[] = [];
  await squareAction(db, 'owner', {action: 'square-locations-refresh'}, env, fakeSquare(calls));
  const saved: any = await squareAction(db, 'owner', {action: 'square-branch-match', locationId: 'L1', branchId: 'b1'}, env);
  assert.deepEqual(saved.settings.branchByLocation, {L1: 'b1'});
  await assert.rejects(squareAction(db, 'owner', {action: 'square-branch-match', locationId: 'L2', branchId: 'b1'}, env), /already matched/);
  await assert.rejects(squareAction(db, 'owner', {action: 'square-branch-match', locationId: 'L9', branchId: 'b2'}, env), /Square location/);
  await assert.rejects(squareAction(db, 'owner', {action: 'square-branch-match', locationId: 'L2', branchId: 'nope'}, env), /HTOS branch/);
  assert.deepEqual(((await squareAction(db, 'owner', {action: 'square-branch-match', locationId: 'L1', branchId: ''}, env)) as any).settings.branchByLocation, {});
  await squareAction(db, 'owner', {action: 'square-disconnect'}, env, fakeSquare(calls));
  assert.ok(calls.some(c => c.url.endsWith('/oauth2/revoke') && c.init.headers.Authorization === 'Client sq0csp-test'));
  assert.equal(data.has('integrations_private/square'), false); assert.equal(data.has('integrations/square'), false);
});

test('a token close to expiry is refreshed before use', async () => {
  const {db, data} = fixture();
  data.set('integrations_private/square', {accessToken: 'old', refreshToken: 'rt-0', expiresAt: new Date(Date.now() + 2 * 86400000).toISOString(), merchantId: 'M1', connectedAt: '', connectedByName: ''});
  const calls: any[] = [];
  const token = await squareToken(db, env, fakeSquare(calls));
  assert.equal(token, 'at-1'); assert.equal(JSON.parse(calls[0].init.body).grant_type, 'refresh_token');
  data.set('integrations_private/square', {...data.get('integrations_private/square'), expiresAt: '2099-01-01T00:00:00Z'});
  assert.equal(await squareToken(db, env, fakeSquare(calls)), 'at-1'); assert.equal(calls.length, 1);
});

test('the Square link stays switched off unless the server setting turns it on', async () => {
  const {db, data} = fixture();
  const off = {...env, HTOS_ENABLE_SQUARE: undefined};
  for (const action of ['square-status', 'square-connect-start', 'square-locations-refresh', 'square-branch-match', 'square-disconnect'])
    await assert.rejects(squareAction(db, 'owner', {action}, off), /switched off/);
  data.set('integrations_private/square_oauth_state', {state: 's', uid: 'owner', expiresAt: '2099-01-01T00:00:00Z'});
  const calls: any[] = [];
  assert.deepEqual(await squareCallback(db, {state: 's', code: 'c'}, off, fakeSquare(calls)), {redirect: '/settings'});
  assert.equal(calls.length, 0); assert.equal(data.has('integrations_private/square'), false);
});
