import {randomBytes} from 'node:crypto';
import type {Firestore} from 'firebase-admin/firestore';

// Square till sales link, step 1 (option A, owner 6 Dec 2026): connect the Hare & Tortoise Square account with
// read-only OAuth and match each Square location to an HTOS branch. Sales import comes next.
// Tokens live in integrations_private/square, which client rules never allow; only these server actions use them.
export const SQUARE_SCOPES = ['MERCHANT_PROFILE_READ', 'ORDERS_READ', 'ITEMS_READ'] as const;
export const SQUARE_BASE = 'https://connect.squareup.com';
export const SQUARE_VERSION = '2025-10-16';
const TOKEN_DOC = 'integrations_private/square';
const STATE_DOC = 'integrations_private/square_oauth_state';
const SETTINGS_DOC = 'integrations/square';
const STATE_MS = 10 * 60 * 1000;
const REFRESH_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;

export class SquareError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export type SquareEnv = {SQUARE_APPLICATION_ID?: string; SQUARE_APPLICATION_SECRET?: string; HTOS_PUBLIC_URL?: string; HTOS_ENABLE_SQUARE?: string};
/** Owner, 6 Dec 2026: the Square link is built but stays switched off until everything else is done and stable.
 *  Only HTOS_ENABLE_SQUARE=true (set in Vercel by the owner) turns it on; there is no switch inside the app. */
export const squareEnabled = (env: SquareEnv) => env.HTOS_ENABLE_SQUARE === 'true';
type Fetch = typeof globalThis.fetch;
type Token = {accessToken: string; refreshToken: string; expiresAt: string; merchantId: string; connectedAt: string; connectedByName: string};
export type SquareLocation = {id: string; name: string; status: string; address: string};
export type SquareSettings = {merchantName: string; locations: SquareLocation[]; branchByLocation: Record<string, string>; connectedAt: string; connectedByName: string; checkedAt: string};

const configured = (env: SquareEnv) => !!env.SQUARE_APPLICATION_ID && !!env.SQUARE_APPLICATION_SECRET;
export const callbackUrl = (env: SquareEnv) => `${(env.HTOS_PUBLIC_URL || 'https://htosuk.vercel.app').replace(/\/+$/, '')}/square/callback`;

async function owner(db: Firestore, uid: string) {
  const profile = (await db.doc(`users/${uid}`).get()).data();
  if (profile?.active !== true || profile.role !== 'CREATOR') throw new SquareError('Only the workspace owner can manage the Square connection.', 403);
  return profile;
}

async function squareJson(fetcher: Fetch, path: string, init: {method?: string; token?: string; body?: unknown; clientSecret?: string}) {
  const headers: Record<string, string> = {'Content-Type': 'application/json', 'Square-Version': SQUARE_VERSION};
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.clientSecret) headers.Authorization = `Client ${init.clientSecret}`;
  const response = await fetcher(SQUARE_BASE + path, {method: init.method || 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body)});
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data?.errors?.[0]?.detail || data?.message || data?.error_description || '';
    throw new SquareError(`Square answered ${response.status}${detail ? `: ${String(detail).slice(0, 200)}` : ''}.`, response.status === 401 ? 409 : 502);
  }
  return data;
}

/** A working access token, refreshed when it has less than 7 days left (Square tokens last 30 days). */
export async function squareToken(db: Firestore, env: SquareEnv, fetcher: Fetch, now = Date.now()): Promise<string> {
  const saved = (await db.doc(TOKEN_DOC).get()).data() as Token | undefined;
  if (!saved?.accessToken) throw new SquareError('Square is not connected yet.', 409);
  if (Date.parse(saved.expiresAt) - now > REFRESH_BEFORE_MS) return saved.accessToken;
  if (!configured(env)) throw new SquareError('Square app settings are missing on the server.', 503);
  const r = await squareJson(fetcher, '/oauth2/token', {method: 'POST', body: {client_id: env.SQUARE_APPLICATION_ID, client_secret: env.SQUARE_APPLICATION_SECRET, grant_type: 'refresh_token', refresh_token: saved.refreshToken}});
  await db.doc(TOKEN_DOC).set({...saved, accessToken: r.access_token, refreshToken: r.refresh_token || saved.refreshToken, expiresAt: r.expires_at});
  return r.access_token;
}

/** Reads the merchant name and locations from Square and saves them with the branch matching. */
async function refreshLocations(db: Firestore, env: SquareEnv, fetcher: Fetch): Promise<SquareSettings> {
  const token = await squareToken(db, env, fetcher);
  const saved = (await db.doc(TOKEN_DOC).get()).data() as Token;
  const [merchant, list] = await Promise.all([
    squareJson(fetcher, `/v2/merchants/${encodeURIComponent(saved.merchantId || 'me')}`, {token}),
    squareJson(fetcher, '/v2/locations', {token})]);
  const previous = (await db.doc(SETTINGS_DOC).get()).data() as SquareSettings | undefined;
  const locations: SquareLocation[] = (list.locations || []).map((l: any) => ({id: String(l.id), name: String(l.name || l.business_name || l.id),
    status: String(l.status || ''), address: [l.address?.address_line_1, l.address?.locality, l.address?.postal_code].filter(Boolean).join(', ')}));
  const settings: SquareSettings = {merchantName: String(merchant.merchant?.business_name || ''), locations,
    branchByLocation: Object.fromEntries(Object.entries(previous?.branchByLocation || {}).filter(([id]) => locations.some(l => l.id === id))),
    connectedAt: saved.connectedAt, connectedByName: saved.connectedByName, checkedAt: new Date().toISOString()};
  await db.doc(SETTINGS_DOC).set(settings);
  return settings;
}

