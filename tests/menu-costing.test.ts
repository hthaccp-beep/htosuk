import test from 'node:test';
import assert from 'node:assert/strict';
import {menuAction} from '../server/menu-service.ts';
import {menuImportAction} from '../server/menu-import.ts';
import {createFakeDb} from '../scripts/menu-fake-db.ts';
import {parseSpecDraft, openaiSpecReader, openaiSpecRequest, openaiSpecSchema, specAIAvailable} from '../server/menu-spec-ai.ts';
import {convert, costChanged, costLine, guessContents, ingredientKey, margins, priceImpact, summariseDish, type IngredientMatch} from '../shared/menu-costing.ts';

// Synthetic accounts, products and prices only.
const P = (x: any) => new Map([['p-rice', x]]);
const match = (over: Partial<IngredientMatch> = {}): IngredientMatch => ({key: 'rice', name: 'Rice', productId: 'p-rice', supplierId: 's1', productName: 'Test rice 10kg',
  supplierName: 'Test supplier', itemCode: 'R1', packSize: '10kg', basis: 'pack', contains: 10, containsUnit: 'kg', yieldPercent: 100, updatedAt: '', updatedByName: '', ...over});

test('units convert within a kind only', () => {
  assert.equal(convert(1.5, 'kg', 'g'), 1500);
  assert.equal(convert(250, 'ml', 'l'), 0.25);
  assert.equal(convert(2, 'each', 'portion'), 2);
  assert.equal(convert(1, 'g', 'ml'), null);
});

test('pack sizes are read as a suggestion', () => {
  assert.deepEqual(guessContents('10kg'), {contains: 10, unit: 'kg'});
  assert.deepEqual(guessContents('6 x 2 L'), {contains: 12, unit: 'l'});
  assert.deepEqual(guessContents('12x500g'), {contains: 6000, unit: 'g'});
  assert.deepEqual(guessContents('50pcs'), {contains: 50, unit: 'each'});
  assert.deepEqual(guessContents('70cl'), {contains: 700, unit: 'ml'});
  assert.equal(guessContents('box'), null);
});

test('a line is costed from the approved price, with yield, and falls back to the sheet', () => {

  const live = costLine({name: 'Rice', quantity: 300, unit: 'g', referenceCost: 0.44}, match(), P({packPrice: 15, active: true}));
  assert.equal(live.source, 'live');
  assert.ok(Math.abs(live.cost! - 0.45) < 1e-9);
  const trimmed = costLine({name: 'Rice', quantity: 300, unit: 'g'}, match({yieldPercent: 50}), P({packPrice: 15, active: true}));
  assert.ok(Math.abs(trimmed.cost! - 0.9) < 1e-9);
  const unmatched = costLine({name: 'Rice', quantity: 300, unit: 'g', referenceCost: 0.44}, undefined, new Map());
  assert.equal(unmatched.source, 'sheet'); assert.equal(unmatched.cost, 0.44); assert.match(unmatched.problem, /Not matched/);
  const noPrice = costLine({name: 'Rice', quantity: 300, unit: 'g', referenceCost: 0.44}, match({basis: 'case'}), P({packPrice: 15, casePrice: null, active: true}));
  assert.equal(noPrice.source, 'sheet'); assert.match(noPrice.problem, /no approved case price/);
  const inactive = costLine({name: 'Rice', quantity: 300, unit: 'g'}, match(), P({packPrice: 15, active: false}));
  assert.equal(inactive.source, 'none'); assert.match(inactive.problem, /inactive/);
  const wrongKind = costLine({name: 'Rice', quantity: 300, unit: 'ml'}, match(), P({packPrice: 15, active: true}));
  assert.match(wrongKind.problem, /uses ml but the product is costed in kg/);
});

