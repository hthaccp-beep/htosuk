import React, {useEffect, useRef, useState} from 'react';
import {ShieldCheck, ClipboardCheck, Sparkles} from 'lucide-react';
import {useMenuSession, canMenu as can} from './session';
import {useMenuApi} from './menuApi';
import {Button, Field, day, useAction} from '../../app/htos/ui';
import type {ProductChoice, Recipe, RecipeContent, Specification} from '../../shared/menu-recipes';
import {MENU_ALLERGENS, NUTRITION_FIELDS, blankAllergens, dishAllergenLabels, type DishAllergenLine, type ProductAllergenReview, type SupplierStatement} from '../../shared/menu-allergens';

const answer = (value: SupplierStatement) => value === 'yes' ? 'Yes' : value === 'no' ? 'No' : 'Unknown';
function Choice({value, onChange, label}: {value: SupplierStatement; onChange: (v: SupplierStatement) => void; label: string}) {
  return <select aria-label={label} value={value} onChange={e => onChange(e.target.value as SupplierStatement)}>
    <option value="">Unknown / not stated</option><option value="yes">Yes</option><option value="no">No</option>
  </select>;
}

/** An AI draft read elsewhere (the spec side panel) that the person chose to use for this review. */
export type SpecDraftSeed = {specificationId: string; fileName: string; draft: any; key: number};
/** A person's review of one supplier specification document for one exact product. */
export function SpecAllergenReview({product, files, onChanged, seed, readOnly = false}: {product: ProductChoice; files: Specification[]; onChanged?: () => void; seed?: SpecDraftSeed | null; readOnly?: boolean}) {
  const api = useMenuApi(), action = useAction(), {account} = useMenuSession();
  const [review, setReview] = useState<ProductAllergenReview | null>(null), [loading, setLoading] = useState(true), [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => emptyForm()), request = useRef({id: crypto.randomUUID(), payload: ''});
  function emptyForm(from?: ProductAllergenReview | null) {
    return {specificationId: from?.specificationId || '', allergens: structuredClone(from?.allergens || blankAllergens()), cerealTypes: from?.cerealTypes || '',
      nutTypes: from?.nutTypes || '', vegetarian: from?.vegetarian || '' as SupplierStatement, vegan: from?.vegan || '' as SupplierStatement,
      nutritionBasis: from?.nutritionBasis || '', nutrition: from?.nutrition?.length ? [...from.nutrition] : NUTRITION_FIELDS.map(() => ''), notes: from?.notes || '', confirmed: false};
  }
  const load = () => action.run(async () => {setLoading(true);try {const result = await api({action: 'menu-review-get', productId: product.productId});setReview(result.review);} finally {setLoading(false);}}, '');
  useEffect(() => {void load();}, [product.productId]);
  const save = () => action.run(async () => {
    const body = {action: 'menu-review-save', productId: product.productId, expectedRevision: review?.revision || 0, review: form};
    const payload = JSON.stringify(body);
    if (request.current.payload !== payload) request.current = {id: crypto.randomUUID(), payload};
    await api({...body, requestId: request.current.id});
    const result = await api({action: 'menu-review-get', productId: product.productId});setReview(result.review);setEditing(false);onChanged?.();
  }, 'Allergen review saved. Dishes using this product need their allergen list approved again.');
  const [aiNote, setAiNote] = useState<{evidence: string; fileName: string} | null>(null);
  const chosenFile = files.find(f => f.id === form.specificationId);
  const aiReadable = !!chosenFile && ['application/pdf', 'image/jpeg', 'image/png'].includes(chosenFile.mime);
  const readWithAI = () => action.run(async () => {
    const {draft} = await api({action: 'menu-review-draft', productId: product.productId, id: form.specificationId});
    setForm(f => ({...f, allergens: draft.allergens, cerealTypes: draft.cerealTypes, nutTypes: draft.nutTypes, vegetarian: draft.vegetarian, vegan: draft.vegan,
      notes: f.notes || `Drafted by AI from ${chosenFile!.fileName}; each answer checked against the document.`, confirmed: false}));
    setAiNote({evidence: draft.evidence, fileName: chosenFile!.fileName});
  }, 'AI draft filled in. Check every answer against the document before saving.');
  useEffect(() => {
    if (!seed || readOnly) return;
    const {draft} = seed;
    setForm({...emptyForm(review), specificationId: seed.specificationId, allergens: draft.allergens, cerealTypes: draft.cerealTypes, nutTypes: draft.nutTypes,
      vegetarian: draft.vegetarian, vegan: draft.vegan, notes: `Drafted by AI from ${seed.fileName}; each answer checked against the document.`, confirmed: false});
    setAiNote({evidence: draft.evidence, fileName: seed.fileName}); setEditing(true);
  }, [seed?.key]);
  const set = (patch: Partial<ReturnType<typeof emptyForm>>) => setForm(f => ({...f, ...patch, confirmed: 'confirmed' in patch ? !!patch.confirmed : false}));
  const allowed = can(account, 'approve_menu_allergens') && !readOnly;
  return <section className="m-allergen-review" aria-label="Allergen review">
    <div className="m-section-head"><h3><ClipboardCheck size={16}/> Allergen review</h3>
      {allowed && !editing && <Button variant="secondary" disabled={action.busy || !files.length} onClick={() => {setForm(emptyForm(review));setEditing(true);}}>{review ? 'Review again' : 'Review allergens'}</Button>}</div>
    {action.feedback}
    {loading ? <p role="status">Loading allergen review…</p> : !editing && (review ? <>
      <p className="m-help">Reviewed by <strong>{review.reviewedByName}</strong> on {day(review.reviewedAt)} from <strong>{review.specificationName}</strong>{review.specificationDate ? ` (dated ${day(review.specificationDate)})` : ''}. Revision {review.revision}.</p>
      <table className="m-allergen-table"><thead><tr><th scope="col">Allergen</th><th scope="col">Contains</th><th scope="col">May contain</th></tr></thead>
        <tbody>{MENU_ALLERGENS.map(a => <tr key={a}><th scope="row">{a}</th><td className={`m-ans-${review.allergens[a]?.contains || 'unknown'}`}>{answer(review.allergens[a]?.contains || '')}</td><td className={`m-ans-${review.allergens[a]?.mayContain || 'unknown'}`}>{answer(review.allergens[a]?.mayContain || '')}</td></tr>)}</tbody></table>
      <p className="m-help">Cereal types: {review.cerealTypes || 'Not stated'} · Nut types: {review.nutTypes || 'Not stated'} · Vegetarian (supplier): {answer(review.vegetarian)} · Vegan (supplier): {answer(review.vegan)}</p>
      {review.notes && <p className="m-help">Notes: {review.notes}</p>}
    </> : <p className="m-help">{files.length ? 'Not reviewed yet. Until a person reviews a specification, every allergen for this product is unknown.' : 'Attach the supplier specification first, then review its allergen information.'}</p>)}
    {editing && <fieldset className="m-fields m-review-form" disabled={action.busy}><legend className="m-visually-hidden">Allergen answers</legend>
      <p className="m-help">Copy only what the supplier document states. Leave an answer as unknown if the document does not say. Unknown is never treated as allergen-free.</p>
      <Field label="Specification document reviewed"><select aria-label="Specification document reviewed" value={form.specificationId} onChange={e => {set({specificationId: e.target.value}); setAiNote(null);}}>
        <option value="">Choose the document</option>{files.map(f => <option key={f.id} value={f.id}>{f.fileName}{f.specificationDate ? ` · ${day(f.specificationDate)}` : ''}</option>)}</select></Field>
      <div className="m-ai-read"><Button variant="secondary" disabled={!aiReadable || action.busy} onClick={readWithAI}><Sparkles size={16}/>Read with AI</Button>
        <span className="m-help">{!form.specificationId ? 'Choose the document first.' : aiReadable ? 'Fills in the answers below as a draft. You still check each one.' : 'AI reading works with PDF, JPG and PNG files.'}</span></div>
      {aiNote && <div className="m-ai-evidence" role="note"><strong>What the AI relied on in {aiNote.fileName}</strong><p>{aiNote.evidence || 'No quotes returned.'}</p><p className="m-help">The AI can be wrong. Unknown stays unknown, and nothing is used on dishes until you save this review and a manager approves the dish allergens.</p></div>}
      <table className="m-allergen-table"><thead><tr><th scope="col">Allergen</th><th scope="col">Contains</th><th scope="col">May contain</th></tr></thead>
        <tbody>{MENU_ALLERGENS.map(a => <tr key={a}><th scope="row">{a}</th>
          <td><Choice label={`${a}: contains`} value={form.allergens[a].contains} onChange={v => set({allergens: {...form.allergens, [a]: {...form.allergens[a], contains: v}}})}/></td>
          <td><Choice label={`${a}: may contain`} value={form.allergens[a].mayContain} onChange={v => set({allergens: {...form.allergens, [a]: {...form.allergens[a], mayContain: v}}})}/></td></tr>)}</tbody></table>
      <div className="m-two"><Field label="Cereal types (if stated)"><input value={form.cerealTypes} maxLength={200} placeholder="For example, wheat" onChange={e => set({cerealTypes: e.target.value})}/></Field>
        <Field label="Nut types (if stated)"><input value={form.nutTypes} maxLength={200} onChange={e => set({nutTypes: e.target.value})}/></Field></div>
      <div className="m-two"><Field label="Vegetarian (supplier statement)"><Choice label="Vegetarian" value={form.vegetarian} onChange={v => set({vegetarian: v})}/></Field>
        <Field label="Vegan (supplier statement)"><Choice label="Vegan" value={form.vegan} onChange={v => set({vegan: v})}/></Field></div>
      <details className="m-nutrition"><summary>Nutrition (optional, as stated by the supplier)</summary>
        <Field label="Nutrition basis"><input value={form.nutritionBasis} maxLength={200} placeholder="For example, per 100 g" onChange={e => set({nutritionBasis: e.target.value})}/></Field>
        <div className="m-three">{NUTRITION_FIELDS.map((n, i) => <Field key={n} label={n}><input inputMode="decimal" value={form.nutrition[i]} maxLength={20} onChange={e => set({nutrition: form.nutrition.map((v, j) => j === i ? e.target.value : v)})}/></Field>)}</div></details>
      <Field label="Review notes"><input value={form.notes} maxLength={2000} placeholder="Conflicts or anything unclear in the document" onChange={e => set({notes: e.target.value})}/></Field>
      <label className="m-confirm"><input type="checkbox" checked={form.confirmed} onChange={e => set({confirmed: e.target.checked})}/> I checked each answer against the original supplier document.</label>
      <div className="m-actions"><Button busy={action.busy} disabled={!form.specificationId || !form.confirmed} onClick={save}>Save allergen review</Button><Button variant="quiet" onClick={() => setEditing(false)}>Cancel</Button></div>
    </fieldset>}
  </section>;
}

