import type {Firestore} from 'firebase-admin/firestore';
import type {Recipe} from '../shared/menu-recipes.ts';
import {COST_UNITS, costChanged, guessContents, ingredientKey, priceImpact, summariseDish, type CostUnit, type DishCost, type IngredientMatch, type MatchOption, type PricedProduct} from '../shared/menu-costing.ts';
import {hasSupplierScope} from '../shared/order-scope.ts';
import {checkUserActionPermission, type AuthenticatedUser} from './order-authorization.ts';
import {MenuError, menuId, textValue} from './menu-validation.ts';
import {importItems} from './menu-import.ts';

// Live recipe costing. Ingredient matches live in menu_ingredient_matches/{key}; each calculation is saved as one
// snapshot document (menu_costing/current) so the Costing page opens with a single read.
const MATCHES = 'menu_ingredient_matches';
const SNAPSHOT = 'menu_costing/current';
const SETTINGS = 'menu_costing/settings';
const STALE_MS = 24 * 60 * 60 * 1000;
export type CostingSettings = {targetGp: number; deliverooCommission: number};
const DEFAULTS: CostingSettings = {targetGp: 70, deliverooCommission: 0};
export type CostingSnapshot = {calculatedAt: string; calculatedByName: string; dishes: DishCost[]; changes: CostChange[]; recipesRead: number};
export type CostChange = {code: string; name: string; before: number; after: number; ingredients: string[]};

/** Checks a chosen catalogue product and how much its priced pack or case holds. */
async function matchOption(db: Firestore, user: AuthenticatedUser, m: any): Promise<MatchOption> {
  const productId = menuId(m.productId);
  const product = (await db.doc(`products/${productId}`).get()).data();
  if (!product || product.active !== true) throw new MenuError('Choose an active catalogue product.', 404);
  if (!hasSupplierScope(user, product.supplierId)) throw new MenuError('This supplier is outside your account’s access.', 403);
  const supplier = (await db.doc(`suppliers/${product.supplierId}`).get()).data();
  if (!['pack', 'case'].includes(m.basis)) throw new MenuError('Choose whether the pack or the case price is used.');
  if (!COST_UNITS.includes(m.containsUnit)) throw new MenuError('Choose the unit the pack or case holds.');
  return {productId, supplierId: product.supplierId, productName: product.name, supplierName: supplier?.name || '', itemCode: product.itemCode || '',
    packSize: product.packSize || '', basis: m.basis, contains: number(m.contains, 'Pack contents', 0.001, 1000000), containsUnit: m.containsUnit as CostUnit};
}
async function access(db: Firestore, uid: string, edit: boolean) {
  const profile = (await db.doc(`users/${uid}`).get()).data();
  const roles = (await db.doc('settings/role_permissions').get()).data()?.map || {};
  const user = {...profile, id: uid} as AuthenticatedUser;
  const allowed = profile?.active === true && ['view_menu_recipes', 'view_prices', ...(edit ? ['edit_menu_recipes'] : [])].every(p => checkUserActionPermission(user, p, roles));
  if (!allowed) throw new MenuError('Costing needs Menu & Recipes access and permission to view prices.', 403);
  return user;
}
const number = (value: unknown, label: string, min: number, max: number) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new MenuError(`${label} must be between ${min} and ${max}.`);
  return value;
};

