import test from 'node:test';
import assert from 'node:assert/strict';
import {createSharedListeners} from '../shared/shared-listener.ts';
import {quotaDayStart,usageWarning,readDatabaseUsage,databaseUsageAction,forgetDatabaseUsage,FREE_DAILY} from '../server/database-usage-service.ts';

function source(){let reads=0,stops=0;let sinks:any[]=[];return {get reads(){return reads;},get stops(){return stops;},start(next:any,error:any){reads++;sinks.push({next,error});next([{id:'p'}]);return()=>{stops++;};},fail(e:any){sinks.forEach(s=>s.error(e));}};}

test('leaving a page keeps its data so coming back costs no new read',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const subscribe=createSharedListeners(undefined,600000),s=source(),seen:any[]=[];
 subscribe('u/products',s.start,()=>{},assert.fail)();
 assert.equal(s.stops,0);
 const stop=subscribe('u/products',s.start,v=>seen.push(v),assert.fail);
 assert.equal(s.reads,1);assert.deepEqual(seen,[[{id:'p'}]]);
 stop();t.mock.timers.tick(599999);assert.equal(s.stops,0);
 t.mock.timers.tick(1);assert.equal(s.stops,1);
 subscribe('u/products',s.start,()=>{},assert.fail)({immediate:true});assert.equal(s.reads,2);assert.equal(s.stops,2);
});
test('sign-out releases kept data at once and failed sources are never kept',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const subscribe=createSharedListeners(undefined,600000),s=source(),f=source();
 subscribe('u/a',s.start,()=>{},assert.fail)();
 const keep=subscribe('u/b',s.start,()=>{},assert.fail);
 subscribe.releaseIdle();assert.equal(s.stops,1);keep();
 const stop=subscribe('u/c',f.start,()=>{},()=>{});f.fail({code:'resource-exhausted'});stop();assert.equal(f.stops,1);
 subscribe('u/c',f.start,()=>{},()=>{})({immediate:true});assert.equal(f.reads,2);
});
test('quota day starts at midnight Pacific (08:00 London in winter, 07:00 in summer)',()=>{
 assert.equal(quotaDayStart(new Date('2026-12-07T16:19:00Z')).toISOString(),'2026-12-07T08:00:00.000Z');
 assert.equal(quotaDayStart(new Date('2026-12-07T07:59:00Z')).toISOString(),'2026-12-06T08:00:00.000Z');
 assert.equal(quotaDayStart(new Date('2026-07-01T12:00:00Z')).toISOString(),'2026-07-01T07:00:00.000Z');
});
test('warning at 80% of any free allowance',()=>{
 assert.equal(usageWarning({reads:39999,writes:0,deletes:0}),'');
 assert.equal(usageWarning({reads:40000,writes:0,deletes:0}),'near');
 assert.equal(usageWarning({reads:0,writes:20000,deletes:0}),'over');
});
const monitoring=(status=200)=>{const calls:string[]=[];return {calls,fetch:(async(url:string)=>{calls.push(url);if(status!==200)return new Response('',{status});
 const hourly=url.includes('alignmentPeriod=3600s');
 return Response.json({timeSeries:[{points:hourly?[{interval:{endTime:'2026-12-07T10:00:00Z'},value:{int64Value:'3000'}},{interval:{endTime:'2026-12-07T09:00:00Z'},value:{int64Value:'1000'}}]:[{interval:{endTime:'x'},value:{int64Value:url.includes('read_count')?'42000':'200'}}]}]});}) as any};};
