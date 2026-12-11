/**
 * Release numbers and "must update" releases.
 * app-version.json may carry "minimum": versions older than it must update before they carry on.
 * Leave "minimum" out (the usual case) and nobody is blocked; updates then happen quietly.
 */
export const VERSION_HEADER = 'X-HTOS-Version';
export const UPDATE_REQUIRED = 'UPDATE_REQUIRED';
export const UPDATE_REQUIRED_MESSAGE = 'HTOS has been updated. Press Update to continue. Your basket is kept.';

const parts = (value: string) => value.trim().split('.').map(part => Number.parseInt(part, 10));
/** Negative when a is older than b, 0 when equal, positive when newer. Unknown/empty counts as oldest. */
export function compareVersions(a: string | undefined | null, b: string | undefined | null): number {
  const x = a && /^\d+(\.\d+)*$/.test(a.trim()) ? parts(a) : [-1];
  const y = b && /^\d+(\.\d+)*$/.test(b.trim()) ? parts(b) : [-1];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
/** True only when a minimum is set and this version is older than it (a missing version counts as older). */
export function mustUpdate(version: string | undefined | null, minimum: string | undefined | null): boolean {
  if (!minimum || !/^\d+(\.\d+)*$/.test(minimum.trim())) return false;
  return compareVersions(version, minimum) < 0;
}