/** Recalculates every recipe from its matches and the catalogue's approved prices, and records what moved. */
export async function recalculate(db: Firestore, user: AuthenticatedUser) {
  // Recipe bodies without photos or method text; matches; then only the products those matches use.
  const recipeDocs: any[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    let query = db.collection('menu_recipes').orderBy('__name__').limit(100).select('code', 'name', 'category', 'kind', 'ingredients', 'menuInfo');
    if (cursor) query = query.startAfter(cursor);
    const snap = await query.get();
    recipeDocs.push(...snap.docs.map(d => ({...d.data(), id: d.id})));
    if (snap.size < 100) break;
    cursor = snap.docs.at(-1)!.id;
  }
  const matchSnap = await db.collection(MATCHES).limit(1000).get();
  const matches = new Map(matchSnap.docs.map(d => [d.id, d.data() as IngredientMatch]));
  const productIds = [...new Set([...matches.values()].flatMap(m => [m.productId, ...(m.alternatives || []).map(a => a.productId)]))];
  const products = new Map<string, PricedProduct>();
  for (let i = 0; i < productIds.length; i += 100) {
    const snaps = await db.getAll(...productIds.slice(i, i + 100).map(id => db.doc(`products/${id}`)));
    snaps.forEach(s => { if (s.exists) { const p = s.data()!; products.set(s.id, {casePrice: p.casePrice, packPrice: p.packPrice, active: p.active, name: p.name}); } });
  }
  const sheet = new Map(importItems().map(i => [i.code, {packaging: i.packaging.reduce((s, p) => s + (p.sheetCost || 0), 0), total: i.sheetTotal ?? null}]));
  const dishes = recipeDocs.map(r => summariseDish(r as Recipe, matches, products, sheet.get(r.code)?.packaging || 0, sheet.get(r.code)?.total ?? null))
    .sort((a, b) => a.code.localeCompare(b.code, 'en', {numeric: true}));
  const previous = (await db.doc(SNAPSHOT).get()).data() as CostingSnapshot | undefined;
  const before = new Map((previous?.dishes || []).map(d => [d.id, d]));
  const changes: CostChange[] = [];
  for (const d of dishes) {
    const old = before.get(d.id);
    if (!old || !costChanged(old.cost, d.cost)) continue;
    const moved = d.lines.filter((l, i) => {const o = old.lines[i]; return o && o.name === l.name && costChanged(o.cost, l.cost);}).map(l => l.name);
    changes.push({code: d.code, name: d.name, before: old.cost!, after: d.cost!, ingredients: moved});
  }
  const now = new Date().toISOString();
  const snapshot: CostingSnapshot = {calculatedAt: now, calculatedByName: user.displayName || user.id, dishes, changes: changes.length ? changes : previous?.changes || [], recipesRead: recipeDocs.length};
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 900000) throw new MenuError('Too many recipes to cost in one sheet. Ask for the costing to be split.', 413);
  await db.doc(SNAPSHOT).set(snapshot);
  if (changes.length) await db.collection('menu_costing_changes').doc(now.replace(/[:.]/g, '-')).set({at: now, changes});
  return {snapshot, newChanges: changes.length};
}

