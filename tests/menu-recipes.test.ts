import test from 'node:test';
import assert from 'node:assert/strict';
import {menuAction} from '../server/menu-service.ts';
import {createFakeDb} from '../scripts/menu-fake-db.ts';
import {validateRecipe,validateSpecification} from '../server/menu-validation.ts';
import {recipeGaps,katsuCurrySauceExample,chickenKatsuCurryExample} from '../shared/menu-recipes.ts';

function fixture() {
  const data=new Map<string,any>(Object.entries({
    'users/owner':{role:'CREATOR',active:true,displayName:'Test owner'},
    'users/editor':{role:'STAFF',active:true,allBranches:true,supplierIds:['s1','s2'],permissionMode:'CUSTOM',customPermissions:['view_menu_recipes','edit_menu_recipes','manage_product_specs']},
    'users/viewer':{role:'STAFF',active:true,allBranches:true,permissionMode:'CUSTOM',customPermissions:['view_menu_recipes']},
    'users/operations':{role:'STAFF',active:true,allBranches:true},
    'users/manager':{role:'GM',active:true,displayName:'Test manager'},
    'users/allergen':{role:'STAFF',active:true,allBranches:true,permissionMode:'CUSTOM',customPermissions:['view_menu_recipes','approve_menu_allergens']},
    'settings/role_permissions':{map:{}},
    'suppliers/s1':{name:'Synthetic Supplier A',active:true},'suppliers/s2':{name:'Synthetic Supplier B',active:true},
    'products/p1':{name:'Synthetic product',itemCode:'A001',supplierId:'s1',active:true,packSize:'1 kg',casePrice:19,packPrice:8,allowedBranchIds:[]},
    'products/p2':{name:'Synthetic alternative',itemCode:'B002',supplierId:'s2',active:true,packSize:'500 g',casePrice:26,allowedBranchIds:[]}
  }));
  const {db,reads,fail}=createFakeDb(data);
  const choice=(productId='p1',supplierId='s1')=>({productId,supplierId,productName:'FORGED',supplierName:'FORGED',itemCode:'FORGED',packSize:'FORGED',note:''});
  const recipe=(id='recipe1',kind='dish'):any=>({id,code:id.toUpperCase(),name:'Synthetic recipe',category:'Synthetic category',kind,photo:'',description:'Synthetic description',yieldQuantity:200,yieldUnit:'g',portions:2,portionQuantity:100,portionUnit:'g',
    ingredients:[{id:'row1',name:'Test ingredient',quantity:100,unit:'g',source:'product',preferred:choice(),alternatives:[choice('p2','s2')],preparationId:'',preparationName:'',note:''}],
    method:'Synthetic method for software testing only.',plating:'Synthetic plating.',notes:'Test data only.',sourceReference:'Synthetic fixture'});
  let number=0;
  const save=(r=recipe(),version=0,uid='owner',requestId=`save${++number}`)=>menuAction(db,uid,{action:'menu-save',recipe:r,expectedVersion:version,requestId});
  const get=(id='recipe1',uid='owner')=>menuAction(db,uid,{action:'menu-get',id}) as Promise<any>;
  const approve=async(id='recipe1',uid='owner')=>{const {recipe:r}=await get(id,uid);return menuAction(db,uid,{action:'menu-approve',id,expectedVersion:r.version,expectedDependencyHash:r.dependencyHash,requestId:`approve${++number}`});};
  const approveFully=async(id='recipe1')=>{await approve(id,'owner');return approve(id,'manager');};
  return {data,reads,db,recipe,choice,save,get,approve,approveFully,fail};
}

