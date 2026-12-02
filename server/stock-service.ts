import type {Firestore, Transaction} from 'firebase-admin/firestore';
import {checkUserActionPermission, type AuthenticatedUser} from './order-authorization.ts';
import {hasBranchScope} from '../shared/order-scope.ts';
import {createAuditLogEntry} from './audit-log-service.ts';
import {isCaseQtyAllowed, isPackQtyAllowed, type Product} from '../types.ts';
import {
  STOCK_PERMISSIONS, emptyBranchStock, expectedStock, pence, round3, wasteReasons, wasteSummary, londonDay,
  type BranchStock, type CountedValueLine, type DeliveryMovement, type StockCount, type StockCountLine, type WasteEntry, type WasteReason,
} from '../shared/stock.ts';

// Stock & Waste lives in server-only collections (Firestore rules deny all browser access).
// stock_branches/{branchId}            settings, open count and the last approved count
// stock_branches/{branchId}/counts     stock takes (draft -> submitted -> approved)
// stock_branches/{branchId}/movements  deliveries added from submitted Receiving checks
// stock_branches/{branchId}/waste      waste entries; a mistake is cancelled by a new entry, never edited
export class StockError extends Error { status:number; constructor(message:string, status=400){super(message);this.status=status;} }
type Ctx = {db:Firestore;tx:Transaction;uid:string;user:AuthenticatedUser;roles:Record<string,string[]>;name:string;now:string;audits:any[]};

const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
function sid(value:unknown, label='Record'):string {
  if (typeof value!=='string' || !idPattern.test(value)) throw new StockError(`${label} reference is invalid.`);
  return value;
}
function text(value:unknown, label:string, max:number, required=false):string {
  if (value!=null && typeof value!=='string') throw new StockError(`${label} must be text.`);
  const v = (value as string||'').trim();
  if (required && !v) throw new StockError(`${label} is required.`);
  if (v.length>max) throw new StockError(`${label} must be ${max} characters or fewer.`);
  return v;
}
function qty(value:unknown, label:string, max=100000):number {
  if (value==null || value==='') return 0;
  const n = typeof value==='number'?value:Number(value);
  if (!Number.isFinite(n) || n<0 || n>max) throw new StockError(`${label} must be a number from 0 to ${max}.`);
  return round3(n);
}
function maybeQty(value:unknown, label:string):number|null { return value==null||value===''?null:qty(value,label); }
const clean = <T,>(value:T):T => JSON.parse(JSON.stringify(value));
const allowed = (ctx:Ctx, p:string) => checkUserActionPermission(ctx.user,p,ctx.roles);
function needs(ctx:Ctx, p:string, message='Your account does not have access to this Stock & Waste action.') {
  if (!allowed(ctx,'view_stock') || !allowed(ctx,p)) throw new StockError(message,403);
}
function audit(ctx:Ctx, action:string, entityId:string, branchId:string, details:Record<string,unknown>) {
  ctx.audits.push(createAuditLogEntry({userId:ctx.uid,userEmail:String((ctx.user as any).username||''),userName:ctx.name,action,entityType:'STOCK',entityId,branchId,details}));
}
const paths = (b:string) => ({branch:`stock_branches/${b}`,counts:`stock_branches/${b}/counts`,movements:`stock_branches/${b}/movements`,waste:`stock_branches/${b}/waste`});

