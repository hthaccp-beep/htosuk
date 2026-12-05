import type {Firestore} from 'firebase-admin/firestore';
import type {Recipe, RecipeContent, RecipeIngredient, RecipeUnit} from '../shared/menu-recipes.ts';
import {RECIPE_UNITS} from '../shared/menu-recipes.ts';
import {checkUserActionPermission, type AuthenticatedUser} from './order-authorization.ts';
import {MenuError, digest, menuId, validateRecipe} from './menu-validation.ts';
import bundle from './menu-import/ht-menu-2026-12.json' with {type: 'json'};
import menuPhotos from './menu-import/ht-menu-2026-12-photos.json' with {type: 'json'};

// One-off import of the Hare & Tortoise menu (Table Menu 23 Apr 2026, Cost of HT Feb 2026, Deliveroo Aldgate East 5 Dec 2026).
// Every record is created as an unapproved draft. Existing recipes and codes are never changed.
export const IMPORT_SOURCE = 'HT menu import, December 2026';
const RUN_LIMIT = 15;
type ImportLine = {name: string; quantity: number | null; unit: string; sheetCost: number | null};
export type ImportItem = {
  code: string; name: string; kind: 'dish' | 'preparation'; category: string; description: string;
  menuPrices: {label: string; price: number}[]; dietary: string[]; menuAllergens: string[];
  deliveroo?: {name: string; description: string | null; price: number; allergens: string[]; allergensStated: boolean; imageId: string};
  deliverooVariants?: {code: string; name: string; description: string | null; price: number; allergens: string[]; imageId: string}[];
  sources: string[]; ingredients: ImportLine[]; packaging: ImportLine[]; flags: string[]; sheetTotal?: number | null; pdfPhoto: boolean;
};
const data = bundle as unknown as {items: ImportItem[]; notImported: string[]};
const photos = menuPhotos as Record<string, string>;
export const importItems = (): ImportItem[] => data.items;
export const importRecipeId = (code: string) => `ht-import-${code.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`;
const money = (n: number | null | undefined) => typeof n === 'number' && Number.isFinite(n) ? `£${n.toFixed(2)}` : '';

/** Turns one imported line into a recipe draft, unlinked, with the spreadsheet cost kept as a reference. */
export function importRecipe(item: ImportItem, photo = '', now = new Date().toISOString()): RecipeContent {
  const id = importRecipeId(item.code);
  const ingredients: RecipeIngredient[] = item.ingredients.slice(0, 60).map((line, index) => ({
    id: `${id}-i${index + 1}`, name: line.name.slice(0, 160), quantity: line.quantity && line.quantity > 0 && line.quantity <= 1000000 ? line.quantity : null,
    unit: RECIPE_UNITS.includes(line.unit as RecipeUnit) && line.quantity ? line.unit as RecipeUnit : '', source: 'product', preferred: null, alternatives: [],
    preparationId: '', preparationName: '', note: 'Awaiting supplier product match.', referenceCost: typeof line.sheetCost === 'number' && line.sheetCost >= 0 && line.sheetCost <= 100000 ? line.sheetCost : null}));
  const packing = item.packaging.map(p => `${p.name}${p.quantity ? ` × ${p.quantity}` : ''}${p.sheetCost != null ? ` (${money(p.sheetCost)} in Cost of HT)` : ''}`).join('\n');
  const d = item.deliveroo;
  const deliveroo = [...(d ? [{code: item.code, ...d}] : []), ...(item.deliverooVariants || [])]
    .map(v => ({code: v.code, name: v.name, description: v.description || '', price: v.price, allergens: v.allergens}));
  const notes = [
    item.kind === 'dish' && item.sheetTotal != null ? `Cost of HT (Feb 2026) total for this dish: ${money(item.sheetTotal)}.` : '',
    item.kind === 'preparation' && item.sheetTotal != null ? `Cost of HT (Feb 2026) batch total: ${money(item.sheetTotal)}.` : '',
    'Imported draft. Quantities and costs are as written in the costing sheet. Link each ingredient to a supplier product, then complete and approve the recipe.'
  ].filter(Boolean).join(' ');
  return validateRecipe({
    id, code: item.code, name: item.name, kind: item.kind, category: item.category, photo,
    description: item.description || d?.description || '', yieldQuantity: null, yieldUnit: '', portions: item.kind === 'dish' ? 1 : null,
    portionQuantity: null, portionUnit: '', ingredients, method: '', plating: '', packing, crossContact: [], reviewDate: '', notes,
    sourceReference: item.sources.join(' · ').slice(0, 500),
    menuInfo: {prices: item.menuPrices, dietary: item.dietary, menuAllergens: item.menuAllergens, deliveroo, checks: item.flags.slice(0, 20), importedAt: now}
  });
}

