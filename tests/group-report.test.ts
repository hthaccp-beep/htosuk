import test from 'node:test';
import assert from 'node:assert/strict';
import {createFakeDb} from '../scripts/menu-fake-db.ts';
import {branchLight, haccpPercent, mondayOf, renderGroupWeekEmail, validWeek} from '../shared/group-report.ts';
import {groupReportAction, runGroupWeekEmail} from '../server/group-report-service.ts';

// Synthetic branches, orders, waste and prices only.
const NOW = '2026-12-07T08:00:00.000Z'; // a Monday
function fixture() {
  const data = new Map<string, any>(Object.entries({
    'users/owner': {role: 'CREATOR', active: true, displayName: 'Test owner'},
    'users/one-branch': {role: 'STAFF', active: true, permissionMode: 'CUSTOM', customPermissions: ['view_reports', 'view_prices'], allBranches: false, branchIds: ['b1'], assignedBranchIds: ['b1']},
    'users/no-prices': {role: 'STAFF', active: true, permissionMode: 'CUSTOM', customPermissions: ['view_reports'], allBranches: true},
    'settings/role_permissions': {map: {}},
    'branches/b1': {name: 'Alpha', active: true, email: 'alpha@example.com'},
    'branches/b2': {name: 'Bravo', active: true},
    'orders/o1': {branchId: 'b1', status: 'PLACED', createdAt: '2026-12-02T10:00:00.000Z', items: [{productId: 'p', caseQty: 2, packQty: 0, casePriceSnapshot: 50}], manualItems: []},
    'orders/o2': {branchId: 'b1', status: 'DRAFT', createdAt: '2026-12-03T10:00:00.000Z', items: [{productId: 'p', caseQty: 9, packQty: 0, casePriceSnapshot: 50}], manualItems: []},
    'orders/o3': {branchId: 'b2', status: 'PLACED', createdAt: '2026-11-25T10:00:00.000Z', items: [{productId: 'p', caseQty: 1, packQty: 0, casePriceSnapshot: 50}], manualItems: []},
    'stock_branches/b2/waste/w1': {id: 'w1', branchId: 'b2', kind: 'ENTRY', at: '2026-12-04T12:00:00.000Z', item: 'PRODUCT', name: 'Salmon', valuePence: 4500},
    'stock_branches/b2/waste/w2': {id: 'w2', branchId: 'b2', kind: 'ENTRY', at: '2026-11-26T12:00:00.000Z', item: 'PRODUCT', name: 'Rice', valuePence: 1000},
    'price_history/h1': {productName: 'Test salmon', supplierName: 'Fish Co', previousCasePrice: 40, newCasePrice: 46, approvedAt: '2026-12-03T09:00:00.000Z'},
    'price_history/h2': {productName: 'Test rice', supplierName: 'Dry Co', previousCasePrice: 20, newCasePrice: 18, approvedAt: '2026-12-03T09:00:00.000Z'},
    'price_history/h3': {productName: 'Old', supplierName: 'Dry Co', previousCasePrice: 1, newCasePrice: 2, approvedAt: '2026-11-20T09:00:00.000Z'},
    '_invoice_cases/c1': {branchId: 'b1', status: 'HOLD'},
    '_invoice_cases/c2': {branchId: 'b1', status: 'APPROVED'},
  }));
  return {data, ...createFakeDb(data)};
}

test('weeks start on Monday and the lights follow plain thresholds', () => {
  assert.equal(mondayOf('2026-12-06'), '2026-11-30'); assert.equal(mondayOf('2026-12-07'), '2026-12-07');
  assert.equal(validWeek('2026-11-30'), true); assert.equal(validWeek('2026-12-01'), false);
  assert.equal(haccpPercent([{scheduled: 10, open: 2, onTime: 6}]), 75); assert.equal(haccpPercent([{scheduled: 3, open: 3, onTime: 0}]), null);
  const base = {invoiceProblems: 0, wastePence: 0, wastePrevPence: 0};
  assert.equal(branchLight({...base, haccp: {percent: 100, scheduled: 10, onTime: 10, late: 0, missed: 0, openActions: 0}}).light, 'green');
  assert.equal(branchLight({...base, haccp: {percent: 90, scheduled: 10, onTime: 9, late: 1, missed: 0, openActions: 0}}).light, 'amber');
  assert.equal(branchLight({...base, haccp: {percent: 70, scheduled: 10, onTime: 7, late: 0, missed: 3, openActions: 0}}).light, 'red');
  assert.equal(branchLight({...base, haccp: {percent: null, scheduled: 0, onTime: 0, late: 0, missed: 0, openActions: 0}}).light, 'amber', 'no records is never green');
  assert.match(branchLight({invoiceProblems: 0, wastePence: 5000, wastePrevPence: 1000, haccp: {percent: 100, scheduled: 1, onTime: 1, late: 0, missed: 0, openActions: 0}}).reasons[0], /Waste up/);
});