async function branchFor(ctx:Ctx, value:unknown) {
  const branchId = sid(value,'Branch');
  if (!hasBranchScope(ctx.user as any,branchId)) throw new StockError('This branch is outside your account’s access.',403);
  const [branch, stock] = await Promise.all([ctx.tx.get(ctx.db.doc(`branches/${branchId}`)), ctx.tx.get(ctx.db.doc(paths(branchId).branch))]);
  if (!branch.exists || branch.data()?.active===false) throw new StockError('Choose an active branch.',404);
  return {branchId, branchName:String(branch.data()?.name||branchId), stock:(stock.exists?{...emptyBranchStock(),...stock.data()}:emptyBranchStock()) as BranchStock};
}
async function products(ctx:Ctx, ids:string[]):Promise<Map<string,Product>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const snaps = await (ctx.tx as any).getAll(...unique.map(id=>ctx.db.doc(`products/${id}`)));
  return new Map(snaps.filter((s:any)=>s.exists).map((s:any)=>[s.id,{...s.data(),id:s.id} as Product]));
}
const usableAt = (p:Product|undefined, branchId:string) => !!p && !p.removedAt && p.active!==false && (!p.allowedBranchIds?.length || p.allowedBranchIds.includes(branchId));
async function getCount(ctx:Ctx, branchId:string, id:unknown):Promise<StockCount> {
  const countId = sid(id,'Stock take');
  const snap = await ctx.tx.get(ctx.db.doc(`${paths(branchId).counts}/${countId}`));
  if (!snap.exists) throw new StockError('Stock take not found.',404);
  return snap.data() as StockCount;
}
async function movementsSince(ctx:Ctx, branchId:string, since:string|null):Promise<DeliveryMovement[]> {
  let q:any = ctx.db.collection(paths(branchId).movements);
  if (since) q = q.where('at','>',since);
  const page = await ctx.tx.get(q.orderBy('at').limit(2000));
  return page.docs.map((d:any)=>d.data() as DeliveryMovement);
}
async function wasteSince(ctx:Ctx, branchId:string, since:string|null, until?:string):Promise<WasteEntry[]> {
  let q:any = ctx.db.collection(paths(branchId).waste);
  if (since) q = q.where('at','>',since);
  if (until) q = q.where('at','<',until);
  const page = await ctx.tx.get(q.orderBy('at').limit(2000));
  return page.docs.map((d:any)=>d.data() as WasteEntry);
}
/** Expected stock now, or null before the first approved count (there is no starting point yet). */
async function expectedNow(ctx:Ctx, branchId:string, stock:BranchStock) {
  if (!stock.lastApprovedCountId || !stock.lastApprovedAt) return null;
  const base = (await ctx.tx.get(ctx.db.doc(`${paths(branchId).counts}/${stock.lastApprovedCountId}`))).data() as StockCount|undefined;
  const [moves, waste] = await Promise.all([movementsSince(ctx,branchId,stock.lastApprovedAt), wasteSince(ctx,branchId,stock.lastApprovedAt)]);
  return {baselineCountId:stock.lastApprovedCountId, lines:expectedStock(base?.lines||null,moves,waste)};
}
const priceView = (ctx:Ctx) => allowed(ctx,'view_prices');
function wasteView(ctx:Ctx, w:WasteEntry):WasteEntry { return priceView(ctx)?w:{...w,valuePence:null}; }
function countView(ctx:Ctx, c:StockCount) {
  const out:any = {...c};
  if (!allowed(ctx,'approve_stock_counts')) delete out.expected; // counts are blind for the people counting
  if (!priceView(ctx)) { delete out.valuePence; out.valued = out.valued?.map((l:CountedValueLine)=>({...l,casePrice:null,packPrice:null,valuePence:null})); }
  return out;
}

function validLines(value:unknown):StockCountLine[] {
  if (!Array.isArray(value) || value.length>3000) throw new StockError('A stock take can hold up to 3,000 products.');
  const seen = new Set<string>();
  return value.map((l:any) => {
    const productId = sid(l?.productId,'Product');
    if (seen.has(productId)) throw new StockError('Each product can appear once in a stock take.');
    seen.add(productId);
    return {productId, cases:maybeQty(l?.cases,'Cases'), packs:maybeQty(l?.packs,'Units')};
  }).filter(l=>l.cases!=null||l.packs!=null);
}
function settle(ctx:Ctx, count:StockCount, action:string, note?:string):StockCount {
  return {...count,version:count.version+1,history:[...count.history,{at:ctx.now,by:ctx.uid,action,...(note?{note}:{})}].slice(-50)};
}

