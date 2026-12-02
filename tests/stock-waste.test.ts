import test from 'node:test';
import assert from 'node:assert/strict';
import {stockAction} from '../server/stock-service.ts';
import {deliveryFromCase, expectedStock, wasteSummary, type WasteEntry} from '../shared/stock.ts';
import type {InvoiceCase} from '../shared/invoice-case.ts';

// Synthetic, offline fixture only. No live database, real branches, staff, products or prices.
const NOW = '2026-12-02T10:00:00.000Z';
function fixture() {
  const data = new Map<string,any>(Object.entries({
    'users/owner':{role:'CREATOR',active:true,displayName:'Test owner'},
    'users/cook':{role:'STAFF',active:true,displayName:'Test cook',branchIds:['b1'],permissionMode:'CUSTOM',customPermissions:['view_stock','count_stock','record_waste']},
    'users/cook2':{role:'STAFF',active:true,displayName:'Second cook',branchIds:['b1'],permissionMode:'CUSTOM',customPermissions:['view_stock','record_waste']},
    'users/manager':{role:'MANAGER',active:true,displayName:'Test manager',branchIds:['b1'],permissionMode:'CUSTOM',customPermissions:['view_stock','count_stock','record_waste','approve_stock_counts','view_prices']},
    'users/viewer':{role:'STAFF',active:true,displayName:'Viewer',branchIds:['b1'],permissionMode:'CUSTOM',customPermissions:['view_stock']},
    'users/orders':{role:'STAFF',active:true,branchIds:['b1']},
    'settings/role_permissions':{map:{}},
    'branches/b1':{name:'Test branch one',active:true},'branches/b2':{name:'Test branch two',active:true},
    'products/p1':{name:'Test chicken',supplierId:'s1',active:true,allowedBranchIds:[],casePrice:40,packPrice:5,unitType:'DUAL'},
    'products/p2':{name:'Test rice',supplierId:'s1',active:true,allowedBranchIds:[],casePrice:20,unitType:'CASE_ONLY'},
    'products/p3':{name:'Test unpriced',supplierId:'s1',active:true,allowedBranchIds:[]},
    'products/old':{name:'Removed item',supplierId:'s1',active:true,allowedBranchIds:[],removedAt:'2026-11-01T00:00:00Z'},
    'products/b2only':{name:'Other branch only',supplierId:'s1',active:true,allowedBranchIds:['b2'],casePrice:1},
  }));
  const snapshot = (path:string) => ({id:path.split('/').at(-1),exists:data.has(path),data:()=>structuredClone(data.get(path))});
  const ops:Record<string,(a:any,b:any)=>boolean> = {'==':(a,b)=>a===b,'>':(a,b)=>a>b,'<':(a,b)=>a<b,'>=':(a,b)=>a>=b};
  class Query {
    filters:Array<[string,string,unknown]>=[];count=1000;order:[string,string]|null=null;
    constructor(public path:string){}
    copy(){return Object.assign(new Query(this.path),this);}
    where(key:string,op:string,value:unknown){const q=this.copy();q.filters=[...this.filters,[key,op,value]];return q;}
    orderBy(key:string,dir='asc'){const q=this.copy();q.order=[key,dir];return q;}
    limit(count:number){const q=this.copy();q.count=count;return q;}
  }
  const depth = (p:string) => p.split('/').length;
  const db:any = {doc:(path:string)=>({path}),collection:(path:string)=>new Query(path),runTransaction:async(fn:any)=>{
    const writes:Array<{path:string;value:any;create:boolean}>=[];
    const get = async(ref:any)=>{
      assert.equal(writes.length,0,'Transactions must finish all reads before writes.');
      if (!(ref instanceof Query)) return snapshot(ref.path);
      let paths = [...data.keys()].filter(p=>p.startsWith(ref.path+'/')&&depth(p)===depth(ref.path)+1&&ref.filters.every(([k,op,v])=>ops[op](data.get(p)[k],v)));
      if (ref.order) { const [k,dir] = ref.order; paths.sort((a,b)=>String(data.get(a)[k]).localeCompare(String(data.get(b)[k]))*(dir==='desc'?-1:1)); }
      paths = paths.slice(0,ref.count);
      return {docs:paths.map(snapshot),size:paths.length};
    };
    const result = await fn({get,getAll:async(...refs:any[])=>Promise.all(refs.map(get)),
      create:(ref:any,value:any)=>writes.push({path:ref.path,value,create:true}),set:(ref:any,value:any)=>writes.push({path:ref.path,value,create:false})});
    for (const w of writes) if (w.create && data.has(w.path)) throw new Error('Duplicate document');
    for (const w of writes) data.set(w.path,structuredClone(w.value));
    return result;
  }};
  let n = 0, clock = NOW;
  const run = (uid:string, body:any) => stockAction(db,uid,body,()=>clock) as Promise<any>;
  const waste = (uid:string, entry:any) => run(uid,{action:'stock-waste-record',branchId:'b1',requestId:`w${++n}`,entry:{item:'PRODUCT',productId:'p1',reason:'OUT_OF_DATE',at:clock,...entry}});
  const delivery = (at:string, lines:any[]) => data.set(`stock_branches/b1/movements/delivery_${++n}`,{id:`delivery_${n}`,kind:'DELIVERY',branchId:'b1',caseId:`c${n}`,supplierId:'s1',supplierName:'Synthetic supplier',at,by:'cook',lines});
  return {data,run,waste,delivery,setNow:(v:string)=>{clock=v;},rid:()=>`r${++n}`};
}

