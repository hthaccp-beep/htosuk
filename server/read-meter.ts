// Counts the Firestore documents each server request reads, so HTOS can keep its own read log by area.
// Billing rule mirrored here: one read per document returned, and one read for a query that returns nothing.
import {AsyncLocalStorage} from 'node:async_hooks';
import {Query, Transaction, Firestore} from 'firebase-admin/firestore';

type Meter = {reads: number};
const store = new AsyncLocalStorage<Meter>();
let installed = false;

export function chargeFor(result: any): number {
  if (!result) return 0;
  if (Array.isArray(result)) return result.length;
  if (Array.isArray(result.docs)) return Math.max(1, result.docs.length);
  if (typeof result.exists === 'boolean') return 1;
  return 1;
}
const add = (n: number) => {const m = store.getStore(); if (m) m.reads += n;};

export function wrap(proto: any, name: string) {
  const original = proto[name];
  if (typeof original !== 'function' || original.__htosMetered) return;
  const metered = async function(this: any, ...args: any[]) {const result = await original.apply(this, args); add(chargeFor(result)); return result;};
  (metered as any).__htosMetered = true;
  proto[name] = metered;
}

// DocumentReference.get goes through Firestore.getAll, so it is counted there.
/** Patch the Admin SDK read methods once. Reads outside a metered request are not counted. */
export function installReadMeter() {
  if (installed) return; installed = true;
  wrap(Query.prototype, 'get');
  wrap(Transaction.prototype, 'get');
  wrap(Transaction.prototype, 'getAll');
  wrap(Firestore.prototype, 'getAll');
}

/** Run one request and report how many documents it read. */
export async function metered<T>(run: () => Promise<T>): Promise<{value: T; reads: number}> {
  installReadMeter();
  const meter = {reads: 0};
  const value = await store.run(meter, run);
  return {value, reads: meter.reads};
}
export const currentReads = () => store.getStore()?.reads ?? 0;
export const withMeter = <T>(run: () => T) => {installReadMeter(); const meter = {reads: 0}; return {meter, value: store.run(meter, run)};};