// ---------- waste ----------
function wasteTime(value:unknown, now:string):string {
  if (typeof value!=='string' || !Number.isFinite(Date.parse(value))) throw new StockError('Enter when the waste happened.');
  const t = Date.parse(value), n = Date.parse(now);
  if (t>n+5*60_000) throw new StockError('The waste time cannot be in the future.');
  if (t<n-7*24*3600_000) throw new StockError('Waste older than 7 days cannot be added. Ask a manager to note it in the next stock take.');
  return new Date(t).toISOString();
}
async function recordWaste(ctx:Ctx, body:any) {
  needs(ctx,'record_waste');
  const {branchId} = await branchFor(ctx,body.branchId);
  const id = `waste_${sid(body.requestId,'Save')}`;
  const ref = ctx.db.doc(`${paths(branchId).waste}/${id}`);
  const e = body.entry||{};
  const item = e.item==='DISH'?'DISH':'PRODUCT';
  const product = item==='PRODUCT' ? (await products(ctx,[sid(e.productId,'Product')])).get(e.productId) : undefined;
  const existing = await ctx.tx.get(ref);
  if (existing.exists) return {entry:wasteView(ctx,existing.data() as WasteEntry),duplicate:true};
  if (typeof e.reason!=='string' || !(e.reason in wasteReasons)) throw new StockError('Choose why it was wasted.');
  const reason = e.reason as WasteReason;
  const notes = text(e.notes,'Notes',500, reason==='OTHER');
  const weightKg = e.weightKg==null||e.weightKg===''?null:qty(e.weightKg,'Weight',1000);
  const at = wasteTime(e.at,ctx.now);
  let entry:WasteEntry;
  if (item==='PRODUCT') {
    if (!usableAt(product,branchId)) throw new StockError('Choose a current product for this branch.');
    const cases = qty(e.cases,'Cases',10000), packs = qty(e.packs,'Units',10000);
    if (!cases && !packs) throw new StockError('Enter how much was wasted.');
    if (cases && !isCaseQtyAllowed(product)) throw new StockError(`${product!.name} is not counted in cases.`);
    if (packs && !isPackQtyAllowed(product)) throw new StockError(`${product!.name} is not counted in single units.`);
    const valuePence = pence(cases,packs,product!.casePrice,product!.packPrice);
    entry = {id,branchId,kind:'ENTRY',at,recordedAt:ctx.now,by:ctx.uid,byName:ctx.name,item,productId:product!.id,name:product!.name,cases,packs,portions:0,weightKg,reason,notes,
      valuePence,costBasis:valuePence==null?'NO_PRICE':'APPROVED_PRICE'};
  } else {
    const name = text(e.name,'Dish or prep name',80,true);
    const portions = qty(e.portions,'Portions',1000);
    if (!portions && !weightKg) throw new StockError('Enter the portions or the weight wasted.');
    const cost = e.costPerPortion==null||e.costPerPortion===''?null:qty(e.costPerPortion,'Cost per portion',500);
    const valuePence = cost==null||!portions?null:Math.round(portions*cost*100);
    entry = {id,branchId,kind:'ENTRY',at,recordedAt:ctx.now,by:ctx.uid,byName:ctx.name,item,name,cases:0,packs:0,portions,weightKg,reason,notes,
      valuePence,costBasis:valuePence==null?'NO_PRICE':'ESTIMATE'};
  }
  ctx.tx.create(ref,clean(entry));
  audit(ctx,'STOCK_WASTE_RECORDED',id,branchId,{name:entry.name,reason,valuePence:entry.valuePence});
  return {entry:wasteView(ctx,entry)};
}
async function cancelWaste(ctx:Ctx, body:any) {
  needs(ctx,'record_waste');
  const {branchId} = await branchFor(ctx,body.branchId);
  const targetId = sid(body.id,'Waste entry');
  const [target, already] = await Promise.all([ctx.tx.get(ctx.db.doc(`${paths(branchId).waste}/${targetId}`)), ctx.tx.get(ctx.db.doc(`${paths(branchId).waste}/cancel_${targetId}`))]);
  if (!target.exists || target.data()?.kind!=='ENTRY') throw new StockError('Waste entry not found.',404);
  if (already.exists) throw new StockError('This waste entry has already been cancelled.',409);
  const original = target.data() as WasteEntry;
  if (original.by!==ctx.uid && !allowed(ctx,'approve_stock_counts')) throw new StockError('Only the person who recorded it or a stock approver can cancel this entry.',403);
  const reason = text(body.reason,'Reason for cancelling',300,true);
  const cancel:WasteEntry = {...original,id:`cancel_${targetId}`,kind:'CANCEL',cancelsId:targetId,recordedAt:ctx.now,by:ctx.uid,byName:ctx.name,notes:reason};
  ctx.tx.create(ctx.db.doc(`${paths(branchId).waste}/${cancel.id}`),clean(cancel));
  audit(ctx,'STOCK_WASTE_CANCELLED',targetId,branchId,{reason});
  return {cancelled:wasteView(ctx,cancel)};
}
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
async function listWaste(ctx:Ctx, body:any) {
  const {branchId} = await branchFor(ctx,body.branchId);
  const from = String(body.from||''), to = String(body.to||'');
  if (!dayPattern.test(from) || !dayPattern.test(to) || from>to) throw new StockError('Choose a valid date range.');
  if ((Date.parse(to)-Date.parse(from))/86400000>92) throw new StockError('Choose a range of up to three months.');
  // Pad by a day either side for London time, then keep only the London days asked for.
  const start = new Date(Date.parse(from)-86400000).toISOString(), end = new Date(Date.parse(to)+2*86400000).toISOString();
  const all = (await wasteSince(ctx,branchId,start,end)).filter(w=>londonDay(w.at)>=from&&londonDay(w.at)<=to);
  // A cancel keeps the original waste time, so it always falls in the same date range as the entry it cancels.
  const cancelled = new Map(all.filter(w=>w.kind==='CANCEL').map(w=>[w.cancelsId!,w]));
  const entries = all.filter(w=>w.kind==='ENTRY').sort((a,b)=>b.at.localeCompare(a.at))
    .map(w=>({...wasteView(ctx,w),cancelled:cancelled.has(w.id)?{at:cancelled.get(w.id)!.recordedAt,byName:cancelled.get(w.id)!.byName,reason:cancelled.get(w.id)!.notes}:null}));
  const summary = wasteSummary(all);
  return {entries,summary:priceView(ctx)?summary:{...summary,valuePence:null,byReason:{},top:summary.top.map(t=>({...t,valuePence:null}))}};
}

