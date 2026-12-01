import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isTrustedOrigin, applyCorsOrigin } from '../server/cors-policy.ts';
import { isEmailOriginAllowed } from '../server/email-service.ts';
import { isOriginAllowed as liveBranchEmailOrigin } from '../api/admin/branch-email.ts';
import { isOriginAllowed as branchEmailServiceOrigin } from '../server/branch-email-settings.ts';
import { createUserAdminHandler } from '../server/user-admin-service.ts';

const prod = { NODE_ENV: 'production', VERCEL_ENV: 'production', VERCEL_URL: 'htos-abc123.vercel.app' };
const dev = { NODE_ENV: 'development' };

test('production trusts its own host, its Vercel deployment and the known app origin', () => {
  assert.ok(isTrustedOrigin('https://htosuk.vercel.app', prod, 'htosuk.vercel.app'));
  assert.ok(isTrustedOrigin('https://htos-abc123.vercel.app', prod));
  assert.ok(isTrustedOrigin('https://ordersystem2027.vercel.app', prod));
});

for (const origin of ['https://attacker.example', 'http://localhost:3000', 'http://127.0.0.1:5173', 'null', 'https://vercel.app.attacker.example', 'http://evil.vercel.app', 'https://htosuk.vercel.app/path', '']) {
  test(`production refuses ${origin || 'an empty origin'}`, () => {
    assert.equal(isTrustedOrigin(origin, prod, 'htosuk.vercel.app'), false);
  });
}

test('local development allows localhost only outside Vercel', () => {
  assert.ok(isTrustedOrigin('http://localhost:5173', dev, 'localhost:3000'));
  assert.equal(isTrustedOrigin('http://localhost:5173', { NODE_ENV: 'development', VERCEL_ENV: 'preview' }), false);
});

test('every API route uses the same origin decision', () => {
  const cases = ['https://htosuk.vercel.app', 'http://localhost:3000', 'https://attacker.example', 'https://x.run.app'];
  for (const env of [prod, dev]) for (const origin of cases) {
    const expected = isTrustedOrigin(origin, env, 'htosuk.vercel.app');
    assert.equal(isEmailOriginAllowed(origin, env, 'htosuk.vercel.app'), expected, `email ${origin}`);
    assert.equal(liveBranchEmailOrigin(origin, env, 'htosuk.vercel.app'), expected, `branch email ${origin}`);
    assert.equal(branchEmailServiceOrigin(origin, env, 'htosuk.vercel.app'), expected, `branch email service ${origin}`);
  }
});

test('applyCorsOrigin never echoes an untrusted origin', () => {
  const headers: Record<string, string> = {};
  const res = { setHeader: (k: string, v: string) => { headers[k] = v; } };
  assert.equal(applyCorsOrigin(res, 'https://attacker.example', prod, 'htosuk.vercel.app'), false);
  assert.equal(headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(headers.Vary, 'Origin');
});

test('user administration no longer reflects any origin or uses a wildcard', async () => {
  const handler = createUserAdminHandler({} as any);
  for (const origin of ['https://attacker.example', undefined]) {
    const headers: Record<string, string> = {};
    const res: any = { setHeader: (k: string, v: string) => { headers[k] = v; }, status: () => res, json: () => res, end: () => res };
    await handler({ method: 'OPTIONS', headers: { origin, host: 'htosuk.vercel.app' } } as any, res);
    assert.equal(headers['Access-Control-Allow-Origin'], undefined, String(origin));
    assert.equal(headers['Access-Control-Allow-Credentials'], undefined);
  }
});

test('no API source file hand-rolls its own platform-domain allowlist any more', () => {
  for (const file of ['server/email-service.ts', 'server/branch-email-settings.ts', 'api/admin/branch-email.ts', 'server/user-admin-service.ts']) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /endsWith\('\.vercel\.app'\)|endsWith\('\.run\.app'\)/, file);
    assert.doesNotMatch(source, /Access-Control-Allow-Origin', '\*'/, file);
  }
});

test('every page is served with a Permissions-Policy that keeps the camera for invoice photos only', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const all = config.headers.find((h: any) => h.source === '/(.*)');
  const policy = all.headers.find((h: any) => h.key === 'Permissions-Policy')?.value || '';
  assert.match(policy, /camera=\(self\)/);
  for (const blocked of ['microphone=()', 'geolocation=()', 'payment=()']) assert.ok(policy.includes(blocked), blocked);
});