test('usage totals come from Cloud Monitoring with hourly reads in order',async()=>{
 const m=monitoring();const u=await readDatabaseUsage({projectId:'p',token:async()=>'t',fetch:m.fetch,now:new Date('2026-12-07T16:20:00Z')});
 assert.ok(u.available);if(!u.available)return;
 assert.deepEqual(u.totals,{reads:42000,writes:200,deletes:200});assert.equal(u.warning,'near');assert.deepEqual(u.free,FREE_DAILY);
 assert.deepEqual(u.hourlyReads.map(h=>[h.hour.slice(11,16),h.reads]),[['08:00',1000],['09:00',3000],['16:00',38000]]);assert.equal(u.resetsAt,'2026-12-08T08:00:00.000Z');
 assert.ok(m.calls.every(c=>c.includes('interval.startTime=2026-12-07T08%3A00%3A00.000Z')));
 assert.ok(m.calls.some(c=>c.includes('alignmentPeriod=3600s')&&c.includes('interval.endTime=2026-12-07T16%3A00%3A00.000Z')));
});
test('missing Monitoring permission is reported, not thrown',async()=>{
 const u=await readDatabaseUsage({projectId:'p',token:async()=>'t',fetch:monitoring(403).fetch});
 assert.deepEqual([u.available,(u as any).reason],[false,'permission']);
});
test('only an active owner can see database use, and answers are reused for 5 minutes',async()=>{
 forgetDatabaseUsage();
 const db=(profile:any)=>({doc:()=>({get:async()=>({data:()=>profile})})}) as any;
 const m=monitoring(),deps={projectId:'p',token:async()=>'t',fetch:m.fetch,now:new Date('2026-12-07T16:00:00Z')};
 await assert.rejects(databaseUsageAction(db({active:true,role:'MANAGER'}),'u',deps),{status:403});
 await assert.rejects(databaseUsageAction(db({active:false,role:'CREATOR'}),'u',deps),{status:403});
 assert.equal(m.calls.length,0);
 await databaseUsageAction(db({active:true,role:'CREATOR'}),'u',deps);await databaseUsageAction(db({active:true,role:'CREATOR'}),'u',deps);
 assert.equal(m.calls.length,4);
});
test('loading data does not make other screens re-read; saving still does',async()=>{
 const {isReadOnlyAction}=await import('../app/htos/ui.tsx');
 for(const a of ['menu-list','menu-products','menu-spec-status','menu-costing-get','invoice-case-list','invoice-case-get','help-list','order-email-preview','status','ks-today'])assert.equal(isReadOnlyAction(a),true,a);
 for(const a of ['menu-save','product-bulk','order-save','catalog-commit','ks-record','invoice-review','help-submit'])assert.equal(isReadOnlyAction(a),false,a);
});
test('Overview counts pending price notices without reading every notice',async()=>{
 const {syncDemand}=await import('../shared/sync-demand.ts');
 assert.equal(syncDemand('/overview').priceNoticesPendingOnly,true);
 assert.equal(syncDemand('/catalogue-prices').priceNoticesPendingOnly,false);
 assert.equal(syncDemand('/settings?tab=approvals').priceNoticesPendingOnly,false);
});
test('read log: device tally counts listener deliveries by screen and data',async()=>{
 const t=await import('../shared/read-tally.ts');t.takeCounts();
 const handler=t.countedSnapshot('products',()=>{});
 handler({metadata:{fromCache:true},docChanges:()=>[1,2]} as any);
 handler({metadata:{fromCache:false},docChanges:()=>[1,2,3]} as any);
 handler({metadata:{fromCache:false},docChanges:()=>[]} as any);
 t.tally('ks-today',40,'kitchen');t.tally('ks-today',2,'kitchen');t.tally('x',0,'kitchen');
 const counts=t.takeCounts();
 assert.equal(counts['server.products'],3);assert.equal(counts['kitchen.ks-today'],42);assert.equal(Object.keys(counts).length,2);
 assert.equal(t.snapshotReads({metadata:{fromCache:false},docChanges:()=>[]},true),1,'an empty first answer still costs one read');
 t.putBack({'a.b':2});assert.deepEqual(t.takeCounts(),{'a.b':2});
});
test('read log: server validates counts and saves one increment write',async()=>{
 const {validCounts,addReadCounts,readTodayLog,quotaDayId}=await import('../server/read-log-service.ts');
 assert.throws(()=>validCounts({'bad key':1}));assert.throws(()=>validCounts({'a.b':-1}));assert.throws(()=>validCounts([]));
 assert.deepEqual(validCounts({'orders.products':5,'a.b':0}),{'orders.products':5});
 assert.equal(quotaDayId(new Date('2026-12-07T07:59:00Z')),'2026-12-06');assert.equal(quotaDayId(new Date('2026-12-07T08:00:00Z')),'2026-12-07');
 const writes:any[]=[];const stored:any={areas:{'orders__products':900,'kitchen__ks-today':100}};
 const db:any={collection:(c:string)=>({doc:(id:string)=>({set:async(v:any,o:any)=>writes.push({c,id,v,o}),get:async()=>({data:()=>stored})})})};
 await addReadCounts(db,{'orders.products':5},new Date('2026-12-07T12:00:00Z'));
 assert.equal(writes.length,1);assert.equal(writes[0].c,'_read_log');assert.equal(writes[0].id,'2026-12-07');assert.ok('orders__products' in writes[0].v.areas);
 const log=await readTodayLog(db);assert.equal(log.total,1000);assert.deepEqual(log.rows[0],{screen:'orders',data:'products',reads:900});
});
test('read meter counts documents per request, one for an empty query, and nothing outside a request',async()=>{
 const {chargeFor,metered,currentReads,wrap,installReadMeter}=await import('../server/read-meter.ts');
 assert.equal(chargeFor({docs:[1,2,3]}),3);assert.equal(chargeFor({docs:[]}),1);assert.equal(chargeFor({exists:false}),1);assert.equal(chargeFor([1,2]),2);
 installReadMeter();const {Query,Transaction,Firestore}=await import('firebase-admin/firestore');
 for(const [proto,name] of [[Query.prototype,'get'],[Transaction.prototype,'get'],[Transaction.prototype,'getAll'],[Firestore.prototype,'getAll']] as const)assert.ok((proto as any)[name].__htosMetered,name);
 const stub:any={get:async(n:number)=>({docs:Array.from({length:n})}),all:async()=>[1,2]};wrap(stub,'get');wrap(stub,'all');wrap(stub,'get');
 await stub.get(5);assert.equal(currentReads(),0,'outside a request nothing is counted');
 const {reads}=await metered(async()=>{await stub.get(3);await stub.get(0);await stub.all();await Promise.all([stub.get(2),stub.get(2)]);});
 assert.equal(reads,3+1+2+4);
 const [a,b]=await Promise.all([metered(()=>stub.get(7)),metered(()=>stub.get(1))]);assert.deepEqual([a.reads,b.reads],[7,1],'parallel requests are kept apart');
});
test('home page (workspace choice) reads no orders, products or price notices; the Overview reads price notices but not the order list',async()=>{
 const {syncDemand}=await import('../shared/sync-demand.ts');
 const home=syncDemand('/'),overview=syncDemand('/overview');
 assert.equal(home.orders,false);assert.equal(home.priceNotices,false);assert.equal(home.productExists,false);
 assert.equal(overview.orders,false,'the light Overview asks the server for counts instead');assert.equal(overview.priceNotices,true);assert.equal(overview.productExists,true);
});
test('read log: each area is listed once (HACCP sub-pages and Settings tabs grouped)',async()=>{
 const {readsByArea}=await import('../app/htos/DatabaseUsage.tsx');
 const rows=[{screen:'kitchen',data:'ks-today',reads:160},{screen:'kitchen-daily',data:'ks-today',reads:50},{screen:'haccp',data:'x',reads:10},{screen:'settings-users',data:'users',reads:30},{screen:'settings-products',data:'products',reads:20},{screen:'overview',data:'orders',reads:500},{screen:'home',data:'profile',reads:5}];
 const areas=readsByArea(rows);
 assert.deepEqual(areas.map(a=>a[0]),['Overview','HACCP','Settings','Home (workspace choice)']);
 assert.equal(areas.find(a=>a[0]==='HACCP')![1],220);
});
test('read log: the home page is logged apart from the Overview',async()=>{
 const t=await import('../shared/read-tally.ts');
 const g:any=globalThis,had='window' in g,old=g.window;
 g.window={location:{hash:'#/'}};assert.equal(t.currentScreen(),'home');
 g.window={location:{hash:'#/overview'}};assert.equal(t.currentScreen(),'overview');
 g.window={location:{hash:'#/kitchen?tab=daily'}};assert.equal(t.currentScreen(),'kitchen-daily');
 if(had)g.window=old;else delete g.window;
});