test('a line with no unit uses the unit chosen on the match', () => {
  const blank = {name: 'Rice', quantity: 300, unit: '', referenceCost: 0.44};
  assert.match(costLine(blank, match(), P({packPrice: 15, active: true})).problem, /unit is missing/);
  const set = costLine(blank, match({recipeUnit: 'g'}), P({packPrice: 15, active: true}));
  assert.equal(set.source, 'live'); assert.ok(Math.abs(set.cost! - 0.45) < 1e-9);
});

test('margins take VAT and Deliveroo commission off the menu price', () => {
  const table = margins(3, 12)!; // £12 inc VAT = £10 net
  assert.ok(Math.abs(table.net - 10) < 1e-9); assert.ok(Math.abs(table.costPercent - 30) < 1e-9); assert.ok(Math.abs(table.gpPercent - 70) < 1e-9);
  const roo = margins(3, 12, 25)!; // £10 net less 25%
  assert.ok(Math.abs(roo.net - 7.5) < 1e-9); assert.ok(Math.abs(roo.gpPercent - 60) < 1e-9);
  assert.equal(margins(null, 12), null); assert.equal(margins(3, 0), null);
});

test('a dish has a total cost only when every line is costed, and small moves are not alerts', () => {
  const recipe = {id: 'd', code: 'D1', name: 'Test dish', category: 'Test', kind: 'dish' as const, ingredients: [{name: 'Rice', quantity: 300, unit: 'g'}, {name: 'Salt', quantity: 1, unit: 'g'}]};
  const matches = new Map([[ingredientKey('Rice'), match()]]);
  const products = new Map([['p-rice', {packPrice: 15, active: true}]]);
  const partial = summariseDish(recipe, matches, products);
  assert.equal(partial.cost, null); assert.equal(partial.liveLines, 1); assert.equal(partial.missingLines, 1);
  const full = summariseDish({...recipe, ingredients: [recipe.ingredients[0], {name: 'Salt', quantity: 1, unit: 'g', referenceCost: 0.01}]}, matches, products);
  assert.ok(Math.abs(full.cost! - 0.46) < 1e-9); assert.equal(full.sheetLines, 1);
  assert.equal(costChanged(2, 2.05), false); assert.equal(costChanged(2, 2.1), true); assert.equal(costChanged(1, 1.06), true); assert.equal(costChanged(null, 1), false);
});

function fixture() {
  const data = new Map<string, any>(Object.entries({
    'users/owner': {role: 'CREATOR', active: true, displayName: 'Test owner'},
    'users/menu-only': {role: 'STAFF', active: true, allBranches: true, permissionMode: 'CUSTOM', customPermissions: ['view_menu_recipes', 'edit_menu_recipes']},
    'settings/role_permissions': {map: {}},
    'suppliers/s1': {name: 'Test supplier', active: true},
    'products/p-rice': {name: 'Test sushi rice 20kg', supplierId: 's1', itemCode: 'TR20', packSize: '20kg', packPrice: 30, casePrice: 30, active: true},
    'products/p-old': {name: 'Old product', supplierId: 's1', active: false, packPrice: 1}
  }));
  return {data, ...createFakeDb(data)};
}
const run = (db: any, uid: string, body: any): Promise<any> => menuAction(db, uid, body);

test('costing needs permission to view prices', async () => {
  const {db} = fixture();
  await assert.rejects(run(db, 'menu-only', {action: 'menu-costing-get'}), /permission to view prices/);
  await assert.rejects(run(db, 'menu-only', {action: 'menu-ingredient-match-save', name: 'Rice', match: {}}), /permission to view prices/);
});

