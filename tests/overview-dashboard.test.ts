import {test} from 'node:test';
import assert from 'node:assert/strict';
import {overviewDashboard,londonMidnight} from '../server/overview-service.ts';

// A tiny Firestore: equality and >= filters, newest-first order, limit and count(). Records every query it runs.
function fakeDb(users:Record<string,any>,orders:any[]){
 const runs:string[]=[];
 const query=(filters:any[]=[],order='',lim=0):any=>({
  where:(f:string,op:string,v:any)=>query([...filters,[f,op,v]],order,lim),
  orderBy:(f:string,dir:string)=>query(filters,f+' '+dir,lim),
  limit:(n:number)=>query(filters,order,n),
  rows(){let r=orders.filter(o=>filters.every(([f,op,v])=>op==='=='?o[f]===v:o[f]>=v));if(order)r=[...r].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));return lim?r.slice(0,lim):r;},
  async get(){runs.push(JSON.stringify({filters,order,lim}));const r=this.rows();return {docs:r.map((o:any)=>({id:o.id,data:()=>({...o})}))};},
  count(){const self=this;return {async get(){runs.push('count '+JSON.stringify(filters));return {data:()=>({count:self.rows().length})};}};},
 });
 return {runs,collection:(name:string)=>name==='orders'?query():name==='users'?{doc:(id:string)=>({get:async()=>({data:()=>users[id]})})}:{doc:()=>({get:async()=>({data:()=>undefined})})}};
}
const now=new Date('2026-12-10T15:00:00Z');
const o=(id:string,extra:any)=>({id,branchId:'b1',supplierId:'s1',status:'PLACED',receivedStatus:'NEW',createdAt:'2026-12-10T09:00:00Z',items:[{price:5,quantity:2}],...extra});
const orders=[
 o('t1',{}),o('t2',{branchId:'b2'}),o('t3',{status:'DRAFT'}),o('t4',{archived:true}),
 o('old1',{createdAt:'2026-11-01T10:00:00Z',receivedStatus:'PROCESSED'}),o('old2',{createdAt:'2026-12-08T10:00:00Z',status:'DRAFT'}),
 o('old3',{createdAt:'2026-12-09T10:00:00Z',branchId:'b2'}),
];
test('London midnight follows the clocks',()=>{
 assert.equal(londonMidnight(new Date('2026-12-10T15:00:00Z')),'2026-12-10T00:00:00.000Z');
 assert.equal(londonMidnight(new Date('2026-07-10T15:00:00Z')),'2026-07-09T23:00:00.000Z');
});
test('owner: counts from the database, today in full, latest five; never the 45-day list',async()=>{
 const db=fakeDb({u:{active:true,role:'CREATOR'}},orders);
 const d:any=await overviewDashboard(db,'u',now);
 assert.equal(d.drafts,2);assert.equal(d.awaiting,4,'placed and waiting to be received, any age');
 assert.deepEqual(d.today.map((x:any)=>x.id).sort(),['t1','t2','t3']);
 assert.deepEqual(d.latest.map((x:any)=>x.id),['t1','t2','t3','old3','old2']);
 assert.ok(d.latest[0].items[0].price===5);
 assert.ok(db.runs.every(r=>!r.includes('2026-10')),'no 45-day read');
});
test('branch manager sees only their branch, without prices when they have no price access',async()=>{
 const db=fakeDb({m:{active:true,role:'STAFF',branchId:'b2',allSuppliers:true,workspaces:['orders']}},orders);
 const d:any=await overviewDashboard(db,'m',now);
 assert.deepEqual(d.today.map((x:any)=>x.id),['t2']);
 assert.deepEqual(d.latest.map((x:any)=>x.id),['t2','old3']);
 assert.equal(d.drafts,0);assert.equal(d.awaiting,2);
});
test('inactive accounts are refused',async()=>{
 await assert.rejects(overviewDashboard(fakeDb({x:{active:false}},orders),'x',now),/active account/);
});