// ---------- stock takes ----------
async function startCount(ctx:Ctx, body:any) {
  needs(ctx,'count_stock');
  const {branchId, stock} = await branchFor(ctx,body.branchId);
  if (stock.openCountId) return {count:countView(ctx,await getCount(ctx,branchId,stock.openCountId)),existing:true};
  const id = `count_${sid(body.requestId,'Save')}`;
  const count:StockCount = {id,branchId,version:1,status:'DRAFT',startedAt:ctx.now,startedBy:ctx.uid,startedByName:ctx.name,lines:[],history:[{at:ctx.now,by:ctx.uid,action:'started'}]};
  ctx.tx.create(ctx.db.doc(`${paths(branchId).counts}/${id}`),clean(count));
  ctx.tx.set(ctx.db.doc(paths(branchId).branch),clean({...stock,version:stock.version+1,openCountId:id}));
  audit(ctx,'STOCK_COUNT_STARTED',id,branchId,{});
  return {count:countView(ctx,count)};
}
async function saveCount(ctx:Ctx, body:any, submit:boolean) {
  needs(ctx,'count_stock');
  const {branchId, stock} = await branchFor(ctx,body.branchId);
  const count = await getCount(ctx,branchId,body.id);
  if (count.status!=='DRAFT') throw new StockError('This stock take has been submitted. A manager can send it back if it needs changes.',409);
  if (count.version!==body.expectedVersion) throw new StockError('Someone else saved this stock take. Reload it; your numbers are still on screen.',409);
  const lines = validLines(body.lines);
  let next:StockCount = {...settle(ctx,count,submit?'submitted':'saved'),lines};
  if (submit) {
    if (!lines.length) throw new StockError('Count at least one product before submitting.');
    const found = await products(ctx,lines.map(l=>l.productId));
    const unknown = lines.filter(l=>!usableAt(found.get(l.productId),branchId));
    if (unknown.length) throw new StockError(`${unknown.length} counted product${unknown.length===1?' is':'s are'} no longer in the catalogue for this branch. Remove ${unknown.length===1?'it':'them'} and submit again.`);
    const expected = await expectedNow(ctx,branchId,stock);
    next = {...next,status:'SUBMITTED',submittedAt:ctx.now,submittedBy:ctx.uid,submittedByName:ctx.name,expected:expected||{baselineCountId:null,lines:{}}};
    delete next.returnedNote;
    audit(ctx,'STOCK_COUNT_SUBMITTED',count.id,branchId,{products:lines.length});
  }
  ctx.tx.set(ctx.db.doc(`${paths(branchId).counts}/${count.id}`),clean(next));
  return {count:countView(ctx,next)};
}
async function decideCount(ctx:Ctx, body:any, approve:boolean) {
  needs(ctx,'approve_stock_counts','Only a stock approver can approve or send back a stock take.');
  const {branchId, stock} = await branchFor(ctx,body.branchId);
  const count = await getCount(ctx,branchId,body.id);
  if (count.status!=='SUBMITTED') throw new StockError('Only a submitted stock take can be approved or sent back.',409);
  if (count.version!==body.expectedVersion) throw new StockError('This stock take changed. Reload it before deciding.',409);
  if (!approve) {
    const note = text(body.note,'What needs recounting',500,true);
    const next:StockCount = {...settle(ctx,count,'sent back',note),status:'DRAFT',returnedNote:note,returnedAt:ctx.now,returnedBy:ctx.name};
    delete next.submittedAt; delete next.submittedBy; delete next.submittedByName; delete next.expected;
    ctx.tx.set(ctx.db.doc(`${paths(branchId).counts}/${count.id}`),clean(next));
    audit(ctx,'STOCK_COUNT_RETURNED',count.id,branchId,{note});
    return {count:countView(ctx,next)};
  }
  const found = await products(ctx,count.lines.map(l=>l.productId));
  const valued:CountedValueLine[] = count.lines.map(l=>{
    const p = found.get(l.productId), cases = l.cases||0, packs = l.packs||0;
    const casePrice = p?.casePrice??null, packPrice = p?.packPrice??null;
    return {productId:l.productId,name:p?.name||l.productId,cases,packs,casePrice,packPrice,valuePence:pence(cases,packs,casePrice,packPrice)};
  });
  const valuePence = valued.reduce((s,l)=>s+(l.valuePence||0),0);
  const next:StockCount = {...settle(ctx,count,'approved'),status:'APPROVED',approvedAt:ctx.now,approvedBy:ctx.uid,approvedByName:ctx.name,valued,valuePence};
  ctx.tx.set(ctx.db.doc(`${paths(branchId).counts}/${count.id}`),clean(next));
  // The count becomes the new starting point from the moment it was submitted; later deliveries and waste still apply.
  const branch:BranchStock = {...stock,version:stock.version+1,lastApprovedCountId:count.id,lastApprovedAt:count.submittedAt};
  if (branch.openCountId===count.id) delete branch.openCountId;
  ctx.tx.set(ctx.db.doc(paths(branchId).branch),clean(branch));
  audit(ctx,'STOCK_COUNT_APPROVED',count.id,branchId,{products:count.lines.length,valuePence,ownCount:count.submittedBy===ctx.uid});
  return {count:countView(ctx,next)};
}

