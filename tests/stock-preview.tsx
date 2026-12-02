import React from 'react';
import {createRoot} from 'react-dom/client';
import {HashRouter} from 'react-router-dom';
import {useAppStore} from '../store';
import StockWaste,{stockTransport} from '../app/htos/StockWaste';
import {stockAction} from '../server/stock-service';
import '../app/htos/htos.css';
import '../app/htos/brand.css';
import '../app/htos/polish.css';
import '../app/htos/design5.css';

// Offline preview: the real Stock & Waste server logic runs against an in-memory store of synthetic records.
// Nothing here connects to production. Products, prices and people are made up.
const params = new URLSearchParams(location.search);
const scene = params.get('scene')||'review';
const NOW = '2026-12-02T15:00:00.000Z';
const products = [
  ['p1','Test chicken thighs','s1',38.5,null,'CASE_ONLY','Box','','4 x 2.5 kg','Walk-in fridge'],
  ['p2','Test salmon fillet','s2',62,15.8,'DUAL','Box','Kg','4 x 1 kg','Walk-in fridge'],
  ['p3','Test frozen edamame','s1',21,null,'CASE_ONLY','Case','','10 x 1 kg','Freezer'],
  ['p4','Test gyoza (chicken)','s1',29.9,null,'CASE_ONLY','Case','','6 x 30 pcs','Freezer'],
  ['p5','Test jasmine rice','s1',24.5,null,'CASE_ONLY','Sack','','20 kg','Dry store'],
  ['p6','Test soy sauce','s1',18,4.6,'DUAL','Case','Bottle','6 x 1.8 L','Dry store'],
  ['p7','Test panko','s1',16.4,null,'CASE_ONLY','Case','','10 x 1 kg','Dry store'],
  ['p8','Test Asahi 330 ml','s3',27.6,1.15,'DUAL','Case','Bottle','24 x 330 ml','Bar'],
  ['p9','Test spring onion','s2',null,1.2,'PACK_ONLY','','Bunch','',''],
  ['p10','Test avocado','s2',14,null,'CASE_ONLY','Tray','','12 pcs','Walk-in fridge'],
] as const;
const data = new Map<string,any>(Object.entries({
  'users/owner':{role:'CREATOR',active:true,displayName:'Preview manager'},
  'users/cook':{role:'STAFF',active:true,displayName:'Sam (kitchen)',branchIds:['b1'],permissionMode:'CUSTOM',customPermissions:['view_stock','count_stock','record_waste']},
  'settings/role_permissions':{map:{}},
  'branches/b1':{name:'Test branch',active:true},
}));
for (const [id,name,supplierId,casePrice,packPrice,unitType,caseUnitName,packUnitName,packSize] of products)
  data.set(`products/${id}`,{name,supplierId,active:true,allowedBranchIds:[],casePrice:casePrice??undefined,packPrice:packPrice??undefined,unitType,caseUnitName,packUnitName,packSize});
data.set('stock_branches/b1',{version:1,areas:['Walk-in fridge','Freezer','Dry store','Bar'],productAreas:Object.fromEntries(products.filter(p=>p[9]).map(p=>[p[0],p[9]]))});
const snapshot = (path:string) => ({id:path.split('/').at(-1),exists:data.has(path),data:()=>structuredClone(data.get(path))});
const ops:Record<string,(a:any,b:any)=>boolean> = {'==':(a,b)=>a===b,'>':(a,b)=>a>b,'<':(a,b)=>a<b,'>=':(a,b)=>a>=b};
class Query { filters:Array<[string,string,unknown]>=[];count=1000;order:[string,string]|null=null; constructor(public path:string){}
  copy(){return Object.assign(new Query(this.path),this);} where(k:string,o:string,v:unknown){const q=this.copy();q.filters=[...this.filters,[k,o,v]];return q;}
  orderBy(k:string,d='asc'){const q=this.copy();q.order=[k,d];return q;} limit(n:number){const q=this.copy();q.count=n;return q;} }
const depth=(p:string)=>p.split('/').length;
const get = async(ref:any)=>{ if(!(ref instanceof Query))return snapshot(ref.path);
  let paths=[...data.keys()].filter(p=>p.startsWith(ref.path+'/')&&depth(p)===depth(ref.path)+1&&ref.filters.every(([k,o,v])=>ops[o](data.get(p)[k],v)));
  if(ref.order){const [k,d]=ref.order;paths.sort((a,b)=>String(data.get(a)[k]).localeCompare(String(data.get(b)[k]))*(d==='desc'?-1:1));}
  paths=paths.slice(0,ref.count);return {docs:paths.map(snapshot),size:paths.length}; };
const db:any = {doc:(path:string)=>({path}),collection:(path:string)=>new Query(path),runTransaction:async(fn:any)=>{
  const writes:any[]=[];
  const result = await fn({get,getAll:(...refs:any[])=>Promise.all(refs.map(get)),create:(ref:any,value:any)=>writes.push({path:ref.path,value,create:true}),set:(ref:any,value:any)=>writes.push({path:ref.path,value})});
  for (const w of writes) if (w.create&&data.has(w.path)) throw new Error('Duplicate document');
  for (const w of writes) data.set(w.path,structuredClone(w.value));
  return result;
}};
let clock = NOW, user = 'owner';
const call = (body:any, as=user) => stockAction(db,as,body,()=>clock);
stockTransport.call = async body => { await new Promise(r=>setTimeout(r,100)); return call(body); };