test('access: Stock & Waste needs its own permissions and branch scope', async () => {
  const f = fixture();
  await assert.rejects(f.run('orders',{action:'stock-overview',branchId:'b1'}),{status:403});
  await assert.rejects(f.run('cook',{action:'stock-overview',branchId:'b2'}),{status:403});
  await assert.rejects(f.waste('viewer',{cases:1}),{status:403});
  await assert.rejects(f.run('cook',{action:'stock-settings-save',branchId:'b1',expectedVersion:0,areas:['Freezer']}),{status:403});
  await assert.rejects(f.run('owner',{action:'stock-nothing'}),/Unknown Stock & Waste action/);
  const o = await f.run('cook',{action:'stock-overview',branchId:'b1'});
  assert.deepEqual(o.permissions,['view_stock','count_stock','record_waste']);
  assert.equal(o.lastCount,null);
  assert.deepEqual(o.settings.areas,['Walk-in fridge','Freezer','Dry store','Bar']);
});

test('waste: costed at approved prices, validated, idempotent, and prices hidden without price access', async () => {
  const f = fixture();
  const saved = await f.waste('manager',{cases:1,packs:2,weightKg:3.5});
  assert.equal(saved.entry.valuePence,5000);
  assert.equal(saved.entry.costBasis,'APPROVED_PRICE');
  const hidden = await f.waste('cook',{packs:1});
  assert.equal(hidden.entry.valuePence,null,'staff without price access never receive the cost');
  assert.equal([...f.data.values()].filter(v=>v?.kind==='ENTRY').at(-1).valuePence,500,'the cost is still stored for managers');
  // Same save reference twice creates one entry only.
  const body = {action:'stock-waste-record',branchId:'b1',requestId:'same',entry:{item:'PRODUCT',productId:'p1',packs:1,reason:'DROPPED',at:NOW}};
  await f.run('cook',body); const again = await f.run('cook',body);
  assert.equal(again.duplicate,true);
  await assert.rejects(f.waste('cook',{packs:1,reason:'NOPE'}),/why it was wasted/);
  await assert.rejects(f.waste('cook',{}),/how much/);
  await assert.rejects(f.waste('cook',{productId:'p2',packs:1}),/not counted in single units/);
  await assert.rejects(f.waste('cook',{productId:'old',cases:1}),/current product/);
  await assert.rejects(f.waste('cook',{productId:'b2only',cases:1}),/current product/);
  await assert.rejects(f.waste('cook',{cases:1,reason:'OTHER'}),/Notes is required/);
  await assert.rejects(f.waste('cook',{cases:1,at:'2026-12-03T10:00:00Z'}),/future/);
  await assert.rejects(f.waste('cook',{cases:1,at:'2026-11-20T10:00:00Z'}),/older than 7 days/);
  const unpriced = await f.waste('manager',{productId:'p3',packs:1});
  assert.equal(unpriced.entry.costBasis,'NO_PRICE');
  const dish = await f.run('manager',{action:'stock-waste-record',branchId:'b1',requestId:'d1',entry:{item:'DISH',name:'Test curry',portions:3,costPerPortion:2.5,reason:'OVER_PREPPED',at:NOW}});
  assert.equal(dish.entry.valuePence,750);
  assert.equal(dish.entry.costBasis,'ESTIMATE');
  const audits = [...f.data.keys()].filter(k=>k.startsWith('_audit_logs/'));
  assert.ok(audits.length>=4);
});

