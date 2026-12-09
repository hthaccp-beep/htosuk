import type {Firestore} from 'firebase-admin/firestore';
import {calculateOrderTotals} from '../utils/orderPricing.ts';
import {wasteSummary, type WasteEntry} from '../shared/stock.ts';
import {branchDay, buildTasks, dayScore, londonDate, type BranchDay, type Checklist, type Equipment, type KitchenRecord, type ProcessPlan} from '../shared/kitchen-safety.ts';
import {hasBranchScope} from '../shared/order-scope.ts';
import {checkUserActionPermission, type AuthenticatedUser} from './order-authorization.ts';
import {branchSmtpConfig, type Mail, type SmtpConfig} from './email-service.ts';
import {branchLight, haccpPercent, mondayOf, renderGroupWeekEmail, shiftDays, validWeek, type BranchWeek, type GroupWeek, type GroupWeekSettings, type PriceRise} from '../shared/group-report.ts';

// Weekly group report (option D, owner 6 Dec 2026): one row per branch for a Monday-to-Sunday week, plus a Monday email.
export class GroupReportError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
const SETTINGS = 'group_report/settings';
const OPEN_INVOICE = ['HOLD', 'CLAIM_DRAFT', 'WAITING_CREDIT', 'CREDIT_REVIEW'];
const start = (day: string) => `${day}T00:00:00.000Z`;

async function orderSpend(db: Firestore, from: string, to: string) {
  const page = await db.collection('orders').where('createdAt', '>=', start(from)).where('createdAt', '<', start(to)).limit(5000).get();
  const out = new Map<string, {pence: number; orders: number; unpriced: number}>();
  for (const d of page.docs) {
    const o = d.data() as any;
    if (o.status !== 'PLACED' || !o.branchId) continue;
    const t = calculateOrderTotals(o.items || [], o.manualItems || []);
    const row = out.get(o.branchId) || {pence: 0, orders: 0, unpriced: 0};
    row.pence += Math.round(t.pricedSubtotal * 100); row.orders++; if (t.hasUnpricedItems) row.unpriced++;
    out.set(o.branchId, row);
  }
  return out;
}
async function waste(db: Firestore, branchId: string, from: string, to: string) {
  const page = await db.collection(`stock_branches/${branchId}/waste`).where('at', '>=', start(from)).where('at', '<', start(to)).orderBy('at').limit(2000).get();
  return wasteSummary(page.docs.map(d => d.data() as WasteEntry));
}
async function haccp(db: Firestore, branchId: string, checklists: Checklist[], from: string, now: string, hours: BranchDay = {}, plans: ProcessPlan[] = []) {
  const equipment = (await db.collection('ks_equipment').where('branchId', '==', branchId).limit(200).get()).docs.map(d => ({...d.data(), id: d.id}) as Equipment);
  const mine = checklists.filter(c => !c.branchIds?.length || c.branchIds.includes(branchId));
  const today = londonDate(now);
  const days = [];
  const records: KitchenRecord[] = [];
  const week: string[] = [];
  for (let i = 0; i < 7; i++) {
    const day = shiftDays(from, i);
    if (day > today) break;
    week.push(day);
    records.push(...(await db.collection('ks_records').where('branchId', '==', branchId).where('date', '==', day).limit(1000).get()).docs.map(d => ({...d.data(), id: d.id}) as KitchenRecord));
  }
  for (const day of week) days.push(dayScore(day, buildTasks(day, now, mine, equipment, records, hours, plans.filter(p => !p.branchIds?.length || p.branchIds.includes(branchId)))));
  const openActions = (await db.collection('ks_actions').where('branchId', '==', branchId).where('status', '==', 'OPEN').limit(100).get()).size;
  return {percent: haccpPercent(days), scheduled: days.reduce((n, d) => n + d.scheduled, 0), onTime: days.reduce((n, d) => n + d.onTime, 0),
    late: days.reduce((n, d) => n + d.late, 0), missed: days.reduce((n, d) => n + d.missed, 0), openActions};
}