// ---------- settings ----------
async function saveSettings(ctx:Ctx, body:any) {
  needs(ctx,'approve_stock_counts','Only a stock approver can change storage areas.');
  const {branchId, stock} = await branchFor(ctx,body.branchId);
  if (stock.version!==body.expectedVersion) throw new StockError('Settings changed. Reload before saving.',409);
  if (!Array.isArray(body.areas) || !body.areas.length || body.areas.length>12) throw new StockError('Add between 1 and 12 storage areas.');
  const areas = body.areas.map((a:unknown)=>text(a,'Storage area',40,true));
  if (new Set(areas.map((a:string)=>a.toLowerCase())).size!==areas.length) throw new StockError('Each storage area needs a different name.');
  const input = body.productAreas && typeof body.productAreas==='object' ? Object.entries(body.productAreas) : [];
  if (input.length>3000) throw new StockError('Too many products in one save.');
  const productAreas:Record<string,string> = {};
  for (const [pid,area] of input) { sid(pid,'Product'); if (typeof area==='string' && areas.includes(area)) productAreas[pid] = area; }
  const next = {...stock,version:stock.version+1,areas,productAreas};
  ctx.tx.set(ctx.db.doc(paths(branchId).branch),clean(next));
  audit(ctx,'STOCK_SETTINGS_SAVED',branchId,branchId,{areas:areas.length,placed:Object.keys(productAreas).length});
  return {settings:next};
}

// ---------- entry point ----------
const supported = ['stock-overview','stock-settings-save','stock-count-start','stock-count-get','stock-count-save','stock-count-submit','stock-count-approve','stock-count-return',
  'stock-counts','stock-waste-record','stock-waste-cancel','stock-waste-list','stock-deliveries'];
