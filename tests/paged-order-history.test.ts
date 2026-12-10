import test from 'node:test';
import assert from 'node:assert/strict';
import {moveFromHead,mergePagedOrders,isMissingIndex} from '../app/htos/usePagedOrders.ts';
import {pagesOrderHistory,ukDayBounds} from '../shared/order-scope.ts';
import {staffUploadOrders} from '../app/htos/staffUploadOrders.ts';
import {withServerReadLog} from '../server/read-log-service.ts';

const order=(id:string,createdAt:string)=>({id,createdAt} as any);

test('orders pushed out of the live head by newer orders stay on screen; deleted ones go',()=>{
 const previous=[order('c','2026-12-10T10:00:00Z'),order('b','2026-12-09T10:00:00Z'),order('a','2026-12-08T10:00:00Z')];
 // A new order "d" arrives in a full head of three: "a" slips out and must move to the older list.
 const next=[order('d','2026-12-10T11:00:00Z'),previous[0],previous[1]];
 const older=moveFromHead(previous,next,new Map(),true);
 assert.deepEqual([...older.keys()],['a']);
 assert.deepEqual(mergePagedOrders(next,older).map(o=>o.id),['d','c','b','a']);
 // Draft "c" is deleted (newer than the oldest in the head): it must not come back.
 const afterDelete=[next[0],next[2],order('z','2026-12-07T10:00:00Z')];
 assert.equal(moveFromHead(next,afterDelete,older,true).has('c'),false);
 // A head that is not full has nothing pushed out of it.
 assert.equal(moveFromHead(previous,[previous[0]],new Map(),false).size,0);
 // The head always wins over an older copy of the same order.
 const stale=new Map([['c',{...previous[0],status:'PLACED'}]]);
 assert.equal(mergePagedOrders([{...previous[0],status:'CANCELLED'}],stale)[0].status,'CANCELLED');
});

test('a missing database index is recognised so the filter falls back to the orders already read',()=>{
 assert.equal(isMissingIndex({code:'failed-precondition'}),true);
 assert.equal(isMissingIndex(new Error('The query requires an index. You can create it here')),true);
 assert.equal(isMissingIndex({code:'permission-denied'}),false);
});

test('only whole-group users who can see prices page Order history from the database',()=>{
 assert.equal(pagesOrderHistory({id:'o',active:true,role:'CREATOR',allBranches:true,allSuppliers:true} as any,true),true);
 assert.equal(pagesOrderHistory({id:'o',active:true,role:'CREATOR',allBranches:true,allSuppliers:true} as any,false),false);
 assert.equal(pagesOrderHistory({id:'m',active:true,role:'MANAGER',branchId:'b',allSuppliers:true} as any,true),false);
 assert.equal(pagesOrderHistory(null,true),false);
});

test('report dates cover whole UK days, including summer time and the last day',()=>{
 assert.deepEqual(ukDayBounds('2026-07-01','2026-07-31'),['2026-06-30T23:00:00.000Z','2026-07-31T23:59:59.999Z']);
 assert.deepEqual(ukDayBounds('2026-12-01T00:00:00.000Z','2026-12-10T12:00:00.000Z'),['2026-12-01T00:00:00.000Z','2026-12-10T12:00:00.000Z']);
});

test('upload list is newest first and status filters only use statuses already read',()=>{
 const orders=[order('a','2026-12-01T00:00:00Z'),order('b','2026-12-03T00:00:00Z'),order('c','2026-12-02T00:00:00Z')];
 assert.deepEqual(staffUploadOrders(orders,{},'all').map(o=>o.id),['b','c','a']);
 const summaries:any={a:{id:'a',receipt:'SUBMITTED'},c:{id:'c',receipt:'DRAFT'}};
 assert.deepEqual(staffUploadOrders(orders,summaries,'submitted').map(o=>o.id),['a']);
 assert.deepEqual(staffUploadOrders(orders,summaries,'todo').map(o=>o.id),['c']);
});

test('server read log wrapper returns the route result and never logs a request that read nothing',async()=>{
 let asked=0;
 const handler=withServerReadLog('order-action',async(a:number,b:number)=>a+b,()=>{asked++;throw new Error('no database');});
 assert.equal(await handler(2,3),5);
 assert.equal(asked,0);
 const failing=withServerReadLog('users',async()=>{throw new Error('route failed');},()=>{throw new Error('unused');});
 await assert.rejects(failing(),/route failed/);
});
