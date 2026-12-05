import React, {useEffect, useMemo, useState} from 'react';
import {Download, AlertTriangle} from 'lucide-react';
import type {MenuInfo} from '../../shared/menu-recipes';
import {Button, Modal, Tag, useAction} from '../../app/htos/ui';
import {useMenuApi} from './menuApi';

type PreviewItem = {code: string; name: string; kind: 'dish' | 'preparation'; category: string; ingredients: number; price: number | null; deliverooPrice: number | null; photo: boolean; checks: string[]; exists: boolean};
type Preview = {source: string; items: PreviewItem[]; notImported: string[]};
const money = (n: number | null) => n == null ? '—' : `£${n.toFixed(2)}`;
const BATCH = 10;

/** Owner/GM tool: preview the HT menu import, then create the new items as drafts in small batches. */
export function MenuImport({onClose, onImported}: {onClose: () => void; onImported: () => void}) {
  const api = useMenuApi(), action = useAction();
  const [preview, setPreview] = useState<Preview | null>(null), [filter, setFilter] = useState<'all' | 'checks' | 'new'>('all');
  const [progress, setProgress] = useState<{done: number; total: number; created: number; skipped: number; photos: number} | null>(null);
  const load = () => action.run(async () => setPreview(await api({action: 'menu-import-preview'})), '');
  useEffect(() => {void load();}, []);
  const fresh = useMemo(() => preview?.items.filter(i => !i.exists) || [], [preview]);
  const shown = (preview?.items || []).filter(i => filter === 'all' || (filter === 'new' ? !i.exists : i.checks.length > 0));
  const run = () => action.run(async () => {
    const codes = fresh.map(i => i.code);
    const tally = {done: 0, total: codes.length, created: 0, skipped: 0, photos: 0};
    setProgress({...tally});
    for (let i = 0; i < codes.length; i += BATCH) {
      const {results} = await api({action: 'menu-import-run', codes: codes.slice(i, i + BATCH)});
      for (const r of results) {tally.done++; if (r.status === 'created') tally.created++; else tally.skipped++; if (r.photo) tally.photos++;}
      setProgress({...tally});
    }
    onImported();
    await api({action: 'menu-import-preview'}).then(setPreview);
  }, 'Import finished. Every item is a draft: link supplier products, check the flagged points, then approve.');
  const dishes = preview?.items.filter(i => i.kind === 'dish').length || 0;
  return <Modal title="Import the HT menu" wide onClose={() => {if (!action.busy) onClose();}}>
    {action.feedback}
    {!preview ? <p role="status">Reading the import list…</p> : <div className="m-import">
      <p>{preview.source}. Each item is created as an <strong>unapproved draft</strong>. Ingredients are not linked to supplier products yet, and printed allergens are shown for review only. Items whose code already exists are left unchanged.</p>
      <div className="m-import-stats">
        <div><strong>{dishes}</strong><span>menu dishes</span></div>
        <div><strong>{preview.items.length - dishes}</strong><span>sauces and preparations</span></div>
        <div><strong>{preview.items.reduce((n, i) => n + i.ingredients, 0)}</strong><span>ingredient lines to match</span></div>
        <div><strong>{preview.items.filter(i => i.checks.length).length}</strong><span>items with points to check</span></div>
        <div><strong>{fresh.length}</strong><span>not yet in HTOS</span></div>
      </div>
      {progress && <div className="h-notice" role="status">Imported {progress.done} of {progress.total}: {progress.created} created, {progress.skipped} already there, {progress.photos} with photos.</div>}
      <div className="m-actions"><div className="m-workspace-tabs" aria-label="Filter">{(['all', 'new', 'checks'] as const).map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'new' ? 'Not yet imported' : 'Needs checking'}</button>)}</div>
        <Button busy={action.busy} disabled={!fresh.length} onClick={() => void run()}><Download size={16}/>{fresh.length ? `Import ${fresh.length} new items as drafts` : 'Everything is imported'}</Button></div>
      <div className="m-table-scroll" tabIndex={0} role="region" aria-label="Import list"><table className="m-import-table">
        <thead><tr><th scope="col">Code</th><th scope="col">Name</th><th scope="col">Category</th><th scope="col">Ingredients</th><th scope="col">Menu price</th><th scope="col">Deliveroo</th><th scope="col">To check</th></tr></thead>
        <tbody>{shown.map(i => <tr key={i.code}><td>{i.code}</td><td><strong>{i.name}</strong>{i.exists && <> <Tag>In HTOS</Tag></>}{i.kind === 'preparation' && <> <Tag>Preparation</Tag></>}</td><td>{i.category}</td><td>{i.ingredients || '—'}</td><td>{money(i.price)}</td><td>{money(i.deliverooPrice)}</td>
          <td>{i.checks.length ? <ul className="m-import-checks">{i.checks.map(c => <li key={c}>{c}</li>)}</ul> : '—'}</td></tr>)}</tbody>
      </table></div>
      {preview.notImported.length > 0 && <details className="m-disclosure"><summary>Not imported from Cost of HT<span>{preview.notImported.length} recipe blocks clash with codes already in use</span></summary><ul>{preview.notImported.map(n => <li key={n}>{n}</li>)}</ul></details>}
    </div>}
  </Modal>;
}

