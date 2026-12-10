// HTOS's own read log, server side: one document per quota day in `_read_log`, holding read counts by
// "screen.data" (for example "orders.products" or "haccp.ks-today"). Devices send summaries; crons add their own.
import {FieldValue, type Firestore} from 'firebase-admin/firestore';
import {quotaDayStart} from './database-usage-service.ts';
import {metered} from './read-meter.ts';

export const READ_LOG = '_read_log';
const KEY = /^[a-z0-9_-]{1,28}\.[a-z0-9_-]{1,28}$/;
export class ReadLogError extends Error {status = 400;}

/** Quota day id, e.g. "2026-12-07" for the day that started at midnight Pacific. */
export function quotaDayId(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(quotaDayStart(now));
}

export function validCounts(input: unknown): Record<string, number> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ReadLogError('Counts are required.');
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > 80) throw new ReadLogError('Too many entries.');
  const out: Record<string, number> = {};
  for (const [key, value] of entries) {
    if (!KEY.test(key)) throw new ReadLogError('Invalid entry name.');
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1_000_000) throw new ReadLogError('Invalid count.');
    if (value > 0) out[key] = value;
  }
  return out;
}

/** One write, no reads: adds the counts to today's log. */
export async function addReadCounts(db: Firestore, counts: Record<string, number>, now = new Date()) {
  const entries = Object.entries(counts);
  if (!entries.length) return {saved: 0};
  const areas: Record<string, FieldValue> = {};
  for (const [key, value] of entries) areas[key.replace('.', '__')] = FieldValue.increment(value);
  await db.collection(READ_LOG).doc(quotaDayId(now)).set({areas, flushes: FieldValue.increment(1), updatedAt: now.toISOString()}, {merge: true});
  return {saved: entries.length};
}

export type ReadLogRow = {screen: string; data: string; reads: number};
/** Today's log for the owner panel, largest first. One read. */
export async function readTodayLog(db: Firestore, now = new Date()): Promise<{rows: ReadLogRow[]; total: number}> {
  const data = (await db.collection(READ_LOG).doc(quotaDayId(now)).get()).data();
  const rows = Object.entries((data?.areas || {}) as Record<string, number>)
    .map(([key, reads]) => {const [screen, what] = key.split('__'); return {screen, data: what || '', reads: Number(reads) || 0};})
    .filter(r => r.reads > 0).sort((a, b) => b.reads - a.reads);
  return {rows, total: rows.reduce((n, r) => n + r.reads, 0)};
}

/**
 * Wrap an API route other than the workspace route so its database reads go into the read log as "server.<name>"
 * (10 Dec 2026: email, users, price changes, order actions and sign-in sync were missing from the log).
 * Adds one small write per request that read anything. The log can never break the request.
 */
export function withServerReadLog<A extends unknown[], R>(name: string, handler: (...args: A) => Promise<R> | R, getDb: () => Firestore) {
  return async (...args: A): Promise<R> => {
    const {value, reads} = await metered(async () => handler(...args));
    if (reads > 0) {
      try { await addReadCounts(getDb(), {['server.' + name.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 28)]: reads}); } catch { /* never break the request */ }
    }
    return value;
  };
}
