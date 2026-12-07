// Today's Firestore use, read from Google Cloud Monitoring (no Firestore reads for the numbers).
// Firestore's free daily allowance resets at midnight US Pacific time (08:00 London in winter).
import type {Firestore} from 'firebase-admin/firestore';

export const FREE_DAILY = {reads: 50000, writes: 20000, deletes: 20000} as const;
export const WARN_AT = 0.8;
const METRICS = {reads: 'document/read_count', writes: 'document/write_count', deletes: 'document/delete_count'} as const;
type Kind = keyof typeof METRICS;

export class DatabaseUsageError extends Error {status: number; constructor(message: string, status = 400) {super(message); this.status = status;}}

export type DatabaseUsage = {
  available: true; since: string; resetsAt: string; checkedAt: string;
  totals: Record<Kind, number>; free: typeof FREE_DAILY;
  /** Each entry is the clock hour starting at `hour`; the last one may still be in progress. */
  hourlyReads: {hour: string; reads: number}[];
  warning: '' | 'near' | 'over';
  /** HTOS's own read log for the same day: reads by screen and data, largest first. */
  areas?: {rows: {screen: string; data: string; reads: number}[]; total: number};
} | {available: false; reason: 'permission' | 'unavailable'; checkedAt: string; areas?: {rows: {screen: string; data: string; reads: number}[]; total: number}};

/** Midnight in Los Angeles that started the current quota day, as a UTC instant. */
export function quotaDayStart(now: Date): Date {
  const la = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
  for (const offset of [8, 7]) {
    const candidate = new Date(`${la}T${String(offset).padStart(2, '0')}:00:00Z`);
    const back = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', hour: '2-digit', hourCycle: 'h23'}).format(candidate);
    if (back === '00' && candidate <= now) return candidate;
  }
  return new Date(`${la}T08:00:00Z`);
}

export function usageWarning(totals: Record<Kind, number>): '' | 'near' | 'over' {
  const share = Math.max(...(Object.keys(FREE_DAILY) as Kind[]).map(k => totals[k] / FREE_DAILY[k]));
  return share >= 1 ? 'over' : share >= WARN_AT ? 'near' : '';
}

type Fetch = typeof globalThis.fetch;
type Deps = {projectId: string; token: () => Promise<string>; fetch: Fetch; now?: Date; log?: () => Promise<{rows: {screen: string; data: string; reads: number}[]; total: number}>};

async function series(deps: Deps, kind: Kind, start: Date, end: Date, periodSeconds: number) {
  const q = new URLSearchParams({
    filter: `metric.type="firestore.googleapis.com/${METRICS[kind]}"`,
    'interval.startTime': start.toISOString(), 'interval.endTime': end.toISOString(),
    'aggregation.alignmentPeriod': `${periodSeconds}s`, 'aggregation.perSeriesAligner': 'ALIGN_SUM',
    'aggregation.crossSeriesReducer': 'REDUCE_SUM',
  });
  const res = await deps.fetch(`https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(deps.projectId)}/timeSeries?${q}`, {headers: {Authorization: `Bearer ${await deps.token()}`}});
  if (res.status === 401 || res.status === 403) throw new DatabaseUsageError('permission', 403);
  if (!res.ok) throw new DatabaseUsageError('unavailable', 503);
  const body: any = await res.json();
  return (body.timeSeries || []).flatMap((s: any) => s.points || []).map((p: any) => ({
    end: String(p.interval?.endTime || ''), value: Number(p.value?.int64Value ?? p.value?.doubleValue ?? 0) || 0,
  }));
}

export async function readDatabaseUsage(deps: Deps): Promise<DatabaseUsage> {
  const now = deps.now || new Date(), checkedAt = now.toISOString();
  const start = quotaDayStart(now), resetsAt = new Date(start.getTime() + 24 * 3600 * 1000);
  const fullHoursEnd = new Date(Math.floor(now.getTime() / 3600000) * 3600000);
  const whole = Math.max(60, Math.ceil((now.getTime() - start.getTime()) / 60000) * 60);
  try {
    const [reads, writes, deletes, hourly] = await Promise.all([
      series(deps, 'reads', start, now, whole), series(deps, 'writes', start, now, whole), series(deps, 'deletes', start, now, whole),
      // Hourly buckets end on whole hours so each bar is one clock hour; the hour in progress is the remainder.
      fullHoursEnd > start ? series(deps, 'reads', start, fullHoursEnd, 3600) : Promise.resolve([]),
    ]);
    const sum = (points: {value: number}[]) => points.reduce((n, p) => n + p.value, 0);
    const totals = {reads: sum(reads), writes: sum(writes), deletes: sum(deletes)};
    const hourlyReads = hourly.filter((p: {end: string}) => p.end).sort((a: {end: string}, b: {end: string}) => a.end.localeCompare(b.end))
      .map((p: {end: string; value: number}) => ({hour: new Date(new Date(p.end).getTime() - 3600000).toISOString(), reads: p.value}));
    const inProgress = totals.reads - hourlyReads.reduce((n: number, h: {reads: number}) => n + h.reads, 0);
    if (now > fullHoursEnd) hourlyReads.push({hour: fullHoursEnd.toISOString(), reads: Math.max(0, inProgress)});
    return {available: true, since: start.toISOString(), resetsAt: resetsAt.toISOString(), checkedAt, totals, free: FREE_DAILY, hourlyReads, warning: usageWarning(totals)};
  } catch (e) {
    if (e instanceof DatabaseUsageError) return {available: false, reason: e.status === 403 ? 'permission' : 'unavailable', checkedAt};
    return {available: false, reason: 'unavailable', checkedAt};
  }
}

// One Monitoring call set per server instance every 5 minutes, whoever asks.
const REUSE_MS = 5 * 60 * 1000;
let kept: {at: number; value: DatabaseUsage} | null = null;
export function forgetDatabaseUsage() {kept = null;}

/** Owner only. Costs two Firestore reads (profile and role check); the numbers come from Monitoring. */
export async function databaseUsageAction(db: Firestore, uid: string, deps: Deps): Promise<DatabaseUsage> {
  const profile = (await db.doc(`users/${uid}`).get()).data();
  if (profile?.active !== true || profile.role !== 'CREATOR') throw new DatabaseUsageError('Only the workspace owner can see database use.', 403);
  const now = deps.now || new Date();
  let value = kept && now.getTime() - kept.at < REUSE_MS ? kept.value : null;
  if (!value) {value = await readDatabaseUsage(deps); kept = {at: now.getTime(), value};}
  // The read log is HTOS's own record, so it is shown even when Monitoring is not set up.
  const areas = deps.log ? await deps.log().catch(() => undefined) : undefined;
  return value.available && areas ? {...value, areas} : value.available ? value : {...value, ...(areas ? {areas} : {})} as DatabaseUsage;
}