test('matching an ingredient costs every imported dish that uses it, and price moves are flagged', async () => {
  const {db, data} = fixture();
  process.env.HTOS_MENU_IMPORT_OFFLINE = '1';
  await menuImportAction(db, 'owner', {action: 'menu-import-run', codes: ['D1', 'D3', 'R4']}, async () => null);
  const first = await run(db, 'owner', {action: 'menu-costing-get'});
  assert.equal(first.refreshed, true);
  assert.equal(first.snapshot.dishes.length, 3);
  const list = await run(db, 'owner', {action: 'menu-ingredients-list'});
  const rice = list.ingredients.find((i: any) => i.name === '1 don sushi rice');
  assert.equal(rice.uses, 2); assert.ok(rice.blankUnits > 0);
  const matchedLater = () => run(db, 'owner', {action: 'menu-ingredients-list'}).then(l => l.ingredients.find((i: any) => i.name === rice.name));

  await assert.rejects(run(db, 'owner', {action: 'menu-ingredient-match-save', name: rice.name, match: {productId: 'p-old', basis: 'pack', contains: 1, containsUnit: 'kg'}}), /active catalogue product/);
  await assert.rejects(run(db, 'owner', {action: 'menu-ingredient-match-save', name: rice.name, match: {productId: 'p-rice', basis: 'tub', contains: 20, containsUnit: 'kg'}}), /pack or the case/);
  await assert.rejects(run(db, 'owner', {action: 'menu-ingredient-match-save', name: rice.name, match: {productId: 'p-rice', basis: 'pack', contains: 0, containsUnit: 'kg'}}), /Pack contents/);
  const saved = await run(db, 'owner', {action: 'menu-ingredient-match-save', name: rice.name, match: {productId: 'p-rice', basis: 'pack', contains: 20, containsUnit: 'kg', recipeUnit: 'g', yieldPercent: 100}});
  assert.equal(saved.match.supplierName, 'Test supplier'); assert.equal(saved.match.recipeUnit, 'g');

  const second = await run(db, 'owner', {action: 'menu-costing-get', refresh: true});
  const d1 = second.snapshot.dishes.find((d: any) => d.code === 'D1');
  const line = d1.lines.find((l: any) => l.name === '1 don sushi rice');
  assert.equal(line.source, 'live'); assert.ok(Math.abs(line.cost - 0.45) < 1e-9); // 300 g of £30 / 20 kg
  assert.ok(d1.cost != null, 'D1 is fully costed from the sheet plus the live rice line');
  assert.equal(line.unit, 'g'); assert.ok((await matchedLater()).blankUnits > 0, 'the recipe-unit choice stays offered after matching');

  data.set('products/p-rice', {...data.get('products/p-rice'), packPrice: 60});
  const third = await run(db, 'owner', {action: 'menu-costing-get', refresh: true});
  const moved = third.snapshot.changes.find((c: any) => c.code === 'D1');
  assert.ok(moved && moved.after > moved.before); assert.deepEqual(moved.ingredients, ['1 don sushi rice']);
  assert.ok([...data.keys()].some(k => k.startsWith('menu_costing_changes/')));

  const cached = await run(db, 'owner', {action: 'menu-costing-get'});
  assert.equal(cached.refreshed, false, 'the saved sheet opens without recalculating');
  await run(db, 'owner', {action: 'menu-ingredient-match-clear', name: rice.name});
  assert.equal(data.has(`menu_ingredient_matches/${rice.key}`), false);
});

test('targets are validated', async () => {
  const {db} = fixture();
  await assert.rejects(run(db, 'owner', {action: 'menu-costing-settings', settings: {targetGp: 120, deliverooCommission: 0}}), /Target GP/);
  const ok = await run(db, 'owner', {action: 'menu-costing-settings', settings: {targetGp: 68, deliverooCommission: 30}});
  assert.deepEqual(ok.settings, {targetGp: 68, deliverooCommission: 30});
});