test('draft saves exact product identities, excludes prices, and ignores forged approval',async()=>{
  const f=fixture();await f.save({...f.recipe(),status:'approved',allergenStatus:'approved',approvedByName:'FORGED'});
  const {recipe}=await f.get();assert.equal(recipe.status,'draft');assert.equal(recipe.allergenStatus,'not_reviewed');
  assert.equal(recipe.ingredients[0].preferred.productName,'Synthetic product');assert.equal(recipe.ingredients[0].preferred.supplierName,'Synthetic Supplier A');
  assert.equal(recipe.ingredients[0].alternatives[0].supplierId,'s2');assert.equal(JSON.stringify(recipe).includes('casePrice'),false);
  assert.equal(f.data.get('products/p1').casePrice,19);
});
test('recipe approval is separate from allergen review; any edit returns to draft',async()=>{
  const f=fixture();await f.save();await f.approve();let {recipe}=await f.get();assert.equal(recipe.status,'draft');assert.equal(recipe.chefApprovedByName,'Test owner');assert.equal(recipe.approvedAt,'');
  await assert.rejects(f.approve('recipe1','owner'),/different person/);
  await f.approve('recipe1','manager');({recipe}=await f.get());assert.equal(recipe.status,'approved');assert.equal(recipe.version,3);assert.equal(recipe.approvedByName,'Test manager');assert.equal(recipe.allergenStatus,'not_reviewed');
  await assert.rejects(f.approve('recipe1','manager'),/already approved/);
  await f.save({...recipe,method:'Updated synthetic method'},3);({recipe}=await f.get());assert.equal(recipe.status,'draft');assert.equal(recipe.approvedAt,'');assert.equal(recipe.chefApprovedAt,'');assert.equal(recipe.version,4);
  assert.equal(f.data.get('menu_recipes/recipe1/versions/00000003').status,'approved');
});
test('unknown quantities stay null and incomplete recipes cannot be approved',async()=>{
  const f=fixture();const r=f.recipe();r.ingredients[0].quantity=null;r.yieldQuantity=null;await f.save(r);const {recipe}=await f.get();assert.equal(recipe.ingredients[0].quantity,null);assert.equal(recipeGaps(recipe).length,2);await assert.rejects(f.approve(),/Complete the recipe/);
  assert.throws(()=>validateRecipe({...r,portions:-1}),/Quantities/);
});
test('concurrent save conflicts, duplicate codes and changed retry payloads are rejected',async()=>{
  const f=fixture(),r=f.recipe();const body={action:'menu-save',recipe:r,expectedVersion:0,requestId:'stable'};
  const first=await menuAction(f.db,'owner',body);const snapshot=structuredClone(f.data);
  assert.deepEqual(await menuAction(f.db,'owner',body),first);assert.deepEqual(f.data,snapshot);
  await assert.rejects(menuAction(f.db,'owner',{...body,recipe:{...r,name:'Other'}}),/already used/);
  await assert.rejects(f.save({...r,name:'Concurrent'},0),/changed elsewhere/);
  await assert.rejects(f.save({...r,id:'recipe2'}),/code is already used/);
  await assert.rejects(f.save({...r,code:'CHANGED'},1),/code and type cannot change/);
});
test('failed writes commit neither recipe, version, code nor duplicate registry',async()=>{
  const f=fixture(),before=structuredClone(f.data);f.fail();await assert.rejects(f.save(),/Synthetic connection failure/);assert.deepEqual(f.data,before);await f.save();assert.equal((await f.get()).recipe.version,1);
});
test('separate workspace permissions cover view, save, approval and uploads',async()=>{
  const f=fixture();await f.save();await assert.rejects(f.get('recipe1','operations'),/does not have access/);
  await f.get('recipe1','viewer');await assert.rejects(f.save(f.recipe(),1,'viewer'),/does not have access/);
  await f.save(f.recipe(),1,'editor');await assert.rejects(f.approve('recipe1','editor'),/does not have access/);
  f.data.get('users/owner').active=false;await assert.rejects(f.get(),/does not have access/);
});
test('supplier scope, product pairing and branch restrictions cannot be bypassed',async()=>{
  const f=fixture();const r=f.recipe();r.ingredients[0].preferred.supplierId='s2';await assert.rejects(f.save(r),/changed supplier/);
  f.data.get('users/editor').supplierIds=['s1'];await assert.rejects(f.save(f.recipe(),0,'editor'),/outside your account/);
  f.data.get('products/p1').allowedBranchIds=['b2'];f.data.set('users/editor',{...f.data.get('users/editor'),supplierIds:['s1','s2'],allBranches:false,branchIds:['b1']});
  await assert.rejects(f.save(f.recipe(),0,'editor'),/branch access/);
  f.data.get('products/p1').allowedBranchIds=[];await f.save();f.data.get('users/editor').supplierIds=['s1'];
  await assert.rejects(f.save({...f.recipe(),ingredients:[]},1,'editor'),/outside your account/);
});
test('catalogue is paginated by one supplier and strips prices on the server',async()=>{
  const f=fixture();for(let i=0;i<65;i++)f.data.set(`products/test${String(i).padStart(3,'0')}`,{...f.data.get('products/p1'),name:`Synthetic ${i}`});
  const first:any=await menuAction(f.db,'viewer',{action:'menu-products',supplierId:'s1'});assert.equal(first.products.length,60);assert.ok(first.cursor);assert.equal(JSON.stringify(first).includes('casePrice'),false);assert.ok(first.products.every((p:any)=>p.supplierId==='s1'));
  const next:any=await menuAction(f.db,'viewer',{action:'menu-products',supplierId:'s1',cursor:first.cursor});assert.equal(next.products.length,6);assert.equal(next.cursor,null);
});
test('product identity and specification changes invalidate saved approval on opening',async()=>{
  const f=fixture();await f.save();await f.approveFully();assert.equal((await f.get()).sourceChanged,false);
  f.data.get('products/p1').name='Changed synthetic identity';assert.equal((await f.get()).sourceChanged,true);await assert.rejects(f.approve(),/changed/);
  const current=(await f.get()).recipe;await f.save(current,current.version);await f.approveFully();f.data.set('menu_product_evidence/p2',{revision:1});assert.equal((await f.get()).sourceChanged,true);
});
test('linked preparations are reusable, must be approved and cannot form cycles',async()=>{
  const f=fixture();const preparation=f.recipe('prep1','preparation');await f.save(preparation);
  const dish=f.recipe();dish.ingredients[0]={...dish.ingredients[0],source:'preparation',preferred:null,alternatives:[],preparationId:'prep1'};await f.save(dish);await assert.rejects(f.approve(),/linked preparation/);
  await f.approveFully('prep1');let d=(await f.get()).recipe;await f.save(d,d.version);await f.approveFully();
  const self={...preparation,ingredients:[{...dish.ingredients[0],preparationId:'prep1'}]};await assert.rejects(f.save(self,3),/circle/);
  const second={...f.recipe('prep2','preparation'),ingredients:[{...dish.ingredients[0],preparationId:'prep1'}]};await f.save(second);
  await assert.rejects(f.save({...preparation,ingredients:[{...dish.ingredients[0],preparationId:'prep2'}]},3),/circle/);
  const before=(await f.get()).sourceChanged;assert.equal(before,false);await f.save({...preparation,method:'Changed preparation'},3);assert.equal((await f.get()).sourceChanged,true);
});
test('specifications retain exact original bytes and identity with idempotent uploads',async()=>{
  const f=fixture(),base64=Buffer.from('%PDF-1.4\nSynthetic test file only.\n%%EOF').toString('base64');
  const body={action:'menu-spec-upload',requestId:'file1',productId:'p1',fileName:'synthetic-spec.pdf',base64,specificationDate:'2026-10-01',note:'Synthetic source'};
  await assert.rejects(menuAction(f.db,'viewer',body),/does not have access/);
  await menuAction(f.db,'editor',body);const snapshot=structuredClone(f.data);await menuAction(f.db,'editor',body);assert.deepEqual(f.data,snapshot);
  const download:any=await menuAction(f.db,'viewer',{action:'menu-spec-download',id:'file1',productId:'p1'});assert.equal(download.base64,base64);
  await assert.rejects(menuAction(f.db,'owner',{action:'menu-spec-download',id:'file1',productId:'p2'}),/not attached/);
  await assert.rejects(menuAction(f.db,'editor',{...body,note:'different'}),/already used/);
  assert.equal(f.data.get('menu_product_specs/file1').status,'unreviewed');assert.equal(f.data.get('menu_product_evidence/p1').revision,1);
});
test('file validation rejects renamed executables, oversized files, paths and invalid dates',()=>{
  const base={fileName:'test.pdf',base64:Buffer.from('%PDF-1.4\nSynthetic').toString('base64'),specificationDate:'',note:''};
  assert.throws(()=>validateSpecification({...base,fileName:'../test.pdf'}),/simple file name/);
  assert.throws(()=>validateSpecification({...base,base64:Buffer.from('MZbad').toString('base64')}),/contents do not match/);
  assert.throws(()=>validateSpecification({...base,fileName:'test.exe'}),/Use PDF/);
  assert.throws(()=>validateSpecification({...base,base64:Buffer.alloc(2*1024*1024+1).toString('base64')}),/2 MB|larger/);
  assert.throws(()=>validateSpecification({...base,specificationDate:'2026-02-30'}),/valid specification date/);
});
test('dish codes remain stable and a product cannot be its own alternative',()=>{
  const f=fixture(),r=f.recipe();r.ingredients[0].alternatives=[f.choice()];assert.throws(()=>validateRecipe(r),/only once/);assert.throws(()=>validateRecipe({...r,code:'../bad'}),/letters, numbers/);
});


