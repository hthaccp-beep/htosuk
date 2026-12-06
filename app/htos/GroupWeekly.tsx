import React, {useEffect, useState} from 'react';
import {ChevronLeft, ChevronRight, Mail} from 'lucide-react';
import {useSearchParams} from 'react-router-dom';
import {useAppStore} from '../../store';
import {pounds, shiftDays, type BranchWeek, type GroupWeek, type GroupWeekSettings} from '../../shared/group-report';
import {Button, Empty, Field, Panel, api, useAction} from './ui';

const LIGHT_LABEL = {green: 'Green', amber: 'Amber', red: 'Red'} as const;
const dayText = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
function Change({now, before}: {now: number; before: number}) {
  if (!before && !now) return null;
  if (!before) return <small>new this week</small>;
  const pct = (now - before) / before * 100;
  return <small className={Math.abs(pct) < 1 ? '' : pct > 0 ? 'h-week-up' : 'h-week-down'}>{pct > 0 ? '+' : ''}{pct.toFixed(0)}% on week before</small>;
}

/** Insights → Weekly report (option D, owner 6 Dec 2026): one row per branch, traffic lights, and the Monday email. */
export function GroupWeekly() {
  const store = useAppStore(), action = useAction(), save = useAction(), [params, setParams] = useSearchParams();
  const [data, setData] = useState<{report: GroupWeek; settings: GroupWeekSettings | null; owner: boolean} | null>(null);
  const week = params.get('week') || undefined;
  useEffect(() => {void action.run(async () => setData(await api('/api/admin/workspace', {action: 'group-week', week})), '');}, [week]);
  const go = (w: string) => setParams(old => {const p = new URLSearchParams(old); p.set('view', 'week'); p.set('week', w); return p;});
  const r = data?.report;
  return <div className="h-week">
    {action.feedback}
    {!r ? <p role="status">{action.busy ? 'Working out the week…' : ''}</p> : <>
      <div className="h-week-head">
        <Button variant="secondary" aria-label="Week before" onClick={() => go(shiftDays(r.weekStart, -7))}><ChevronLeft size={16}/></Button>
        <h2>{dayText(r.weekStart)} to {dayText(r.weekEnd)}</h2>
        <Button variant="secondary" aria-label="Week after" disabled={shiftDays(r.weekStart, 7) > new Date().toISOString().slice(0, 10)} onClick={() => go(shiftDays(r.weekStart, 7))}><ChevronRight size={16}/></Button>
      </div>
      <section className="h-metrics">
        <div className="h-metric"><div><span>Supplier spend</span></div><strong>{pounds(r.totals.spendPence)}</strong><Change now={r.totals.spendPence} before={r.totals.spendPrevPence}/></div>
        <div className="h-metric"><div><span>Waste</span></div><strong>{pounds(r.totals.wastePence)}</strong><Change now={r.totals.wastePence} before={r.totals.wastePrevPence}/></div>
        <div className="h-metric"><div><span>HACCP checks missed</span></div><strong>{r.totals.missed}</strong><small>across all branches</small></div>
        <div className="h-metric"><div><span>Price rises approved</span></div><strong>{r.priceRises.length}</strong><small>{r.priceFalls} prices went down</small></div>
      </section>
      <Panel title="Branches" subtitle="Worst first. Spend is from orders placed in HTOS, before VAT.">
        {r.branches.length ? <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Branch</th><th className="number">Spend</th><th className="number">Waste</th><th className="number">HACCP on time</th><th className="number">Missed</th><th className="number">Invoice problems</th><th>Sales and GP</th><th>Why</th></tr></thead>
          <tbody>{r.branches.map((b: BranchWeek) => <tr key={b.branchId}>
            <td><strong><span className={`h-light ${b.light}`} aria-label={LIGHT_LABEL[b.light]} title={LIGHT_LABEL[b.light]}/> {b.branchName}</strong><small>{b.orders} {b.orders === 1 ? 'order' : 'orders'}{b.unpricedOrders ? `, ${b.unpricedOrders} with unpriced items` : ''}</small></td>
            <td className="number">{pounds(b.spendPence)}<Change now={b.spendPence} before={b.spendPrevPence}/></td>
            <td className="number">{pounds(b.wastePence)}{b.wasteUnpriced ? <small>{b.wasteUnpriced} unpriced</small> : <Change now={b.wastePence} before={b.wastePrevPence}/>}</td>
            <td className="number">{b.haccp.percent == null ? '—' : `${b.haccp.percent}%`}<small>{b.haccp.onTime} of {b.haccp.scheduled} on time</small></td>
            <td className="number">{b.haccp.missed}</td>
            <td className="number">{b.invoiceProblems}</td>
            <td><small>After Square is linked</small></td>
            <td>{b.reasons.length ? <ul className="h-week-reasons">{b.reasons.map(x => <li key={x}>{x}</li>)}</ul> : <small>All good</small>}</td>
          </tr>)}</tbody></table></div> : <Empty title="No branches to show">Branches you can see will appear here.</Empty>}
      </Panel>
      {r.priceRises.length > 0 && <Panel title="Price rises approved" subtitle="Case prices, biggest rise first">
        <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Product</th><th className="number">Before</th><th className="number">After</th><th className="number">Rise</th></tr></thead>
          <tbody>{r.priceRises.slice(0, 20).map((p, i) => <tr key={i}><td><strong>{p.productName}</strong><small>{p.supplierName}</small></td><td className="number">£{p.before.toFixed(2)}</td><td className="number">£{p.after.toFixed(2)}</td><td className="number">{p.percent.toFixed(1)}%</td></tr>)}</tbody></table></div>
      </Panel>}
      <p className="h-muted h-week-note">Lights: red when HACCP checks on time are below 80%, 5 or more checks are missed, or 5 or more corrective actions are open. Amber for anything else that needs a look. Sales and GP will be added once the Square tills are linked.</p>
      {data?.owner && data.settings && <EmailSettings settings={data.settings} branches={store.branches.filter(b => b.active)} onSaved={s => setData({...data, settings: s})} save={save}/>}
    </>}
  </div>;
}

function EmailSettings({settings, branches, onSaved, save}: {settings: GroupWeekSettings; branches: {id: string; name: string}[]; onSaved: (s: GroupWeekSettings) => void; save: ReturnType<typeof useAction>}) {
  const [enabled, setEnabled] = useState(settings.enabled), [recipients, setRecipients] = useState(settings.recipients.join(', ')), [from, setFrom] = useState(settings.sendFromBranchId);
  return <Panel title="Monday email" subtitle="Last week's report, sent every Monday at about 7 AM">
    <div className="h-settings-body">
      <label className="h-check"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)}/> Send the weekly report by email</label>
      <Field label="Send to (up to 5 addresses, separated by commas)"><input value={recipients} onChange={e => setRecipients(e.target.value)} placeholder="name@example.com"/></Field>
      <Field label="Send from this branch's mailbox"><select value={from} onChange={e => setFrom(e.target.value)}><option value="">Choose a branch</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      {save.feedback}
      <Button busy={save.busy} onClick={() => save.run(async () => {const r = await api('/api/admin/workspace', {action: 'group-week-settings-save', settings: {enabled, recipients: recipients.split(/[,;\s]+/).filter(Boolean), sendFromBranchId: from}}); onSaved(r.settings);}, 'Weekly email settings saved.')}><Mail size={16}/> Save</Button>
    </div>
  </Panel>;
}
