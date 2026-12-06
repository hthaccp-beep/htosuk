import type {Firestore, Transaction} from 'firebase-admin/firestore';
import type {Recipe, RecipeContent, ProductChoice} from '../shared/menu-recipes.ts';
import {recipeGaps, withRecipeDefaults} from '../shared/menu-recipes.ts';
import {dishAllergenSummary, MENU_ALLERGENS, type AllergenSource, type ProductAllergenReview} from '../shared/menu-allergens.ts';
import {hasSupplierScope, assignedBranches} from '../shared/order-scope.ts';
import {checkUserActionPermission, type AuthenticatedUser} from './order-authorization.ts';
import {draftSpecReview, defaultSpecReader, type SpecReader} from './menu-spec-ai.ts';
import {menuImportAction} from './menu-import.ts';
import {menuCostingAction} from './menu-costing.ts';
import {MenuError, menuId, textValue, validateRecipe, validateSpecification, validateAllergenReview, digest} from './menu-validation.ts';

const recipes = 'menu_recipes';
type Context = {db: Firestore; tx: Transaction; user: AuthenticatedUser; roles: Record<string,string[]>};
function requirePermission(ctx: Context, action: string) {
  if (!checkUserActionPermission(ctx.user, 'view_menu_recipes', ctx.roles) || !checkUserActionPermission(ctx.user, action, ctx.roles)) throw new MenuError('Your account does not have access to this Menu & Recipes action.', 403);
}
function supplierAccess(user: AuthenticatedUser, supplierId: string) {
  if (!hasSupplierScope(user, supplierId)) throw new MenuError('This supplier is outside your account’s access.', 403);
}
function branchAccess(user: AuthenticatedUser, product: any) {
  const branches = assignedBranches(user);
  return !product.allowedBranchIds?.length || branches === null || branches.some(id => product.allowedBranchIds.includes(id));
}
const summary = (r: Recipe) => ({id:r.id, code:r.code, name:r.name, category:r.category, kind:r.kind, version:r.version, status:r.status, updatedAt:r.updatedAt});