test('separate app bootstrap exposes only authorised suppliers and menu permissions',async()=>{
  const f=fixture();f.data.get('users/editor').supplierIds=['s1'];f.data.get('users/editor').password='PRIVATE TEST VALUE';f.data.get('suppliers/s1').email='private@example.invalid';
  const result:any=await menuAction(f.db,'editor',{action:'menu-bootstrap'});
  assert.deepEqual(result.suppliers,[{id:'s1',name:'Synthetic Supplier A'}]);assert.deepEqual(result.account.permissions,['view_menu_recipes','edit_menu_recipes','manage_product_specs']);
  assert.equal(JSON.stringify(result).includes('PRIVATE TEST VALUE'),false);assert.equal(JSON.stringify(result).includes('private@example.invalid'),false);
  await assert.rejects(menuAction(f.db,'operations',{action:'menu-bootstrap'}),/does not have access/);
});

test('corrupt specification chunks are rejected on download',async()=>{
  const f=fixture();await menuAction(f.db,'owner',{action:'menu-spec-upload',requestId:'corrupt',productId:'p1',fileName:'synthetic.pdf',base64:Buffer.from('%PDF-1.4 original').toString('base64')});
  f.data.set('menu_product_specs/corrupt/chunks/0',{base64:Buffer.from('%PDF-1.4 changed').toString('base64')});
  await assert.rejects(menuAction(f.db,'owner',{action:'menu-spec-download',id:'corrupt',productId:'p1'}),/integrity check/);
});

