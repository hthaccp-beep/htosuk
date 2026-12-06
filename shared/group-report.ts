// Weekly group report (option D, owner 6 Dec 2026). Pure helpers so the rules can be tested offline.
// Sales and GP stay empty until the Square till link is switched on (owner: link Square last).

export type Light = 'green' | 'amber' | 'red';
export interface HaccpWeek {percent: number | null; scheduled: number; onTime: number; late: number; missed: number; openActions: number}
export interface BranchWeek {
  branchId: string; branchName: string;
  spendPence: number; spendPrevPence: number; orders: number; unpricedOrders: number;
  wastePence: number; wastePrevPence: number; wasteEntries: number; wasteUnpriced: number;
  invoiceProblems: number;
  haccp: HaccpWeek;
  light: Light; reasons: string[];
}
export interface PriceRise {productName: string; supplierName: string; before: number; after: number; percent: number; approvedAt: string}
export interface GroupWeek {weekStart: string; weekEnd: string; generatedAt: string; branches: BranchWeek[]; priceRises: PriceRise[]; priceFalls: number;
  totals: {spendPence: number; spendPrevPence: number; wastePence: number; wastePrevPence: number; invoiceProblems: number; missed: number}}
export interface GroupWeekSettings {enabled: boolean; recipients: string[]; sendFromBranchId: string}

/** Monday (London date) of the week that holds the given date. */
export function mondayOf(date: string): string {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
export function shiftDays(date: string, days: number): string {
  const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}
export const validWeek = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && mondayOf(v) === v;

/** Traffic light: the worst of the reasons. Plain thresholds the owner can ask to change. */
export function branchLight(b: Pick<BranchWeek, 'haccp' | 'invoiceProblems' | 'wastePence' | 'wastePrevPence'>): {light: Light; reasons: string[]} {
  const red: string[] = [], amber: string[] = [];
  const h = b.haccp;
  if (h.percent == null) amber.push('No HACCP checks were due or recorded');
  else if (h.percent < 80) red.push(`HACCP checks on time ${h.percent}% (below 80%)`);
  else if (h.percent < 95) amber.push(`HACCP checks on time ${h.percent}% (below 95%)`);
  if (h.missed >= 5) red.push(`${h.missed} HACCP checks missed`);
  else if (h.missed > 0) amber.push(`${h.missed} HACCP ${h.missed === 1 ? 'check' : 'checks'} missed`);
  if (h.openActions >= 5) red.push(`${h.openActions} corrective actions still open`);
  else if (h.openActions > 0) amber.push(`${h.openActions} corrective ${h.openActions === 1 ? 'action' : 'actions'} still open`);
  if (b.invoiceProblems >= 3) amber.push(`${b.invoiceProblems} invoice problems open`);
  if (b.wastePence > 2000 && b.wastePence > b.wastePrevPence * 1.25) amber.push('Waste up by more than a quarter on the week before');
  return {light: red.length ? 'red' : amber.length ? 'amber' : 'green', reasons: [...red, ...amber]};
}

/** On-time share of the checks that were due (open ones don't count). Null when nothing was due. */
export function haccpPercent(days: {scheduled: number; open: number; onTime: number}[]): number | null {
  const due = days.reduce((n, d) => n + d.scheduled - d.open, 0);
  return due ? Math.round(100 * days.reduce((n, d) => n + d.onTime, 0) / due) : null;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]!));
export const pounds = (pence: number) => `£${(pence / 100).toLocaleString('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
const dayText = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'UTC'});
const LIGHT_COLOUR: Record<Light, string> = {green: '#2f7a46', amber: '#b07a12', red: '#a3361f'};

export function renderGroupWeekEmail(w: GroupWeek, appUrl = 'https://htosuk.vercel.app') {
  const reds = w.branches.filter(b => b.light === 'red').length, ambers = w.branches.filter(b => b.light === 'amber').length;
  const subject = `HTOS weekly report, ${dayText(w.weekStart)} to ${dayText(w.weekEnd)}${reds ? ` (${reds} red)` : ''}`;
  const rows = w.branches.map(b => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e9df"><span style="display:inline-block;width:10px;height:10px;border-radius:5px;background:${LIGHT_COLOUR[b.light]};margin-right:6px"></span>${esc(b.branchName)}</td>
<td style="padding:6px 8px;border-bottom:1px solid #e5e9df;text-align:right">${pounds(b.spendPence)}</td>
<td style="padding:6px 8px;border-bottom:1px solid #e5e9df;text-align:right">${pounds(b.wastePence)}</td>
<td style="padding:6px 8px;border-bottom:1px solid #e5e9df;text-align:right">${b.haccp.percent == null ? '—' : b.haccp.percent + '%'}</td>
<td style="padding:6px 8px;border-bottom:1px solid #e5e9df;text-align:right">${b.invoiceProblems}</td>
<td style="padding:6px 8px;border-bottom:1px solid #e5e9df;font-size:12px;color:#5b6555">${esc(b.reasons.slice(0, 2).join('; ') || 'All good')}</td></tr>`).join('');
  const rises = w.priceRises.slice(0, 5).map(r => `<li>${esc(r.productName)} (${esc(r.supplierName)}): ${pounds(Math.round(r.before * 100))} to ${pounds(Math.round(r.after * 100))}, up ${r.percent.toFixed(1)}%</li>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1d2419;max-width:720px">
<h2 style="font-size:18px;margin:0 0 6px">Weekly group report</h2>
<p style="margin:0 0 14px;color:#5b6555">${dayText(w.weekStart)} to ${dayText(w.weekEnd)}. ${w.branches.length} branches: ${reds} red, ${ambers} amber, ${w.branches.length - reds - ambers} green.</p>
<p style="margin:0 0 14px">Supplier spend ${pounds(w.totals.spendPence)} (week before ${pounds(w.totals.spendPrevPence)}). Waste ${pounds(w.totals.wastePence)} (week before ${pounds(w.totals.wastePrevPence)}). ${w.totals.missed} HACCP checks missed. ${w.totals.invoiceProblems} invoice problems open.</p>
<table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="background:#f3f6ed;text-align:left"><th style="padding:6px 8px">Branch</th><th style="padding:6px 8px;text-align:right">Spend</th><th style="padding:6px 8px;text-align:right">Waste</th><th style="padding:6px 8px;text-align:right">HACCP on time</th><th style="padding:6px 8px;text-align:right">Invoice problems</th><th style="padding:6px 8px">Why</th></tr></thead><tbody>${rows}</tbody></table>
${w.priceRises.length ? `<h3 style="font-size:15px;margin:18px 0 4px">Price rises approved (${w.priceRises.length})</h3><ul>${rises}</ul>${w.priceRises.length > 5 ? `<p>And ${w.priceRises.length - 5} more.</p>` : ''}` : ''}
<p style="color:#5b6555;font-size:12px">Spend is from orders placed in HTOS, before VAT. Sales and GP will appear once the Square tills are linked.</p>
<p><a href="${esc(appUrl)}/reports?view=week&week=${w.weekStart}">Open the weekly report in HTOS</a></p></div>`;
  return {subject, html};
}
