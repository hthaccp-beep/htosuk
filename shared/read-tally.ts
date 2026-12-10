// HTOS's own read log, device side. Counts the database reads this device causes, by screen and data,
// and sends one small summary every 15 minutes (one save per device, not one per read).
export const FLUSH_MS = 15 * 60 * 1000;
const KEY = /[^a-z0-9_-]+/g;
const counts = new Map<string, number>();

export const cleanPart = (part: string) => (part || 'none').toLowerCase().replace(KEY, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'none';
/** Screen the person is on, from the app's hash route: "#/orders?x" -> "orders", "#/" -> "home" (the workspace picker). */
export function currentScreen(): string {
  if (typeof window === 'undefined') return 'server';
  const path = (window.location.hash || '').replace(/^#\/?/, '').split(/[?/]/)[0];
  const tab = new URLSearchParams((window.location.hash.split('?')[1]) || '').get('tab');
  return cleanPart(path ? (tab ? `${path}-${tab}` : path) : 'home');
}
export function tally(what: string, reads: number, screen = currentScreen()) {
  if (!(reads > 0) || !Number.isFinite(reads)) return;
  const key = `${screen}.${cleanPart(what)}`;
  counts.set(key, (counts.get(key) || 0) + Math.round(reads));
}
/** Firestore charges one read per document a listener receives (and one for an empty first answer). */
export function snapshotReads(snap: any, first: boolean): number {
  if (snap?.metadata?.fromCache) return 0;
  const changes = typeof snap?.docChanges === 'function' ? snap.docChanges().length : 1;
  return Math.max(changes, first ? 1 : 0);
}
/** Wrap an onSnapshot handler so each delivery is counted under `what`. */
export function countedSnapshot<T>(what: string, handler: (snap: T) => void) {
  let first = true;
  return (snap: T) => {tally(what, snapshotReads(snap, first)); if (!(snap as any)?.metadata?.fromCache) first = false; handler(snap);};
}
export function takeCounts(): Record<string, number> {
  const out = Object.fromEntries(counts); counts.clear(); return out;
}
export function putBack(saved: Record<string, number>) {
  for (const [k, v] of Object.entries(saved)) counts.set(k, (counts.get(k) || 0) + v);
}
export const pendingCount = () => counts.size;