// ---- Allergen review (Phase 1) ----
import {dishAllergenSummary,blankAllergens,MENU_ALLERGENS} from '../shared/menu-allergens.ts';
// Names the Kitchen Safety allergen matrix reads (shared/kitchen-safety.ts ALLERGENS in its draft change).
const KITCHEN_ALLERGENS=['Celery','Cereals containing gluten','Crustaceans','Eggs','Fish','Lupin','Milk','Molluscs','Mustard','Tree nuts','Peanuts','Sesame','Soya','Sulphites'];

const answers=(contains:string[]=[],may:string[]=[])=>Object.fromEntries(MENU_ALLERGENS.map(a=>[a,{contains:contains.includes(a)?'yes':'no',mayContain:may.includes(a)?'yes':'no'}]));
async function reviewed(f:any,productId='p1',allergens=answers(['Cereals containing gluten']),uid='allergen',requestId=`rev-${productId}-${Math.random().toString(36).slice(2)}`){
  const spec=`spec-${productId}-${Math.random().toString(36).slice(2)}`;
  await menuAction(f.db,'owner',{action:'menu-spec-upload',requestId:spec,productId,fileName:'synthetic.pdf',base64:Buffer.from('%PDF-1.4 synthetic').toString('base64'),specificationDate:'2025-03-12'});
  const current:any=await menuAction(f.db,uid,{action:'menu-review-get',productId});
  return menuAction(f.db,uid,{action:'menu-review-save',productId,requestId,expectedRevision:current.review?.revision||0,review:{specificationId:spec,allergens,confirmed:true,cerealTypes:'Wheat'}});
}
const approveAllergens=async(f:any,id='recipe1',uid='allergen')=>{const {recipe:r}=await f.get(id);return menuAction(f.db,uid,{action:'menu-allergen-approve',id,expectedVersion:r.version,expectedDependencyHash:r.dependencyHash,requestId:`al${Math.random().toString(36).slice(2)}`});};