async function seed(){
  // Monday night count, approved.
  clock='2026-11-30T22:00:00.000Z';
  const c1=(await call({action:'stock-count-start',branchId:'b1',requestId:'first'},'cook')).count;
  await call({action:'stock-count-submit',branchId:'b1',id:c1.id,expectedVersion:1,lines:[
    {productId:'p1',cases:3},{productId:'p2',cases:1,packs:2},{productId:'p3',cases:4},{productId:'p4',cases:3},{productId:'p5',cases:2},
    {productId:'p6',cases:2,packs:3},{productId:'p7',cases:2},{productId:'p8',cases:5,packs:10},{productId:'p9',packs:6},{productId:'p10',cases:1}]},'cook');
  clock='2026-11-30T22:30:00.000Z';
  await call({action:'stock-count-approve',branchId:'b1',id:c1.id,expectedVersion:2});
  // Deliveries added from submitted Receiving checks (the real link writes these documents).
  const del=(id:string,at:string,supplierName:string,lines:any[])=>data.set(`stock_branches/b1/movements/delivery_${id}`,{id:`delivery_${id}`,kind:'DELIVERY',branchId:'b1',caseId:id,supplierId:'s1',supplierName,at,by:'cook',lines});
  del('o101','2026-12-01T08:40:00.000Z','Synthetic Foods Ltd',[{productId:'p1',name:'Test chicken thighs',cases:4,packs:0},{productId:'p3',name:'Test frozen edamame',cases:2,packs:0},{productId:'p5',name:'Test jasmine rice',cases:2,packs:0},{productId:'p7',name:'Test panko',cases:1,packs:0}]);
  del('o102','2026-12-01T10:15:00.000Z','Synthetic Fresh Fish',[{productId:'p2',name:'Test salmon fillet',cases:2,packs:0},{productId:'p9',name:'Test spring onion',cases:0,packs:10},{productId:'p10',name:'Test avocado',cases:2,packs:0}]);
  del('o103','2026-12-02T09:05:00.000Z','Synthetic Drinks',[{productId:'p8',name:'Test Asahi 330 ml',cases:3,packs:0}]);
  // Waste.
  let n=0;const w=async(at:string,entry:any,as='cook')=>{clock=at;return call({action:'stock-waste-record',branchId:'b1',requestId:`w${++n}`,entry:{at,item:'PRODUCT',...entry}},as);};
  await w('2026-12-01T14:20:00.000Z',{productId:'p2',packs:1.2,weightKg:1.2,reason:'OUT_OF_DATE',notes:'Past use-by'});
  await w('2026-12-01T21:40:00.000Z',{item:'DISH',name:'Chicken katsu curry',portions:6,costPerPortion:2.85,weightKg:2.4,reason:'OVER_PREPPED'},'owner');
  await w('2026-12-02T12:10:00.000Z',{productId:'p10',cases:0.5,reason:'QUALITY',notes:'Brown inside'});
  await w('2026-12-02T13:00:00.000Z',{item:'DISH',name:'Salmon nigiri',portions:4,costPerPortion:1.9,reason:'PLATE'},'owner');
  const dup=await w('2026-12-02T13:30:00.000Z',{productId:'p8',packs:2,reason:'DROPPED'});
  clock='2026-12-02T13:35:00.000Z';
  await call({action:'stock-waste-cancel',branchId:'b1',id:dup.entry.id,reason:'Entered twice by mistake'},'cook');
  await w('2026-12-02T13:31:00.000Z',{productId:'p8',packs:2,reason:'DROPPED'});
  clock=NOW;
  if (scene==='overview') return;
  const c2=(await call({action:'stock-count-start',branchId:'b1',requestId:'second'},'cook')).count;
  const lines=[{productId:'p1',cases:5},{productId:'p2',cases:2,packs:0.5},{productId:'p3',cases:6},{productId:'p4',cases:2},{productId:'p5',cases:4},
    {productId:'p6',cases:2,packs:1},{productId:'p7',cases:3},{productId:'p8',cases:7,packs:12},{productId:'p10',cases:2}];
  if (scene==='counting') { await call({action:'stock-count-save',branchId:'b1',id:c2.id,expectedVersion:1,lines:lines.slice(0,3)},'cook'); return; }
  await call({action:'stock-count-submit',branchId:'b1',id:c2.id,expectedVersion:1,lines},'cook');
}
const roleUser = params.get('as')==='cook'?{id:'cook',...data.get('users/cook')}:{id:'owner',...data.get('users/owner')};
useAppStore.setState({
  currentUser:roleUser as any,
  branches:[{id:'b1',name:'Test branch',code:'TB',active:true} as any],
  suppliers:[{id:'s1',name:'Synthetic Foods Ltd',active:true},{id:'s2',name:'Synthetic Fresh Fish',active:true},{id:'s3',name:'Synthetic Drinks',active:true}] as any,
  products:products.map(([id,name,supplierId,casePrice,packPrice,unitType,caseUnitName,packUnitName,packSize],i)=>({id,name,supplierId,categoryId:'c1',displayOrder:i,active:true,allowedBranchIds:[],casePrice:casePrice??undefined,packPrice:packPrice??undefined,unitType,caseUnitName,packUnitName,packSize})) as any,
});
seed().then(()=>{
  user = roleUser.id;
  if(!location.hash)location.hash=`#/?tab=${params.get('tab')||'overview'}`;
  createRoot(document.getElementById('root')!).render(<HashRouter><main className="h-content" style={{maxWidth:1100,margin:'0 auto'}}><StockWaste/></main></HashRouter>);
}).catch(e=>{document.body.textContent='Preview seed failed: '+e.message;console.error(e);});
