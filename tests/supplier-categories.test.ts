import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {missingCategoryIds} from '../shared/supplier-categories.ts';
import {mergeProductSnapshot} from '../shared/product-snapshot.ts';
import {buildOrderPack} from '../shared/order-pack.ts';
import {createSharedListeners} from '../shared/shared-listener.ts';

const product=(id:string,supplierId:string,categoryId:string)=>({id,supplierId,categoryId,active:true}) as any;
function harness(database:any[]){
 const hooks:any[]=[],asked:any[]=[];let index=0,pending:any[]=[];
 const state:any={currentUser:{id:'u',active:true},products:[],categories:[],setCategories:(value:any[])=>{state.categories=value;}};
 const useAppStore:any=(select:any)=>select(state);useAppStore.getState=()=>state;
 const docs=(rows:any[])=>({docs:rows.map(r=>({id:r.id,data:()=>r})),size:rows.length,empty:!rows.length,metadata:{fromCache:false}});
 const find=(ref:any)=>{asked.push(ref.c);return docs(database.filter(r=>ref.c.op==='=='?r[ref.c.field]===ref.c.value:ref.c.value.includes(r.id)));};
 const react={useState:(first:any)=>{const i=index++;if(!(i in hooks))hooks[i]=first;return [hooks[i],(v:any)=>hooks[i]=v];},
  useEffect:(run:any,deps:any[])=>{const i=index++,prev=hooks[i];if(!prev||deps.some((v,j)=>v!==prev.deps[j]))pending.push(()=>{prev?.stop?.();hooks[i]={deps,stop:run()};});}};
 const modules:any={react,'../firebase-config':{db:{}},'../store':{useAppStore},'../shared/read-tally':{countedSnapshot:(_:any,h:any)=>h,tally(){}},'../shared/order-scope':{orderScopeKey:()=>'u'},'../shared/product-snapshot':{mergeProductSnapshot},'../shared/supplier-categories':{missingCategoryIds},
  './sharedFirestore':{shareFirestore:(_s:any,_k:any,start:any,next:any,error:any)=>start(next,error)},'./databaseStatus':{useDatabaseStatus:(s:any)=>s({quotaMessage:''}),reportDatabaseError:(e:any)=>{throw e;}},
  'firebase/firestore':{collection:()=>({}),documentId:()=>'id',where:(field:any,op:any,value:any)=>({field,op,value}),query:(_:any,c:any)=>({c}),onSnapshot:(ref:any,next:any)=>{next(find(ref));return()=>{};},getDocs:async(ref:any)=>find(ref)}};
 const out:any={};runInNewContext(ts.transpileModule(readFileSync(new URL('../hooks/useSupplierCategories.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:out,require:(k:string)=>{assert.ok(modules[k],k);return modules[k];},JSON,Set,Map});
 return {state,asked,async render(supplierId:string){let ready=false;for(let i=0;i<4;i++){index=0;pending=[];ready=out.useSupplierCategories(supplierId);pending.forEach(f=>f());await new Promise(r=>setTimeout(r,0));}return ready;}};
}
test('Place order reads the chosen supplier’s categories, plus only the shared ones its products use',async()=>{
 const h=harness([{id:'fish',supplierId:'s1'},{id:'meat',supplierId:'s2'},{id:'dry',name:'Old shared category'},{id:'unused'}]);
 h.state.products=[product('p1','s1','fish'),product('p2','s1','dry'),product('p3','s2','meat')];
 assert.equal(await h.render(''),true);assert.equal(h.asked.length,0,'nothing is read before a supplier is chosen');
 assert.equal(await h.render('s1'),true);
 assert.deepEqual(h.state.categories.map((c:any)=>c.id).sort(),['dry','fish']);assert.equal(h.asked.length,2);
 await h.render('s2');assert.deepEqual(h.state.categories.map((c:any)=>c.id).sort(),['dry','fish','meat'],'other suppliers’ names stay');assert.equal(h.asked.length,3);
});
test('a category that no longer exists is asked for once, not again and again',async()=>{
 const h=harness([{id:'fish',supplierId:'s1'}]);h.state.products=[product('p1','s1','deleted')];
 assert.equal(await h.render('s1'),true);await h.render('s1');assert.equal(h.asked.length,2);
});
test('the offline order pack keeps category names of suppliers opened earlier',()=>{
 const base:any={currentUser:{id:'u',active:true},branches:[],suppliers:[],products:[]};
 const first=buildOrderPack({...base,categories:[{id:'fish',supplierId:'s1'},{id:'gone',supplierId:'s2'},{id:'dry'}]},null)!;
 const second=buildOrderPack({...base,categories:[{id:'meat',supplierId:'s2'}]},first)!;
 assert.deepEqual(second.categories.map(c=>c.id).sort(),['dry','fish','meat']);
});
test('an unused source can drop itself, and the next screen reads fresh',()=>{
 const subscribe=createSharedListeners(undefined,600000);let starts=0,control:any;
 const start=(next:any,_e:any,c:any)=>{starts++;control=c;next(starts);return()=>{};},seen:number[]=[];
 const stop=subscribe('k',start,(v:any)=>seen.push(v),assert.fail);
 assert.equal(control.idle(),false);control.close();assert.equal(starts,1,'a source in use cannot be closed');
 stop();assert.equal(control.idle(),true);control.close();
 subscribe('k',start,(v:any)=>seen.push(v),assert.fail)({immediate:true});assert.deepEqual(seen,[1,2]);
});