test('dish allergen summary: contains and may contain win, free needs explicit supplier no from every source, blank is unknown',()=>{
  const full={allergens:answers(['Milk'],['Sesame']) as any};
  const lines=dishAllergenSummary([{label:'Sauce',review:full},{label:'Rice',review:{allergens:answers() as any}}],['Fish']);
  const by=Object.fromEntries(lines.map(l=>[l.allergen,l]));
  assert.equal(by.Milk.value,'CONTAINS');assert.deepEqual(by.Milk.reasons,['Sauce']);
  assert.equal(by.Sesame.value,'MAY_CONTAIN');assert.equal(by.Fish.value,'MAY_CONTAIN');assert.match(by.Fish.reasons.join(),/cross-contact/);
  assert.equal(by.Celery.value,'FREE');
  const missing=dishAllergenSummary([{label:'Sauce',review:full},{label:'Rice',review:null}]);
  assert.equal(missing.find(l=>l.allergen==='Celery')!.value,'');assert.equal(missing.find(l=>l.allergen==='Milk')!.value,'CONTAINS');
  const blank=dishAllergenSummary([{label:'Rice',review:{allergens:blankAllergens()}}]);assert.ok(blank.every(l=>l.value===''));
  assert.ok(dishAllergenSummary([]).every(l=>l.value===''));
  assert.deepEqual([...MENU_ALLERGENS],[...KITCHEN_ALLERGENS]);
});

test('specification review needs the allergen permission, a confirmed check and a document attached to that exact product',async()=>{
  const f=fixture();
  await assert.rejects(reviewed(f,'p1',answers(),'editor'),/does not have access/);
  await menuAction(f.db,'owner',{action:'menu-spec-upload',requestId:'specA',productId:'p2',fileName:'other.pdf',base64:Buffer.from('%PDF-1.4 x').toString('base64')});
  await assert.rejects(menuAction(f.db,'allergen',{action:'menu-review-save',productId:'p1',requestId:'r1',expectedRevision:0,review:{specificationId:'specA',allergens:answers(),confirmed:true}}),/exact product/);
  await assert.rejects(menuAction(f.db,'allergen',{action:'menu-review-save',productId:'p2',requestId:'r2',expectedRevision:0,review:{specificationId:'specA',allergens:answers()}}),/Confirm/);
  await assert.rejects(menuAction(f.db,'allergen',{action:'menu-review-save',productId:'p2',requestId:'r3',expectedRevision:0,review:{specificationId:'specA',allergens:{Milk:{contains:'maybe'}},confirmed:true}}),/yes, no or unknown/);
  const body={action:'menu-review-save',productId:'p2',requestId:'r4',expectedRevision:0,review:{specificationId:'specA',allergens:{Milk:{contains:'yes'}},confirmed:true}};
  assert.equal((await menuAction(f.db,'allergen',body) as any).revision,1);assert.equal((await menuAction(f.db,'allergen',body) as any).revision,1,'retry is not duplicated');
  const {review}:any=await menuAction(f.db,'viewer',{action:'menu-review-get',productId:'p2'});
  assert.equal(review.allergens.Milk.contains,'yes');assert.equal(review.allergens.Celery.contains,'','unanswered stays unknown');assert.equal(review.specificationName,'other.pdf');assert.equal(review.reviewedByName,'allergen');
  await assert.rejects(menuAction(f.db,'allergen',{...body,requestId:'r5'}),/Someone else changed/);
});

