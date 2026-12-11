import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareVersions, mustUpdate, UPDATE_REQUIRED, VERSION_HEADER} from '../shared/app-release.ts';
import {refuseOutdatedClient, publishedRelease, resetPublishedReleaseCache} from '../server/client-version.ts';
import {installVersionedFetch, UPDATE_REQUIRED_EVENT, WORK_SAVED_EVENT} from '../shared/version-fetch.ts';

test('release numbers compare as numbers, so 9.100 is newer than 9.81 and 9.80 = 9.80', () => {
  assert.ok(compareVersions('9.80', '9.81') < 0);
  assert.ok(compareVersions('9.100', '9.81') > 0);
  assert.ok(compareVersions('10.01', '9.99') > 0);
  assert.equal(compareVersions('9.80', '9.80'), 0);
  assert.ok(compareVersions(undefined, '9.80') < 0);
  assert.ok(compareVersions('garbage', '9.80') < 0);
});
test('nobody must update unless the release sets a valid minimum', () => {
  assert.equal(mustUpdate('9.70', undefined), false);
  assert.equal(mustUpdate('9.70', ''), false);
  assert.equal(mustUpdate('9.70', 'soon'), false);
  assert.equal(mustUpdate('9.81', '9.81'), false);
  assert.equal(mustUpdate('9.82', '9.81'), false);
  assert.equal(mustUpdate('9.80', '9.81'), true);
  assert.equal(mustUpdate(undefined, '9.81'), true, 'screens from before 9.81 send no version');
});
const reply = () => { const out: any = {}; return {out, res: {status(code: number) { out.code = code; return {json(body: unknown) { out.body = body; }}; }}}; };
test('the server refuses saves from too-old screens with Update to continue, but never reads', () => {
  const old = {headers: {[VERSION_HEADER.toLowerCase()]: '9.80'}, body: {action: 'order-save'}};
  let r = reply();
  assert.equal(refuseOutdatedClient(old, r.res, '9.81'), true);
  assert.equal(r.out.code, 426); assert.equal(r.out.body.code, UPDATE_REQUIRED); assert.match(r.out.body.error, /Update to continue/);
  r = reply(); assert.equal(refuseOutdatedClient({headers: {}, body: {action: 'cancel'}}, r.res, '9.81'), true, 'no version header counts as old');
  r = reply(); assert.equal(refuseOutdatedClient({...old, body: {action: 'data-read'}}, r.res, '9.81'), false); assert.equal(r.out.code, undefined);
  r = reply(); assert.equal(refuseOutdatedClient({...old, body: {action: 'order-list'}}, r.res, '9.81'), false);
  r = reply(); assert.equal(refuseOutdatedClient({headers: {[VERSION_HEADER.toLowerCase()]: '9.81'}, body: {action: 'order-save'}}, r.res, '9.81'), false);
  r = reply(); assert.equal(refuseOutdatedClient(old, r.res, undefined), false, 'no minimum: nothing is refused');
});
test('the server reads the minimum from app-version.json once, and a broken file blocks nobody', () => {
  resetPublishedReleaseCache();
  assert.equal(publishedRelease(() => '{"version":"9.82","minimum":"9.81"}').minimum, '9.81');
  assert.equal(publishedRelease(() => '{"version":"9.99","minimum":"9.99"}').minimum, '9.81', 'cached');
  resetPublishedReleaseCache();
  assert.equal(publishedRelease(() => 'not json').minimum, undefined);
  resetPublishedReleaseCache();
});
test('screens send their version to HTOS /api only, and report saves and refusals', async () => {
  const calls: {url: string; headers: Headers}[] = [];
  const events: string[] = [];
  let status = 200, body: any = {ok: true};
  const win: any = {location: {origin: 'https://htosuk.vercel.app'}, dispatchEvent: (e: Event) => { events.push(e.type); return true; },
    fetch: async (input: any, init: any) => { calls.push({url: String(input), headers: new Headers(init?.headers)}); return new Response(JSON.stringify(body), {status}); }};
  installVersionedFetch(win, '9.81');
  installVersionedFetch(win, '9.81'); // installing twice wraps once
  await win.fetch('/api/admin/workspace', {method: 'POST', headers: {Authorization: 'Bearer x'}, body: JSON.stringify({action: 'order-save'})});
  assert.equal(calls[0].headers.get(VERSION_HEADER), '9.81'); assert.equal(calls[0].headers.get('Authorization'), 'Bearer x');
  assert.deepEqual(events, [WORK_SAVED_EVENT]);
  await win.fetch('/api/admin/workspace', {method: 'POST', body: JSON.stringify({action: 'data-read'})});
  assert.deepEqual(events, [WORK_SAVED_EVENT], 'a read is not a save');
  await win.fetch('https://firestore.googleapis.com/x', {method: 'POST'});
  assert.equal(calls[2].headers.get(VERSION_HEADER), null, 'other sites never get the header');
  status = 426; body = {code: UPDATE_REQUIRED};
  await win.fetch('/api/admin/order-action', {method: 'POST', body: JSON.stringify({action: 'cancel'})});
  assert.deepEqual(events, [WORK_SAVED_EVENT, UPDATE_REQUIRED_EVENT]);
});