/** Read-only comparison of what the table menu and Deliveroo say. Allergen approval still comes from supplier specifications. */
export function MenuInfoPanel({info}: {info: MenuInfo}) {
  const menu = new Set(info.menuAllergens), all = [...new Set([...info.menuAllergens, ...info.deliveroo.flatMap(d => d.allergens)])];
  return <details className="m-disclosure m-menu-info" open={info.checks.length > 0}><summary>Menu &amp; Deliveroo details<span>{[info.prices.map(p => `${p.label ? p.label + ' ' : ''}£${p.price.toFixed(2)}`).join(' · '), info.checks.length ? `${info.checks.length} to check` : ''].filter(Boolean).join(' · ') || 'As imported'}</span></summary>
    <div className="m-menu-info-body">
      {info.checks.length > 0 && <div className="h-notice warning"><strong><AlertTriangle size={15}/> To check</strong><ul>{info.checks.map(c => <li key={c}>{c}</li>)}</ul></div>}
      <dl className="m-menu-facts">
        <div><dt>Table menu price</dt><dd>{info.prices.length ? info.prices.map(p => `${p.label ? p.label + ': ' : ''}£${p.price.toFixed(2)}`).join(', ') : 'Not on the table menu'}</dd></div>
        <div><dt>Deliveroo price</dt><dd>{info.deliveroo.length ? info.deliveroo.map(d => `${d.code}: £${d.price.toFixed(2)}`).join(', ') : 'Not on Deliveroo'}</dd></div>
        <div><dt>Labels</dt><dd>{info.dietary.length ? info.dietary.join(', ') : 'None printed'}</dd></div>
      </dl>
      {all.length > 0 && <table className="m-import-table"><caption>Allergens as printed (not approved)</caption><thead><tr><th scope="col">Allergen</th><th scope="col">Table menu</th>{info.deliveroo.map(d => <th scope="col" key={d.code}>Deliveroo {d.code}</th>)}</tr></thead>
        <tbody>{all.map(a => {const inMenu = menu.has(a), dr = info.deliveroo.map(d => d.allergens.includes(a)), differs = info.menuAllergens.length > 0 && dr.some(x => x !== inMenu);
          return <tr key={a} className={differs ? 'm-differs' : ''}><td>{a}</td><td>{info.menuAllergens.length ? (inMenu ? 'Contains' : '—') : 'Not printed'}</td>{dr.map((x, i) => <td key={i}>{x ? 'Contains' : '—'}</td>)}</tr>;})}</tbody></table>}
      {info.deliveroo.filter(d => d.description).map(d => <p key={d.code} className="m-help"><strong>Deliveroo wording ({d.code}):</strong> {d.description}</p>)}
      <p className="m-help">These are copies of what is printed. The approved allergen list still comes from each ingredient’s reviewed supplier specification.</p>
    </div></details>;
}
