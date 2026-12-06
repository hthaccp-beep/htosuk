import React, {useEffect, useRef, useState} from 'react';
import {Download, Expand, FileText, Sparkles, Upload, Archive} from 'lucide-react';
import {useMenuSession, canMenu as can} from './session';
import {useMenuApi, fileBase64, downloadSpecification} from './menuApi';
import {SpecAllergenReview, type SpecDraftSeed} from './AllergenPanels';
import type {ProductChoice, Specification} from '../../shared/menu-recipes';
import {SPEC_EXTENSIONS, SPEC_MAX_BYTES} from '../../shared/menu-recipes';
import {MENU_ALLERGENS} from '../../shared/menu-allergens';
import {Button, Field, Modal, Empty, Tag, day, useAction} from '../../app/htos/ui';
import './menu-recipes.css';
import './spec-panel.css';

type StoredFile = {fileName: string; mime: string; base64: string};
const previewable = (mime: string) => mime === 'application/pdf' || mime.startsWith('image/');
const aiReadable = (mime: string) => ['application/pdf', 'image/jpeg', 'image/png'].includes(mime);
/** Newest upload first: the first file is the current spec, the rest are kept as history. */
export const sortSpecs = (files: Specification[]) => [...files].sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)) || a.id.localeCompare(b.id));
function blobUrl(file: StoredFile) {
  const bytes = Uint8Array.from(atob(file.base64), c => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], {type: file.mime}));
}