test('an alternative supplier product is used only when the main one cannot be priced, and a cheaper one is pointed out', () => {
  const alt = {productId: 'p-alt', supplierId: 's2', productName: 'Other rice 5kg', supplierName: 'Second supplier', itemCode: 'A1', packSize: '5kg', basis: 'pack' as const, contains: 5, containsUnit: 'kg' as const};
  const m = match({alternatives: [alt]});
  const line = {name: 'Rice', quantity: 300, unit: 'g'};
  const main = costLine(line, m, new Map([['p-rice', {packPrice: 15, active: true}], ['p-alt', {packPrice: 5, active: true}]]));
  assert.equal(main.productName, 'Test rice 10kg'); assert.ok(Math.abs(main.cost! - 0.45) < 1e-9);
  assert.equal(main.cheaper?.productName, 'Other rice 5kg'); assert.ok(Math.abs(main.cheaper!.cost - 0.3) < 1e-9);
  const fallback = costLine(line, m, new Map([['p-rice', {packPrice: null, active: true}], ['p-alt', {packPrice: 5, active: true}]]));
  assert.equal(fallback.usedAlternative, 'Other rice 5kg'); assert.equal(fallback.source, 'live');
  assert.match(fallback.problem, /no approved pack price\. Using alternative Other rice 5kg \(Second supplier\)/);
  const none = costLine({...line, referenceCost: 0.4}, m, new Map([['p-alt', {packPrice: 5, active: false}]]));
  assert.equal(none.source, 'sheet'); assert.match(none.problem, /missing or inactive/);
});

test('alternatives are saved on the match, and an approved price change refreshes the costing sheet', async () => {
  const {db, data} = fixture();
  data.set('suppliers/s2', {name: 'Second supplier', active: true});
  data.set('products/p-alt', {name: 'Other rice 5kg', supplierId: 's2', packSize: '5kg', packPrice: 5, active: true});
  await assert.rejects(run(db, 'owner', {action: 'menu-ingredient-alternative-save', name: 'Rice', match: {productId: 'p-alt', basis: 'pack', contains: 5, containsUnit: 'kg'}}), /main supplier product first/);
  await run(db, 'owner', {action: 'menu-ingredient-match-save', name: 'Rice', match: {productId: 'p-rice', basis: 'pack', contains: 20, containsUnit: 'kg', yieldPercent: 100}});
  await assert.rejects(run(db, 'owner', {action: 'menu-ingredient-alternative-save', name: 'Rice', match: {productId: 'p-rice', basis: 'pack', contains: 20, containsUnit: 'kg'}}), /already the main/);
  const withAlt = await run(db, 'owner', {action: 'menu-ingredient-alternative-save', name: 'Rice', match: {productId: 'p-alt', basis: 'pack', contains: 5, containsUnit: 'kg'}});
  assert.deepEqual(withAlt.match.alternatives.map((a: any) => [a.productId, a.supplierName]), [['p-alt', 'Second supplier']]);
  const again = await run(db, 'owner', {action: 'menu-ingredient-match-save', name: 'Rice', match: {productId: 'p-rice', basis: 'case', contains: 20, containsUnit: 'kg', yieldPercent: 100}});
  assert.equal(again.match.alternatives.length, 1, 'changing the main match keeps the alternatives');
  const removed = await run(db, 'owner', {action: 'menu-ingredient-alternative-remove', name: 'Rice', productId: 'p-alt'});
  assert.equal(removed.match.alternatives.length, 0);

  const first = await run(db, 'owner', {action: 'menu-costing-get'});
  assert.equal(first.refreshed, true);
  assert.equal((await run(db, 'owner', {action: 'menu-costing-get'})).refreshed, false);
  await new Promise(r => setTimeout(r, 5));
  data.set('price_history/ph_1', {productId: 'p-rice', approvedAt: new Date().toISOString(), status: 'ACTIVE'});
  await new Promise(r => setTimeout(r, 5));
  assert.equal((await run(db, 'owner', {action: 'menu-costing-get'})).refreshed, true, 'a newer approved price change triggers a recalculation');
  assert.equal((await run(db, 'owner', {action: 'menu-costing-get'})).refreshed, false);
});

