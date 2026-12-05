import test from 'node:test';
import assert from 'node:assert/strict';
import {menuAction} from '../server/menu-service.ts';
import {menuImportAction, importItems, importRecipe, importRecipeId} from '../server/menu-import.ts';
import {createFakeDb} from '../scripts/menu-fake-db.ts';
import {validateRecipe} from '../server/menu-validation.ts';

// Synthetic accounts only. Photo downloads are replaced by a fake fetcher; nothing leaves the test.
function fixture() {
  const data = new Map<string, any>(Object.entries({
    'users/owner': {role: 'CREATOR', active: true, displayName: 'Test owner'},
    'users/gm': {role: 'GM', active: true, displayName: 'Test GM'},
    'users/editor': {role: 'STAFF', active: true, allBranches: true, permissionMode: 'CUSTOM', customPermissions: ['view_menu_recipes', 'edit_menu_recipes']},
    'settings/role_permissions': {map: {}}
  }));
  const {db, reads} = createFakeDb(data);
  const fetched: string[] = [];
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
  const fetcher = async (url: string) => {fetched.push(url); return url.includes('fail') ? null : jpeg;};
  return {data, db, reads, fetched, fetcher};
}
const item = (code: string) => importItems().find(i => i.code === code)!;

test('import list holds the Table Menu dishes with prices, Deliveroo details and Cost of HT ingredients', () => {
  const items = importItems();
  assert.ok(items.length > 200);
  assert.equal(new Set(items.map(i => i.code)).size, items.length, 'codes are unique');
  const r4 = item('R4');
  assert.equal(r4.name, 'Chicken Katsu Curry');
  assert.deepEqual(r4.menuPrices.map(p => p.price), [13.6, 8.6]);
  assert.equal(r4.deliveroo?.price, 14.5);
  assert.ok(r4.ingredients.some(i => i.name === 'Katsu Sauce' && i.quantity === 250 && i.unit === 'ml'));
  assert.ok(item('H1').menuAllergens.includes('Fish'));
  for (const i of items) for (const recipe of [importRecipe(i, '', '2026-12-05T00:00:00.000Z')]) assert.equal(validateRecipe(recipe).code, i.code);
});

test('an imported draft keeps ingredients unlinked, sheet costs as reference only, and allergens unapproved', () => {
  const recipe = importRecipe(item('R4'), '', '2026-12-05T00:00:00.000Z');
  assert.ok(recipe.ingredients.every(r => r.preferred === null && r.source === 'product' && r.note === 'Awaiting supplier product match.'));
  assert.ok(recipe.ingredients.some(r => typeof r.referenceCost === 'number'));
  assert.equal(recipe.menuInfo?.prices[0].price, 13.6);
  assert.equal(recipe.crossContact.length, 0);
  assert.equal(recipe.id, importRecipeId('R4'));
});

test('only the owner or GM can preview or run the import', async () => {
  const f = fixture();
  await assert.rejects(menuAction(f.db, 'editor', {action: 'menu-import-preview'}), /owner or general manager/);
  await assert.rejects(menuImportAction(f.db, 'editor', {action: 'menu-import-run', codes: ['R4']}, f.fetcher), /owner or general manager/);
  const preview: any = await menuAction(f.db, 'gm', {action: 'menu-import-preview'});
  assert.equal(preview.items.length, importItems().length);
  assert.ok(preview.items.every((i: any) => i.exists === false));
});

test('run creates drafts once, never overwrites an existing code, and falls back to the menu photo', async () => {
  const f = fixture();
  f.data.set('menu_recipe_codes/S1', {recipeId: 'someone-else'});
  const first: any = await menuImportAction(f.db, 'owner', {action: 'menu-import-run', codes: ['R4', 'S1', 'H1']}, f.fetcher);
  assert.deepEqual(Object.fromEntries(first.results.map((r: any) => [r.code, r.status])), {R4: 'created', S1: 'skipped', H1: 'created'});
  assert.equal(f.data.has('menu_recipes/ht-import-s1'), false);
  const saved = f.data.get('menu_recipes/ht-import-r4');
  assert.equal(saved.status, 'draft'); assert.equal(saved.version, 1); assert.equal(saved.allergenStatus, 'not_reviewed');
  assert.match(saved.photo, /^data:image\/jpeg;base64,/);
  assert.ok(f.fetched.every(u => u.startsWith('https://rs-menus-api.roocdn.com/images/')));
  assert.equal(f.data.get('menu_recipe_codes/R4').recipeId, 'ht-import-r4');
  assert.ok(f.data.has('menu_recipes/ht-import-r4/versions/00000001'));
  const again: any = await menuImportAction(f.db, 'owner', {action: 'menu-import-run', codes: ['R4']}, f.fetcher);
  assert.equal(again.results[0].status, 'skipped');
  // Deliveroo photo unavailable: the photo cut from the Table Menu is used instead.
  const offline: any = await menuImportAction(f.db, 'owner', {action: 'menu-import-run', codes: ['R2']}, async () => null);
  assert.equal(offline.results[0].photo, 'menu');
  // The imported draft opens and saves through the normal editor rules.
  const detail: any = await menuAction(f.db, 'owner', {action: 'menu-get', id: 'ht-import-r4'});
  assert.equal(detail.recipe.menuInfo.deliveroo[0].price, 14.5);
  await menuAction(f.db, 'owner', {action: 'menu-save', recipe: {...detail.recipe, name: 'Chicken Katsu Curry'}, expectedVersion: 1, requestId: 'edit1'});
  assert.equal(f.data.get('menu_recipes/ht-import-r4').menuInfo.prices[0].price, 13.6);
});

test('run rejects unknown codes and oversized batches', async () => {
  const f = fixture();
  await assert.rejects(menuImportAction(f.db, 'owner', {action: 'menu-import-run', codes: ['NOT-REAL']}, f.fetcher), /not part of this import/);
  await assert.rejects(menuImportAction(f.db, 'owner', {action: 'menu-import-run', codes: importItems().slice(0, 16).map(i => i.code)}, f.fetcher), /up to 15/);
  await assert.rejects(menuImportAction(f.db, 'owner', {action: 'menu-import-run', codes: []}, f.fetcher), /up to 15/);
});

test('menu details are validated and cannot carry oversized or malformed data', () => {
  const base = importRecipe(item('S1'), '');
  assert.throws(() => validateRecipe({...base, menuInfo: {...base.menuInfo, prices: [{label: 'x', price: -1}]}}), /Menu prices/);
  assert.throws(() => validateRecipe({...base, menuInfo: {...base.menuInfo, deliveroo: Array(6).fill(base.menuInfo!.deliveroo[0])}}), /invalid/);
  assert.throws(() => validateRecipe({...base, ingredients: [{...base.ingredients[0], referenceCost: -2}]}), /Reference costs/);
  assert.equal(validateRecipe({...base, menuInfo: undefined}).menuInfo, null);
});