/** Side panel for one product's spec sheets: preview, download, upload a new version, read with AI and review allergens. */
export function SpecSidePanel({product, onClose, onChanged}: {product: ProductChoice; onClose: () => void; onChanged?: () => void}) {
  const api = useMenuApi(), list = useAction(), view = useAction(), upload = useAction(), ai = useAction();
  const {account} = useMenuSession();
  const [files, setFiles] = useState<Specification[]>([]), [cursor, setCursor] = useState<string | null>(null), [loading, setLoading] = useState(true);
  const [archived, setArchived] = useState(false), [productActive, setProductActive] = useState(true);
  const [selectedId, setSelectedId] = useState(''), [preview, setPreview] = useState<{id: string; url: string; file: StoredFile} | null>(null);
  const [chosen, setChosen] = useState<File | null>(null), [date, setDate] = useState(''), [note, setNote] = useState('');
  const [facts, setFacts] = useState<{specId: string; fileName: string; draft: any} | null>(null), [seed, setSeed] = useState<SpecDraftSeed | null>(null);
  const request = useRef({id: crypto.randomUUID(), payload: ''}), input = useRef<HTMLInputElement>(null), generation = useRef(0), previewUrl = useRef('');

  const load = async (more = false) => {
    const current = ++generation.current; setLoading(true);
    await list.run(async () => {
      try {
        const result = await api({action: 'menu-spec-list', productId: product.productId, cursor: more ? cursor : null});
        if (current !== generation.current) return;
        const merged = sortSpecs(more ? [...new Map([...files, ...result.specifications].map((x: Specification) => [x.id, x])).values()] : result.specifications);
        setFiles(merged); setCursor(result.cursor); setArchived(result.archived === true); setProductActive(result.productActive !== false);
        setSelectedId(id => id && merged.some(f => f.id === id) ? id : merged[0]?.id || '');
      } finally { if (current === generation.current) setLoading(false); }
    }, '');
  };
  useEffect(() => { void load(); return () => { generation.current++; }; }, [product.productId]);
  useEffect(() => () => { if (previewUrl.current) URL.revokeObjectURL(previewUrl.current); }, []);

  const selected = files.find(f => f.id === selectedId) || null;
  const fetchFile = async (id: string): Promise<StoredFile> => preview?.id === id ? preview.file : api({action: 'menu-spec-download', productId: product.productId, id});
  // Load the preview for the chosen file (PDF and photos only; Word and Excel are downloaded instead).
  useEffect(() => {
    if (!selected || !previewable(selected.mime) || preview?.id === selected.id) return;
    let live = true;
    void view.run(async () => {
      const file = await api({action: 'menu-spec-download', productId: product.productId, id: selected.id}) as StoredFile;
      if (!live) return;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = blobUrl(file); setPreview({id: selected.id, url: previewUrl.current, file});
    }, '');
    return () => { live = false; };
  }, [selected?.id]);

  const openFull = () => { if (preview && preview.id === selectedId) window.open(preview.url, '_blank', 'noopener'); };
  const download = () => view.run(async () => { if (selected) downloadSpecification(await fetchFile(selected.id)); }, '');
  const readWithAI = () => ai.run(async () => {
    if (!selected) return;
    const {draft} = await api({action: 'menu-review-draft', productId: product.productId, id: selected.id});
    setFacts({specId: selected.id, fileName: selected.fileName, draft});
  }, 'AI summary ready. It is a draft: check it against the document.');
  const save = () => upload.run(async () => {
    if (!chosen) throw new Error('Choose a spec sheet file first.');
    if (!SPEC_EXTENSIONS.includes(chosen.name.split('.').pop()?.toLowerCase() as any) || chosen.size > SPEC_MAX_BYTES || !chosen.size) throw new Error('Choose PDF, Excel, Word, CSV, TXT, JPG or PNG, up to 2 MB.');
    const body = {action: 'menu-spec-upload', productId: product.productId, fileName: chosen.name, base64: await fileBase64(chosen), specificationDate: date, note};
    const payload = JSON.stringify(body);
    if (request.current.payload !== payload) request.current = {id: crypto.randomUUID(), payload};
    const {id} = await api({...body, requestId: request.current.id});
    setChosen(null); setDate(''); setNote(''); if (input.current) input.current.value = '';
    setSelectedId(id); onChanged?.(); await load();
  }, 'Spec sheet saved as the current version. Earlier versions are kept.');

  const canUpload = can(account, 'manage_product_specs') && !archived && productActive;
  const canRead = can(account, 'approve_menu_allergens');
  const listed = (a: string) => facts ? MENU_ALLERGENS.filter(x => facts.draft.allergens?.[x]?.[a] === 'yes') : [];
  return <Modal title="Spec sheet" onClose={() => { if (!upload.busy) onClose(); }} className="m-spec-panel" dismissOnBackdrop>
    <div className="m-spec-head"><strong>{product.productName}</strong><small>{product.supplierName}{product.supplierName ? ' · ' : ''}{product.itemCode || 'No product code'}</small></div>
    {archived && <div className="h-notice" role="status"><Archive size={16}/> This product was deleted. Its spec sheets are kept as archived, read-only records for allergen and food-safety history.</div>}
    {!archived && !productActive && <div className="h-notice" role="status">This product is inactive. You can read its spec sheets; make it active again to upload a new one.</div>}
    {list.feedback}
    {loading && !files.length ? <p role="status">Loading spec sheets…</p> : !files.length ? <Empty title="No spec sheet yet">{canUpload ? 'Upload the supplier’s spec sheet below.' : 'Ask someone who can upload spec sheets to add one.'}</Empty> : <>
      <section className="m-spec-preview" aria-label="Preview">
        <div className="m-spec-toolbar">
          <div><strong>{selected?.fileName}</strong><small>{selected?.specificationDate ? `Dated ${day(selected.specificationDate)} · ` : ''}Uploaded {day(selected?.uploadedAt)} by {selected?.uploadedByName}</small></div>
          <div className="m-spec-buttons">
            {selected && previewable(selected.mime) && <Button variant="secondary" disabled={!preview || preview.id !== selectedId} onClick={openFull}><Expand size={16}/><span>Full screen</span></Button>}
            <Button variant="secondary" busy={view.busy} onClick={download}><Download size={16}/><span>Download</span></Button>
            {canRead && <Button variant="secondary" busy={ai.busy} disabled={!selected || !aiReadable(selected.mime)} title={selected && !aiReadable(selected.mime) ? 'AI reading works with PDF, JPG and PNG files.' : 'Summarise this spec with AI'} onClick={readWithAI}><Sparkles size={16}/><span>Read with AI</span></Button>}
          </div>
        </div>
        {view.feedback}
        {selected && !previewable(selected.mime) ? <div className="m-spec-noview"><FileText size={28}/><p>Word, Excel, CSV and text files can’t be shown here. Use <strong>Download</strong> to open it on your computer.</p></div>
          : preview && preview.id === selectedId ? (preview.file.mime === 'application/pdf'
            ? <><iframe className="m-spec-frame" title={`Preview of ${preview.file.fileName}`} src={preview.url+"#navpanes=0&view=FitH"}/><p className="m-spec-hint">Preview blank on your phone? Use Full screen or Download.</p></>
            : <img className="m-spec-image" alt={`Spec sheet ${preview.file.fileName}`} src={preview.url}/>)
          : <p role="status" className="m-spec-noview">Opening preview…</p>}
      </section>
      {ai.feedback}
      {facts && facts.specId === selectedId && <section className="m-spec-facts" aria-label="AI summary">
        <h3><Sparkles size={16}/> AI summary of {facts.fileName}</h3>
        <p className="m-help">A draft read by AI. It can be wrong, and nothing here is saved or used on dishes until a person reviews the allergens.</p>
        <dl>
          <dt>Product on the sheet</dt><dd>{facts.draft.facts?.productName || 'Not stated'}</dd>
          <dt>Document date</dt><dd>{facts.draft.facts?.documentDate || 'Not stated'}</dd>
          <dt>Shelf life</dt><dd>{facts.draft.facts?.shelfLife || 'Not stated'}</dd>
          <dt>Storage</dt><dd>{facts.draft.facts?.storage || 'Not stated'}</dd>
          <dt>Contains</dt><dd>{listed('contains').join(', ') || 'None stated'}</dd>
          <dt>May contain</dt><dd>{listed('mayContain').join(', ') || 'None stated'}</dd>
          <dt>Ingredients</dt><dd>{facts.draft.facts?.ingredients || 'Not stated'}</dd>
        </dl>
        {!archived && productActive && <Button variant="secondary" onClick={() => setSeed({specificationId: facts.specId, fileName: facts.fileName, draft: facts.draft, key: Date.now()})}>Use for allergen review</Button>}
      </section>}
      <section className="m-spec-versions" aria-label="Versions">
        <h3>Versions</h3>
        {files.map((f, i) => <button type="button" key={f.id} className={`m-spec-version ${f.id === selectedId ? 'is-selected' : ''}`} aria-pressed={f.id === selectedId} onClick={() => setSelectedId(f.id)}>
          <FileText size={17}/><span><strong>{f.fileName}</strong><small>{f.specificationDate ? `Dated ${day(f.specificationDate)} · ` : ''}Uploaded {day(f.uploadedAt)} · {(f.bytes / 1024).toFixed(0)} KB</small>{f.note && <small>{f.note}</small>}</span>
          {i === 0 ? <Tag tone="green">{archived ? 'Archived' : 'Current'}</Tag> : <Tag>Earlier</Tag>}</button>)}
        {cursor && <Button variant="quiet" busy={loading} onClick={() => void load(true)}>Load older versions</Button>}
      </section>
    </>}
    {canUpload && <section className="m-upload m-spec-upload"><h3>{files.length ? 'Upload a newer version' : 'Upload a spec sheet'}</h3>
      <Field label="File" hint="PDF, photo (JPG or PNG), Word, Excel, CSV or TXT · up to 2 MB"><input ref={input} type="file" accept={SPEC_EXTENSIONS.map(e => '.' + e).join(',')} disabled={upload.busy} onChange={e => setChosen(e.target.files?.[0] || null)}/></Field>
      <div className="m-two"><Field label="Date on the spec (if shown)"><input type="date" value={date} disabled={upload.busy} onChange={e => setDate(e.target.value)}/></Field>
        <Field label="Notes"><input value={note} maxLength={1000} disabled={upload.busy} onChange={e => setNote(e.target.value)} placeholder="For example, revision 3 from supplier"/></Field></div>
      <Button busy={upload.busy} disabled={!chosen} onClick={save}><Upload size={16}/>Upload</Button>
      <p className="m-help">Older versions are kept. Uploading does not approve allergens.</p>{upload.feedback}</section>}
    {!loading && <SpecAllergenReview product={product} files={files} onChanged={onChanged} seed={seed} readOnly={archived || !productActive}/>}
  </Modal>;
}
