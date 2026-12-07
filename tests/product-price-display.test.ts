import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogueListPrice} from '../shared/product-price-display.ts';

test('box price is shown when the item has one',()=>{
 assert.deepEqual(catalogueListPrice({casePrice:24,packPrice:2}),{amount:24});
 assert.deepEqual(catalogueListPrice({casePrice:24,unitType:'CASE_ONLY'}),{amount:24});
});

test('bottle-only items with £0 or no box price show the unit price',()=>{
 assert.deepEqual(catalogueListPrice({casePrice:0,packPrice:16,unitType:'PACK_ONLY'}),{amount:16,perUnit:'unit'});
 assert.deepEqual(catalogueListPrice({packPrice:16,unitType:'PACK_ONLY',packUnitName:'Bottle'}),{amount:16,perUnit:'bottle'});
 assert.deepEqual(catalogueListPrice({casePrice:30,packPrice:16,unitType:'PACK_ONLY'}),{amount:16,perUnit:'unit'});
 assert.deepEqual(catalogueListPrice({casePrice:0,packPrice:16}),{amount:16,perUnit:'unit'});
});

test('no known price shows nothing',()=>{
 assert.equal(catalogueListPrice({casePrice:0,packPrice:0}),null);
 assert.equal(catalogueListPrice({casePrice:0,packPrice:5,unitType:'CASE_ONLY'}),null);
});