const jpegOrPng = (bytes: Buffer) => (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ? 'jpeg' : bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : '';
const DELIVEROO_IMAGE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type PhotoFetcher = (url: string) => Promise<Buffer | null>;
const defaultFetcher: PhotoFetcher = async url => {
  if (process.env.HTOS_MENU_IMPORT_OFFLINE === '1') return null; // local preview: never call out
  const response = await fetch(url, {signal: AbortSignal.timeout(6000), headers: {accept: 'image/jpeg,image/png'}});
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length <= 250 * 1024 ? bytes : null;
};
/** Deliveroo photo first (fixed image host, id checked), then the photo cut from the Table Menu PDF, otherwise none. */
async function photoFor(item: ImportItem, fetcher: PhotoFetcher): Promise<{photo: string; from: 'deliveroo' | 'menu' | ''}> {
  const imageId = item.deliveroo?.imageId || item.deliverooVariants?.[0]?.imageId || '';
  if (DELIVEROO_IMAGE.test(imageId)) {
    try {
      const bytes = await fetcher(`https://rs-menus-api.roocdn.com/images/${imageId}/image.jpeg?width=480&height=480&format=jpg&fit=crop`);
      const type = bytes && bytes.length <= 250 * 1024 ? jpegOrPng(bytes) : '';
      if (bytes && type) return {photo: `data:image/${type};base64,${bytes.toString('base64')}`, from: 'deliveroo'};
    } catch { /* fall back to the menu photo */ }
  }
  return photos[item.code] ? {photo: photos[item.code], from: 'menu'} : {photo: '', from: ''};
}

async function requester(db: Firestore, uid: string) {
  const profile = (await db.doc(`users/${uid}`).get()).data();
  const roles = (await db.doc('settings/role_permissions').get()).data()?.map || {};
  const user = {...profile, id: uid} as AuthenticatedUser;
  if (profile?.active !== true || !['CREATOR', 'GM'].includes(String(profile?.role)) || !checkUserActionPermission(user, 'edit_menu_recipes', roles))
    throw new MenuError('Only the owner or general manager can import the HT menu.', 403);
  return user;
}

export async function menuImportAction(db: Firestore, uid: string, body: any, fetcher: PhotoFetcher = defaultFetcher) {
  const user = await requester(db, uid);
  const items = data.items;
  if (body.action === 'menu-import-preview') {
    // One bounded read of the code index for this list (about 215 small documents), no recipe bodies.
    const refs = items.map(i => db.doc(`menu_recipe_codes/${i.code}`));
    const taken = new Set<string>();
    for (let i = 0; i < refs.length; i += 100) {
      const snaps = await db.getAll(...refs.slice(i, i + 100));
      snaps.forEach((s, j) => { if (s.exists) taken.add(items[i + j].code); });
    }
    return {
      source: 'Table Menu (23 Apr 2026), Cost of HT (Feb 2026) and Deliveroo Aldgate East (5 Dec 2026)',
      items: items.map(i => ({code: i.code, name: i.name, kind: i.kind, category: i.category, ingredients: i.ingredients.length,
        price: i.menuPrices[0]?.price ?? null, deliverooPrice: i.deliveroo?.price ?? null, photo: !!(i.deliveroo?.imageId || i.pdfPhoto),
        checks: i.flags, exists: taken.has(i.code)})),
      notImported: data.notImported
    };
  }
  if (body.action !== 'menu-import-run') throw new MenuError('Unknown Menu & Recipes action.');
  if (!Array.isArray(body.codes) || !body.codes.length || body.codes.length > RUN_LIMIT) throw new MenuError(`Import up to ${RUN_LIMIT} items at a time.`);
  const wanted = new Set(body.codes.map((c: unknown) => typeof c === 'string' ? c : ''));
  const chosen = items.filter(i => wanted.has(i.code));
  if (chosen.length !== wanted.size) throw new MenuError('An item is not part of this import.');
  const results: {code: string; status: 'created' | 'skipped'; photo?: string; reason?: string}[] = [];
  for (const item of chosen) {
    const id = menuId(importRecipeId(item.code));
    const ref = db.doc(`menu_recipes/${id}`), codeRef = db.doc(`menu_recipe_codes/${item.code}`);
    // Cheap check before fetching a photo; the transaction checks again before writing.
    if ((await codeRef.get()).exists) { results.push({code: item.code, status: 'skipped', reason: 'A recipe with this code already exists.'}); continue; }
    const {photo, from} = await photoFor(item, fetcher);
    const now = new Date().toISOString();
    const content = importRecipe(item, photo, now);
    const outcome = await db.runTransaction(async tx => {
      const [code, existing] = [await tx.get(codeRef), await tx.get(ref)];
      if (code.exists || existing.exists) return 'skipped' as const;
      const name = user.displayName || uid;
      const saved: Recipe = {...content, version: 1, status: 'draft', updatedAt: now, updatedBy: uid, updatedByName: name,
        chefApprovedAt: '', chefApprovedBy: '', chefApprovedByName: '', approvedAt: '', approvedByName: '', dependencyHash: digest([]),
        allergenStatus: 'not_reviewed', allergens: {}, allergenReviewedByName: '', allergenReviewedAt: '', allergenDependencyHash: '', allergenContentHash: '', allergenSources: []};
      tx.create(codeRef, {recipeId: id});
      tx.create(ref, saved);
      tx.create(ref.collection('versions').doc('00000001'), saved);
      return 'created' as const;
    });
    results.push(outcome === 'created' ? {code: item.code, status: 'created', photo: from} : {code: item.code, status: 'skipped', reason: 'A recipe with this code already exists.'});
  }
  return {results};
}