// Resolve only this recipe's dependencies; no full product or recipe collection scan.
async function resolve(ctx: Context, input: RecipeContent) {
  const cache = new Map<string, any>();
  const read = async (path: string) => {
    if (!cache.has(path)) {
      if (cache.size >= 250) throw new MenuError('This recipe has too many linked records. Split it into smaller preparation recipes.');
      const snap = await ctx.tx.get(ctx.db.doc(path));
      cache.set(path, snap.exists ? snap.data() : null);
    }
    return cache.get(path);
  };
  type Resolved = {recipe:RecipeContent; hash:string; issues:string[]; sources:AllergenSource[]; sourceKeys:string[]; crossContact:string[]};
  const visit = async (recipe: RecipeContent, ancestors: Set<string>, depth: number): Promise<Resolved> => {
    if (ancestors.has(recipe.id) || depth > 10) throw new MenuError('Preparation recipes cannot link in a circle or more than ten levels deep.');
    const next = new Set(ancestors).add(recipe.id);
    const copy: RecipeContent = structuredClone(recipe);
    const dependencies: unknown[] = [];
    const issues: string[] = [];
    // Allergen sources: each ingredient's preferred product (alternatives need their own check) or linked preparation.
    const sources: AllergenSource[] = [];
    const sourceKeys: string[] = [];
    const crossContact = new Set<string>(copy.crossContact || []);
    for (const row of copy.ingredients) {
      const label = row.name || 'Unnamed ingredient';
      if (row.source === 'preparation' && !row.preparationId) sources.push({label, review:null});
      if (row.source === 'product' && !row.preferred) sources.push({label, review:null});
      if (row.source === 'preparation' && row.preparationId) {
        const child = await read(`${recipes}/${row.preparationId}`) as Recipe | null;
        if (!child || child.kind !== 'preparation') { issues.push(`${row.name}: preparation recipe is missing or is not a preparation.`); dependencies.push(['missing', row.preparationId]); sources.push({label, review:null}); continue; }
        const nested = await visit(withRecipeDefaults({...child,id:row.preparationId}), next, depth + 1);
        row.preparationName = `${child.code} · ${child.name}`;
        dependencies.push(['recipe', row.preparationId, child.version, nested.hash]);
        if (child.status !== 'approved' || child.dependencyHash !== nested.hash || nested.issues.length) issues.push(`${row.name}: linked preparation needs recipe approval or review.`);
        issues.push(...nested.issues);
        sourceKeys.push(`recipe:${row.preparationId}`, ...nested.sourceKeys);
        nested.crossContact.forEach(a => crossContact.add(a));
        if (nested.sources.length) sources.push(...nested.sources.map(s => ({...s, label:`${label} › ${s.label}`})));
        else sources.push({label:`${label} (no ingredients recorded)`, review:null});
      }
      for (const choice of [row.preferred, ...row.alternatives].filter(Boolean) as ProductChoice[]) {
        supplierAccess(ctx.user, choice.supplierId);
        const product = await read(`products/${choice.productId}`);
        const supplier = await read(`suppliers/${choice.supplierId}`);
        const evidence = await read(`menu_product_evidence/${choice.productId}`);
        if (choice === row.preferred) {
          sourceKeys.push(`product:${choice.productId}`);
          sources.push({label, review:(await read(`menu_spec_reviews/${choice.productId}`)) as ProductAllergenReview | null});
        }
        if (product && !branchAccess(ctx.user, product)) throw new MenuError('A linked product is outside your branch access.', 403);
        if (!product || product.supplierId !== choice.supplierId || product.active !== true || supplier?.active !== true) {
          issues.push(`${row.name}: ${choice.productName || choice.productId} is missing, inactive or has changed supplier.`);
          dependencies.push(['unavailable', choice.productId, choice.supplierId]);
          continue;
        }
        Object.assign(choice, {productName:product.name, supplierName:supplier.name, itemCode:product.itemCode || '', packSize:product.packSize || ''});
        // Prices are deliberately absent: this module does not yet calculate recipe costs.
        dependencies.push(['product', choice.productId, choice.supplierId, product.name, product.itemCode || '', product.packSize || '', supplier.name, product.allowedBranchIds || [], evidence?.revision || 0]);
      }
    }
    return {recipe:copy, hash:digest(dependencies), issues:[...new Set(issues)], sources, sourceKeys:[...new Set(sourceKeys)], crossContact:MENU_ALLERGENS.filter(a => crossContact.has(a))};
  };
  return visit(input, new Set(), 0);
}
async function productFor(ctx: Context, productId: string) {
  const snap = await ctx.tx.get(ctx.db.doc(`products/${productId}`));
  const product = snap.data();
  if (!product) throw new MenuError('This catalogue product no longer exists.', 404);
  supplierAccess(ctx.user, product.supplierId);
  if (!branchAccess(ctx.user, product)) throw new MenuError('This product is outside your branch access.', 403);
  return product;
}
function expectedVersion(body: any, current: Recipe | undefined) {
  if (!Number.isInteger(body.expectedVersion) || body.expectedVersion !== (current?.version || 0)) throw new MenuError('This recipe changed elsewhere. Reopen it before saving; your current edits have not been overwritten.', 409);
}

// Fingerprint of the recipe content that allergen approval depends on.
const allergenContent = (r: RecipeContent) => digest([r.ingredients.map(i => [i.name, i.source, i.preferred?.productId || '', i.preparationId]), r.crossContact || [], r.method]);
const clearedAllergens = {allergenStatus:'not_reviewed' as const, allergens:{}, allergenReviewedByName:'', allergenReviewedAt:'', allergenDependencyHash:'', allergenContentHash:'', allergenSources:[] as string[]};
// Recipes whose allergen approval relied on this product or preparation. Read before any writes.
async function dependents(ctx: Context, key: string) {
  const page = await ctx.tx.get(ctx.db.collection(recipes).where('allergenSources','array-contains',key).limit(200));
  return page.docs.map(d => ({...d.data(), id:d.id}) as Recipe);
}
function reopen(ctx: Context, list: Recipe[], reason: string, skip = '') {
  const now = new Date().toISOString();
  for (const r of list) if (r.id !== skip) ctx.tx.set(ctx.db.doc(`${recipes}/${r.id}`), {...r, ...clearedAllergens, allergenReopenedAt:now, allergenReopenedReason:reason});
}