export async function squareAction(db: Firestore, uid: string, body: any, env: SquareEnv, fetcher: Fetch = globalThis.fetch) {
  const action = String(body?.action || '');
  if (!squareEnabled(env)) throw new SquareError('The Square link is switched off for now.', 403);
  const profile = await owner(db, uid);
  if (action === 'square-status') {
    const settings = (await db.doc(SETTINGS_DOC).get()).data() as SquareSettings | undefined;
    const connected = (await db.doc(TOKEN_DOC).get()).exists;
    return {configured: configured(env), connected, settings: connected ? settings || null : null, redirectUrl: callbackUrl(env), scopes: SQUARE_SCOPES};
  }
  if (action === 'square-connect-start') {
    if (!configured(env)) throw new SquareError('Add SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET in Vercel first, then redeploy.', 503);
    const state = randomBytes(24).toString('hex');
    await db.doc(STATE_DOC).set({state, uid, expiresAt: new Date(Date.now() + STATE_MS).toISOString()});
    const url = new URL(SQUARE_BASE + '/oauth2/authorize');
    url.searchParams.set('client_id', env.SQUARE_APPLICATION_ID!);
    url.searchParams.set('scope', SQUARE_SCOPES.join(' '));
    url.searchParams.set('session', 'false');
    url.searchParams.set('state', state);
    url.searchParams.set('redirect_uri', callbackUrl(env));
    return {url: url.toString()};
  }
  if (action === 'square-locations-refresh') return {settings: await refreshLocations(db, env, fetcher)};
  if (action === 'square-branch-match') {
    const settings = (await db.doc(SETTINGS_DOC).get()).data() as SquareSettings | undefined;
    if (!settings) throw new SquareError('Connect Square first.', 409);
    const locationId = String(body.locationId || ''), branchId = String(body.branchId || '');
    if (!settings.locations.some(l => l.id === locationId)) throw new SquareError('Choose a Square location from the list.');
    if (branchId) {
      const branch = (await db.doc(`branches/${branchId}`).get()).data();
      if (!branch) throw new SquareError('Choose an HTOS branch from the list.', 404);
      if (Object.entries(settings.branchByLocation).some(([id, b]) => b === branchId && id !== locationId)) throw new SquareError('That branch is already matched to another Square location.');
    }
    const branchByLocation = {...settings.branchByLocation};
    if (branchId) branchByLocation[locationId] = branchId; else delete branchByLocation[locationId];
    await db.doc(SETTINGS_DOC).set({...settings, branchByLocation});
    return {settings: {...settings, branchByLocation}};
  }
  if (action === 'square-disconnect') {
    const saved = (await db.doc(TOKEN_DOC).get()).data() as Token | undefined;
    if (saved?.accessToken && configured(env)) {
      try { await squareJson(fetcher, '/oauth2/revoke', {method: 'POST', clientSecret: env.SQUARE_APPLICATION_SECRET, body: {client_id: env.SQUARE_APPLICATION_ID, access_token: saved.accessToken}}); }
      catch { /* Removing our copy still disconnects HTOS; the owner can also remove the app in Square. */ }
    }
    await db.doc(TOKEN_DOC).delete();
    await db.doc(SETTINGS_DOC).delete();
    return {connected: false, by: profile.displayName || uid};
  }
  throw new SquareError('Unknown Square action.');
}

/** Square sends the owner back here after they approve. Exchanges the one-time code for tokens. */
export async function squareCallback(db: Firestore, query: Record<string, unknown>, env: SquareEnv, fetcher: Fetch = globalThis.fetch): Promise<{redirect: string}> {
  const done = (result: string) => ({redirect: `/settings?tab=square&square=${result}`});
  if (!squareEnabled(env)) return {redirect: '/settings'};
  const stateDoc = (await db.doc(STATE_DOC).get()).data();
  await db.doc(STATE_DOC).delete();
  if (!stateDoc || typeof query.state !== 'string' || query.state !== stateDoc.state || Date.parse(stateDoc.expiresAt) < Date.now()) return done('expired');
  if (typeof query.code !== 'string' || !query.code) return done(query.error === 'access_denied' ? 'declined' : 'failed');
  if (!configured(env)) return done('not-configured');
  const profile = (await db.doc(`users/${stateDoc.uid}`).get()).data();
  if (profile?.active !== true || profile.role !== 'CREATOR') return done('failed');
  try {
    const r = await squareJson(fetcher, '/oauth2/token', {method: 'POST', body: {client_id: env.SQUARE_APPLICATION_ID, client_secret: env.SQUARE_APPLICATION_SECRET, code: query.code, grant_type: 'authorization_code', redirect_uri: callbackUrl(env)}});
    await db.doc(TOKEN_DOC).set({accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: r.expires_at, merchantId: r.merchant_id || '',
      connectedAt: new Date().toISOString(), connectedByName: profile.displayName || stateDoc.uid} satisfies Token);
    await refreshLocations(db, env, fetcher);
    return done('connected');
  } catch { return done('failed'); }
}
