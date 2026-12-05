// Local Menu & Recipes preview: `npx tsx scripts/menu-preview-server.ts`, then open http://127.0.0.1:3017/tests/menu-preview.html
// Runs the real server rules (server/menu-service.ts) against an in-memory store of synthetic records.
// No Firebase, no live HTOS data, no network calls. Data resets when the server stops.
import express from 'express';
import react from '@vitejs/plugin-react';
import {createServer} from 'vite';
import {menuAction} from '../server/menu-service.ts';
import {createFakeDb} from './menu-fake-db.ts';
import {MENU_ALLERGENS} from '../shared/menu-allergens.ts';
import {chickenKatsuCurryExample, katsuCurrySauceExample} from '../shared/menu-recipes.ts';

const access = ['view_menu_recipes','edit_menu_recipes','approve_menu_recipes','manage_product_specs','approve_menu_allergens'];
process.env.HTOS_MENU_IMPORT_OFFLINE = '1';
const data = new Map<string, any>(Object.entries({
  'users/chef': {role:'STAFF', active:true, allBranches:true, allSuppliers:true, displayName:'Preview chef', permissionMode:'CUSTOM', customPermissions:access},
  'users/manager': {role:'STAFF', active:true, allBranches:true, allSuppliers:true, displayName:'Preview manager', permissionMode:'CUSTOM', customPermissions:access},
  'users/owner': {role:'CREATOR', active:true, displayName:'Preview owner'},
  'users/viewer': {role:'STAFF', active:true, allBranches:true, allSuppliers:true, displayName:'Preview viewer', permissionMode:'CUSTOM', customPermissions:['view_menu_recipes']},
  'settings/role_permissions': {map:{}},
  'suppliers/demo-frozen': {name:'Demo Frozen Foods (preview)', active:true},
  'suppliers/demo-dry': {name:'Demo Dry Goods (preview)', active:true},
  'products/demo-chicken': {name:'Demo breaded chicken fillet (preview)', itemCode:'DEMO-CHK', supplierId:'demo-frozen', active:true, packSize:'5 × 2 kg', casePrice:42, packPrice:8.6, allowedBranchIds:[]},
  'products/demo-rice': {name:'Demo plain rice (preview)', itemCode:'DEMO-RICE', supplierId:'demo-dry', active:true, packSize:'20 kg', casePrice:31.5, packPrice:31.5, allowedBranchIds:[]},
  'products/demo-curry': {name:'Demo curry sauce mix (preview)', itemCode:'DEMO-CURRY', supplierId:'demo-dry', active:true, packSize:'1 kg', casePrice:54, packPrice:9, allowedBranchIds:[]},
  'products/demo-rice-b': {name:'Demo sushi rice, second supplier (preview)', itemCode:'DEMO-RICE-B', supplierId:'demo-frozen', active:true, packSize:'10 kg', casePrice:13.5, packPrice:13.5, allowedBranchIds:[]},
  'products/demo-salmon': {name:'Demo salmon fillet (preview)', itemCode:'DEMO-SAL', supplierId:'demo-frozen', active:true, packSize:'1 kg', casePrice:19.8, packPrice:19.8, allowedBranchIds:[]},
}));
const {db} = createFakeDb(data);
let n = 0;
const call = (uid: string, body: any) => menuAction(db, uid, {requestId:`seed${++n}`, ...body});
const pdf = Buffer.from('%PDF-1.4\n% Synthetic preview specification. Not a supplier document.\n').toString('base64');

// Seed: the Katsu sauce and R4 drafts, with a reviewed specification for the chicken only, so the preview
// shows both a reviewed product and the unknowns that block allergen approval.
async function seed() {
  await call('chef', {action:'menu-spec-upload', requestId:'demo-chicken-spec', productId:'demo-chicken', fileName:'demo-chicken-specification.pdf', base64:pdf, specificationDate:'2025-03-12', note:'Synthetic preview file'});
  const allergens = Object.fromEntries(MENU_ALLERGENS.map(a => [a, {contains:a === 'Cereals containing gluten' ? 'yes' : 'no', mayContain:'no'}]));
  await call('chef', {action:'menu-review-save', productId:'demo-chicken', expectedRevision:0, review:{specificationId:'demo-chicken-spec', allergens, cerealTypes:'Wheat', confirmed:true, notes:'Preview data only.'}});
  const sauce = katsuCurrySauceExample();
  sauce.ingredients[0] = {...sauce.ingredients[0], preferred:{productId:'demo-curry', supplierId:'demo-dry', productName:'', supplierName:'', itemCode:'', packSize:'', note:''}};
  await call('chef', {action:'menu-save', recipe:sauce, expectedVersion:0});
  const dish = chickenKatsuCurryExample(sauce.id);
  dish.ingredients[1] = {...dish.ingredients[1], preferred:{productId:'demo-chicken', supplierId:'demo-frozen', productName:'', supplierName:'', itemCode:'', packSize:'', note:''}};
  await call('chef', {action:'menu-save', recipe:dish, expectedVersion:0});
}

// Preview stand-in for "Read with AI": no AI call, a fixed synthetic answer.
const previewReader = async () => ({model: 'preview', text: JSON.stringify({
  allergens: [{allergen: 'Cereals containing gluten', contains: 'yes', mayContain: ''}, {allergen: 'Soya', contains: 'yes', mayContain: ''}, {allergen: 'Sesame', contains: 'no', mayContain: 'yes'},
    {allergen: 'Milk', contains: 'no', mayContain: 'no'}, {allergen: 'Eggs', contains: 'no', mayContain: 'no'}, {allergen: 'Peanuts', contains: 'no', mayContain: 'no'}],
  cerealTypes: 'Wheat', vegetarian: 'yes', vegan: '', evidence: 'Preview only. "Contains: Wheat, Soya." "May contain: Sesame." Milk, egg and peanut marked No in the allergen table.'})});
const app = express();
app.use(express.json({limit:'5mb'}));
app.post('/api/menu-preview', async (req, res) => {
  try { res.json(await menuAction(db, String(req.body?.uid || 'chef'), req.body?.body, previewReader)); }
  catch (e: any) { res.status(e.status || 500).json({error:e.message}); }
});
const vite = await createServer({configFile:false, root:process.cwd(), plugins:[react()], css:{postcss:{plugins:[]}}, server:{middlewareMode:true}, appType:'spa'});
app.use(vite.middlewares);
await seed();
app.listen(3017, '127.0.0.1', () => console.log('Menu preview: http://127.0.0.1:3017/tests/menu-preview.html (synthetic data only)'));