/** Builds the report for one week. Branch ids limit it to the branches a person may see (null = all). */
export async function buildGroupWeek(db: Firestore, weekStart: string, now: string, branchIds: string[] | null): Promise<GroupWeek> {
  const weekEnd = shiftDays(weekStart, 6), next = shiftDays(weekStart, 7), prev = shiftDays(weekStart, -7);
  const branchDocs = (await db.collection('branches').limit(100).get()).docs.filter(d => d.data().active !== false && (!branchIds || branchIds.includes(d.id)));
  const [spend, spendPrev] = await Promise.all([orderSpend(db, weekStart, next), orderSpend(db, prev, weekStart)]);
  const checklists = (await db.collection('ks_checklists').limit(200).get()).docs.map(d => ({...d.data(), id: d.id}) as Checklist);
  const plans = (await db.collection('ks_process_plans').limit(300).get()).docs.map(d => ({...d.data(), id: d.id}) as ProcessPlan);
  const invoiceCases = (await db.collection('_invoice_cases').where('status', 'in', OPEN_INVOICE).limit(1000).get()).docs.map(d => d.data() as {branchId?: string});
  const branches: BranchWeek[] = [];
  for (const b of branchDocs) {
    const [w, wPrev, h] = await Promise.all([waste(db, b.id, weekStart, next), waste(db, b.id, prev, weekStart), haccp(db, b.id, checklists, weekStart, now, branchDay(b.data()), plans)]);
    const s = spend.get(b.id), sp = spendPrev.get(b.id);
    const row = {branchId: b.id, branchName: String(b.data().name || b.id), spendPence: s?.pence || 0, spendPrevPence: sp?.pence || 0, orders: s?.orders || 0, unpricedOrders: s?.unpriced || 0,
      wastePence: w.valuePence, wastePrevPence: wPrev.valuePence, wasteEntries: w.entries, wasteUnpriced: w.unpriced,
      invoiceProblems: invoiceCases.filter(c => c.branchId === b.id).length, haccp: h};
    branches.push({...row, ...branchLight(row)});
  }
  const order = {red: 0, amber: 1, green: 2};
  branches.sort((a, b) => order[a.light] - order[b.light] || a.branchName.localeCompare(b.branchName));
  const history = (await db.collection('price_history').where('approvedAt', '>=', start(weekStart)).where('approvedAt', '<', start(next)).limit(2000).get()).docs.map(d => d.data() as any);
  const priceRises: PriceRise[] = [];
  let priceFalls = 0;
  for (const h of history) {
    const before = Number(h.previousCasePrice ?? h.oldCasePrice), after = Number(h.newCasePrice);
    if (!(before > 0) || !(after > 0) || after === before) continue;
    if (after < before) { priceFalls++; continue; }
    priceRises.push({productName: String(h.productName || ''), supplierName: String(h.supplierName || ''), before, after, percent: (after - before) / before * 100, approvedAt: String(h.approvedAt)});
  }
  priceRises.sort((a, b) => b.percent - a.percent);
  const sum = (f: (b: BranchWeek) => number) => branches.reduce((n, b) => n + f(b), 0);
  return {weekStart, weekEnd, generatedAt: now, branches, priceRises, priceFalls,
    totals: {spendPence: sum(b => b.spendPence), spendPrevPence: sum(b => b.spendPrevPence), wastePence: sum(b => b.wastePence), wastePrevPence: sum(b => b.wastePrevPence),
      invoiceProblems: sum(b => b.invoiceProblems), missed: sum(b => b.haccp.missed)}};
}

