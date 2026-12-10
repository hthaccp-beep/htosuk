// Overview (owner, 10 Dec 2026): counts and the latest orders, not every order from the last 45 days.
// Counts use the database's count, which costs one read per 1,000 orders counted. Only today's orders are read in full.
import {checkUserActionPermission,OrderAuthorizationError} from './order-authorization.ts';
import {outgoingOrderPartitions,type OrderPartition} from '../shared/order-scope.ts';
import {orderWithoutPrices} from '../shared/price-visibility.ts';
import {moduleOpen} from '../shared/workspace-access.ts';

export const LATEST = 5;
/** Midnight in London, as the ISO time orders are stamped with. */
export function londonMidnight(now: Date): string {
  const date = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
  const utcMidnight = new Date(date + 'T00:00:00Z');
  const londonHour = Number(new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23'}).format(utcMidnight));
  return new Date(utcMidnight.getTime() - londonHour * 3600000).toISOString();
}
const scoped = (db: any, p: OrderPartition) => {
  let q = db.collection('orders');
  if (p.branchId) q = q.where('branchId', '==', p.branchId);
  if (p.supplierId) q = q.where('supplierId', '==', p.supplierId);
  return q;
};
const count = async (q: any) => (await q.count().get()).data().count as number;

export async function overviewDashboard(db: any, uid: string, now = new Date()) {
  const [profile, roleDoc] = await Promise.all([db.collection('users').doc(uid).get(), db.collection('settings').doc('role_permissions').get()]);
  const user = {...profile.data(), id: uid}, roles = roleDoc.data()?.map;
  if (user.active !== true) throw new OrderAuthorizationError(403, 'Please sign in with an active account.');
  const empty = {drafts: 0, awaiting: 0, today: [], latest: [], since: londonMidnight(now)};
  if (!moduleOpen(user as any, 'orders')) return empty;
  const prices = checkUserActionPermission(user, 'view_prices', roles);
  const partitions = outgoingOrderPartitions(user as any), whole = partitions.some(p => !p.branchId && !p.supplierId);
  const since = empty.since;
  const per = await Promise.all(partitions.map(async p => {
    const q = scoped(db, p);
    const [drafts, awaiting, today] = await Promise.all([
      count(q.where('status', '==', 'DRAFT')),
      count(q.where('status', '==', 'PLACED').where('receivedStatus', '==', 'NEW')),
      q.where('createdAt', '>=', since).get(),
    ]);
    return {drafts, awaiting, today: today.docs.map((d: any) => ({...d.data(), id: d.id}))};
  }));
  const byId = new Map<string, any>();
  for (const part of per) for (const o of part.today) byId.set(o.id, o);
  let latest = [...byId.values()];
  if (latest.filter(o => !o.archived).length < LATEST) {
    // A quiet day: the last few orders before today. The whole group uses the newest-first order;
    // a branch uses its last seven days, which its existing date index already covers.
    const week = new Date(new Date(since).getTime() - 7 * 86400000).toISOString();
    const more = await Promise.all(partitions.map(p => whole
      ? db.collection('orders').orderBy('createdAt', 'desc').limit(LATEST * 2).get()
      : scoped(db, p).where('createdAt', '>=', week).get()));
    for (const snap of more) for (const d of snap.docs) if (!byId.has(d.id)) latest.push({...d.data(), id: d.id});
  }
  const hide = (o: any) => prices ? o : orderWithoutPrices(o);
  latest = latest.filter(o => !o.archived).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, LATEST);
  return {
    drafts: per.reduce((n, p) => n + p.drafts, 0),
    awaiting: per.reduce((n, p) => n + p.awaiting, 0),
    today: [...byId.values()].filter(o => !o.archived).map(hide),
    latest: latest.map(hide),
    since,
  };
}