test('an AI spec draft is cleaned: unknown stays unknown and nothing unexpected gets through', () => {
  const draft = parseSpecDraft(JSON.stringify({allergens: [{allergen: 'Milk', contains: 'yes', mayContain: 'yes'}, {allergen: 'Peanuts', contains: 'no', mayContain: 'yes'},
    {allergen: 'Celery', contains: 'probably', mayContain: 'no'}, {allergen: 'Not an allergen', contains: 'yes', mayContain: 'yes'}], vegan: 'no', vegetarian: 'maybe', evidence: 'Allergens: MILK.\u0007'}), 'test-model');
  assert.deepEqual(draft.allergens.Milk, {contains: 'yes', mayContain: ''});
  assert.deepEqual(draft.allergens.Peanuts, {contains: 'no', mayContain: 'yes'});
  assert.deepEqual(draft.allergens.Celery, {contains: '', mayContain: 'no'});
  assert.deepEqual(draft.allergens.Fish, {contains: '', mayContain: ''});
  assert.equal(draft.vegan, 'no'); assert.equal(draft.vegetarian, '');
  assert.equal(draft.evidence, 'Allergens: MILK.');
  assert.deepEqual(draft.facts, {productName: '', documentDate: '', shelfLife: '', storage: '', ingredients: ''});
  const facts = parseSpecDraft(JSON.stringify({allergens: [], evidence: '', shelfLife: '12 months unopened', storage: 'Ambient, below 25°C\u0000', ingredients: 'Rice, water', productName: 42}), 'm').facts;
  assert.deepEqual(facts, {productName: '', documentDate: '', shelfLife: '12 months unopened', storage: 'Ambient, below 25°C', ingredients: 'Rice, water'});
  assert.throws(() => parseSpecDraft('not json', 'm'), /could not be read/);
});

test('Read with AI drafts allergens from a stored PDF spec without saving anything', async () => {
  const {db, data} = fixture();
  data.set('users/viewer', {role: 'STAFF', active: true, allBranches: true, allSuppliers: true, permissionMode: 'CUSTOM', customPermissions: ['view_menu_recipes']});
  const pdf = Buffer.from('%PDF-1.4\n% synthetic test specification\n').toString('base64');
  await run(db, 'owner', {action: 'menu-spec-upload', requestId: 'spec-1', productId: 'p-rice', fileName: 'rice-spec.pdf', base64: pdf, specificationDate: '2026-01-01', note: ''});
  const seen: any[] = [];
  const reader = async (file: any) => {seen.push(file); return {text: JSON.stringify({allergens: [{allergen: 'Cereals containing gluten', contains: 'no', mayContain: 'yes'}], evidence: 'May contain gluten.'}), model: 'fake'};};
  const result: any = await menuAction(db, 'owner', {action: 'menu-review-draft', productId: 'p-rice', id: 'spec-1'}, reader);
  assert.equal(seen[0].mime, 'application/pdf'); assert.equal(seen[0].base64, pdf);
  assert.deepEqual(result.draft.allergens['Cereals containing gluten'], {contains: 'no', mayContain: 'yes'});
  assert.equal(data.has('menu_spec_reviews/p-rice'), false, 'the draft is not saved as a review');
  assert.equal([...data.keys()].filter(k => k.startsWith('menu_ai_usage/')).length, 1);
  await assert.rejects(menuAction(db, 'viewer', {action: 'menu-review-draft', productId: 'p-rice', id: 'spec-1'}, reader), /cannot review allergens/);
  await assert.rejects(menuAction(db, 'owner', {action: 'menu-review-draft', productId: 'p-rice', id: 'missing'}, reader), /not attached/);
  assert.equal(seen.length, 1);
});