test('waste: mistakes are cancelled by a new entry, never edited, and only by the recorder or an approver', async () => {
  const f = fixture();
  const {entry} = await f.waste('cook',{cases:1});
  await assert.rejects(f.run('cook2',{action:'stock-waste-cancel',branchId:'b1',id:entry.id,reason:'Not mine'}),{status:403});
  await assert.rejects(f.run('cook',{action:'stock-waste-cancel',branchId:'b1',id:entry.id,reason:''}),/required/);
  await f.run('cook',{action:'stock-waste-cancel',branchId:'b1',id:entry.id,reason:'Entered twice'});
  await assert.rejects(f.run('manager',{action:'stock-waste-cancel',branchId:'b1',id:entry.id,reason:'Again'}),/already been cancelled/);
  assert.equal(f.data.get(`stock_branches/b1/waste/${entry.id}`).kind,'ENTRY','the original entry is kept as recorded');
  const list = await f.run('manager',{action:'stock-waste-list',branchId:'b1',from:'2026-11-26',to:'2026-12-02'});
  assert.equal(list.entries.length,1);
  assert.equal(list.entries[0].cancelled.reason,'Entered twice');
  assert.equal(list.summary.entries,0);
  assert.equal(list.summary.valuePence,0);
  await assert.rejects(f.run('manager',{action:'stock-waste-list',branchId:'b1',from:'2026-01-01',to:'2026-12-02'}),/three months/);
});

test('stock take: blind counting, one open count, version checks, manager approval sets the starting point', async () => {
  const f = fixture();
  const started = await f.run('cook',{action:'stock-count-start',branchId:'b1',requestId:f.rid()});
  const again = await f.run('cook',{action:'stock-count-start',branchId:'b1',requestId:f.rid()});
  assert.equal(again.existing,true);
  assert.equal(again.count.id,started.count.id,'only one stock take is open per branch');
  const id = started.count.id;
  await assert.rejects(f.run('cook',{action:'stock-count-submit',branchId:'b1',id,expectedVersion:1,lines:[]}),/at least one/);
  const saved = await f.run('cook',{action:'stock-count-save',branchId:'b1',id,expectedVersion:1,lines:[{productId:'p1',cases:2,packs:''},{productId:'p2',cases:null,packs:null}]});
  assert.equal(saved.count.lines.length,1,'blank products are not stored as counted');
  await assert.rejects(f.run('cook',{action:'stock-count-save',branchId:'b1',id,expectedVersion:1,lines:[]}),{status:409});
  await assert.rejects(f.run('cook',{action:'stock-count-save',branchId:'b1',id,expectedVersion:2,lines:[{productId:'p1',cases:-1}]}),/from 0/);
  await assert.rejects(f.run('cook',{action:'stock-count-submit',branchId:'b1',id,expectedVersion:2,lines:[{productId:'old',cases:1}]}),/no longer in the catalogue/);
  const submitted = await f.run('cook',{action:'stock-count-submit',branchId:'b1',id,expectedVersion:2,lines:[{productId:'p1',cases:2,packs:3},{productId:'p2',cases:5}]});
  assert.equal(submitted.count.status,'SUBMITTED');
  assert.equal(submitted.count.expected,undefined,'people counting do not see expected stock');
  await assert.rejects(f.run('cook',{action:'stock-count-save',branchId:'b1',id,expectedVersion:3,lines:[]}),/has been submitted/);
  await assert.rejects(f.run('cook',{action:'stock-count-approve',branchId:'b1',id,expectedVersion:3}),{status:403});
  // Send back, recount, approve.
  await assert.rejects(f.run('manager',{action:'stock-count-return',branchId:'b1',id,expectedVersion:3,note:''}),/required/);
  const back = await f.run('manager',{action:'stock-count-return',branchId:'b1',id,expectedVersion:3,note:'Recount the freezer'});
  assert.equal(back.count.status,'DRAFT');
  const re = await f.run('cook',{action:'stock-count-submit',branchId:'b1',id,expectedVersion:4,lines:[{productId:'p1',cases:2,packs:3},{productId:'p2',cases:5}]});
  const view = await f.run('manager',{action:'stock-count-get',branchId:'b1',id});
  assert.equal(view.count.expected.baselineCountId,null,'the first count has nothing to compare against');
  const approved = await f.run('manager',{action:'stock-count-approve',branchId:'b1',id,expectedVersion:re.count.version});
  assert.equal(approved.count.status,'APPROVED');
  assert.equal(approved.count.valuePence,2*4000+3*500+5*2000);
  const branch = f.data.get('stock_branches/b1');
  assert.equal(branch.lastApprovedCountId,id);
  assert.equal(branch.openCountId,undefined);
  const o = await f.run('cook',{action:'stock-overview',branchId:'b1'});
  assert.equal(o.lastCount.valuePence,null,'stock value is hidden without price access');
  assert.equal(o.openCount,null);
});