export async function stockAction(db:Firestore, uid:string, body:any, now=()=>new Date().toISOString()) {
  if (!body || !supported.includes(body.action)) throw new StockError('Unknown Stock & Waste action.');
  const action = body.action as string;
  return db.runTransaction(async tx => {
    const [profileSnap, rolesSnap] = await Promise.all([tx.get(db.doc(`users/${uid}`)), tx.get(db.doc('settings/role_permissions'))]);
    const profile = profileSnap.data();
    const user = {...profile,id:uid} as AuthenticatedUser;
    const ctx:Ctx = {db,tx,uid,user,roles:rolesSnap.data()?.map||{},name:String(profile?.displayName||profile?.username||'HTOS user'),now:now(),audits:[]};
    needs(ctx,'view_stock');
    let result:any;
    if (action==='stock-overview') {
      const {branchId, stock} = await branchFor(ctx,body.branchId);
      const last = stock.lastApprovedCountId ? (await tx.get(db.doc(`${paths(branchId).counts}/${stock.lastApprovedCountId}`))).data() as StockCount|undefined : undefined;
      const open = stock.openCountId ? (await tx.get(db.doc(`${paths(branchId).counts}/${stock.openCountId}`))).data() as StockCount|undefined : undefined;
      const weekAgo = new Date(Date.parse(ctx.now)-7*86400000).toISOString();
      const [deliveries, waste] = await Promise.all([movementsSince(ctx,branchId,stock.lastApprovedAt||weekAgo), wasteSince(ctx,branchId,weekAgo)]);
      const week = wasteSummary(waste);
      result = {settings:{version:stock.version,areas:stock.areas,productAreas:stock.productAreas},
        permissions:[...STOCK_PERMISSIONS,'view_prices'].filter(p=>allowed(ctx,p)),
        openCount:open?{id:open.id,status:open.status,startedAt:open.startedAt,startedByName:open.startedByName,returnedNote:open.returnedNote||''}:null,
        lastCount:last?{id:last.id,submittedAt:last.submittedAt,approvedAt:last.approvedAt,approvedByName:last.approvedByName,products:last.lines.length,valuePence:priceView(ctx)?last.valuePence??null:null}:null,
        deliveriesSince:{since:stock.lastApprovedAt||weekAgo,count:deliveries.length,recent:deliveries.slice(-10).reverse().map(d=>({id:d.id,at:d.at,supplierName:d.supplierName,items:d.lines.length}))},
        wasteWeek:{entries:week.entries,valuePence:priceView(ctx)?week.valuePence:null,unpriced:week.unpriced}};
    }
    else if (action==='stock-count-get') {
      const {branchId} = await branchFor(ctx,body.branchId);
      result = {count:countView(ctx,await getCount(ctx,branchId,body.id))};
    }
    else if (action==='stock-counts') {
      const {branchId} = await branchFor(ctx,body.branchId);
      const page = await tx.get(db.collection(paths(branchId).counts).orderBy('startedAt','desc').limit(20));
      result = {counts:page.docs.map((d:any)=>{const c = d.data() as StockCount;return {id:c.id,status:c.status,startedAt:c.startedAt,startedByName:c.startedByName,submittedAt:c.submittedAt,approvedAt:c.approvedAt,approvedByName:c.approvedByName,products:c.lines.length,valuePence:priceView(ctx)?c.valuePence??null:null};})};
    }
    else if (action==='stock-deliveries') {
      const {branchId} = await branchFor(ctx,body.branchId);
      const page = await tx.get(db.collection(paths(branchId).movements).orderBy('at','desc').limit(30));
      result = {deliveries:page.docs.map((d:any)=>d.data())};
    }
    else if (action==='stock-count-start') result = await startCount(ctx,body);
    else if (action==='stock-count-save') result = await saveCount(ctx,body,false);
    else if (action==='stock-count-submit') result = await saveCount(ctx,body,true);
    else if (action==='stock-count-approve') result = await decideCount(ctx,body,true);
    else if (action==='stock-count-return') result = await decideCount(ctx,body,false);
    else if (action==='stock-waste-record') result = await recordWaste(ctx,body);
    else if (action==='stock-waste-cancel') result = await cancelWaste(ctx,body);
    else if (action==='stock-waste-list') result = await listWaste(ctx,body);
    else if (action==='stock-settings-save') result = await saveSettings(ctx,body);
    for (const entry of ctx.audits) tx.create(db.doc(`_audit_logs/${entry.id}`),clean(entry));
    return result;
  });
}