export async function menuAction(db: Firestore, uid: string, body: any, specReader: SpecReader = defaultSpecReader) {
  if (body && body.action === 'menu-review-draft') {
    // Fetch through the normal download path (access + integrity checks), then read it with AI outside the transaction.
    const file = await menuAction(db, uid, {action: 'menu-spec-download', productId: body.productId, id: body.id}) as {fileName: string; mime: string; base64: string};
    return {draft: await draftSpecReview(db, uid, file, specReader)};
  }
  if (body && (body.action === 'menu-import-preview' || body.action === 'menu-import-run')) return menuImportAction(db, uid, body);
  if (body && typeof body.action === 'string' && (body.action.startsWith('menu-costing-') || body.action.startsWith('menu-ingredient'))) return menuCostingAction(db, uid, body);
  const supported = ['menu-bootstrap','menu-list','menu-get','menu-products','menu-save','menu-approve','menu-history','menu-spec-list','menu-spec-upload','menu-spec-download','menu-spec-status',
    'menu-review-get','menu-review-save','menu-allergen-approve'];
  if (!body || !supported.includes(body.action)) throw new MenuError('Unknown Menu & Recipes action.');
  const action = body.action as string;
  // Validate payloads before starting reads, but always authorise before returning data or writes.
  const content = action === 'menu-save' ? validateRecipe(body.recipe) : null;
  const upload = action === 'menu-spec-upload' ? validateSpecification(body) : null;
  const review = action === 'menu-review-save' ? validateAllergenReview(body.review) : null;
  return db.runTransaction(async tx => {
    const profile = (await tx.get(db.doc(`users/${uid}`))).data();
    const roles = (await tx.get(db.doc('settings/role_permissions'))).data()?.map || {};
    const ctx: Context = {db, tx, user:{...profile,id:uid} as AuthenticatedUser, roles};
    requirePermission(ctx, 'view_menu_recipes');
    if (action === 'menu-bootstrap') {
      let query = db.collection('suppliers').orderBy('__name__').limit(100);
      if (body.cursor) query = query.startAfter(menuId(body.cursor));
      const page = await tx.get(query);
      const permissions = ['view_menu_recipes','edit_menu_recipes','approve_menu_recipes','manage_product_specs','approve_menu_allergens'].filter(p => checkUserActionPermission(ctx.user,p,roles));
      return {account:{id:uid,displayName:ctx.user.displayName || 'HTOS user',permissions},suppliers:page.docs.filter(d => d.data().active === true && hasSupplierScope(ctx.user,d.id)).map(d => ({id:d.id,name:d.data().name})),cursor:page.size === 100 ? page.docs.at(-1)!.id : null};
    }
    if (action === 'menu-list') {
      let query = db.collection(recipes).orderBy('__name__').limit(100).select('code','name','category','kind','version','status','updatedAt');
      if (body.cursor) query = query.startAfter(menuId(body.cursor));
      const page = await tx.get(query);
      return {recipes:page.docs.map(d => summary({...d.data(),id:d.id} as Recipe)), cursor:page.size === 100 ? page.docs.at(-1)!.id : null};
    }
    if (action === 'menu-products') {
      const supplierId = menuId(body.supplierId); supplierAccess(ctx.user, supplierId);
      const supplier = (await tx.get(db.doc(`suppliers/${supplierId}`))).data();
      if (supplier?.active !== true) throw new MenuError('Choose an active supplier.');
      let query = db.collection('products').where('supplierId','==',supplierId).orderBy('__name__').limit(60);
      if (body.cursor) query = query.startAfter(menuId(body.cursor));
      const page = await tx.get(query);
      return {products:page.docs.filter(d => d.data().active === true && branchAccess(ctx.user,d.data())).map(d => {
        const p = d.data(); return {id:d.id, supplierId, name:p.name, itemCode:p.itemCode || '', packSize:p.packSize || ''};
      }), cursor:page.size === 60 ? page.docs.at(-1)!.id : null};
    }
    if (action === 'menu-spec-status') {
      // One supplier's spec-sheet status for the Orders bulk editor: counts and dates only, never file contents.
      const supplierId = menuId(body.supplierId); supplierAccess(ctx.user, supplierId);
      const [specs, reviews] = await Promise.all([
        tx.get(db.collection('menu_product_specs').where('supplierId','==',supplierId).select('productId','fileName','specificationDate','uploadedAt').limit(2000)),
        tx.get(db.collection('menu_spec_reviews').where('supplierId','==',supplierId).select('productId','reviewedAt','specificationId').limit(2000))]);
      const products: Record<string,{count:number;latestId:string;latestFileName:string;latestDate:string;latestUploadedAt:string;reviewedAt:string;reviewedLatest:boolean}> = {};
      for (const d of specs.docs) {
        const s = d.data(); if (typeof s.productId !== 'string') continue;
        const row = products[s.productId] ||= {count:0,latestId:'',latestFileName:'',latestDate:'',latestUploadedAt:'',reviewedAt:'',reviewedLatest:false};
        row.count++;
        if (String(s.uploadedAt || '') >= row.latestUploadedAt) Object.assign(row,{latestId:d.id,latestFileName:s.fileName || '',latestDate:s.specificationDate || '',latestUploadedAt:String(s.uploadedAt || '')});
      }
      for (const d of reviews.docs) {
        const r = d.data(), row = products[r.productId];
        if (row) {row.reviewedAt = r.reviewedAt || ''; row.reviewedLatest = r.specificationId === row.latestId;}
      }
      return {products, complete: specs.size < 2000};
    }
    if (action === 'menu-review-get' || action === 'menu-review-save') {
      const productId = menuId(body.productId);
      const product = await productFor(ctx, productId);
      const reviewRef = db.doc(`menu_spec_reviews/${productId}`);
      const existing = (await tx.get(reviewRef)).data() as ProductAllergenReview | undefined;
      if (action === 'menu-review-get') return {review:existing || null};
      requirePermission(ctx, 'approve_menu_allergens');
      if (product.active !== true) throw new MenuError('Review specifications for an active catalogue product.');
      const requestRef = db.doc(`menu_requests/${uid}_${menuId(body.requestId)}`);
      const previous = (await tx.get(requestRef)).data();
      const fingerprint = digest([action, productId, review]);
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new MenuError('This save reference was already used for different changes.',409);
        return {revision:previous.version};
      }
      if (body.expectedRevision !== (existing?.revision || 0)) throw new MenuError('Someone else changed this review. Reopen it before saving; your answers have not been saved.',409);
      const spec = (await tx.get(db.doc(`menu_product_specs/${review!.specificationId}`))).data();
      if (!spec || spec.productId !== productId || spec.supplierId !== product.supplierId) throw new MenuError('Choose a specification document attached to this exact product.',404);
      const evidenceRef = db.doc(`menu_product_evidence/${productId}`);
      const evidence = (await tx.get(evidenceRef)).data();
      const affected = await dependents(ctx, `product:${productId}`);
      const now = new Date().toISOString();
      const saved: ProductAllergenReview = {...review!, productId, supplierId:product.supplierId, specificationName:spec.fileName, specificationDate:spec.specificationDate || '',
        revision:(existing?.revision || 0) + 1, reviewedBy:uid, reviewedByName:ctx.user.displayName || uid, reviewedAt:now};
      tx.set(reviewRef, saved);
      tx.create(reviewRef.collection('history').doc(String(saved.revision).padStart(8,'0')), saved);
      tx.set(evidenceRef, {revision:(evidence?.revision || 0) + 1, updatedAt:now});
      reopen(ctx, affected, `Allergen review for ${product.name} changed.`);
      tx.create(requestRef, {fingerprint, version:saved.revision, createdAt:now});
      return {revision:saved.revision, reopened:affected.length};
    }
    if (action.startsWith('menu-spec-')) {
      const productId = menuId(body.productId);
      const product = await productFor(ctx, productId);
      if (action === 'menu-spec-list') {
        let query = db.collection('menu_product_specs').where('productId','==',productId).orderBy('__name__').limit(20);
        if (body.cursor) query = query.startAfter(menuId(body.cursor));
        const page = await tx.get(query);
        return {specifications:page.docs.map(d => {const {chunks,...meta} = d.data(); return {...meta,id:d.id};}), cursor:page.size === 20 ? page.docs.at(-1)!.id : null,
          archived:!!product.removedAt, productActive:product.active === true};
      }
      if (action === 'menu-spec-download') {
        const id = menuId(body.id);
        const meta = (await tx.get(db.doc(`menu_product_specs/${id}`))).data();
        if (!meta || meta.productId !== productId || meta.supplierId !== product.supplierId) throw new MenuError('The specification is not attached to this supplier product.', 404);
        const chunks = [];
        for (let i=0; i<meta.chunks; i++) {
          const data = (await tx.get(db.doc(`menu_product_specs/${id}/chunks/${i}`))).data();
          if (!data?.base64) throw new MenuError('The specification file is incomplete. Contact your administrator.', 409);
          chunks.push(data.base64);
        }
        const base64 = chunks.join('');
        if (validateSpecification({...meta,base64}).checksum !== meta.checksum) throw new MenuError('The stored specification failed its integrity check. Contact your administrator.',409);
        return {fileName:meta.fileName,mime:meta.mime,base64};
      }
      requirePermission(ctx, 'manage_product_specs');
      if (product.removedAt) throw new MenuError('This product was deleted. Its specifications are kept as archived records and cannot be changed.');
      if (product.active !== true) throw new MenuError('Upload specifications to an active catalogue product.');
      const supplier = (await tx.get(db.doc(`suppliers/${product.supplierId}`))).data();
      if (supplier?.active !== true) throw new MenuError('The product’s supplier is inactive.');
      const id = menuId(body.requestId);
      const ref = db.doc(`menu_product_specs/${id}`);
      const existing = (await tx.get(ref)).data();
      const evidenceRef = db.doc(`menu_product_evidence/${productId}`);
      const evidence = (await tx.get(evidenceRef)).data();
      const {base64,...file} = upload!;
      const fingerprint = digest([uid,productId,file]);
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new MenuError('This upload reference was already used. Select the file again.',409);
        return {id};
      }
      const affected = await dependents(ctx, `product:${productId}`);
      const parts = base64.match(/.{1,480000}/g)!;
      tx.create(ref,{...file,id,productId,supplierId:product.supplierId,uploadedBy:uid,uploadedByName:ctx.user.displayName || uid,
        uploadedAt:new Date().toISOString(),status:'unreviewed',chunks:parts.length,fingerprint});
      parts.forEach((part,index) => tx.create(db.doc(`menu_product_specs/${id}/chunks/${index}`),{base64:part}));
      tx.set(evidenceRef,{revision:(evidence?.revision || 0)+1,updatedAt:new Date().toISOString()});
      reopen(ctx, affected, `A new specification was added for ${product.name}.`);
      return {id};
    }
    const id = content?.id || menuId(body.id);
    const ref = db.doc(`${recipes}/${id}`);
    const stored = (await tx.get(ref)).data() as Recipe | undefined;
    const current = stored ? withRecipeDefaults(stored) as Recipe : undefined;
    if (action === 'menu-get' || action === 'menu-history') {
      if (!current) throw new MenuError('This recipe could not be found.',404);
      const resolved = await resolve(ctx,current);
      if (action === 'menu-history') {
        const page = await tx.get(ref.collection('versions').orderBy('version','desc').limit(20).select('version','status','updatedAt','updatedByName'));
        return {versions:page.docs.map(d => d.data())};
      }
      const allergenChanged = current.allergenStatus === 'reviewed' && (current.allergenDependencyHash !== resolved.hash || current.allergenContentHash !== allergenContent(current));
      return {recipe:current,sourceChanged:current.dependencyHash !== resolved.hash,issues:resolved.issues,
        allergenSummary:dishAllergenSummary(resolved.sources, resolved.crossContact),allergenChanged};
    }
    requirePermission(ctx, action === 'menu-approve' ? 'approve_menu_recipes' : action === 'menu-allergen-approve' ? 'approve_menu_allergens' : 'edit_menu_recipes');
    if (current && content) await resolve(ctx,current); // Enforce access to the existing recipe, even if the payload removes its sources.
    const requestId = menuId(body.requestId);
    const requestRef = db.doc(`menu_requests/${uid}_${requestId}`);
    const previous = (await tx.get(requestRef)).data();
    const fingerprint = digest([action,id,body.expectedVersion,content]);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new MenuError('This save reference was already used for different changes.',409);
      return {id,version:previous.version};
    }
    expectedVersion(body,current);
    if (current && content && (content.code !== current.code || content.kind !== current.kind)) throw new MenuError('A saved recipe’s code and type cannot change. Create a new recipe for a new identity.');
    const candidate = content || current;
    if (!candidate) throw new MenuError('Save the recipe before approving it.');
    const codeRef = db.doc(`menu_recipe_codes/${candidate.code}`);
    const code = (await tx.get(codeRef)).data();
    if (code && code.recipeId !== id) throw new MenuError('This recipe code is already used. Open that recipe or choose a different code.',409);
    const resolved = await resolve(ctx,candidate);
    const now = new Date().toISOString();
    if (action === 'menu-allergen-approve') {
      if (!current) throw new MenuError('Save the recipe before approving allergens.');
      if (current.kind !== 'dish') throw new MenuError('Allergens are approved on menu dishes. Preparation recipes are checked through the dishes that use them.');
      if (body.expectedDependencyHash !== resolved.hash || current.dependencyHash !== resolved.hash) throw new MenuError('A supplier product, specification or preparation changed. Review the links and save a new draft before approving allergens.',409);
      const summary = dishAllergenSummary(resolved.sources, resolved.crossContact);
      const unknown = summary.filter(l => !l.value).map(l => l.allergen);
      if (unknown.length) throw new MenuError(`These allergens are still unknown: ${unknown.join(', ')}. Review each ingredient’s supplier specification first. Unknown is never treated as allergen-free.`);
      const approved: Recipe = {...current, allergenStatus:'reviewed', allergens:Object.fromEntries(summary.map(l => [l.allergen, l.value])) as Recipe['allergens'],
        allergenReviewedByName:ctx.user.displayName || uid, allergenReviewedAt:now, allergenDependencyHash:resolved.hash,
        allergenContentHash:allergenContent(current), allergenSources:resolved.sourceKeys};
      delete (approved as any).allergenReopenedAt; delete (approved as any).allergenReopenedReason;
      tx.set(ref, approved);
      tx.create(db.doc(`menu_allergen_approvals/${id}_${requestId}`), {recipeId:id, recipeVersion:current.version, allergens:approved.allergens,
        reasons:summary, sources:resolved.sourceKeys, dependencyHash:resolved.hash, approvedBy:uid, approvedByName:approved.allergenReviewedByName, approvedAt:now});
      tx.create(requestRef,{fingerprint,version:current.version,createdAt:now});
      return {id,version:current.version};
    }
    let stage: 'chef' | 'manager' | null = null;
    if (action === 'menu-approve') {
      stage = current?.chefApprovedAt ? 'manager' : 'chef';
      if (body.expectedDependencyHash !== resolved.hash || current?.dependencyHash !== resolved.hash) throw new MenuError('A supplier product, specification or preparation changed. Review the links and save a new draft before approval.',409);
      if (current?.status === 'approved') throw new MenuError('This recipe version is already approved.');
      if (stage === 'manager' && current?.chefApprovedBy === uid) throw new MenuError('Manager approval must be given by a different person from the chef approval.',403);
      const gaps = [...recipeGaps(candidate), ...resolved.issues];
      if (gaps.length) throw new MenuError('Complete the recipe before approval: ' + gaps.slice(0,4).join(' '));
    } else if (resolved.issues.some(s => s.includes('missing, inactive') || s.includes('is missing or'))) {
      throw new MenuError(resolved.issues.join(' '));
    }
    // A changed preparation reopens allergen approval on dishes that rely on it.
    const affected = action === 'menu-save' && candidate.kind === 'preparation' && current ? await dependents(ctx, `recipe:${id}`) : [];
    const name = ctx.user.displayName || uid;
    const keepAllergens = action === 'menu-approve' && current ? {allergenStatus:current.allergenStatus, allergens:current.allergens, allergenReviewedByName:current.allergenReviewedByName,
      allergenReviewedAt:current.allergenReviewedAt, allergenDependencyHash:current.allergenDependencyHash, allergenContentHash:current.allergenContentHash, allergenSources:current.allergenSources} : clearedAllergens;
    const saved: Recipe = {...resolved.recipe,version:(current?.version || 0)+1,status:stage === 'manager' ? 'approved' : 'draft',
      ...keepAllergens,updatedAt:now,updatedBy:uid,updatedByName:name,
      chefApprovedAt:stage === 'chef' ? now : stage === 'manager' ? current!.chefApprovedAt : '',
      chefApprovedBy:stage === 'chef' ? uid : stage === 'manager' ? current!.chefApprovedBy : '',
      chefApprovedByName:stage === 'chef' ? name : stage === 'manager' ? current!.chefApprovedByName : '',
      approvedAt:stage === 'manager' ? now : '',approvedByName:stage === 'manager' ? name : '',dependencyHash:resolved.hash};
    if (Buffer.byteLength(JSON.stringify(saved)) > 700000) throw new MenuError('The recipe is too large. Reduce the photograph size or notes.');
    tx.set(codeRef,{recipeId:id});
    tx.set(ref,saved);
    tx.create(ref.collection('versions').doc(String(saved.version).padStart(8,'0')),saved);
    tx.create(requestRef,{fingerprint,version:saved.version,createdAt:now});
    reopen(ctx, affected, `Preparation ${saved.code} · ${saved.name} changed.`, id);
    return {id,version:saved.version};
  });
}
