import React, {useEffect, useMemo, useState} from 'react';
import {RefreshCw, Link2, TrendingUp, TrendingDown, Search, Plus, FileText} from 'lucide-react';
import type {ProductChoice} from '../../shared/menu-recipes';
import {COST_UNITS, guessContents, margins, type CostUnit, type DishCost, type IngredientMatch, type MatchOption} from '../../shared/menu-costing';
import {Button, Field, Modal, Tag, day, useAction} from '../../app/htos/ui';
import {useMenuApi} from './menuApi';
import {useMenuSession, canMenu as can} from './session';
import {MenuProductPicker, ProductSpecifications} from './MenuProductPicker';
import './menu-recipes.css';

type Settings = {targetGp: number; deliverooCommission: number};
type Snapshot = {calculatedAt: string; calculatedByName: string; dishes: DishCost[]; changes: {code: string; name: string; before: number; after: number; ingredients: string[]}[]};
type IngredientRow = {key: string; name: string; uses: number; dishes: string[]; units: string[]; blankUnits: number; sheetCost: number | null; match: IngredientMatch | null};
const money = (n: number | null | undefined, places = 2) => n == null ? '—' : `£${n.toFixed(places)}`;
const pct = (n: number | null | undefined) => n == null ? '—' : `${n.toFixed(1)}%`;