test('dish allergen approval is separate, blocked while anything is unknown, and writes the Kitchen Safety fields',async()=>{
  const f=fixture();await f.save();
  await assert.rejects(approveAllergens(f),/still unknown/);
  await reviewed(f,'p1',answers(['Cereals containing gluten'],['Sesame']));
  let detail=await f.get();assert.equal(detail.sourceChanged,true,'a new review changes the dish sources');
  await f.save(detail.recipe,detail.recipe.version);detail=await f.get();
  assert.equal(detail.allergenSummary.find((l:any)=>l.allergen==='Cereals containing gluten').value,'CONTAINS');
  await assert.rejects(approveAllergens(f,'recipe1','editor'),/does not have access/);
  await approveAllergens(f);detail=await f.get();
  const r=detail.recipe;assert.equal(r.allergenStatus,'reviewed');assert.equal(r.allergens['Cereals containing gluten'],'CONTAINS');assert.equal(r.allergens.Sesame,'MAY_CONTAIN');assert.equal(r.allergens.Milk,'FREE');
  assert.equal(r.allergenReviewedByName,'allergen');assert.ok(r.allergenReviewedAt);assert.equal(r.status,'draft','allergen approval does not approve the recipe');assert.deepEqual(r.allergenSources,['product:p1']);
  assert.equal(detail.allergenChanged,false);
  await f.approveFully();assert.equal((await f.get()).recipe.allergenStatus,'reviewed','recipe approval keeps the allergen approval');
  const prep=f.recipe('prep1','preparation');await assert.rejects(approveAllergens(f,'prep1'),/could not be found|Save the recipe/);await f.save(prep);await assert.rejects(approveAllergens(f,'prep1'),/menu dishes/);
});

test('allergen approval reopens after a dish edit, a new specification, a changed review or a changed preparation',async()=>{
  const f=fixture();await reviewed(f,'p1');await f.save();await approveAllergens(f);
  let r=(await f.get()).recipe;await f.save({...r,crossContact:['Fish']},r.version);r=(await f.get()).recipe;
  assert.equal(r.allergenStatus,'not_reviewed');assert.deepEqual(r.allergens,{});
  await approveAllergens(f);assert.equal((await f.get()).recipe.allergens.Fish,'MAY_CONTAIN');
  await menuAction(f.db,'owner',{action:'menu-spec-upload',requestId:'newspec',productId:'p1',fileName:'new.pdf',base64:Buffer.from('%PDF-1.4 new').toString('base64')});
  r=(await f.get()).recipe;assert.equal(r.allergenStatus,'not_reviewed');assert.match(r.allergenReopenedReason,/new specification/);
  await f.save(r,r.version);await approveAllergens(f);
  const rev:any=await menuAction(f.db,'allergen',{action:'menu-review-get',productId:'p1'});
  await menuAction(f.db,'allergen',{action:'menu-review-save',productId:'p1',requestId:'changed',expectedRevision:rev.review.revision,review:{specificationId:'newspec',allergens:answers(['Milk']),confirmed:true}});
  r=(await f.get()).recipe;assert.equal(r.allergenStatus,'not_reviewed');assert.match(r.allergenReopenedReason,/Allergen review/);
  // Dish through a linked preparation (the R4 and Katsu sauce shape).
  const g=fixture();await reviewed(g,'p1');const prep=g.recipe('prep1','preparation');await g.save(prep);
  const dish=g.recipe();dish.ingredients[0]={...dish.ingredients[0],source:'preparation',preferred:null,alternatives:[],preparationId:'prep1'};await g.save(dish);
  await approveAllergens(g);let d=(await g.get()).recipe;assert.deepEqual(d.allergenSources.sort(),['product:p1','recipe:prep1']);
  await g.save({...prep,method:'Changed synthetic sauce method'},1);d=(await g.get()).recipe;assert.equal(d.allergenStatus,'not_reviewed');assert.match(d.allergenReopenedReason,/Preparation PREP1/);
});