async function viewer(db: Firestore, uid: string) {
  const profile = (await db.doc(`users/${uid}`).get()).data();
  const roles = (await db.doc('settings/role_permissions').get()).data()?.map || {};
  const user = {...profile, id: uid} as AuthenticatedUser;
  if (profile?.active !== true || !['view_reports', 'view_prices'].every(p => checkUserActionPermission(user, p, roles)))
    throw new GroupReportError('The weekly report needs Insights access and permission to view prices.', 403);
  return user;
}
const emailPattern = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export async function groupReportAction(db: Firestore, uid: string, body: any, now = new Date().toISOString()) {
  const action = String(body?.action || '');
  const user = await viewer(db, uid);
  const owner = user.role === 'CREATOR';
  if (action === 'group-week') {
    const lastWeek = shiftDays(mondayOf(londonDate(now)), -7);
    const week = body.week == null ? lastWeek : body.week;
    if (!validWeek(week)) throw new GroupReportError('Choose a week that starts on a Monday.');
    if (week > mondayOf(londonDate(now))) throw new GroupReportError('That week has not started yet.');
    const branches = (await db.collection('branches').limit(100).get()).docs.map(d => d.id).filter(id => hasBranchScope(user, id));
    const report = await buildGroupWeek(db, week, now, branches);
    const settings = owner ? ((await db.doc(SETTINGS).get()).data() as GroupWeekSettings | undefined) || {enabled: false, recipients: [], sendFromBranchId: ''} : null;
    return {report, settings, owner};
  }
  if (action === 'group-week-settings-save') {
    if (!owner) throw new GroupReportError('Only the workspace owner can change the weekly email.', 403);
    const recipients = Array.isArray(body.settings?.recipients) ? body.settings.recipients.map((r: unknown) => String(r).trim().toLowerCase()).filter(Boolean) : [];
    if (recipients.length > 5) throw new GroupReportError('Add up to 5 email addresses.');
    if (recipients.some((r: string) => r.length > 200 || !emailPattern.test(r))) throw new GroupReportError('Check the email addresses.');
    const enabled = body.settings?.enabled === true, sendFromBranchId = String(body.settings?.sendFromBranchId || '');
    if (enabled && !recipients.length) throw new GroupReportError('Add at least one email address.');
    if (enabled) {
      const branch = (await db.doc(`branches/${sendFromBranchId}`).get()).data();
      if (!branch || branch.active === false) throw new GroupReportError('Choose the branch mailbox the email is sent from.');
    }
    const settings: GroupWeekSettings = {enabled, recipients: [...new Set<string>(recipients)], sendFromBranchId};
    await db.doc(SETTINGS).set({...settings, updatedAt: now, updatedByName: (user as any).displayName || uid});
    return {settings};
  }
  throw new GroupReportError('Unknown report action.');
}

/** Monday cron: emails last week's report once per week, claimed in the database so a retry never sends twice. */
export async function runGroupWeekEmail(deps: {db: Firestore; env: Record<string, string | undefined>; account(branchId: string): Promise<Record<string, unknown> | undefined>;
  deliver(mail: Mail, config: SmtpConfig): Promise<{accepted: string[]; rejected: string[]}>; now?: () => string}) {
  const now = deps.now?.() || new Date().toISOString();
  const today = londonDate(now);
  const settings = (await deps.db.doc(SETTINGS).get()).data() as GroupWeekSettings | undefined;
  if (!settings?.enabled || !settings.recipients?.length) return {status: 'off'};
  if (mondayOf(today) !== today) return {status: 'not-monday'};
  const week = shiftDays(today, -7);
  const logRef = deps.db.doc(`group_report_log/${week}`);
  const claimed = await deps.db.runTransaction(async tx => {
    if ((await tx.get(logRef)).exists) return false;
    tx.create(logRef, {week, claimedAt: now, status: 'SENDING'});
    return true;
  });
  if (!claimed) return {status: 'already'};
  try {
    const branch = (await deps.db.doc(`branches/${settings.sendFromBranchId}`).get()).data() as Record<string, unknown> | undefined;
    if (!branch) throw new Error('The sending branch is missing.');
    const {config, from} = branchSmtpConfig(deps.env as any, await deps.account(settings.sendFromBranchId) as any, branch as any);
    const report = await buildGroupWeek(deps.db, week, now, null);
    const {subject, html} = renderGroupWeekEmail(report);
    const sent = await deps.deliver({from: {name: 'HTOS weekly report', address: from}, to: settings.recipients, cc: [], subject, html, attachments: [], disableFileAccess: true, disableUrlAccess: true} as Mail, config);
    await logRef.set({week, claimedAt: now, status: 'SENT', accepted: sent.accepted.length, rejected: sent.rejected.length});
    return {status: 'sent', week};
  } catch (e) {
    await logRef.set({week, claimedAt: now, status: 'FAILED', detail: e instanceof Error ? e.message.slice(0, 200) : 'Failed'});
    return {status: 'failed', week};
  }
}