test('a proposed price shows which dishes move, their GP against target, and a cheaper option', () => {
  const alt = {productId: 'p-alt', supplierId: 's2', productName: 'Other rice 5kg', supplierName: 'Second supplier', itemCode: 'A1', packSize: '5kg', basis: 'pack' as const, contains: 5, containsUnit: 'kg' as const};
  const m = match({key: ingredientKey('Rice'), alternatives: [alt]});
  const products = new Map([['p-rice', {packPrice: 15, casePrice: 15, active: true}], ['p-alt', {packPrice: 4, active: true}]]);
  const dish = (code: string, price: number | null, extra: {name: string; quantity: number; unit: string; referenceCost?: number}[] = []) => summariseDish(
    {id: code, code, name: 'Dish ' + code, category: 'Test', kind: 'dish', ingredients: [{name: 'Rice', quantity: 300, unit: 'g'}, ...extra],
      menuInfo: price == null ? null : {prices: [{label: 'Table', price}], deliveroo: []}}, new Map([[m.key, m]]), products);
  const d1 = dish('D1', 3.6, [{name: 'Salmon', quantity: 1, unit: 'each', referenceCost: 0.55}]); // £1.00 cost, £3.00 net → 66.7% GP
  const d2 = dish('D2', null);
  const d3 = dish('D3', 12, [{name: 'Unknown', quantity: 1, unit: 'g'}]); // not fully costed
  const other = summariseDish({id: 'X', code: 'X1', name: 'No rice', category: 'Test', kind: 'dish', ingredients: [{name: 'Salt', quantity: 1, unit: 'g', referenceCost: 0.01}]}, new Map(), products);
  const impact = priceImpact([d1, d2, d3, other], [m], 'p-rice', products, {packPrice: 30, casePrice: null}, 60, '2026-12-06T10:00:00Z');
  assert.deepEqual(impact.dishes.map(d => d.code), ['D1', 'D2']);
  assert.equal(impact.incomplete, 1);
  const first = impact.dishes[0];
  assert.ok(Math.abs(first.before - 1.0) < 1e-9 && Math.abs(first.after - 1.45) < 1e-9);
  assert.ok(Math.abs(first.gpBefore! - (100 - 1 / 3 * 100)) < 1e-9);
  assert.equal(first.belowTarget, true); assert.deepEqual(first.ingredients, ['Rice']);
  assert.equal(first.cheaper[0].productName, 'Other rice 5kg'); assert.ok(Math.abs(first.cheaper[0].saving - (0.9 - 0.24)) < 1e-9);
  assert.equal(impact.dishes[1].gpAfter, null); assert.equal(impact.dishes[1].belowTarget, false);
  assert.equal(products.get('p-rice')!.packPrice, 15, 'the catalogue map is not changed');
});

test('the price review preview reads the saved sheet and writes nothing', async () => {
  const {db, data} = fixture();
  await run(db, 'owner', {action: 'menu-ingredient-match-save', name: 'Rice', match: {productId: 'p-rice', basis: 'pack', contains: 20, containsUnit: 'kg', recipeUnit: 'g', yieldPercent: 100}});
  const empty = await run(db, 'owner', {action: 'menu-costing-impact', productId: 'p-rice', newPackPrice: 40});
  assert.deepEqual(empty.impact.dishes, []);
  data.set('menu_costing/current', {calculatedAt: '2026-12-06T10:00:00Z', calculatedByName: 'Test', changes: [], recipesRead: 1,
    dishes: [summariseDish({id: 'r1', code: 'D9', name: 'Rice bowl', category: 'Test', kind: 'dish', ingredients: [{name: 'Rice', quantity: 400, unit: 'g'}], menuInfo: {prices: [{label: 'Table', price: 6}], deliveroo: []}},
      new Map([[ingredientKey('Rice'), data.get(`menu_ingredient_matches/${ingredientKey('Rice')}`)]]), new Map([['p-rice', {packPrice: 30, active: true}]]))]});
  const before = new Map(data);
  const result = await run(db, 'owner', {action: 'menu-costing-impact', productId: 'p-rice', newPackPrice: 40, newCasePrice: null});
  assert.equal(result.impact.dishes.length, 1);
  assert.ok(Math.abs(result.impact.dishes[0].before - 0.6) < 1e-9 && Math.abs(result.impact.dishes[0].after - 0.8) < 1e-9);
  assert.deepEqual([...data.keys()].sort(), [...before.keys()].sort());
  await assert.rejects(run(db, 'menu-only', {action: 'menu-costing-impact', productId: 'p-rice', newPackPrice: 40}), /permission to view prices/);
  await assert.rejects(run(db, 'owner', {action: 'menu-costing-impact', productId: 'p-rice', newPackPrice: -1}), /between 0/);
});