const tone: Record<string, string> = {CONTAINS: 'contains', MAY_CONTAIN: 'may', FREE: 'free', '': 'unknown'};
/** Worked-out allergen list for a dish, kitchen cross-contact, and the separate allergen approval. */
export function DishAllergens({draft, saved, summary, allergenChanged, dirty, sourceChanged, editable, busy, onCrossContact, onApprove}: {
  draft: RecipeContent; saved: Recipe | null; summary: DishAllergenLine[]; allergenChanged: boolean; dirty: boolean; sourceChanged: boolean;
  editable: boolean; busy: boolean; onCrossContact: (list: string[]) => void; onApprove: () => void;
}) {
  const {account} = useMenuSession();
  const approved = saved?.allergenStatus === 'reviewed' && !allergenChanged && !dirty;
  const unknown = summary.filter(l => !l.value).length;
  const cross = draft.crossContact || [];
  return <div className="m-allergen-content">
    <p>{draft.kind === 'dish' ? 'Worked out from each ingredient’s reviewed supplier specification and the kitchen cross-contact you record. Alternative products need their own check before use.' : 'Allergens are approved on the dishes that use this preparation. Its ingredients feed into those dishes.'}</p>
    {saved?.allergenStatus !== 'reviewed' && (saved as any)?.allergenReopenedReason && <div className="h-notice error" role="status">Allergen approval was reopened: {(saved as any).allergenReopenedReason}</div>}
    {allergenChanged && <div className="h-notice error" role="alert">Something this dish depends on has changed since its allergens were approved. Check and approve again.</div>}
    {dirty && <p className="m-help">Save the draft to update the allergen list.</p>}
    <table className="m-allergen-table m-dish-allergens"><thead><tr><th scope="col">Allergen</th><th scope="col">Result</th><th scope="col">Why</th><th scope="col">Kitchen cross-contact</th></tr></thead>
      <tbody>{summary.map(l => <tr key={l.allergen}><th scope="row">{l.allergen}</th><td><span className={`m-pill m-pill-${tone[l.value]}`}>{dishAllergenLabels[l.value]}</span></td><td><small>{l.reasons.join('; ') || 'Every ingredient’s supplier states no'}</small></td>
        <td><label className="m-cross"><input type="checkbox" aria-label={`${l.allergen}: kitchen cross-contact`} disabled={!editable || busy} checked={cross.includes(l.allergen)} onChange={e => onCrossContact(e.target.checked ? [...cross, l.allergen] : cross.filter(a => a !== l.allergen))}/> Risk</label></td></tr>)}</tbody></table>
    <div className="m-allergen-approval">
      <div>{approved ? <p><ShieldCheck size={16}/> Allergens approved by <strong>{saved!.allergenReviewedByName}</strong> on {day(saved!.allergenReviewedAt)}.</p>
        : <p>{unknown ? `${unknown} of 14 allergens are unknown. Review each ingredient’s specification (open an ingredient’s options, then Specs) before approving.` : 'All 14 allergens have an answer. An authorised person can now approve this list.'}</p>}</div>
      {draft.kind === 'dish' && can(account, 'approve_menu_allergens') && saved && !approved && <Button busy={busy} disabled={dirty || sourceChanged || unknown > 0} onClick={onApprove}><ShieldCheck size={16}/>Approve allergens</Button>}
    </div>
  </div>;
}