test('last week is reported per branch: spend from placed orders, waste, invoice problems and price rises', async () => {
  const {db} = fixture();
  const {report, settings, owner}: any = await groupReportAction(db, 'owner', {action: 'group-week'}, NOW);
  assert.equal(report.weekStart, '2026-11-30'); assert.equal(report.weekEnd, '2026-12-06'); assert.equal(owner, true);
  assert.deepEqual(settings, {enabled: false, recipients: [], sendFromBranchId: ''});
  const a = report.branches.find((b: any) => b.branchId === 'b1')!, b = report.branches.find((b: any) => b.branchId === 'b2')!;
  assert.equal(a.orders, 1, 'drafts are not spend'); assert.equal(a.spendPence, 10000);
  assert.equal(b.spendPence, 0); assert.ok(b.spendPrevPence > 0, 'the week before is kept for comparison');
  assert.equal(b.wastePence, 4500); assert.equal(b.wastePrevPence, 1000);
  assert.equal(a.invoiceProblems, 1);
  assert.deepEqual(report.priceRises.map((r: any) => r.productName), ['Test salmon']); assert.equal(report.priceFalls, 1);
  assert.ok(Math.abs(report.priceRises[0].percent - 15) < 1e-9);
  assert.equal(a.light, 'amber', 'a branch with no HACCP records is amber');
});

test('people see only their branches, and prices are required', async () => {
  const {db} = fixture();
  const mine: any = await groupReportAction(db, 'one-branch', {action: 'group-week', week: '2026-11-30'}, NOW);
  assert.deepEqual(mine.report.branches.map((b: any) => b.branchId), ['b1']); assert.equal(mine.settings, null);
  await assert.rejects(groupReportAction(db, 'no-prices', {action: 'group-week'}, NOW), /view prices/);
  await assert.rejects(groupReportAction(db, 'owner', {action: 'group-week', week: '2026-12-01'}, NOW), /Monday/);
  await assert.rejects(groupReportAction(db, 'owner', {action: 'group-week', week: '2026-12-14'}, NOW), /not started/);
  await assert.rejects(groupReportAction(db, 'one-branch', {action: 'group-week-settings-save', settings: {}}, NOW), /Only the workspace owner/);
});

test('the Monday email is sent once per week to the saved addresses only', async () => {
  const {db, data} = fixture();
  await assert.rejects(groupReportAction(db, 'owner', {action: 'group-week-settings-save', settings: {enabled: true, recipients: ['not an email'], sendFromBranchId: 'b1'}}, NOW), /Check the email/);
  await assert.rejects(groupReportAction(db, 'owner', {action: 'group-week-settings-save', settings: {enabled: true, recipients: ['owner@example.com'], sendFromBranchId: ''}}, NOW), /branch mailbox/);
  await groupReportAction(db, 'owner', {action: 'group-week-settings-save', settings: {enabled: true, recipients: ['Owner@Example.com'], sendFromBranchId: 'b1'}}, NOW);
  const sent: any[] = [];
  const deps = {db, env: {SMTP_HOST: 'smtp.test.example', SMTP_PORT: '587'}, account: async () => ({user: 'alpha@example.com', pass: 'synthetic'}),
    deliver: async (mail: any) => {sent.push(mail); return {accepted: mail.to, rejected: []};}};
  assert.equal((await runGroupWeekEmail({...deps, now: () => '2026-12-08T08:00:00.000Z'})).status, 'not-monday');
  const first = await runGroupWeekEmail({...deps, now: () => NOW});
  assert.equal(first.status, 'sent', JSON.stringify(data.get('group_report_log/2026-11-30')));
  assert.deepEqual(sent[0].to, ['owner@example.com']); assert.match(sent[0].subject, /30 Nov to 6 Dec/);
  assert.equal((await runGroupWeekEmail({...deps, now: () => NOW})).status, 'already'); assert.equal(sent.length, 1);
});

test('the email escapes names and links to the report', () => {
  const {html} = renderGroupWeekEmail({weekStart: '2026-11-30', weekEnd: '2026-12-06', generatedAt: NOW, priceRises: [], priceFalls: 0,
    totals: {spendPence: 0, spendPrevPence: 0, wastePence: 0, wastePrevPence: 0, invoiceProblems: 0, missed: 0},
    branches: [{branchId: 'x', branchName: '<b>Bad</b>', spendPence: 0, spendPrevPence: 0, orders: 0, unpricedOrders: 0, wastePence: 0, wastePrevPence: 0, wasteEntries: 0, wasteUnpriced: 0,
      invoiceProblems: 0, haccp: {percent: null, scheduled: 0, onTime: 0, late: 0, missed: 0, openActions: 0}, light: 'amber', reasons: []}]});
  assert.ok(!html.includes('<b>Bad</b>')); assert.match(html, /reports\?view=week&week=2026-11-30/);
});