test('spec AI uses the invoice OpenAI key: PDFs as files, photos as images, strict schema', async () => {
  assert.equal(specAIAvailable({} as any), false);
  assert.equal(specAIAvailable({HTOS_INVOICE_OPENAI_API_KEY: 'not-a-key'} as any), false);
  assert.equal(specAIAvailable({HTOS_INVOICE_OPENAI_API_KEY: 'sk-test'} as any), true);
  const check = (schema: any) => { if (schema.type === 'object') { assert.equal(schema.additionalProperties, false); assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort()); Object.values(schema.properties).forEach(check); } if (schema.items) check(schema.items); };
  check(openaiSpecSchema);
  const pdf = openaiSpecRequest({mime: 'application/pdf', base64: 'JVBERi0x', fileName: '80035 spec/../x.pdf'}) as any;
  const parts = pdf.input[0].content;
  assert.equal(parts[1].type, 'input_file'); assert.equal(parts[1].file_data, 'data:application/pdf;base64,JVBERi0x'); assert.equal(parts[1].filename.includes('/'), false);
  assert.equal(pdf.store, false); assert.equal(pdf.text.format.strict, true);
  const photo = openaiSpecRequest({mime: 'image/png', base64: 'iVBO', fileName: 'p.png'}) as any;
  assert.equal(photo.input[0].content[1].type, 'input_image'); assert.equal(photo.input[0].content[1].image_url, 'data:image/png;base64,iVBO');
  const answer = JSON.stringify({allergens: [{allergen: 'Soya', contains: 'yes', mayContain: ''}], cerealTypes: '', nutTypes: '', vegetarian: '', vegan: '', evidence: 'Soya: yes', productName: 'Sushi rice', documentDate: '', shelfLife: '18 months', storage: 'Dry', ingredients: 'Rice'});
  let sent: any;
  const fake = (async (url: string, init: any) => { sent = {url, init}; return new Response(JSON.stringify({output: [{type: 'message', content: [{type: 'output_text', text: answer}]}]}), {status: 200}); }) as any;
  const read = await openaiSpecReader('sk-test', fake)({mime: 'application/pdf', base64: 'JVBERi0x', fileName: 'a.pdf'});
  assert.equal(sent.url, 'https://api.openai.com/v1/responses'); assert.equal(sent.init.headers.Authorization, 'Bearer sk-test');
  const draft = parseSpecDraft(read.text, read.model);
  assert.equal(draft.allergens.Soya.contains, 'yes'); assert.equal(draft.facts.shelfLife, '18 months');
  const failing = (async () => new Response('{"error":{"message":"secret detail"}}', {status: 401})) as any;
  await assert.rejects(openaiSpecReader('sk-test', failing)({mime: 'application/pdf', base64: 'JVBERi0x', fileName: 'a.pdf'}), (e: any) => e.status === 503 && !/secret/.test(e.message));
  const refusing = (async () => new Response(JSON.stringify({output: [{type: 'message', content: [{type: 'refusal', refusal: 'no'}]}]}), {status: 200})) as any;
  await assert.rejects(openaiSpecReader('sk-test', refusing)({mime: 'image/png', base64: 'iVBO', fileName: 'p.png'}), /unavailable/);
});