test('R4 and Katsu Curry Sauce examples keep unknown details blank',()=>{
  const sauce=katsuCurrySauceExample(),dish=chickenKatsuCurryExample('sauce-id');
  assert.equal(dish.code,'R4');assert.equal(dish.category,'Rice');assert.match(dish.description,/panko/);
  assert.deepEqual(dish.ingredients.map(i=>i.name),['Plain Rice','Chicken Katsu','Katsu Sauce']);
  assert.ok(dish.ingredients.every(i=>i.quantity===null&&i.unit===''&&i.preferred===null));assert.equal(dish.ingredients[2].preparationId,'sauce-id');
  for(const r of [dish,sauce]){assert.equal(r.yieldQuantity,null);assert.equal(r.portions,null);assert.equal(r.method,'');assert.deepEqual(r.crossContact,[]);}
  assert.equal(dish.portionQuantity,null);assert.equal(dish.plating,'');assert.equal(dish.packing,'');assert.equal(sauce.kind,'preparation');
  assert.ok(recipeGaps(dish).length>5);
});

// ---- Spec sheets in the Orders bulk editor ----
test('spec status summarises one supplier’s spec sheets without file contents',async()=>{
  const f=fixture(),pdf=(t:string)=>Buffer.from('%PDF-1.4 '+t).toString('base64');
  await menuAction(f.db,'editor',{action:'menu-spec-upload',requestId:'old',productId:'p1',fileName:'old.pdf',base64:pdf('old'),specificationDate:'2025-01-01'});
  f.data.get('menu_product_specs/old').uploadedAt='2025-01-02T00:00:00.000Z';
  await menuAction(f.db,'editor',{action:'menu-spec-upload',requestId:'new',productId:'p1',fileName:'new.pdf',base64:pdf('new'),specificationDate:'2026-05-01'});
  await menuAction(f.db,'editor',{action:'menu-spec-upload',requestId:'other',productId:'p2',fileName:'other.pdf',base64:pdf('other')});
  f.data.set('menu_spec_reviews/p1',{productId:'p1',supplierId:'s1',specificationId:'old',reviewedAt:'2025-02-01T00:00:00.000Z'});
  const result:any=await menuAction(f.db,'viewer',{action:'menu-spec-status',supplierId:'s1'});
  assert.deepEqual(Object.keys(result.products),['p1']);
  assert.equal(result.products.p1.count,2);assert.equal(result.products.p1.latestId,'new');assert.equal(result.products.p1.latestDate,'2026-05-01');
  assert.equal(result.products.p1.reviewedLatest,false,'a review of an older version does not count for the newest file');
  assert.equal(JSON.stringify(result).includes('base64'),false);
  f.data.get('users/editor').supplierIds=['s2'];
  await assert.rejects(menuAction(f.db,'editor',{action:'menu-spec-status',supplierId:'s1'}));
  await assert.rejects(menuAction(f.db,'operations',{action:'menu-spec-status',supplierId:'s1'}),/does not have access/);
});
test('deleting a product keeps its spec sheets as read-only archived records',async()=>{
  const f=fixture(),base64=Buffer.from('%PDF-1.4 keep').toString('base64');
  await menuAction(f.db,'editor',{action:'menu-spec-upload',requestId:'keep',productId:'p1',fileName:'keep.pdf',base64});
  Object.assign(f.data.get('products/p1'),{active:false,removedAt:'2026-12-06T00:00:00.000Z'});
  const list:any=await menuAction(f.db,'viewer',{action:'menu-spec-list',productId:'p1'});
  assert.equal(list.archived,true);assert.equal(list.specifications.length,1);
  assert.equal((await menuAction(f.db,'viewer',{action:'menu-spec-download',productId:'p1',id:'keep'}) as any).base64,base64);
  await assert.rejects(menuAction(f.db,'editor',{action:'menu-spec-upload',requestId:'late',productId:'p1',fileName:'late.pdf',base64}),/archived records/);
  assert.ok(f.data.get('menu_product_specs/keep/chunks/0'));
});