export async function menuCostingAction(db: Firestore, uid: string, body: any) {
  const action = body?.action as string;
  if (action === 'menu-costing-get') {
    const user = await access(db, uid, false);
    let snapshot = (await db.doc(SNAPSHOT).get()).data() as CostingSnapshot | undefined;
    const settings = {...DEFAULTS, ...((await db.doc(SETTINGS).get()).data() || {})} as CostingSettings;
    let refreshed = false;
    // Approved invoice price changes, price notices and supplier price files all write price_history, so one read
    // tells us whether any catalogue price moved since the sheet was saved.
    const latest = snapshot ? (await db.collection('price_history').orderBy('approvedAt', 'desc').limit(1).get()).docs[0]?.data()?.approvedAt : null;
    const priceMoved = typeof latest === 'string' && !!snapshot && latest > snapshot.calculatedAt;
    if (body.refresh === true || !snapshot || priceMoved || Date.now() - Date.parse(snapshot.calculatedAt) > STALE_MS) {
      snapshot = (await recalculate(db, user)).snapshot; refreshed = true;
    }
    return {snapshot, settings, refreshed};
  }
  if (action === 'menu-costing-impact') {
    // Read-only preview for the price review dialog: which dishes a proposed price would move, and their GP.
    await access(db, uid, false);
    const productId = menuId(body.productId);
    const price = (v: unknown, label: string) => v == null ? null : number(v, label, 0, 100000);
    const proposed = {casePrice: price(body.newCasePrice, 'New case price'), packPrice: price(body.newPackPrice, 'New unit price')};
    const snapshot = (await db.doc(SNAPSHOT).get()).data() as CostingSnapshot | undefined;
    const settings = {...DEFAULTS, ...((await db.doc(SETTINGS).get()).data() || {})} as CostingSettings;
    if (!snapshot) return {impact: {dishes: [], incomplete: 0, targetGp: settings.targetGp, calculatedAt: ''}};
    const matches = (await db.collection(MATCHES).where('productId', '==', productId).limit(200).get()).docs.map(d => ({...d.data(), key: d.id}) as IngredientMatch);
    const ids = [...new Set([productId, ...matches.flatMap(m => (m.alternatives || []).map(a => a.productId))])].slice(0, 100);
    const products = new Map<string, PricedProduct>();
    (await db.getAll(...ids.map(id => db.doc(`products/${id}`)))).forEach(s => { if (s.exists) { const p = s.data()!; products.set(s.id, {casePrice: p.casePrice, packPrice: p.packPrice, active: p.active, name: p.name}); } });
    if (!products.has(productId)) throw new MenuError('This product is not in the catalogue.', 404);
    return {impact: priceImpact(snapshot.dishes, matches, productId, products, proposed, settings.targetGp, snapshot.calculatedAt)};
  }
  if (action === 'menu-costing-settings') {
    await access(db, uid, true);
    const settings = {targetGp: number(body.settings?.targetGp, 'Target GP %', 0, 95), deliverooCommission: number(body.settings?.deliverooCommission, 'Deliveroo commission %', 0, 60)};
    await db.doc(SETTINGS).set(settings);
    return {settings};
  }
  if (action === 'menu-ingredients-list') {
    await access(db, uid, false);
    const snapshot = (await db.doc(SNAPSHOT).get()).data() as CostingSnapshot | undefined;
    const matchSnap = await db.collection(MATCHES).limit(1000).get();
    const matches = new Map(matchSnap.docs.map(d => [d.id, d.data() as IngredientMatch]));
    const names = new Map<string, {key: string; name: string; uses: number; dishes: string[]; units: string[]; blankUnits: number; sheetCost: number | null}>();
    for (const d of snapshot?.dishes || []) for (const l of d.lines) {
      const key = ingredientKey(l.name);
      const row = names.get(key) || {key, name: l.name, uses: 0, dishes: [], units: [], blankUnits: 0, sheetCost: null};
      row.uses++; if (row.dishes.length < 8) row.dishes.push(d.code);
      if (!l.unit || l.unitFromMatch) row.blankUnits++; else if (!row.units.includes(l.unit)) row.units.push(l.unit);
      if (row.sheetCost == null && l.sheetCost != null && l.quantity) row.sheetCost = l.sheetCost / l.quantity;
      names.set(key, row);
    }
    for (const [key, m] of matches) if (!names.has(key)) names.set(key, {key, name: m.name, uses: 0, dishes: [], units: [], blankUnits: 0, sheetCost: null});
    return {ingredients: [...names.values()].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name)).map(r => ({...r, match: matches.get(r.key) || null})),
      calculatedAt: snapshot?.calculatedAt || ''};
  }
  if (['menu-ingredient-match-save', 'menu-ingredient-match-clear', 'menu-ingredient-alternative-save', 'menu-ingredient-alternative-remove'].includes(action)) {
    const user = await access(db, uid, true);
    const name = textValue(body.name, 'Ingredient name', 160, true);
    const key = ingredientKey(name);
    const ref = db.doc(`${MATCHES}/${key}`);
    if (action === 'menu-ingredient-match-clear') { await ref.delete(); return {key}; }
    const existing = (await ref.get()).data() as IngredientMatch | undefined;
    const stamp = {updatedAt: new Date().toISOString(), updatedByName: user.displayName || uid};
    if (action === 'menu-ingredient-alternative-remove') {
      if (!existing) throw new MenuError('This ingredient is not matched yet.', 404);
      const productId = menuId(body.productId);
      const saved: IngredientMatch = {...existing, alternatives: (existing.alternatives || []).filter(a => a.productId !== productId), ...stamp};
      await ref.set(saved);
      return {match: saved};
    }
    const m = body.match || {};
    const option = await matchOption(db, user, m);
    if (action === 'menu-ingredient-alternative-save') {
      if (!existing) throw new MenuError('Match the main supplier product first.', 409);
      if (option.productId === existing.productId) throw new MenuError('This product is already the main match.');
      const others = (existing.alternatives || []).filter(a => a.productId !== option.productId);
      if (others.length >= 5) throw new MenuError('An ingredient can have up to 5 alternative products.');
      const saved: IngredientMatch = {...existing, alternatives: [...others, option], ...stamp};
      await ref.set(saved);
      return {match: saved};
    }
    const recipeUnit = (u: unknown) => { if (!COST_UNITS.includes(u as CostUnit)) throw new MenuError('Choose the unit recipe amounts are in.'); return u as CostUnit; };
    const saved: IngredientMatch = {key, name, ...option, alternatives: (existing?.alternatives || []).filter(a => a.productId !== option.productId),
      recipeUnit: m.recipeUnit ? recipeUnit(m.recipeUnit) : null, yieldPercent: number(m.yieldPercent ?? 100, 'Usable yield %', 1, 100), ...stamp};
    await ref.set(saved);
    return {match: saved};
  }
  throw new MenuError('Unknown Menu & Recipes action.');
}
