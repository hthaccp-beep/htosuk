import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

// Branch and supplier order lists read the last 90 days once, not their whole history, and not the same order twice.
function load(){
 const listens:any[]=[],protectedReads:any[]=[],named:string[]=[];
 const modules:any={
  '../shared/read-tally':{countedSnapshot:(name:string,h:any)=>{named.push(name);return h;}},
  './secureRead':{subscribeProtectedRecords:(request:any,next:any)=>{protectedReads.push(request);next([]);return()=>{};}},
  '../shared/database-errors.ts':{isDatabaseQuotaError:()=>false},
  '../hooks/sharedFirestore':{shareFirestore:(_s:string,_k:string,start:any,apply:any,fail:any)=>start(apply,fail)},
  'firebase/firestore':{collection:(_:any,name:string)=>({name}),query:(ref:any,...c:any[])=>({...ref,c}),where:(field:string,op:string,value:any)=>({field,op,value}),
   onSnapshot:(ref:any,next:any)=>{listens.push(ref.c);next({docs:[{id:'o1',data:()=>({createdAt:since}),metadata:{hasPendingWrites:false}}]});return()=>{};}},
 };
 const output:any={};
 const code=ts.transpileModule(readFileSync(new URL('../utils/orderQueries.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 runInNewContext(code,{exports:output,require:(k:string)=>{assert.ok(modules[k],k);return modules[k];},Map,Set,JSON});
 return {sub:output.subscribeOrderPartitions,listens,protectedReads,named};
}
const since='2026-10-26T00:00:00.000Z';
test('a branch list reads each order since the start day once',()=>{
 const m=load();m.sub({}, [{branchId:'b1'}],()=>{},()=>{},'s',false,since);
 assert.deepEqual(JSON.parse(JSON.stringify(m.listens)),[[{field:'branchId',op:'==',value:'b1'},{field:'createdAt',op:'>=',value:since}]]);
 assert.deepEqual([...m.named],['orders-branch-recent']);
});
test('staff without prices ask the server for the same single list',()=>{
 const m=load();m.sub({}, [{branchId:'b1',supplierId:'s1'}],()=>{},()=>{},'s',true,since);
 assert.deepEqual(JSON.parse(JSON.stringify(m.protectedReads)),[{resource:'orders',branchId:'b1',supplierId:'s1',start:since}]);
});
test('an order covered by two assignments is shown once',()=>{
 const m=load();let latest:any[]=[];
 m.sub({}, [{branchId:'b1'},{supplierId:'s1'}],(o:any[])=>{latest=o;},()=>{},'s',false,since);
 assert.equal(m.listens.length,2);assert.equal(JSON.stringify(latest.map((o:any)=>o.id)),'["o1"]');
});
test('without a start day the old whole-history list is kept',()=>{
 const m=load();m.sub({}, [{branchId:'b1'}],()=>{},()=>{},'s',false);
 assert.deepEqual(JSON.parse(JSON.stringify(m.listens)),[[{field:'branchId',op:'==',value:'b1'}]]);
});
test('older orders stay listed only while they wait to be received',async()=>{
 const {inWorkingWindow}=await import('../utils/orderLifecycle.ts');
 const old='2026-10-01T10:00:00.000Z',recent='2026-11-20T10:00:00.000Z';
 assert.equal(inWorkingWindow({createdAt:recent,receivedStatus:'PROCESSED'},since),true);
 assert.equal(inWorkingWindow({createdAt:old,receivedStatus:'NEW'},since),true);
 assert.equal(inWorkingWindow({createdAt:old,receivedStatus:'PROCESSED'},since),false);
});
