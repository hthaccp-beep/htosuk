import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reserveOcrScan, enforceSharedScanLimit, scanLimitResponse, OCR_SCAN_LIMITS } from '../server/ocr-scan-limit.ts';

// Minimal offline Firestore double: one shared store, serialised transactions.
function fakeDb() {
  const store = new Map<string, any>();
  let queue = Promise.resolve();
  const db = {
    store,
    collection: (name: string) => ({ doc: (id: string) => ({ path: `${name}/${id}` }) }),
    runTransaction(fn: (tx: any) => Promise<any>) {
      const run = queue.then(async () => {
        const writes: [string, any][] = [];
        const tx = {
          get: async (ref: any) => ({ data: () => store.get(ref.path) }),
          set: (ref: any, value: any) => { writes.push([ref.path, value]); },
        };
        const result = await fn(tx);
        for (const [path, value] of writes) store.set(path, value);
        return result;
      });
      queue = run.then(() => undefined, () => undefined);
      return run;
    },
  };
  return db;
}

const T = Date.UTC(2026, 11, 1, 9, 30, 15);

test('allows up to the per-user limit in one minute, then refuses that user only', async () => {
  const db = fakeDb();
  for (let i = 0; i < OCR_SCAN_LIMITS.perUserPerMinute; i++) {
    assert.deepEqual(await reserveOcrScan(db, 'alice', T), { ok: true });
  }
  assert.deepEqual(await reserveOcrScan(db, 'alice', T), { ok: false, scope: 'user' });
  assert.deepEqual(await reserveOcrScan(db, 'bob', T), { ok: true }, 'another user is unaffected');
});

test('the limit is shared: parallel requests cannot slip past it', async () => {
  const db = fakeDb();
  const results = await Promise.all(Array.from({ length: 40 }, () => reserveOcrScan(db, 'alice', T)));
  assert.equal(results.filter(r => r.ok).length, OCR_SCAN_LIMITS.perUserPerMinute);
});

test('a new minute starts a fresh window', async () => {
  const db = fakeDb();
  for (let i = 0; i < OCR_SCAN_LIMITS.perUserPerMinute; i++) await reserveOcrScan(db, 'alice', T);
  assert.equal((await reserveOcrScan(db, 'alice', T)).ok, false);
  assert.equal((await reserveOcrScan(db, 'alice', T + 60_000)).ok, true);
});

test('the business-wide ceiling stops a burst spread across many accounts', async () => {
  const db = fakeDb();
  const limits = { perUserPerMinute: 15, globalPerMinute: 5 };
  for (let i = 0; i < 5; i++) assert.equal((await reserveOcrScan(db, `user${i}`, T, limits)).ok, true);
  assert.deepEqual(await reserveOcrScan(db, 'user9', T, limits), { ok: false, scope: 'global' });
});

test('a refused scan does not use up allowance', async () => {
  const db = fakeDb();
  for (let i = 0; i < 20; i++) await reserveOcrScan(db, 'alice', T);
  assert.equal(db.store.get('_ocr_scan_limits/user_alice').count, OCR_SCAN_LIMITS.perUserPerMinute);
});

test('fails closed with a friendly 503 when the limit cannot be checked', async () => {
  const broken = { collection: () => ({ doc: () => ({}) }), runTransaction: async () => { throw new Error('quota'); } };
  const response = await enforceSharedScanLimit(broken, 'alice', 'req1');
  assert.equal(response?.status, 503);
  assert.equal(response?.body.requestId, 'req1');
});

test('refusals explain themselves in plain English with a 429', () => {
  const user = scanLimitResponse({ ok: false, scope: 'user' }, 'r');
  assert.equal(user?.status, 429);
  assert.match(user!.body.error, /15 scans a minute/);
  assert.equal(scanLimitResponse({ ok: true }, 'r'), null);
});

for (const file of ['api/ocr.ts', 'api/scan-invoice.ts']) {
  test(`${file} reserves a shared scan after validating the file and before calling Gemini`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const validate = source.indexOf('validateOcrPayload(req.body)');
    const limit = source.indexOf('enforceSharedScanLimit(adminDb, currentUid, requestId)');
    const gemini = source.indexOf('new GoogleGenAI(');
    assert.ok(validate > 0 && limit > validate && gemini > limit, 'order: validate file, reserve scan, then call Gemini');
  });
}