test('stock take: expected = last approved count + deliveries since - waste since', async () => {
  const f = fixture();
  const first = await f.run('manager',{action:'stock-count-start',branchId:'b1',requestId:f.rid()});
  await f.run('manager',{action:'stock-count-submit',branchId:'b1',id:first.count.id,expectedVersion:1,lines:[{productId:'p1',cases:2,packs:0}]});
  await f.run('manager',{action:'stock-count-approve',branchId:'b1',id:first.count.id,expectedVersion:2});
  f.delivery('2026-12-02T09:00:00.000Z',[{productId:'p1',name:'Test chicken',cases:9,packs:0}]); // before the count: ignored
  f.delivery('2026-12-02T11:00:00.000Z',[{productId:'p1',name:'Test chicken',cases:3,packs:4},{productId:'p2',name:'Test rice',cases:2,packs:0}]);
  f.setNow('2026-12-02T12:00:00.000Z');
  await f.waste('cook',{cases:1});
  const mistake = await f.waste('cook',{cases:1});
  await f.run('cook',{action:'stock-waste-cancel',branchId:'b1',id:mistake.entry.id,reason:'Entered twice'});
  f.setNow('2026-12-02T13:00:00.000Z');
  const second = await f.run('cook',{action:'stock-count-start',branchId:'b1',requestId:f.rid()});
  await f.run('cook',{action:'stock-count-submit',branchId:'b1',id:second.count.id,expectedVersion:1,lines:[{productId:'p1',cases:3,packs:4}]});
  const view = await f.run('manager',{action:'stock-count-get',branchId:'b1',id:second.count.id});
  assert.deepEqual(view.count.expected.lines,{p1:{cases:4,packs:4},p2:{cases:2,packs:0}});
  const o = await f.run('manager',{action:'stock-overview',branchId:'b1'});
  assert.equal(o.deliveriesSince.count,1);
  assert.equal(o.wasteWeek.entries,1);
  assert.equal(o.wasteWeek.valuePence,4000);
});

test('deliveries: only what staff confirmed arrived goes into stock', () => {
  const record = {id:'o1',branchId:'b1',supplierId:'s1',supplierName:'Synthetic supplier',
    receipt:{submittedAt:NOW,submittedBy:'cook',statuses:[],documentIds:[],readable:true,notes:'',version:1,
      issues:[{id:'i1',kind:'DAMAGED',lineId:'o1:p1:case',quantity:1,notes:'',documentIds:[]},{id:'i2',kind:'INCORRECT',lineId:'o1:p2:pack',quantity:5,notes:'',documentIds:[]}]},
    lines:[
      {id:'o1:p1:case',productId:'p1',name:'Test chicken',ordered:4,received:3},
      {id:'o1:p1:pack',productId:'p1',name:'Test chicken',ordered:2,received:2},
      {id:'o1:p2:pack',productId:'p2',name:'Test rice',ordered:5,received:5},
      {id:'o1:p3:case',productId:'p3',name:'Missing',ordered:2,received:0},
    ]} as unknown as InvoiceCase;
  const d = deliveryFromCase(record)!;
  assert.equal(d.id,'delivery_o1','one delivery per Receiving check, so a repeat cannot add stock twice');
  assert.deepEqual(d.lines,[{productId:'p1',name:'Test chicken',cases:2,packs:2}]);
  assert.equal(deliveryFromCase({...record,receipt:{...record.receipt,submittedAt:undefined}} as InvoiceCase),null);
});

test('summaries ignore cancelled waste and rank by cost', () => {
  const base = {branchId:'b1',at:NOW,recordedAt:NOW,by:'u',byName:'U',item:'PRODUCT',cases:0,packs:1,portions:0,weightKg:null,reason:'DROPPED',notes:'',costBasis:'APPROVED_PRICE'} as const;
  const w:WasteEntry[] = [{...base,id:'a',kind:'ENTRY',productId:'p1',name:'A',valuePence:100},{...base,id:'b',kind:'ENTRY',productId:'p2',name:'B',valuePence:900},
    {...base,id:'c',kind:'ENTRY',productId:'p2',name:'B',valuePence:null},{...base,id:'cancel_a',kind:'CANCEL',cancelsId:'a',productId:'p1',name:'A',valuePence:100}];
  const s = wasteSummary(w);
  assert.equal(s.entries,2); assert.equal(s.valuePence,900); assert.equal(s.unpriced,1);
  assert.equal(s.top[0].name,'B');
  assert.deepEqual(expectedStock([{productId:'p2',cases:0,packs:3}],[],w),{p2:{cases:0,packs:1}});
});