/** Cost of HT in HTOS: dish costs from approved supplier prices, the ingredient list to match, and price changes. */
export function MenuCosting() {
  const api = useMenuApi(), action = useAction(), {account} = useMenuSession();
  const [tab, setTab] = useState<'dishes' | 'ingredients' | 'changes'>('dishes');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null), [settings, setSettings] = useState<Settings>({targetGp: 70, deliverooCommission: 0});
  const load = (refresh = false) => action.run(async () => {const r = await api({action: 'menu-costing-get', refresh}); setSnapshot(r.snapshot); setSettings(r.settings);}, refresh ? 'Costs recalculated from the latest approved prices.' : '');
  useEffect(() => {void load();}, []);
  const editable = can(account, 'edit_menu_recipes');
  return <div className="m-costing">
    <div className="m-toolbar"><div className="m-workspace-tabs" aria-label="Costing views">
      <button aria-pressed={tab === 'dishes'} onClick={() => setTab('dishes')}>Dish costs</button>
      <button aria-pressed={tab === 'ingredients'} onClick={() => setTab('ingredients')}>Ingredients to match</button>
      <button aria-pressed={tab === 'changes'} onClick={() => setTab('changes')}>Price changes{snapshot?.changes.length ? ` (${snapshot.changes.length})` : ''}</button>
    </div><div className="m-actions">{snapshot && <span className="m-help">Calculated {day(snapshot.calculatedAt)} {new Date(snapshot.calculatedAt).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'})}</span>}
      <Button variant="secondary" busy={action.busy} onClick={() => void load(true)}><RefreshCw size={16}/>Recalculate</Button></div></div>
    {action.feedback}
    {!snapshot ? <p role="status">Working out dish costs…</p> : tab === 'dishes' ? <DishCosts snapshot={snapshot} settings={settings} editable={editable} onSettings={setSettings}/>
      : tab === 'ingredients' ? <Ingredients editable={editable} onChanged={() => void load(true)}/> : <Changes snapshot={snapshot}/>}
  </div>;
}

function DishCosts({snapshot, settings, editable, onSettings}: {snapshot: Snapshot; settings: Settings; editable: boolean; onSettings: (s: Settings) => void}) {
  const api = useMenuApi(), action = useAction();
  const [search, setSearch] = useState(''), [filter, setFilter] = useState<'all' | 'below' | 'incomplete' | 'live'>('all'), [open, setOpen] = useState<DishCost | null>(null);
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const rows = useMemo(() => snapshot.dishes.filter(d => d.kind === 'dish').map(d => {
    const table = d.tablePrices[0]?.price ?? null, deliveroo = d.deliverooPrices[0]?.price ?? null;
    const t = table == null ? null : margins(d.cost, table), dr = deliveroo == null || d.cost == null ? null : margins(d.cost + d.packagingCost, deliveroo, settings.deliverooCommission);
    const lowest = [t?.gpPercent, dr?.gpPercent].filter((x): x is number => x != null);
    return {d, table, deliveroo, t, dr, below: lowest.some(g => g < settings.targetGp)};
  }), [snapshot, settings]);
  const shown = rows.filter(r => `${r.d.code} ${r.d.name} ${r.d.category}`.toLowerCase().includes(search.toLowerCase()))
    .filter(r => filter === 'all' || (filter === 'below' ? r.below : filter === 'incomplete' ? r.d.cost == null || r.d.sheetLines > 0 : r.d.liveLines > 0 && r.d.sheetLines === 0 && r.d.missingLines === 0));
  const costed = rows.filter(r => r.t), avg = costed.length ? costed.reduce((s, r) => s + r.t!.gpPercent, 0) / costed.length : null;
  return <>
    <div className="m-import-stats">
      <div><strong>{rows.length}</strong><span>menu dishes</span></div>
      <div><strong>{rows.filter(r => r.d.liveLines > 0 && r.d.sheetLines === 0 && r.d.missingLines === 0).length}</strong><span>fully costed from supplier prices</span></div>
      <div><strong>{rows.filter(r => r.d.sheetLines > 0).length}</strong><span>still using Cost of HT figures</span></div>
      <div><strong>{pct(avg)}</strong><span>average table GP</span></div>
      <div><strong>{rows.filter(r => r.below).length}</strong><span>below {settings.targetGp}% GP</span></div>
    </div>
    <div className="m-costing-tools">
      <label className="m-search"><Search size={16}/><input aria-label="Search dishes" placeholder="Search dishes" value={search} onChange={e => setSearch(e.target.value)}/></label>
      <select aria-label="Show" value={filter} onChange={e => setFilter(e.target.value as any)}><option value="all">All dishes</option><option value="below">Below target GP</option><option value="incomplete">Not fully matched</option><option value="live">Fully live-costed</option></select>
      {editable && <form className="m-costing-settings" onSubmit={e => {e.preventDefault(); void action.run(async () => onSettings((await api({action: 'menu-costing-settings', settings: draft})).settings), 'Targets saved.');}}>
        <Field label="Target GP %"><input type="number" min={0} max={95} step="0.5" value={draft.targetGp} onChange={e => setDraft({...draft, targetGp: Number(e.target.value)})}/></Field>
        <Field label="Deliveroo commission %"><input type="number" min={0} max={60} step="0.5" value={draft.deliverooCommission} onChange={e => setDraft({...draft, deliverooCommission: Number(e.target.value)})}/></Field>
        <Button variant="secondary" busy={action.busy} type="submit">Save targets</Button></form>}
    </div>
    {action.feedback}
    <p className="m-help">Menu prices include VAT. Cost % and GP % use the price without VAT (÷ 1.2). Deliveroo GP also takes off the commission and adds the takeaway packaging from Cost of HT. Lines not yet matched use the Cost of HT figure, shown in amber.</p>
    <div className="m-table-scroll" tabIndex={0} role="region" aria-label="Dish costs"><table className="m-import-table m-cost-table">
      <thead><tr><th scope="col">Code</th><th scope="col">Dish</th><th scope="col">Food cost</th><th scope="col">Table price</th><th scope="col">Cost %</th><th scope="col">GP %</th><th scope="col">Deliveroo</th><th scope="col">Deliveroo GP %</th><th scope="col">Costed from</th></tr></thead>
      <tbody>{shown.map(({d, table, deliveroo, t, dr}) => <tr key={d.id}>
        <td>{d.code}</td><td><button className="h-text-button" onClick={() => setOpen(d)}>{d.name}</button></td>
        <td className={d.sheetLines ? 'm-sheet' : ''}>{money(d.cost)}</td><td>{money(table)}</td><td>{pct(t?.costPercent)}</td>
        <td className={t && t.gpPercent < settings.targetGp ? 'm-below' : ''}>{pct(t?.gpPercent)}</td><td>{money(deliveroo)}</td>
        <td className={dr && dr.gpPercent < settings.targetGp ? 'm-below' : ''}>{pct(dr?.gpPercent)}</td>
        <td>{!d.lines.length ? <Tag>No recipe</Tag> : d.missingLines ? <Tag tone="warning">{d.missingLines} not costed</Tag> : d.sheetLines ? <Tag tone="warning">{d.liveLines} live · {d.sheetLines} sheet</Tag> : <Tag tone="success">All live</Tag>}</td></tr>)}</tbody>
    </table></div>
    {open && <Modal title={`${open.code} ${open.name}`} wide onClose={() => setOpen(null)}>
      <table className="m-import-table"><thead><tr><th scope="col">Ingredient</th><th scope="col">Quantity</th><th scope="col">Product</th><th scope="col">Cost</th><th scope="col">Cost of HT</th><th scope="col">Note</th></tr></thead>
        <tbody>{open.lines.map((l, i) => <tr key={i}><td>{l.name}</td><td>{l.quantity ?? '—'} {l.unit}</td><td>{l.productName || '—'}</td><td className={l.source === 'sheet' ? 'm-sheet' : ''}>{money(l.cost, 3)}</td><td>{money(l.sheetCost, 3)}</td><td>{l.problem}{l.cheaper && <small className="m-block m-cheaper">Cheaper alternative: {l.cheaper.productName} from {l.cheaper.supplierName} would cost {money(l.cheaper.cost, 3)}.</small>}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Food cost</th><td/><td/><td><strong>{money(open.cost)}</strong></td><td>{money(open.sheetTotal)}</td><td>Takeaway packaging {money(open.packagingCost)}</td></tr></tfoot></table>
    </Modal>}
  </>;
}

function Ingredients({editable, onChanged}: {editable: boolean; onChanged: () => void}) {
  const api = useMenuApi(), action = useAction();
  const [rows, setRows] = useState<IngredientRow[] | null>(null), [search, setSearch] = useState(''), [only, setOnly] = useState(true);
  const [specs, setSpecs] = useState<ProductChoice | null>(null);
  const choice = (o: MatchOption): ProductChoice => ({productId: o.productId, supplierId: o.supplierId, productName: o.productName, supplierName: o.supplierName, itemCode: o.itemCode, packSize: o.packSize, note: ''});
  const [picking, setPicking] = useState<{row: IngredientRow; alternative: boolean} | null>(null), [form, setForm] = useState<{row: IngredientRow; product: ProductChoice; alternative: boolean} | null>(null);
  const load = () => action.run(async () => setRows((await api({action: 'menu-ingredients-list'})).ingredients), '');
  useEffect(() => {void load();}, []);
  if (!rows) return <p role="status">Loading ingredients…</p>;
  const shown = rows.filter(r => (!only || !r.match) && r.name.toLowerCase().includes(search.toLowerCase()));
  return <>
    <p className="m-help">Match each ingredient once to its main supplier product, and add alternatives from other suppliers if you buy it elsewhere too. The match is used in every recipe with that ingredient name. Specs opens the product’s specification sheets: upload one and use Read with AI to draft its allergens. {rows.filter(r => r.match).length} of {rows.length} matched.</p>
    <div className="m-costing-tools"><label className="m-search"><Search size={16}/><input aria-label="Search ingredients" placeholder="Search ingredients" value={search} onChange={e => setSearch(e.target.value)}/></label>
      <label className="h-check"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)}/>Only show unmatched</label></div>
    {action.feedback}
    <div className="m-table-scroll" tabIndex={0} role="region" aria-label="Ingredients"><table className="m-import-table">
      <thead><tr><th scope="col">Ingredient</th><th scope="col">Used in</th><th scope="col">Cost of HT</th><th scope="col">Supplier product</th><th scope="col">Costed as</th><th scope="col"><span className="m-visually-hidden">Actions</span></th></tr></thead>
      <tbody>{shown.map(r => <tr key={r.key}><td><strong>{r.name}</strong></td><td>{r.uses} {r.uses === 1 ? 'recipe' : 'recipes'}<small className="m-block">{r.dishes.join(', ')}{r.uses > r.dishes.length ? '…' : ''}</small></td>
        <td>{r.sheetCost == null ? '—' : `${money(r.sheetCost, 4)} per ${r.units[0] || r.match?.recipeUnit || 'unit'}`}</td>
        <td>{r.match ? <>{r.match.productName} <button type="button" className="h-text-button m-spec-link" onClick={() => setSpecs(choice(r.match!))} aria-label={`Specifications and allergens for ${r.match.productName}`}><FileText size={13}/>Specs</button><small className="m-block">Main · {r.match.supplierName} · {r.match.itemCode || 'no code'}</small>
          {(r.match.alternatives || []).map(a => <small key={a.productId} className="m-block m-alt">Alternative · {a.productName} · {a.supplierName}<button type="button" className="h-text-button" onClick={() => setSpecs(choice(a))} aria-label={`Specifications and allergens for ${a.productName}`}>Specs</button>{editable && <button type="button" className="h-text-button" aria-label={`Remove alternative ${a.productName}`} onClick={() => void action.run(async () => {await api({action: 'menu-ingredient-alternative-remove', name: r.name, productId: a.productId}); await load(); onChanged();}, 'Alternative removed.')}>Remove</button>}</small>)}</> : <span className="m-blank">Awaiting match</span>}</td>
        <td>{r.match ? `${r.match.basis === 'case' ? 'Case' : 'Pack'} = ${r.match.contains} ${r.match.containsUnit}${r.match.yieldPercent < 100 ? `, ${r.match.yieldPercent}% usable` : ''}${r.match.recipeUnit ? `; recipes in ${r.match.recipeUnit}` : ''}` : '—'}</td>
        <td>{editable && <div className="m-row-actions"><Button variant="quiet" onClick={() => setPicking({row: r, alternative: false})}><Link2 size={15}/>{r.match ? 'Change' : 'Match'}</Button>
          {r.match && <Button variant="quiet" onClick={() => setPicking({row: r, alternative: true})}><Plus size={15}/>Alternative</Button>}</div>}</td></tr>)}</tbody>
    </table></div>
    {picking && <MenuProductPicker ingredientName={picking.row.name} initialSupplier={picking.alternative ? '' : picking.row.match?.supplierId}
      excluded={picking.alternative && picking.row.match ? [picking.row.match.productId, ...(picking.row.match.alternatives || []).map(a => a.productId)] : []}
      onClose={() => setPicking(null)} onChoose={product => {setForm({...picking, product}); setPicking(null);}}/>}
    {specs && <ProductSpecifications product={specs} onClose={() => setSpecs(null)}/>}
    {form && <MatchForm row={form.row} product={form.product} alternative={form.alternative} onClose={() => setForm(null)} onSaved={() => {setForm(null); void load(); onChanged();}}/>}
  </>;
}

function MatchForm({row, product, alternative, onClose, onSaved}: {row: IngredientRow; product: ProductChoice; alternative: boolean; onClose: () => void; onSaved: () => void}) {
  const api = useMenuApi(), action = useAction();
  const guess = guessContents(product.packSize || '');
  // Start from what was saved for this exact product, otherwise from the pack size.
  const saved = alternative ? row.match?.alternatives?.find(a => a.productId === product.productId) : row.match?.productId === product.productId ? row.match : undefined;
  const [basis, setBasis] = useState<'pack' | 'case'>(saved?.basis || 'pack');
  const [contains, setContains] = useState(String(saved?.contains ?? guess?.contains ?? ''));
  const [unit, setUnit] = useState<CostUnit>(saved?.containsUnit || guess?.unit || row.match?.containsUnit || (row.units[0] as CostUnit) || 'g');
  const [yieldPercent, setYield] = useState(String(row.match?.yieldPercent ?? 100));
  const unitless = !alternative && (row.units.length === 0 || row.blankUnits > 0);
  const [recipeUnit, setRecipeUnit] = useState<CostUnit>(row.match?.recipeUnit || (unit === 'kg' ? 'g' : unit === 'l' ? 'ml' : unit));
  return <Modal title={alternative ? `Alternative for ${row.name}` : `Match ${row.name}`} onClose={onClose}>
    <p><strong>{product.productName}</strong> · {product.supplierName} · {product.itemCode || 'no code'} · {product.packSize || 'pack size not recorded'}</p>
    {alternative && <p className="m-help">Costing keeps using the main product ({row.match?.productName}). This alternative is used only if the main product has no approved price or is inactive, and HTOS points out when it is cheaper.</p>}
    <p className="m-help">Tell HTOS how much the priced unit holds, so it can work out a cost per {row.units[0] || 'unit'}. Recipes use: {row.units.join(', ') || 'no unit yet'}.</p>
    {action.feedback}
    <form className="m-fields" onSubmit={e => {e.preventDefault(); void action.run(async () => {
      await api({action: alternative ? 'menu-ingredient-alternative-save' : 'menu-ingredient-match-save', name: row.name,
        match: {productId: product.productId, basis, contains: Number(contains), containsUnit: unit, recipeUnit: unitless ? recipeUnit : (row.match?.recipeUnit || null), yieldPercent: Number(yieldPercent)}});
      onSaved();}, 'Match saved.');}}>
      <div className="m-three"><Field label="Price used"><select value={basis} onChange={e => setBasis(e.target.value as any)}><option value="pack">Pack / unit price</option><option value="case">Case / box price</option></select></Field>
        <Field label={`One ${basis} holds`}><input type="number" min="0.001" step="any" required value={contains} onChange={e => setContains(e.target.value)}/></Field>
        <Field label="Unit"><select value={unit} onChange={e => setUnit(e.target.value as CostUnit)}>{COST_UNITS.map(u => <option key={u} value={u}>{u}</option>)}</select></Field></div>
      {unitless && <Field label="Recipe amounts are in" hint="Cost of HT gives most amounts as a number only. For example, if a recipe says 300 for this ingredient, is that 300 g, 300 ml or 300 pieces?"><select value={recipeUnit} onChange={e => setRecipeUnit(e.target.value as CostUnit)}>{COST_UNITS.map(u => <option key={u} value={u}>{u}</option>)}</select></Field>}
      {!alternative && <Field label="Usable after prep (%)" hint="For example 70% if 30% is lost to bones, skin or trimming. Leave 100 if all of it is used."><input type="number" min={1} max={100} step="1" value={yieldPercent} onChange={e => setYield(e.target.value)}/></Field>}
      {guess && <p className="m-help">Suggested from the pack size “{product.packSize}”. Check it before saving.</p>}
      <div className="m-actions"><Button variant="secondary" type="button" onClick={onClose}>Cancel</Button><Button busy={action.busy} type="submit">{alternative ? 'Save alternative' : 'Save match'}</Button></div>
    </form>
  </Modal>;
}

function Changes({snapshot}: {snapshot: Snapshot}) {
  if (!snapshot.changes.length) return <p className="m-help">No dish costs have moved by 5% or 10p or more since the last calculation. Costs are recalculated when you press Recalculate, and at least once a day when this page is opened.</p>;
  return <>
    <p className="m-help">Dishes whose food cost moved by 5% or 10p or more at the last recalculation that found changes.</p>
    <table className="m-import-table"><thead><tr><th scope="col">Dish</th><th scope="col">Before</th><th scope="col">Now</th><th scope="col">Change</th><th scope="col">Because of</th></tr></thead>
      <tbody>{snapshot.changes.map(c => {const up = c.after > c.before; return <tr key={c.code}><td>{c.code} {c.name}</td><td>{money(c.before)}</td><td>{money(c.after)}</td>
        <td className={up ? 'm-below' : ''}>{up ? <TrendingUp size={14}/> : <TrendingDown size={14}/>} {money(Math.abs(c.after - c.before))} ({((c.after - c.before) / c.before * 100).toFixed(1)}%)</td><td>{c.ingredients.join(', ') || '—'}</td></tr>;})}</tbody></table>
  </>;
}
