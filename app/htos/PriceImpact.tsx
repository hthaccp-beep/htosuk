import React, {useEffect, useState} from 'react';
import type {PriceImpact} from '../../shared/menu-costing';
import {api, day, money} from './ui';

const pct = (n: number | null) => n == null ? '—' : `${n.toFixed(1)}%`;

/** Option I (owner, 6 Dec 2026): before a supplier price change is approved, show which menu dishes it moves and their GP.
 *  Read-only. Shown only to people who can open Menu costing (Menu & Recipes access and view prices). */
export function PriceImpactPanel({productId, newCasePrice, newPackPrice}: {productId: string; newCasePrice?: number; newPackPrice?: number}) {
  const [impact, setImpact] = useState<PriceImpact | null>(null), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setImpact(null); setError('');
    api('/api/admin/workspace', {action: 'menu-costing-impact', productId, newCasePrice: newCasePrice ?? null, newPackPrice: newPackPrice ?? null}, {signal: controller.signal})
      .then(r => setImpact(r.impact)).catch(e => { if (!controller.signal.aborted) setError(e?.message || 'The effect on dishes could not be worked out.'); });
    return () => controller.abort();
  }, [productId, newCasePrice, newPackPrice]);
  if (error) return <section className="h-price-impact" aria-label="Effect on menu dishes"><h3>Effect on menu dishes</h3><p className="h-muted">{error}</p></section>;
  if (!impact) return <section className="h-price-impact" aria-label="Effect on menu dishes"><h3>Effect on menu dishes</h3><p className="h-muted" role="status">Checking menu dishes…</p></section>;
  const dishes = impact.dishes, below = dishes.filter(d => d.belowTarget).length;
  return <section className="h-price-impact" aria-label="Effect on menu dishes">
    <h3>Effect on menu dishes</h3>
    {!dishes.length ? <p className="h-muted">No costed menu dishes use this product{impact.incomplete ? ` (${impact.incomplete} not fully costed yet)` : ''}.</p> : <>
      <p>{dishes.length} {dishes.length === 1 ? 'dish uses' : 'dishes use'} this product.{below ? <> <strong className="h-impact-warn">{below} would be below your {impact.targetGp}% GP target.</strong></> : ` All stay at or above your ${impact.targetGp}% GP target.`}</p>
      <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Dish</th><th className="number">Food cost</th><th className="number">GP (table price)</th><th>Cheaper option</th></tr></thead>
        <tbody>{dishes.slice(0, 30).map(d => <tr key={d.code + d.name}>
          <td><strong>{d.code} {d.name}</strong><small>{d.kind === 'preparation' ? 'Preparation · ' : ''}{d.ingredients.join(', ')}</small></td>
          <td className="number">{money(d.before)} → <strong style={{display: 'inline'}}>{money(d.after)}</strong></td>
          <td className={`number ${d.belowTarget ? 'h-impact-warn' : ''}`}>{d.tablePrice == null ? 'No menu price' : `${pct(d.gpBefore)} → ${pct(d.gpAfter)}`}</td>
          <td>{d.cheaper.length ? d.cheaper.map(c => <small key={c.ingredient}>{c.productName} ({c.supplierName}) saves {money(c.saving)} a portion</small>) : '—'}</td>
        </tr>)}</tbody></table></div>
      {dishes.length > 30 && <p className="h-muted">Showing the 30 dishes that move most. All {dishes.length} are on Menu → Costing.</p>}
    </>}
    <p className="h-muted">Worked out from the costing sheet of {impact.calculatedAt ? day(impact.calculatedAt) : '—'}{impact.incomplete && dishes.length ? `. ${impact.incomplete} more ${impact.incomplete === 1 ? 'dish uses' : 'dishes use'} it but ${impact.incomplete === 1 ? 'is' : 'are'} not fully costed yet` : ''}. Nothing changes until you approve.</p>
  </section>;
}
