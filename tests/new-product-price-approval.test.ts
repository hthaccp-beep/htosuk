import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newProductPricesNeedApproval, splitNewProductPrices } from '../shared/new-product-pricing.ts';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('only the workspace owner sets a new product price directly', () => {
  assert.equal(newProductPricesNeedApproval({ role: 'CREATOR' }), false);
  for (const role of ['GM', 'MANAGER', 'STAFF', undefined]) assert.equal(newProductPricesNeedApproval({ role }), true, String(role));
  assert.equal(newProductPricesNeedApproval(null), true);
});

test('a new product is saved with no price fields and its prices become the proposal', () => {
  const { product, proposal } = splitNewProductPrices({ id: 'p1', name: 'Rice', casePrice: 24.5, packPrice: 1.2 });
  assert.deepEqual(product, { id: 'p1', name: 'Rice' });
  assert.ok(!('casePrice' in product) && !('packPrice' in product), 'price keys are removed, not set to null');
  assert.deepEqual(proposal, { newCasePrice: 24.5, newPackPrice: 1.2 });
});

test('blank or £0 prices mean unknown, so nothing is proposed for them', () => {
  assert.equal(splitNewProductPrices({ id: 'p', casePrice: 0, packPrice: 0 }).proposal, null);
  assert.equal(splitNewProductPrices({ id: 'p' }).proposal, null);
  assert.deepEqual(splitNewProductPrices({ id: 'p', casePrice: 0, packPrice: 2 }).proposal, { newPackPrice: 2 });
  assert.deepEqual(splitNewProductPrices({ id: 'p', casePrice: '12.345' }).proposal, { newCasePrice: 12.35 });
  assert.equal(splitNewProductPrices({ id: 'p', casePrice: -5, packPrice: 'abc' }).proposal, null);
});

test('database rules refuse a priced product created by anyone but the owner', () => {
  const rules = read('firestore.rules');
  const block = rules.slice(rules.indexOf('match /products/{doc}'), rules.indexOf('match /categories/{doc}'));
  assert.match(block, /allow create:[\s\S]*hasActiveRole\('CREATOR'\) \|\| !request\.resource\.data\.keys\(\)\.hasAny\(\['casePrice','packPrice'\]\)/);
});

test('the app saves non-owner products unpriced and proposes the price through the server', () => {
  const store = read('store.ts');
  const add = store.slice(store.indexOf('  addProduct: async (product) => {'), store.indexOf('  updateProduct: async'));
  assert.match(add, /newProductPricesNeedApproval\(store\.currentUser\)/);
  assert.match(add, /splitNewProductPrices\(finalProduct\)/);
  assert.match(add, /action: 'PROPOSE_NOTICE'/);
  assert.ok(add.indexOf("setDoc(doc(db, 'products'") < add.indexOf('PROPOSE_NOTICE'), 'the product must exist before its price is proposed');
  const resolve = store.slice(store.indexOf('  resolveNewItem: async'), store.indexOf('  rejectNewItem: async'));
  assert.ok(resolve.indexOf("status: 'ADDED'") < resolve.indexOf('if (proposalError) throw proposalError'), 'an invoice item is marked added even if only the proposal failed, so it is not added twice');
});

test('anyone allowed to add new items may propose their price', () => {
  assert.match(read('api/admin/price-change.ts'), /proposing\?\([^;]*'manage_new_items'/);
});
