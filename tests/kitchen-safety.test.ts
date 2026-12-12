import test from 'node:test';
import assert from 'node:assert/strict';
import {kitchenAction} from '../server/kitchen-safety-service.ts';
import {parseFormDraft, openaiFormRequest, type FormReader} from '../server/kitchen-form-ai.ts';
import {parseTemperatureReadings,temperatureRequest,type TemperatureReader} from '../server/delivery-temperature-ai.ts';
import {menuAccessChangeError} from '../server/menu-access-guard.ts';
import {runKitchenReminders,renderReminder} from '../server/kitchen-reminders.ts';
import {runKitchenAlerts} from '../server/kitchen-push.ts';
import {kitchenAlerts,deptMatches} from '../shared/kitchen-alerts.ts';
import {verifyGithubToken} from '../server/kitchen-alerts-cron.ts';
import {generateKeyPairSync,sign as rsaSign} from 'node:crypto';
import {buildTasks, coolingTimer, COOLING_CHECK_MINUTES, branchClosed, carryEnd, closingTime, dayScore, expiryState, scorePercent, londonDate, scheduleApplies, taskStatus, emptySchedule, type Checklist, type Equipment, type KitchenRecord, type ProcessPlan} from '../shared/kitchen-safety.ts';
import {groupTasks,groupStatus} from '../shared/kitchen-safety.ts';
import {WORKBOOK_TEMPLATES, checklistForTemplate, templatesNotAdded, templateFitsChecklist, templateSchedule} from '../shared/kitchen-templates.ts';

// Synthetic, offline fixture only. No live database, no real branches, staff or limits.
const NOW = '2026-12-02T10:00:00.000Z';
function fixture() {
  const data = new Map<string,any>(Object.entries({
    'users/owner':{role:'CREATOR',active:true,displayName:'Test owner'},
    'users/cook':{role:'STAFF',active:true,displayName:'Test cook',branchIds:['b1'],allSuppliers:true,permissionMode:'CUSTOM',customPermissions:['view_kitchen_safety','record_kitchen_checks']},
    'users/manager':{role:'MANAGER',active:true,displayName:'Test manager',branchIds:['b1'],allSuppliers:true,permissionMode:'CUSTOM',customPermissions:['view_kitchen_safety','record_kitchen_checks','review_kitchen_records','manage_kitchen_safety']},
    'users/viewer':{role:'STAFF',active:true,displayName:'Viewer',branchIds:['b1'],permissionMode:'CUSTOM',customPermissions:['view_kitchen_safety']},
    'users/orders':{role:'STAFF',active:true,branchIds:['b1']},
    'settings/role_permissions':{map:{}},
    'branches/b1':{name:'Test branch one',active:true},'branches/b2':{name:'Test branch two',active:true},
    'products/p1':{name:'Test chicken',supplierId:'s1'},'products/p2':{name:'Test peas',supplierId:'s1'},'products/p3':{name:'Test rice',supplierId:'s1',storage:'AMBIENT'},
    'orders/o1':{status:'PLACED',branchId:'b1',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',items:[{productId:'p1',productNameSnapshot:'Test chicken'},{productId:'p2',productNameSnapshot:'Test peas'}],manualItems:[{id:'m1',description:'Test manual item'}]},
    'suppliers/s1':{name:'Synthetic supplier',active:true},
    'orders/o2':{status:'PLACED',branchId:'b2',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',items:[{productId:'p1',productNameSnapshot:'Test chicken'}],manualItems:[]},
  }));
  const snapshot = (path:string) => ({id:path.split('/').at(-1),exists:data.has(path),data:()=>structuredClone(data.get(path))});
  class Query {
    filters:Array<[string,unknown,string]>=[];count=1000;
    constructor(public path:string){}
    copy(){return Object.assign(new Query(this.path),this);}
    where(key:string,op:string,value:unknown){const q=this.copy();q.filters=[...this.filters,[key,value,op]];return q;}
    orderBy(){return this.copy();}
    limit(count:number){const q=this.copy();q.count=count;return q;}
    get(){return db.runTransaction((tx:any)=>tx.get(this));}
  }
  const docRef = (path:string) => ({path,get:async()=>snapshot(path),set:async(v:any)=>{data.set(path,structuredClone(v));},delete:async()=>{data.delete(path);}});
  const db:any = {doc:docRef,collection:(path:string)=>new Query(path),runTransaction:async(fn:any)=>{
    const writes:Array<{path:string;value:any;create:boolean}>=[];
    const result = await fn({get:async(ref:any)=>{
      assert.equal(writes.length,0,'Transactions must finish all reads before writes.');
      if (!(ref instanceof Query)) return snapshot(ref.path);
      const paths = [...data.keys()].filter(p=>p.startsWith(ref.path+'/')&&p.split('/').length===2&&ref.filters.every(([k,v,op])=>{const x=data.get(p)[k];return op==='array-contains'?Array.isArray(x)&&x.includes(v):op==='in'?Array.isArray(v)&&v.includes(x):Array.isArray(v)?JSON.stringify(x)===JSON.stringify(v):x===v;})).sort().slice(0,ref.count);
      return {docs:paths.map(snapshot),size:paths.length};
    },create:(ref:any,value:any)=>writes.push({path:ref.path,value,create:true}),set:(ref:any,value:any)=>writes.push({path:ref.path,value,create:false}),
      update:(ref:any,value:any)=>{if(!data.has(ref.path))throw new Error('No document to update');writes.push({path:ref.path,value:{...structuredClone(data.get(ref.path)),...value},create:false});},delete:(ref:any)=>writes.push({path:ref.path,value:undefined,create:false})});
    for (const w of writes) if (w.create && data.has(w.path)) throw new Error('Duplicate document');
    for (const w of writes) if (w.value===undefined) data.delete(w.path); else data.set(w.path,structuredClone(w.value));
    return result;
  }};
  let n = 0;
  const run = (uid:string, body:any, reader?:FormReader) => kitchenAction(db,uid,body,()=>NOW,reader) as Promise<any>;
  const fridge = (extra:any={}) => run('manager',{action:'ks-equipment-save',expectedVersion:0,equipment:{id:'eq1',branchId:'b1',name:'Test fridge',kind:'FRIDGE',location:'Kitchen',draftMin:0,draftMax:5,checks:[{name:'Morning',dueFrom:'08:00',dueBy:'11:00'}],...extra}});
  const temp = (uid:string, reading:number, extra:any={}) => run(uid,{action:'ks-record',requestId:`t${++n}`,record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'eq1',observedAt:NOW,reading,...extra}});
  const checklist = (extra:any={}, version=0) => run('manager',{action:'ks-checklist-save',expectedVersion:version,checklist:{id:'cl1',name:'Opening checks',kind:'OPENING',branchIds:['b1'],
    items:[{id:'i1',section:'Kitchen',label:'Hand wash basin stocked',answer:'YES_NO'},{id:'i2',section:'Kitchen',label:'Drainage system running freely',answer:'YES_NO',supplement:true}],
    schedule:{frequency:'DAILY',dueFrom:'07:00',dueBy:'09:00',responsibleRole:'MANAGER'},...extra}});
  return {data,db,run,fridge,temp,checklist,next:()=>`q${++n}`};
}

test('access: Kitchen Safety needs its own permissions and branch scope', async () => {
  const f = fixture();
  await assert.rejects(f.run('orders',{action:'ks-setup',branchId:'b1'}),{status:403});
  await f.fridge();
  await assert.rejects(f.temp('viewer',3),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-setup',branchId:'b2'}),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-equipment-save',expectedVersion:0,equipment:{id:'eq9',branchId:'b1',name:'X',kind:'FRIDGE',checks:[]}}),{status:403});
  await assert.rejects(f.run('owner',{action:'ks-unknown'}),/Unknown HACCP action/);
  const setup = await f.run('cook',{action:'ks-setup',branchId:'b1'});
  assert.deepEqual(setup.permissions,['view_kitchen_safety','record_kitchen_checks']);
  // Setup guide step 3: no record yet, then the first record ticks it.
  assert.equal(setup.hasRecords,false);
  await f.temp('cook',3);
  assert.equal((await f.run('cook',{action:'ks-setup',branchId:'b1'})).hasRecords,true);
  assert.equal((await f.run('owner',{action:'ks-setup',branchId:'b2'})).hasRecords,false);
});

test('temperatures: draft limits flag exceptions, open a corrective action, and never claim a pass', async () => {
  const f = fixture();
  await f.fridge();
  const ok = await f.temp('cook',3);
  assert.equal(ok.record.exception,false);
  assert.equal(ok.record.procedureStatus,'AWAITING_HACCP_APPROVAL');
  assert.equal(ok.record.date,'2026-12-02');
  assert.ok(!JSON.stringify(ok.record).match(/pass|released|compliant/i));
  await assert.rejects(f.temp('cook',9),/Describe what you did/);
  const bad = await f.temp('cook',9,{immediateAction:'Moved stock to the spare fridge'});
  assert.equal(bad.record.exception,true);
  assert.match(bad.record.exceptionReasons[0],/awaiting HACCP approval/);
  const action = f.data.get(`ks_actions/${bad.record.actionId}`);
  assert.equal(action.status,'OPEN');
  assert.equal(action.events[0].text,'Moved stock to the spare fridge');
  await assert.rejects(f.temp('cook',3,{observedAt:'2026-12-02T12:00:00.000Z'}),/future/);
  await assert.rejects(f.temp('cook',3,{observedAt:'2026-11-28T10:00:00.000Z'}),/48 hours/);
});

test('blank draft limits never flag a reading: no generic rule is applied', async () => {
  const f = fixture();
  await f.fridge({draftMin:null,draftMax:null});
  const result = await f.temp('cook',25);
  assert.equal(result.record.exception,false);
});

test('records are immutable: repeat saves are idempotent and mistakes need a correction record', async () => {
  const f = fixture();
  await f.fridge();
  const body = {action:'ks-record',requestId:'same',record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'eq1',observedAt:NOW,reading:4}};
  const first = await f.run('cook',body);
  const again = await f.run('cook',{...body,record:{...body.record,reading:1}});
  assert.equal(again.duplicate,true);
  assert.equal(again.record.reading,4);
  await assert.rejects(f.run('manager',body),{status:409});
  await assert.rejects(f.temp('cook',2,{correctsRecordId:first.record.id}),/Reason for correction is required/);
  const fix = await f.temp('cook',2,{correctsRecordId:first.record.id,correctionReason:'Typed 4 instead of 2'});
  assert.equal(f.data.get(`ks_records/${first.record.id}`).reading,4);
  await assert.rejects(f.temp('cook',2,{correctsRecordId:fix.record.id,correctionReason:'again'}),/original record/);
  const detail = await f.run('cook',{action:'ks-record-get',id:first.record.id});
  assert.equal(detail.corrections.length,1);
});

test('checklists are versioned: old records keep their wording and stale forms are refused', async () => {
  const f = fixture();
  const v1 = await f.checklist();
  assert.equal(v1.checklist.procedureStatus,'AWAITING_HACCP_APPROVAL');
  const answers = [{itemId:'i1',value:'YES'},{itemId:'i2',value:'YES'}];
  const rec = await f.run('cook',{action:'ks-record',requestId:'c1',record:{type:'CHECKLIST',branchId:'b1',checklistId:'cl1',checklistVersion:1,observedAt:NOW,answers}});
  assert.equal(rec.record.checklist.version,1);
  await assert.rejects(f.checklist({items:[{id:'i1',label:'Hand basin stocked with soap',answer:'YES_NO'}]},1),/What changed is required/);
  await f.checklist({items:[{id:'i1',label:'Hand basin stocked with soap',answer:'YES_NO'}],changeNote:'Reworded'},1);
  await assert.rejects(f.run('cook',{action:'ks-record',requestId:'c2',record:{type:'CHECKLIST',branchId:'b1',checklistId:'cl1',checklistVersion:1,observedAt:NOW,answers}}),{status:409});
  assert.equal(f.data.get('ks_records/r_c1').answers[0].label,'Hand wash basin stocked');
  assert.equal(f.data.get('ks_records/r_c1').answers[1].label,'Drainage system running freely');
  const versions = await f.run('cook',{action:'ks-checklist-versions',id:'cl1'});
  assert.deepEqual(versions.versions.map((v:any)=>v.version),[2,1]);
  await assert.rejects(f.run('cook',{action:'ks-record',requestId:'c3',record:{type:'CHECKLIST',branchId:'b1',checklistId:'cl1',checklistVersion:2,observedAt:NOW,answers:[]}}),/Answer/);
  const no = await f.run('cook',{action:'ks-record',requestId:'c4',record:{type:'CHECKLIST',branchId:'b1',checklistId:'cl1',checklistVersion:2,observedAt:NOW,answers:[{itemId:'i1',value:'NO'}],immediateAction:'Refilled soap'}});
  assert.equal(no.record.exception,true);
  assert.ok(f.data.get(`ks_actions/${no.record.actionId}`));
});

test('branch managers cannot create all-branch checklists or edit other branches', async () => {
  const f = fixture();
  await assert.rejects(f.checklist({branchIds:[]}),/Only the owner/);
  await assert.rejects(f.checklist({branchIds:['b2']}),{status:403});
  await f.run('owner',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'all',name:'Group checks',kind:'OTHER',branchIds:[],items:[{id:'x',label:'Test',answer:'TEXT'}],schedule:emptySchedule()}});
  await assert.rejects(f.run('manager',{action:'ks-checklist-save',expectedVersion:1,checklist:{id:'all',name:'Mine now',kind:'OTHER',branchIds:['b1'],items:[{id:'x',label:'Test',answer:'TEXT'}],schedule:emptySchedule(),changeNote:'x'}}),{status:403});
  await assert.rejects(f.run('manager',{action:'ks-limits-save',expectedVersion:0,chilledMax:5}),{status:403});
});

test('review is separate from the record and cannot be repeated; closing an action needs review access', async () => {
  const f = fixture();
  await f.fridge();
  const bad = await f.temp('cook',8,{immediateAction:'Moved stock'});
  await assert.rejects(f.run('cook',{action:'ks-review',recordId:bad.record.id}),{status:403});
  const before = JSON.stringify(f.data.get(`ks_records/${bad.record.id}`));
  await f.run('manager',{action:'ks-review',recordId:bad.record.id,notes:'Seen'});
  assert.equal(JSON.stringify(f.data.get(`ks_records/${bad.record.id}`)),before);
  await assert.rejects(f.run('manager',{action:'ks-review',recordId:bad.record.id}),{status:409});
  const id = bad.record.actionId;
  const noted = await f.run('cook',{action:'ks-action-note',id,expectedVersion:1,text:'Engineer called'});
  await assert.rejects(f.run('cook',{action:'ks-action-close',id,expectedVersion:2,text:'Fixed'}),{status:403});
  await assert.rejects(f.run('manager',{action:'ks-action-close',id,expectedVersion:1,text:'Fixed'}),{status:409});
  await assert.rejects(f.run('manager',{action:'ks-action-close',id,expectedVersion:2,text:'Fixed'}),/Send this action for review/);
  const sent = await f.run('cook',{action:'ks-action-note',id,expectedVersion:noted.action.version,stage:'AWAITING_REVIEW',text:'Seal replaced'});
  const closed = await f.run('manager',{action:'ks-action-close',id,expectedVersion:sent.action.version,text:'Checked the seal'});
  assert.equal(closed.action.status,'CLOSED');
  assert.deepEqual(closed.action.events.map((e:any)=>e.kind),['OPENED','NOTE','STAGE','CLOSED']);
  const audits = [...f.data.keys()].filter(k=>k.startsWith('_audit_logs/')).map(k=>f.data.get(k).action);
  assert.ok(audits.includes('KS_RECORD_REVIEWED') && audits.includes('KS_ACTION_CLOSED') && audits.includes('KS_EQUIPMENT_ADDED'));
});

test('delivery not ordered in HTOS: pick the supplier, staff name each item, stays off any order (Leafe-style)', async () => {
  const f = fixture();
  await f.run('owner',{action:'ks-limits-save',expectedVersion:0,chilledMax:5,frozenMax:-15});
  await assert.rejects(f.run('cook',{action:'ks-delivery-get',supplierId:'s1',branchId:'b2'}),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-delivery-get',supplierId:'nope',branchId:'b1'}),{status:404});
  const empty = await f.run('cook',{action:'ks-delivery-get',supplierId:'s1',branchId:'b1'});
  assert.equal(empty.unplanned,true); assert.equal(empty.supplierName,'Synthetic supplier'); assert.equal(empty.records.length,0);
  await assert.rejects(f.run('cook',{action:'ks-delivery-record',requestId:'u0',supplierId:'s1',branchId:'b1',observedAt:NOW,lines:[{name:'',storage:'CHILLED',reading:3}]}),/name/);
  const saved = await f.run('cook',{action:'ks-delivery-record',requestId:'u1',supplierId:'s1',branchId:'b1',observedAt:NOW,
    lines:[{lineId:'x9',name:'Salmon fillets',storage:'CHILLED',reading:3},{name:'Prawns',storage:'FROZEN',reading:-10}],immediateAction:'Put the prawns back in the freezer and told the manager'});
  assert.equal(saved.record.orderId||'','');
  assert.equal(saved.record.delivery.unplanned,true); assert.equal(saved.record.delivery.supplierId,'s1');
  assert.deepEqual(saved.record.delivery.lines.map((l:any)=>[l.lineId,l.name,l.exception]),[['u1','Salmon fillets',false],['u2','Prawns',true]]);
  assert.ok(f.data.get(`ks_actions/${saved.record.actionId}`));
  const after = await f.run('cook',{action:'ks-delivery-get',supplierId:'s1',branchId:'b1'});
  assert.equal(after.records.length,1);
});

test('delivery temperatures: captured once against the order, names come from the order, storage is remembered', async () => {
  const f = fixture();
  await f.run('owner',{action:'ks-limits-save',expectedVersion:0,chilledMax:5,frozenMax:-15});
  await assert.rejects(f.run('cook',{action:'ks-delivery-get',orderId:'o2'}),{status:403});
  const empty = await f.run('cook',{action:'ks-delivery-get',orderId:'o1'});
  assert.equal(empty.lines.length,3);
  assert.deepEqual(empty.storage,{});
  await assert.rejects(f.run('cook',{action:'ks-delivery-record',requestId:'d0',orderId:'o1',observedAt:NOW,lines:[{lineId:'nope',storage:'CHILLED',reading:3}]}),/does not match/);
  await assert.rejects(f.run('cook',{action:'ks-delivery-record',requestId:'d0',orderId:'o1',observedAt:NOW,lines:[{lineId:'p1',storage:'CHILLED',reading:8}]}),/Describe what you did/);
  const saved = await f.run('cook',{action:'ks-delivery-record',requestId:'d1',orderId:'o1',observedAt:NOW,lines:[{lineId:'p1',name:'FORGED',storage:'CHILLED',reading:8},{lineId:'p2',storage:'FROZEN',reading:-18}],immediateAction:'Rejected the chicken at the door'});
  assert.equal(saved.record.delivery.lines[0].name,'Test chicken');
  assert.equal(saved.record.delivery.lines[0].exception,true);
  assert.equal(saved.record.delivery.lines[1].exception,false);
  assert.equal(saved.record.orderId,'o1');
  assert.ok(f.data.get(`ks_actions/${saved.record.actionId}`));
  const after = await f.run('cook',{action:'ks-delivery-get',orderId:'o1'});
  assert.equal(after.records.length,1);
  assert.deepEqual(after.storage,{p1:'CHILLED',p2:'FROZEN'});
  assert.equal(f.data.get('products/p1').storage,'CHILLED');
  // Staff can correct a remembered type, or say no probe is needed (kept on the product for later deliveries).
  await assert.rejects(f.run('cook',{action:'ks-delivery-storage',orderId:'o1',lineId:'m1',storage:'AMBIENT'}),/not on the order/);
  await assert.rejects(f.run('cook',{action:'ks-delivery-storage',orderId:'o1',lineId:'p1',storage:'WARM'}),/Choose Chilled/);
  await f.run('cook',{action:'ks-delivery-storage',orderId:'o1',lineId:'p2',storage:'AMBIENT'});
  await f.run('cook',{action:'ks-delivery-storage',orderId:'o1',lineId:'p1',storage:'FROZEN'});
  assert.equal(f.data.get('products/p1').storage,'FROZEN');
  assert.equal(f.data.get('products/p1').name,'Test chicken');
  assert.deepEqual((await f.run('cook',{action:'ks-delivery-get',orderId:'o1'})).storage,{p1:'FROZEN',p2:'AMBIENT'});
  const day = await f.run('cook',{action:'ks-records',branchId:'b1',date:'2026-12-02'});
  assert.equal(day.records[0].type,'DELIVERY_TEMPERATURE');
});

test('schedules: explicit due, overdue, missed and late rules', () => {
  const at = (t:string) => `2026-12-02T${t}:00.000Z`; // December: UK time equals UTC
  const w = {dueFrom:'08:00',dueBy:'11:00'};
  assert.equal(taskStatus('2026-12-02',w,at('07:00')),'UPCOMING');
  assert.equal(taskStatus('2026-12-02',w,at('09:00')),'DUE');
  assert.equal(taskStatus('2026-12-02',w,at('12:00')),'OVERDUE');
  assert.equal(taskStatus('2026-12-01',w,at('12:00')),'MISSED');
  assert.equal(taskStatus('2026-12-03',w,at('12:00')),'FUTURE');
  assert.equal(taskStatus('2026-12-02',w,at('12:00'),at('11:30')),'DONE_LATE');
  assert.equal(taskStatus('2026-12-02',w,at('12:00'),at('09:30')),'DONE');
  assert.equal(londonDate('2026-07-01T23:30:00.000Z'),'2026-07-02');
  assert.equal(scheduleApplies({...emptySchedule(),frequency:'WEEKLY',weekdays:[3]},'2026-12-02'),true);
  assert.equal(scheduleApplies({...emptySchedule(),frequency:'WEEKLY',weekdays:[1]},'2026-12-02'),false);
  assert.equal(scheduleApplies({...emptySchedule(),frequency:'MONTHLY',monthDay:31},'2026-11-30'),true);
  assert.equal(scheduleApplies(emptySchedule(),'2026-12-02'),false);
  const checklist = {id:'c',name:'Opening',kind:'OPENING',branchIds:[],items:[],active:true,version:1,schedule:{...emptySchedule(),frequency:'DAILY',dueFrom:'07:00',dueBy:'09:00'}} as unknown as Checklist;
  const fridge = {id:'f',name:'Fridge',kind:'FRIDGE',active:true,checks:[{name:'AM',dueFrom:'08:00',dueBy:'11:00'},{name:'PM',dueFrom:'14:00',dueBy:'17:00'}]} as unknown as Equipment;
  const rec = {id:'r1',type:'TEMPERATURE',date:'2026-12-02',observedAt:at('09:00'),slot:'',correctsRecordId:'',exception:false,equipment:{id:'f'}} as unknown as KitchenRecord;
  const tasks = buildTasks('2026-12-02',at('12:00'),[checklist],[fridge],[rec]);
  assert.deepEqual(tasks.map(t=>[t.title,t.status]),[['Opening','OVERDUE'],['Fridge · PM','UPCOMING'],['Fridge · AM','DONE']]);
});

test('daily task: AM and PM, closed days, missed at closing (owner, 9 Dec 2026)', () => {
  const at = (d:string,t:string) => `${d}T${t}:00.000Z`; // December: UK time equals UTC
  const fridge = {id:'f',name:'Fridge',kind:'FRIDGE',active:true,departmentId:'dept_bar',checks:[{name:'AM',dueFrom:'08:00',dueBy:'11:00'},{name:'PM',dueFrom:'14:00',dueBy:'17:00'}]} as unknown as Equipment;
  const tasks = buildTasks('2026-12-02',at('2026-12-02','09:00'),[],[fridge],[]);
  assert.deepEqual(tasks.map(t=>[t.title,t.period,t.departmentId]).sort(),[['Fridge · AM','AM','dept_bar'],['Fridge · PM','PM','dept_bar']]);
  // Wednesday 2 Dec closed every week, or closed on that date only: nothing is due.
  const week = Array.from({length:7},()=>({closed:false,open:'08:00',close:'22:00'}));
  assert.equal(buildTasks('2026-12-02',at('2026-12-02','09:00'),[],[fridge],[],{openingHours:week.map((h,i)=>i===3?{...h,closed:true}:h)}).length,0);
  assert.equal(buildTasks('2026-12-02',at('2026-12-02','09:00'),[],[fridge],[],{closedDates:['2026-12-02']}).length,0);
  assert.equal(branchClosed({openingHours:week},'2026-12-02'),false);
  // After closing (22:00) an unrecorded check is missed, not overdue.
  assert.equal(closingTime({openingHours:week},'2026-12-02'),'22:00');
  assert.deepEqual(buildTasks('2026-12-02',at('2026-12-02','22:30'),[],[fridge],[],{openingHours:week}).map(t=>t.status),['MISSED','MISSED']);
  assert.equal(taskStatus('2026-12-02',{dueFrom:'',dueBy:'23:30'},at('2026-12-02','22:30'),undefined,'22:00'),'DUE', 'closing checks due after closing keep their own time');
  assert.equal(taskStatus('2026-12-02',{dueFrom:'',dueBy:'21:00'},at('2026-12-02','21:30'),undefined,'22:00'),'OVERDUE');
});

test('weekly task carries over for up to 3 days, then is missed', () => {
  const at = (d:string,t:string) => `${d}T${t}:00.000Z`;
  // Deep clean set for Monday 30 Nov 2026 (weekday 1), due by 23:00.
  const clean = {id:'w',name:'Bar deep clean',kind:'CLEANING',branchIds:[],items:[],active:true,version:1,departmentId:'dept_bar',
    schedule:{...emptySchedule(),frequency:'WEEKLY',weekdays:[1],dueBy:'23:00'}} as unknown as Checklist;
  const rec = (d:string) => ({id:'r'+d,type:'CHECKLIST',date:d,observedAt:at(d,'10:00'),slot:'',correctsRecordId:'',exception:false,checklist:{id:'w'}}) as unknown as KitchenRecord;
  // Tuesday: Monday's task is still open on its own day, and shows on Tuesday as carried over, day 1 of 3.
  const monday = buildTasks('2026-11-30',at('2026-12-01','09:00'),[clean],[],[]);
  assert.deepEqual(monday.map(t=>[t.status,t.period]),[['OVERDUE','WEEKLY']]);
  const tuesday = buildTasks('2026-12-01',at('2026-12-01','09:00'),[clean],[],[]);
  assert.deepEqual(tuesday.map(t=>[t.title,t.status,t.carriedFrom,t.carryDay,t.departmentId]),[['Bar deep clean','OVERDUE','2026-11-30',1,'dept_bar']]);
  assert.equal(dayScore('2026-12-01',tuesday).scheduled,0, 'a carried task is not counted twice');
  // Done on Wednesday: done late on Monday, shown done on Wednesday, gone from Thursday.
  const done = [rec('2026-12-02')];
  assert.deepEqual(buildTasks('2026-11-30',at('2026-12-03','09:00'),[clean],[],done).map(t=>[t.status,t.recordId]),[['DONE_LATE','r2026-12-02']]);
  assert.deepEqual(buildTasks('2026-12-02',at('2026-12-02','12:00'),[clean],[],done).map(t=>[t.status,t.carryDay]),[['DONE_LATE',2]]);
  assert.equal(buildTasks('2026-12-03',at('2026-12-03','12:00'),[clean],[],done).length,0);
  // Never done: on Friday (4 days later) Monday is missed and nothing is carried any more.
  assert.deepEqual(buildTasks('2026-11-30',at('2026-12-04','09:00'),[clean],[],[]).map(t=>t.status),['MISSED']);
  assert.equal(buildTasks('2026-12-04',at('2026-12-04','09:00'),[clean],[],[]).length,0);
  assert.equal(carryEnd(clean,'2026-11-30'),'2026-12-03');
  // A task set for Monday and Wednesday only carries until Tuesday.
  const twice = {...clean,schedule:{...clean.schedule,weekdays:[1,3]}} as Checklist;
  assert.equal(carryEnd(twice,'2026-11-30'),'2026-12-01');
  // Monthly works the same way.
  const monthly = {...clean,id:'m',name:'Thermometer calibration',schedule:{...emptySchedule(),frequency:'MONTHLY',monthDay:1,dueBy:'23:00'}} as unknown as Checklist;
  assert.deepEqual(buildTasks('2026-12-02',at('2026-12-02','09:00'),[monthly],[],[]).map(t=>[t.period,t.carryDay]),[['MONTHLY',1]]);
});

test('today board lists the branch tasks from the server', async () => {
  const f = fixture();
  await f.fridge();
  await f.checklist();
  await f.temp('cook',3,{slot:'e:eq1:Morning'});
  const today = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  assert.deepEqual(today.tasks.map((t:any)=>[t.title,t.status]),[['Opening checks','OVERDUE'],['Test fridge · Morning','DONE']]);
});

test('departments and opening days come from the branch (owner, 9 Dec 2026)', async () => {
  const f = fixture();
  f.data.set('departments/dept_bar',{name:'Bar',displayOrder:1});
  f.data.set('departments/dept_kitchen',{name:'Kitchen',displayOrder:2});
  f.data.set('departments/dept_sushi',{name:'Sushi',displayOrder:3});
  f.data.set('departments/dept_old',{name:'Old',archived:true});
  // All active departments until the branch lists its own; a takeaway without a Bar lists Kitchen and Sushi.
  assert.deepEqual((await f.run('manager',{action:'ks-setup',branchId:'b1'})).departments.map((d:any)=>d.name),['Bar','Kitchen','Sushi']);
  f.data.set('branches/b1',{name:'Test branch one',active:true,haccpDepartmentIds:['dept_kitchen','dept_sushi'],closedDates:['2026-12-25']});
  const setup = await f.run('manager',{action:'ks-setup',branchId:'b1'});
  assert.deepEqual(setup.departments.map((d:any)=>d.name),['Kitchen','Sushi']);
  assert.deepEqual(setup.hours.closedDates,['2026-12-25']);
  // Fridges and checklists keep their department; an unknown or archived one is refused.
  await f.fridge({departmentId:'dept_sushi'});
  assert.equal((await f.run('manager',{action:'ks-setup',branchId:'b1'})).equipment[0].departmentId,'dept_sushi');
  await assert.rejects(f.run('manager',{action:'ks-equipment-save',expectedVersion:1,equipment:{id:'eq1',branchId:'b1',name:'Test fridge',kind:'FRIDGE',checks:[],departmentId:'dept_old'}}),/department that is in use/);
  await f.checklist({departmentId:'dept_kitchen'});
  const today = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  assert.deepEqual(today.tasks.map((t:any)=>[t.title,t.departmentId,t.period]).sort(),[['Opening checks','dept_kitchen','AM'],['Test fridge · Morning','dept_sushi','AM']]);
  // Closed every Wednesday: nothing is due on Wednesday 2 Dec.
  const hours = Array.from({length:7},(_,i)=>({closed:i===3,open:'08:00',close:'22:00'}));
  f.data.set('branches/b1',{name:'Test branch one',active:true,openingHours:hours});
  const closed = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  assert.equal(closed.closed,true);
  assert.equal(closed.tasks.length,0);
});

test('a weekly task missed on its day is carried onto the next days list (server)', async () => {
  const f = fixture();
  // Deep clean set for Monday 30 Nov; today is Wednesday 2 Dec, 10:00.
  await f.run('manager',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'wk',name:'Weekly deep clean',kind:'CLEANING',branchIds:['b1'],
    items:[{id:'i1',section:'',label:'Degrease extraction',answer:'YES_NO'}],schedule:{frequency:'WEEKLY',weekdays:[1],dueBy:'23:00'}}});
  const today = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  assert.deepEqual(today.tasks.map((t:any)=>[t.title,t.status,t.carriedFrom,t.carryDay,t.period]),[['Weekly deep clean','OVERDUE','2026-11-30',2,'WEEKLY']]);
  const missed = await f.run('manager',{action:'ks-missed',branchId:'b1'});
  assert.deepEqual(missed.days.find((d:any)=>d.date==='2026-11-30').missed.map((m:any)=>m.status),['OVERDUE']);
  // Done today: Monday becomes done late and today's carried line shows done.
  await f.run('cook',{action:'ks-record',requestId:'wk1',record:{type:'CHECKLIST',branchId:'b1',checklistId:'wk',checklistVersion:1,slot:today.tasks[0].slot,observedAt:NOW,answers:[{itemId:'i1',value:'YES'}]}});
  const after = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  assert.deepEqual(after.tasks.map((t:any)=>t.status),['DONE_LATE']);
  const week = await f.run('manager',{action:'ks-missed',branchId:'b1'});
  assert.deepEqual(week.days.find((d:any)=>d.date==='2026-11-30').missed,[]);
});

test('stage 2: cooking items per weekday, staff choose days, not made today, missed at closing', () => {
  const at = (d:string,t:string) => `${d}T${t}:00.000Z`;
  const week = Array.from({length:7},()=>({closed:false,open:'08:00',close:'22:00'}));
  const plan = {id:'cook',use:'COOKING',name:'Cooking',kind:'COOKING',branchIds:[],departmentId:'dept_kitchen',active:true,version:1,
    items:[{id:'ch',name:'Chicken katsu',weekdays:[1,3]},{id:'pk',name:'Pork belly',weekdays:[2]}],freeDays:[5],freeMin:3,schedule:emptySchedule(),checks:[]} as unknown as ProcessPlan;
  const rec = (id:string,d:string,t:string,slot:string,extra:any={}) => ({id,type:'PROCESS',date:d,observedAt:at(d,t),slot,correctsRecordId:'',exception:false,process:{kind:'COOKING',product:'x',reading:80,...extra}}) as unknown as KitchenRecord;
  // Wednesday 2 Dec: only Chicken katsu, due by closing.
  const wed = buildTasks('2026-12-02',at('2026-12-02','12:00'),[],[],[],{openingHours:week},[plan]);
  assert.deepEqual(wed.map(t=>[t.title,t.status,t.period,t.product,t.departmentId]),[['Chicken katsu','DUE','COOKING','Chicken katsu','dept_kitchen']]);
  assert.deepEqual(buildTasks('2026-12-02',at('2026-12-02','22:30'),[],[],[],{openingHours:week},[plan]).map(t=>t.status),['MISSED']);
  assert.deepEqual(buildTasks('2026-12-02',at('2026-12-02','12:00'),[],[],[rec('r1','2026-12-02','11:00','k:cook:ch')],{openingHours:week},[plan]).map(t=>t.status),['DONE']);
  const notMade = buildTasks('2026-12-02',at('2026-12-02','12:00'),[],[],[rec('r1','2026-12-02','11:00','k:cook:ch',{reading:null,notMade:'Sold out'})],{openingHours:week},[plan]);
  assert.deepEqual(notMade.map(t=>[t.status,t.notMade]),[['DONE','Sold out']]);
  // Friday 4 Dec: staff choose, at least 3.
  const two = [rec('a','2026-12-04','10:00','k:cook:free'),rec('b','2026-12-04','11:00','k:cook:free')];
  const fri = buildTasks('2026-12-04',at('2026-12-04','12:00'),[],[],two,{openingHours:week},[plan]);
  assert.deepEqual(fri.map(t=>[t.title,t.status,t.progress]),[['Cooking: staff choose (at least 3)','DUE',{done:2,need:3}]]);
  assert.deepEqual(buildTasks('2026-12-04',at('2026-12-04','23:00'),[],[],two,{openingHours:week},[plan]).map(t=>t.status),['MISSED']);
  const three = [...two,rec('c','2026-12-04','12:00','k:cook:free')];
  assert.deepEqual(buildTasks('2026-12-04',at('2026-12-04','13:00'),[],[],three,{openingHours:week},[plan]).map(t=>[t.status,t.recordId]),[['DONE','c']]);
});

test('stage 2: monthly calibration and rice pH AM and PM are due tasks', () => {
  const at = (d:string,t:string) => `${d}T${t}:00.000Z`;
  const calib = {id:'th',use:'ROUTINE',name:'Thermometer calibration',kind:'PROBE_CALIBRATION',branchIds:[],active:true,version:1,items:[],freeDays:[],freeMin:3,
    schedule:{...emptySchedule(),frequency:'MONTHLY',monthDay:1},checks:[{name:'Check',dueFrom:'',dueBy:'23:00'}]} as unknown as ProcessPlan;
  const rice = {id:'rice',use:'ROUTINE',name:'Rice pH',kind:'RICE_PH',branchIds:[],departmentId:'dept_sushi',active:true,version:1,items:[],freeDays:[],freeMin:3,
    schedule:{...emptySchedule(),frequency:'DAILY'},checks:[{name:'AM',dueFrom:'10:00',dueBy:'12:00'},{name:'PM',dueFrom:'17:00',dueBy:'19:00'}]} as unknown as ProcessPlan;
  const rec = (id:string,d:string,t:string,kind:string,slot='',extra:any={}) => ({id,type:'PROCESS',date:d,observedAt:at(d,t),slot,correctsRecordId:'',exception:false,process:{kind,...extra}}) as unknown as KitchenRecord;
  // Tuesday 1 Dec: calibration is a monthly task; on Wednesday it is carried over.
  assert.deepEqual(buildTasks('2026-12-01',at('2026-12-01','09:00'),[],[],[],undefined,[calib]).map(t=>[t.title,t.status,t.period,t.processKind]),[['Thermometer calibration','DUE','MONTHLY','PROBE_CALIBRATION']]);
  assert.deepEqual(buildTasks('2026-12-02',at('2026-12-02','09:00'),[],[],[],undefined,[calib]).map(t=>[t.status,t.carryDay]),[['OVERDUE',1]]);
  // A calibration recorded from More routines on Wednesday counts: 1 Dec done late.
  const late = [rec('p1','2026-12-02','10:00','PROBE_CALIBRATION')];
  assert.deepEqual(buildTasks('2026-12-01',at('2026-12-02','11:00'),[],[],late,undefined,[calib]).map(t=>t.status),['DONE_LATE']);
  // Rice pH: AM and PM; an AM reading from More routines (session AM) fills the AM line only.
  const day = buildTasks('2026-12-02',at('2026-12-02','12:30'),[],[],[rec('x','2026-12-02','11:00','RICE_PH','',{session:'AM'})],undefined,[rice]);
  assert.deepEqual(day.map(t=>[t.title,t.status,t.period,t.session]).sort(),[['Rice pH · AM','DONE','AM','AM'],['Rice pH · PM','UPCOMING','PM','PM']]);
});

test('stage 2: managers save cooking methods and routines; staff mark an item not made (server)', async () => {
  const f = fixture();
  const plan = {id:'cook',use:'COOKING',name:'Cooking',kind:'COOKING',branchIds:['b1'],items:[{id:'ch',name:'Chicken katsu',weekdays:[3,5]}],freeDays:[5],freeMin:3};
  await assert.rejects(f.run('cook',{action:'ks-plan-save',expectedVersion:0,plan}),/access/);
  const saved = await f.run('manager',{action:'ks-plan-save',expectedVersion:0,plan});
  assert.deepEqual(saved.plan.items[0].weekdays,[3], 'a staff choose day is taken off the item days');
  await assert.rejects(f.run('manager',{action:'ks-plan-save',expectedVersion:0,plan:{...plan,id:'bad',kind:'RICE_PH'}}),/cooking, reheating/);
  await f.run('manager',{action:'ks-plan-save',expectedVersion:0,plan:{id:'rice',use:'ROUTINE',name:'Rice pH',kind:'RICE_PH',branchIds:['b1'],schedule:{frequency:'DAILY'},checks:[{name:'AM',dueFrom:'10:00',dueBy:'12:00'},{name:'PM',dueFrom:'17:00',dueBy:'19:00'}]}});
  const setup = await f.run('cook',{action:'ks-setup',branchId:'b1'});
  assert.deepEqual(setup.plans.map((p:any)=>p.name),['Cooking','Rice pH']);
  const today = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  const katsu = today.tasks.find((t:any)=>t.title==='Chicken katsu');
  assert.equal(katsu.status,'DUE');
  await assert.rejects(f.run('cook',{action:'ks-record',requestId:'nm0',record:{type:'PROCESS',branchId:'b1',observedAt:NOW,process:{kind:'COOKING',product:'Chicken katsu',notMade:'Sold out'}}}),/today’s cooking list/);
  await f.run('cook',{action:'ks-record',requestId:'nm1',record:{type:'PROCESS',branchId:'b1',observedAt:NOW,slot:katsu.slot,process:{kind:'COOKING',product:'Chicken katsu',notMade:'Sold out'}}});
  const after = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  assert.deepEqual(after.tasks.filter((t:any)=>t.period==='COOKING').map((t:any)=>[t.status,t.notMade]),[['DONE','Sold out']]);
  assert.deepEqual(after.tasks.filter((t:any)=>t.processKind==='RICE_PH').map((t:any)=>t.title).sort(),['Rice pH · AM','Rice pH · PM']);
});

test('stage 3: remarks on checklist lines, delivery conditions and photo rules by role', async () => {
  const f = fixture();
  await f.fridge(); await f.checklist();
  // A remark on a line is kept with the answer.
  const saved = await f.run('cook',{action:'ks-record',requestId:'rm1',record:{type:'CHECKLIST',branchId:'b1',checklistId:'cl1',checklistVersion:1,observedAt:NOW,
    answers:[{itemId:'i1',value:'YES',remark:'Refilled at 9'},{itemId:'i2',value:'YES'}]}});
  assert.equal(saved.record.answers[0].remark,'Refilled at 9');
  assert.equal(saved.record.answers[1].remark,undefined);
  // Delivery: anything but Good needs follow-up; Good cannot be mixed with a problem.
  await assert.rejects(f.run('cook',{action:'ks-delivery-record',requestId:'dc0',orderId:'o1',observedAt:NOW,lines:[{lineId:'p1',storage:'CHILLED',reading:3,condition:['GOOD','THAWED']}]}),/cannot be Good/);
  await assert.rejects(f.run('cook',{action:'ks-delivery-record',requestId:'dc1',orderId:'o1',observedAt:NOW,lines:[{lineId:'p1',storage:'CHILLED',reading:3,condition:['THAWED']}]}),/Describe what you did/);
  const d = await f.run('cook',{action:'ks-delivery-record',requestId:'dc2',orderId:'o1',observedAt:NOW,immediateAction:'Refused it',lines:[{lineId:'p1',storage:'CHILLED',reading:3,condition:['THAWED'],remark:'Soft to touch'}]});
  assert.deepEqual([d.record.exception,d.record.delivery.lines[0].condition,d.record.delivery.lines[0].remark],[true,['THAWED'],'Soft to touch']);
  // Photo rules: only the owner or an all-branches manager sets them.
  await assert.rejects(f.run('manager',{action:'ks-photo-rules-save',expectedVersion:0,byRole:{STAFF:'ON_FAIL'}}),{status:403});
  await f.run('owner',{action:'ks-photo-rules-save',expectedVersion:0,byRole:{STAFF:'ON_FAIL'}});
  assert.equal((await f.run('cook',{action:'ks-setup',branchId:'b1'})).photoRules.byRole.STAFF,'ON_FAIL');
  await f.temp('cook',3); // in range: no photo needed
  await assert.rejects(f.temp('cook',9,{immediateAction:'Moved stock'}),/photo of the problem/);
  const photo = {mime:'image/jpeg',base64:'/9j/'+'A'.repeat(200)};
  const ok = await f.temp('cook',9,{immediateAction:'Moved stock',photos:[photo]});
  assert.equal(ok.record.photos.length,1);
  await f.run('owner',{action:'ks-photo-rules-save',expectedVersion:1,byRole:{STAFF:'OFF'}});
  assert.equal((await f.temp('cook',3,{photos:[photo]})).record.photos,undefined, 'photos are not kept when the role has them off');
});

test('stage 3: the evening email groups tasks by department', () => {
  const t = (title:string,departmentId:string) => ({slot:title,kind:'CHECKLIST',title,window:'by 23:00',dueFrom:'',dueBy:'11:00',responsibleRole:'',status:'OVERDUE',recordId:'',exception:false,departmentId,period:'AM'}) as any;
  const base = {branchId:'b1',branchName:'Test',date:'2026-12-02',later:[],late:0,actions:[],cooling:[]};
  const {html} = renderReminder({...base,overdue:[t('Bar opening','d_bar'),t('Old fridge',''),t('Rice pH','d_sushi')],departments:[{id:'d_bar',name:'Bar'},{id:'d_kit',name:'Kitchen'},{id:'d_sushi',name:'Sushi'}]});
  assert.ok(html.indexOf('>Bar</h4>')<html.indexOf('Bar opening') && html.indexOf('>Kitchen</h4>')<html.indexOf('Old fridge') && html.indexOf('>Sushi</h4>')<html.indexOf('Rice pH'));
  assert.ok(!renderReminder({...base,overdue:[t('A','')],departments:[{id:'d_kit',name:'Kitchen'}]}).html.includes('</h4>'), 'one department: a plain list');
});

test('only the owner or GM can grant Kitchen Safety review or setup', () => {
  const manager = {id:'m',role:'MANAGER'};
  const staff = {id:'s',role:'STAFF',permissionMode:'CUSTOM',customPermissions:['view_kitchen_safety']};
  assert.match(menuAccessChangeError(manager,staff,{customPermissions:['view_kitchen_safety','manage_kitchen_safety']})||'',/HACCP/);
  assert.equal(menuAccessChangeError(manager,staff,{customPermissions:['view_kitchen_safety','record_kitchen_checks']}),null);
  assert.equal(menuAccessChangeError({id:'o',role:'CREATOR'},staff,{customPermissions:['manage_kitchen_safety']}),null);
});

test('cooking, reheating and probe calibration use draft limits only when set', async () => {
  const f = fixture();
  await f.run('manager',{action:'ks-equipment-save',expectedVersion:0,equipment:{id:'pr1',branchId:'b1',name:'Probe A',kind:'PROBE'}});
  const rec = (process:any, extra:any={}) => f.run('cook',{action:'ks-record',requestId:f.next(),record:{type:'PROCESS',branchId:'b1',observedAt:NOW,process,...extra}});
  const cook = await rec({kind:'COOKING',product:'Test chicken',reading:60});
  assert.equal(cook.record.exception,false,'no limit set means no flag');
  assert.equal(cook.record.month,'2026-12');
  await assert.rejects(f.run('manager',{action:'ks-process-limits-save',expectedVersion:0,cookingMin:75}),{status:403});
  await f.run('owner',{action:'ks-process-limits-save',expectedVersion:0,cookingMin:75,reheatingMin:75,coolingTargetMax:8,coolingMaxMinutes:90,probeTolerance:1});
  await assert.rejects(rec({kind:'COOKING',product:'Test chicken',reading:60}),/Describe what you did/);
  const low = await rec({kind:'REHEATING',product:'Test soup',reading:60},{immediateAction:'Reheated again'});
  assert.match(low.record.exceptionReasons[0],/draft minimum/);
  await assert.rejects(rec({kind:'PROBE_CALIBRATION',reading:0}),/Choose the probe/);
  const probe = await rec({kind:'PROBE_CALIBRATION',probeId:'pr1',reading:0.4,reading2:99.6});
  assert.equal(probe.record.exception,false);
  const bad = await rec({kind:'PROBE_CALIBRATION',probeId:'pr1',reading:2.5,reading2:100},{immediateAction:'Probe taken out of use'});
  assert.equal(bad.record.exception,true);
});

test('live cooling: start, checkpoints and final are separate immutable records; finishing is not food release', async () => {
  const f = fixture();
  await f.run('owner',{action:'ks-process-limits-save',expectedVersion:0,coolingTargetMax:8,coolingMaxMinutes:90});
  const step = (process:any, observedAt:string, extra:any={}) => f.run('cook',{action:'ks-record',requestId:f.next(),record:{type:'PROCESS',branchId:'b1',observedAt,process:{kind:'COOLING',...process},...extra}});
  const start = await step({step:'START',product:'Test rice',batch:'B1',method:'Shallow trays',reading:70},'2026-12-02T08:00:00.000Z');
  const id = start.cooling.id;
  const active = await f.run('cook',{action:'ks-cooling-active',branchId:'b1'});
  assert.equal(active.cooling.length,1);
  await assert.rejects(step({step:'CHECK',coolingId:id,expectedVersion:1,reading:30},'2026-12-02T07:00:00.000Z'),/earlier than the start/);
  const check = await step({step:'CHECK',coolingId:id,expectedVersion:1,reading:30},'2026-12-02T08:45:00.000Z');
  assert.equal(check.record.process.elapsedMinutes,45);
  await assert.rejects(step({step:'CHECK',coolingId:id,expectedVersion:1,reading:20},'2026-12-02T09:00:00.000Z'),{status:409});
  await assert.rejects(step({step:'FINAL',coolingId:id,expectedVersion:2,reading:12},'2026-12-02T09:50:00.000Z'),/Describe what you did/);
  const final = await step({step:'FINAL',coolingId:id,expectedVersion:2,reading:12},'2026-12-02T09:50:00.000Z',{immediateAction:'Moved to blast chiller'});
  assert.equal(final.cooling.status,'FINISHED');
  assert.equal(final.record.exception,true);
  assert.equal(f.data.get(`ks_actions/${final.record.actionId}`).status,'OPEN','finishing cooling does not close the action');
  assert.equal(f.data.get(`ks_records/${start.record.id}`).process.reading,70);
  await assert.rejects(step({step:'CHECK',coolingId:id,expectedVersion:3,reading:5},'2026-12-02T09:55:00.000Z'),/already finished/);
});

test('dashboard, scores and inspection pack stay within branch scope', async () => {
  const f = fixture();
  await f.fridge();
  await f.temp('cook',3,{slot:'e:eq1:Morning'});
  const owner = await f.run('owner',{action:'ks-dashboard',date:'2026-12-02'});
  assert.deepEqual(owner.branches.map((b:any)=>b.branchId),['b1','b2']);
  const cook = await f.run('cook',{action:'ks-dashboard',date:'2026-12-02'});
  assert.deepEqual(cook.branches.map((b:any)=>b.branchId),['b1']);
  assert.equal(cook.branches[0].score.onTime,1);
  const s = await f.run('cook',{action:'ks-scores',branchId:'b1',days:3});
  assert.equal(s.days.length,3);
  assert.equal(s.people[0].onTime,1);
  await assert.rejects(f.run('cook',{action:'ks-export',branchId:'b1',month:'2026-12'}),{status:403});
  const bad = await f.temp('cook',9,{immediateAction:'Moved stock'});
  await f.run('manager',{action:'ks-review',recordId:bad.record.id});
  const pack = await f.run('manager',{action:'ks-export',branchId:'b1',month:'2026-12'});
  assert.equal(pack.records.length,2);
  assert.equal(pack.actions.length,1);
  assert.equal(pack.reviews.length,1);
  await assert.rejects(f.run('manager',{action:'ks-export',branchId:'b2',month:'2026-12'}),{status:403});
});

test('documents: real file types only, versioned, branch scoped', async () => {
  const f = fixture();
  const pdf = btoa('%PDF-1.4 synthetic test document');
  await assert.rejects(f.run('cook',{action:'ks-doc-upload',requestId:'u0',title:'Plan',fileName:'plan.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1']}),{status:403});
  await assert.rejects(f.run('manager',{action:'ks-doc-upload',requestId:'u1',title:'Plan',fileName:'plan.pdf',mime:'application/pdf',base64:btoa('not a pdf'),branchIds:['b1']}),/does not match/);
  await assert.rejects(f.run('manager',{action:'ks-doc-upload',requestId:'u1',title:'Plan',fileName:'plan.pdf',mime:'application/pdf',base64:pdf,branchIds:[]}),/Choose the branches/);
  const v1 = await f.run('manager',{action:'ks-doc-upload',requestId:'u1',title:'HACCP plan',category:'HACCP plan',fileName:'plan.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1']});
  const v2 = await f.run('manager',{action:'ks-doc-upload',requestId:'u2',title:'HACCP plan',category:'HACCP plan',fileName:'plan2.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1'],replacesId:v1.document.id});
  assert.equal(v2.document.version,2);
  await assert.rejects(f.run('manager',{action:'ks-doc-upload',requestId:'u3',title:'X',fileName:'x.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1'],replacesId:v1.document.id}),/latest version/);
  const list = await f.run('cook',{action:'ks-doc-list',branchId:'b1'});
  assert.equal(list.documents.length,2);
  const got = await f.run('cook',{action:'ks-doc-download',id:v2.document.id});
  assert.equal(got.base64,pdf);
  const own = await f.run('manager',{action:'ks-doc-upload',requestId:'u4',title:'Sushi bar SOP',category:'  Sushi   bar ',fileName:'sop.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1']});
  assert.equal(own.document.category,'Sushi bar');
});

test('EHO report: no fake 100% when nothing is recorded, then counts, failures and actions', async () => {
  const f = fixture();
  await assert.rejects(f.run('cook',{action:'ks-eho',branchId:'b1'}),{status:403});
  const empty = await f.run('manager',{action:'ks-eho',branchId:'b1',period:'3'});
  assert.equal(empty.scores.withinLimits,null);
  assert.equal(empty.rows.find((r:any)=>r.key==='temps').withinLimits,null);
  assert.equal(empty.from,'2026-09-03'); assert.equal(empty.to,'2026-12-02');
  await f.fridge();
  await f.temp('cook',3);
  await f.temp('cook',9,{immediateAction:'Moved stock to the spare fridge'});
  const rep = await f.run('manager',{action:'ks-eho',branchId:'b1',period:'year'});
  const temps = rep.rows.find((r:any)=>r.key==='temps');
  assert.equal(temps.records,2); assert.equal(temps.flagged,1); assert.equal(temps.withinLimits,50);
  assert.equal(rep.failures.length,1); assert.ok(rep.failures[0].action);
  assert.equal(rep.issuesByDay['2026-12-02'],1);
  assert.equal(rep.scores.openActions,1);
});

test('missed records: last 7 days with the scheduled checks never recorded', async () => {
  const f = fixture();
  await f.fridge();
  await f.checklist();
  await f.temp('cook',3,{slot:'e:eq1:Morning'});
  const missed = await f.run('cook',{action:'ks-missed',branchId:'b1'});
  assert.equal(missed.days.length,7);
  assert.equal(missed.days.at(-1).date,'2026-12-02');
  assert.deepEqual(missed.days.at(-1).missed.map((t:any)=>t.title),['Opening checks']);
  assert.ok(missed.days[0].missed.length>=1);
});

test('allergen matrix: blank or unreviewed allergen data shows as unknown, never free from', async () => {
  const f = fixture();
  f.data.set('menu_recipes/r1',{kind:'dish',code:'D1',name:'Test bowl',category:'Mains',status:'approved',allergenStatus:'not_reviewed',allergens:{Milk:'FREE'}});
  f.data.set('menu_recipes/r2',{kind:'dish',code:'D2',name:'Test soup',category:'Mains',status:'approved',allergenStatus:'reviewed',allergens:{Milk:'CONTAINS',Eggs:''}});
  f.data.set('menu_recipes/r3',{kind:'preparation',code:'P1',name:'Test sauce'});
  const m = await f.run('cook',{action:'ks-allergens'});
  assert.equal(m.dishes.length,2);
  assert.equal(m.dishes.find((d:any)=>d.id==='r1').allergens.Milk,'','unreviewed data is unknown');
  const soup = m.dishes.find((d:any)=>d.id==='r2');
  assert.equal(soup.allergens.Milk,'CONTAINS');
  assert.equal(soup.allergens.Eggs,'');
  assert.equal(soup.allergens.Celery,'');
  f.data.set('menu_recipes/r4',{kind:'dish',code:'D4',name:'Test reopened',category:'Mains',status:'approved',allergenStatus:'reviewed',allergenReviewedAt:'2026-12-01T10:00:00.000Z',allergenReopenedAt:'2026-12-02T09:00:00.000Z',allergens:{Milk:'FREE'}});
  const reopened = (await f.run('cook',{action:'ks-allergens'})).dishes.find((d:any)=>d.id==='r4');
  assert.equal(reopened.allergenStatus,'not_reviewed','a reopened approval no longer counts');
  assert.equal(reopened.allergens.Milk,'');
});

test('record-keeping score counts overdue checks as not on time and ignores checks not yet due', () => {
  const t = (status:string) => ({slot:status,kind:'TEMPERATURE',title:'',window:'',dueFrom:'',dueBy:'',responsibleRole:'',status,recordId:'',exception:false}) as any;
  const s = dayScore('2026-12-02',[t('DONE'),t('DONE_LATE'),t('OVERDUE'),t('UPCOMING'),t('DUE')]);
  assert.deepEqual({onTime:s.onTime,late:s.late,overdue:s.overdue,open:s.open},{onTime:1,late:1,overdue:1,open:2});
  assert.equal(scorePercent([s]),33);
  assert.equal(scorePercent([dayScore('2026-12-02',[t('UPCOMING')])]),null);
});

test('photos: saved once with the record, checked for type and size, readable only within branch scope', async () => {
  const f = fixture();
  await f.fridge();
  const jpg = Buffer.from([0xff,0xd8,0xff,0xe0,1,2,3,4,5,6,7,8]).toString('base64');
  await assert.rejects(f.temp('cook',3,{photos:[{mime:'application/pdf',base64:Buffer.from('%PDF-1.4 x').toString('base64')}]}),/JPG or PNG/);
  await assert.rejects(f.temp('cook',3,{photos:[{mime:'image/png',base64:jpg}]}),/does not match/);
  await assert.rejects(f.temp('cook',3,{photos:[1,2,3,4].map(()=>({mime:'image/jpeg',base64:jpg}))}),/up to 3/);
  const {record} = await f.temp('cook',3,{photos:[{mime:'image/jpeg',base64:jpg}]});
  assert.equal(record.photos.length,1);
  assert.ok(!JSON.stringify(f.data.get(`ks_records/${record.id}`)).includes(jpg),'photo data is kept out of the record');
  const photo = await f.run('viewer',{action:'ks-photo',id:record.photos[0].id});
  assert.equal(photo.base64,jpg);
  f.data.set('users/other',{role:'STAFF',active:true,branchIds:['b2'],permissionMode:'CUSTOM',customPermissions:['view_kitchen_safety']});
  await assert.rejects(f.run('other',{action:'ks-photo',id:record.photos[0].id}),{status:404});
});

test('daily summary email: only for branches that turned it on, only when something needs attention, never twice a day', async () => {
  const f = fixture();
  await f.fridge();
  await assert.rejects(f.run('cook',{action:'ks-reminders-save',branchId:'b1',expectedVersion:0,enabled:true,recipients:'chef@test.example'}),{status:403});
  await assert.rejects(f.run('manager',{action:'ks-reminders-save',branchId:'b1',expectedVersion:0,enabled:true,recipients:'not-an-email'}),/not a valid email/);
  await assert.rejects(f.run('manager',{action:'ks-reminders-save',branchId:'b1',expectedVersion:0,enabled:true,recipients:''}),/at least one email/);
  const saved = await f.run('manager',{action:'ks-reminders-save',branchId:'b1',expectedVersion:0,enabled:true,recipients:'Chef@Test.example, gm@test.example'});
  assert.deepEqual(saved.reminders.recipients,['chef@test.example','gm@test.example']);
  assert.equal((await f.run('cook',{action:'ks-setup',branchId:'b1'})).reminders.enabled,true);
  f.data.set('branches/b1',{...f.data.get('branches/b1'),email:'b1@test.example'});
  const mails:any[] = [];
  const run = (now:string) => runKitchenReminders({db:f.db,env:{SMTP_HOST:'smtp.test.example',SMTP_PORT:'587'},account:async()=>({user:'b1@test.example',pass:'synthetic'}),
    deliver:async(mail)=>{mails.push(mail);return {accepted:mail.to,rejected:[]};},now:()=>now});
  const first = await run('2026-12-02T19:00:00.000Z');
  assert.deepEqual(first.results.map(r=>r.status),['sent'],JSON.stringify(first.results));
  assert.deepEqual(mails[0].to,['chef@test.example','gm@test.example']);
  assert.match(mails[0].html,/Test fridge · Morning/);
  assert.match(mails[0].html,/Awaiting HACCP approval/);
  assert.equal((await run('2026-12-02T19:30:00.000Z')).results[0].status,'already');
  assert.equal(mails.length,1);
  await f.run('manager',{action:'ks-reminders-save',branchId:'b1',expectedVersion:1,enabled:false,recipients:'chef@test.example'});
  assert.equal((await run('2026-12-03T19:00:00.000Z')).results.length,0);
});

test('corrective actions: in progress, on hold, awaiting review; a different person closes; reviewers can return', async () => {
  const f = fixture();
  await f.fridge();
  const bad = await f.temp('manager',9,{immediateAction:'Moved stock'});
  const id = bad.record.actionId;
  assert.equal(f.data.get(`ks_actions/${id}`).stage,'OPEN');
  const note = (uid:string, version:number, stage:any, text='Update') => f.run(uid,{action:'ks-action-note',id,expectedVersion:version,stage,text});
  let a = (await note('cook',1,'IN_PROGRESS')).action;
  assert.equal(a.stage,'IN_PROGRESS'); assert.equal(a.status,'OPEN','open counts keep working');
  a = (await note('cook',a.version,'ON_HOLD','Waiting for engineer')).action;
  await assert.rejects(note('cook',a.version,'CLOSED'),/Choose In progress/);
  await assert.rejects(note('cook',a.version,'BANANA'),/valid stage/);
  a = (await note('manager',a.version,'AWAITING_REVIEW','Fixed by engineer')).action;
  await assert.rejects(note('cook',a.version,'IN_PROGRESS'),/waiting for review/);
  await assert.rejects(f.run('cook',{action:'ks-action-note',id,expectedVersion:a.version,stage:'RETURNED',text:'x'}),{status:403});
  await assert.rejects(f.run('manager',{action:'ks-action-close',id,expectedVersion:a.version,text:'Done'}),/Someone other than/);
  a = (await f.run('owner',{action:'ks-action-note',id,expectedVersion:a.version,stage:'RETURNED',text:'Add the engineer report'})).action;
  assert.equal(a.stage,'IN_PROGRESS');
  a = (await note('cook',a.version,'AWAITING_REVIEW','Report attached')).action;
  const closed = (await f.run('manager',{action:'ks-action-close',id,expectedVersion:a.version,text:'Checked'})).action;
  assert.equal(closed.stage,'CLOSED');
  await assert.rejects(note('cook',closed.version,'IN_PROGRESS'),/already closed/);
  const audits = [...f.data.keys()].filter(k=>k.startsWith('_audit_logs/')).map(k=>f.data.get(k).action);
  assert.ok(audits.includes('KS_ACTION_STAGE') && audits.includes('KS_ACTION_RETURNED'));
});

test('workbook forms, hot holding, sushi rice, probe outcome and fridge reading type', async () => {
  const {WORKBOOK_TEMPLATES} = await import('../shared/kitchen-templates.ts');
  assert.equal(WORKBOOK_TEMPLATES.length,11,'opening, closing, self-audit and 8 cleaning forms');
  const opening = WORKBOOK_TEMPLATES.find(t=>t.key==='opening')!;
  assert.equal(opening.items.length,16);
  assert.ok(opening.items.find(i=>/Drainage/.test(i.label))?.supplement,'drainage is marked as not in the original workbook');
  const f = fixture();
  // A workbook form saves through the normal checklist rules.
  const t = WORKBOOK_TEMPLATES.find(x=>x.key==='clean-kitchen-daily')!;
  const saved = await f.run('manager',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'wb1',name:t.name,kind:t.kind,branchIds:['b1'],items:t.items.map((i,n)=>({...i,id:`w${n}`})),schedule:{frequency:'NONE'}}});
  assert.equal(saved.checklist.items.length,15);
  assert.equal(saved.checklist.procedureStatus,'AWAITING_HACCP_APPROVAL');
  // Fridge reading type is kept; an unknown type is refused.
  await f.fridge();
  const air = await f.temp('cook',3,{readingType:'AIR'});
  assert.equal(air.record.readingType,'AIR');
  await assert.rejects(f.temp('cook',3,{readingType:'GUESS'}),/reading type/);
  assert.equal((await f.temp('cook',3)).record.readingType,undefined,'older screens without the field still save');
  await f.run('manager',{action:'ks-equipment-save',expectedVersion:0,equipment:{id:'pr1',branchId:'b1',name:'Probe 1 Yellow',kind:'PROBE'}});
  const rec = (process:any, extra:any={}) => f.run('cook',{action:'ks-record',requestId:f.next(),record:{type:'PROCESS',branchId:'b1',observedAt:NOW,process,...extra}});
  // No limits yet: nothing flags.
  assert.equal((await rec({kind:'HOT_HOLDING',product:'Test curry',reading:55})).record.exception,false);
  const rice = {kind:'RICE_PH',batch:'R1',session:'AM',acidifiedAt:'2026-12-02T09:30:00.000Z',method:'pH meter 1',reading:4.6,reading2:22};
  assert.equal((await rec(rice)).record.exception,false,'no pH maximum set means no flag');
  await f.run('owner',{action:'ks-process-limits-save',expectedVersion:0,hotHoldMin:63,riceMaxPh:4.3});
  await assert.rejects(f.run('owner',{action:'ks-process-limits-save',expectedVersion:1,riceMaxPh:15}),/pH maximum/);
  const cold = await rec({kind:'HOT_HOLDING',product:'Test curry',reading:55},{immediateAction:'Reheated'});
  assert.match(cold.record.exceptionReasons[0],/Hot holding temperature 55°C is below the draft minimum/);
  await assert.rejects(rec(rice),/Describe what you did/);
  const high = await rec(rice,{immediateAction:'Re-acidified the batch'});
  assert.match(high.record.exceptionReasons[0],/pH 4.6 is above the draft maximum of 4.3/);
  assert.equal(high.record.process.reading2,22);
  assert.equal((await rec({...rice,reading:4.3})).record.exception,false,'exactly the maximum does not flag');
  await assert.rejects(rec({...rice,reading:15}),/between 0 and 14/);
  await assert.rejects(rec({...rice,reading:''}),/between 0 and 14/);
  await assert.rejects(rec({...rice,acidifiedAt:'2026-12-02T10:01:00.000Z'}),/before the rice was acidified/);
  await assert.rejects(rec({...rice,acidifiedAt:''}),/acidified/);
  await assert.rejects(rec({...rice,session:'NOON'}),/session/);
  await assert.rejects(rec({...rice,batch:''}),/Batch is required/);
  // Probe outcome: held or removed always needs follow-up.
  const ok = await rec({kind:'PROBE_CALIBRATION',probeId:'pr1',reading:0,reading2:100,outcome:'IN_USE',method:'Iced and boiling water'});
  assert.equal(ok.record.exception,false);
  assert.equal(ok.record.process.outcome,'IN_USE');
  await assert.rejects(rec({kind:'PROBE_CALIBRATION',probeId:'pr1',reading:0,outcome:'REMOVED'}),/Describe what you did/);
  const removed = await rec({kind:'PROBE_CALIBRATION',probeId:'pr1',reading:0,outcome:'REMOVED'},{immediateAction:'Using probe 2'});
  assert.match(removed.record.exceptionReasons.join(),/removed from use/);
  await assert.rejects(rec({kind:'PROBE_CALIBRATION',probeId:'pr1',reading:0,outcome:'MAYBE'}),/probe outcome/);
  // Leafe-style record types.
  assert.equal((await rec({kind:'COLD_HOLDING',product:'Salmon',reading:9})).record.exception,false,'no cold holding maximum yet');
  await f.run('owner',{action:'ks-process-limits-save',expectedVersion:1,hotHoldMin:63,riceMaxPh:4.3,coldHoldMax:8});
  await assert.rejects(rec({kind:'COLD_HOLDING',product:'Salmon',reading:9}),/Describe what you did/);
  const warmCold = await rec({kind:'COLD_HOLDING',product:'Salmon',reading:9},{immediateAction:'Moved to walk-in'});
  assert.match(warmCold.record.exceptionReasons[0],/Cold holding temperature 9°C is above the draft maximum/);
  assert.equal((await rec({kind:'COLD_HOLDING',product:'Salmon',reading:8})).record.exception,false);
  for (const kind of ['SPOT_CHECK','VACUUM_PACKING']) assert.equal((await rec({kind,product:'Chicken thigh',reading:40})).record.exception,false,`${kind} has no draft limit`);
  const sv = await rec({kind:'SOUS_VIDE',product:'Duck breast',reading:58,reading2:60});
  assert.equal(sv.record.process.reading2,60);
  const washed = await rec({kind:'FOOD_WASHING',product:'Lettuce',method:'RUNNING_WATER'});
  assert.equal(washed.record.process.reading,null);
  assert.equal(washed.record.process.method,'Clean running water');
  await assert.rejects(rec({kind:'FOOD_WASHING',product:'Lettuce',method:'RINSED'}),/washing method/);
  await assert.rejects(rec({kind:'FOOD_WASHING',method:'RUNNING_WATER'}),/Food is required/);
});

test('cooling: readings must be in order and a rise in temperature always flags', async () => {
  const f = fixture();
  const step = (process:any, observedAt:string, extra:any={}) => f.run('cook',{action:'ks-record',requestId:f.next(),record:{type:'PROCESS',branchId:'b1',observedAt,process:{kind:'COOLING',...process},...extra}});
  const start = await step({step:'START',product:'Test rice',reading:70},'2026-12-02T08:00:00.000Z');
  const id = start.cooling.id;
  const c1 = await step({step:'CHECK',coolingId:id,expectedVersion:1,reading:40},'2026-12-02T08:30:00.000Z');
  assert.equal(c1.record.exception,false,'no limits set and falling: nothing flags');
  await assert.rejects(step({step:'CHECK',coolingId:id,expectedVersion:2,reading:30},'2026-12-02T08:20:00.000Z'),/later than the one before/);
  await assert.rejects(step({step:'CHECK',coolingId:id,expectedVersion:2,reading:45},'2026-12-02T08:40:00.000Z'),/Describe what you did/);
  const up = await step({step:'CHECK',coolingId:id,expectedVersion:2,reading:45},'2026-12-02T08:40:00.000Z',{immediateAction:'Moved to blast chiller'});
  assert.match(up.record.exceptionReasons[0],/went up from 40°C to 45°C/);
});

test('delivery receipt: batch, use-by, packaging, thawing and decision are kept and flag follow-up', async () => {
  const f = fixture();
  const save = (lines:any[], extra:any={}) => f.run('cook',{action:'ks-delivery-record',requestId:f.next(),orderId:'o1',observedAt:NOW,lines,...extra});
  const ok = await save([{lineId:'p1',storage:'CHILLED',reading:3,batch:'L123',useBy:'2026-12-05',packaging:'INTACT',thawing:'NONE',decision:'ACCEPTED'}]);
  assert.equal(ok.record.exception,false,'no temperature limit set and nothing wrong');
  const line = ok.record.delivery.lines[0];
  assert.deepEqual([line.batch,line.useBy,line.packaging,line.thawing,line.decision],['L123','2026-12-05','INTACT','NONE','ACCEPTED']);
  await assert.rejects(save([{lineId:'p1',storage:'CHILLED',reading:3,packaging:'FINE'}]),/packaging/);
  await assert.rejects(save([{lineId:'p1',storage:'CHILLED',reading:3,useBy:'05/12/2026'}]),/valid date/);
  for (const bad of [{packaging:'DAMAGED'},{thawing:'SUSPECTED'},{decision:'REJECTED'},{decision:'HELD'},{useBy:'2026-12-01'}]) {
    await assert.rejects(save([{lineId:'p2',storage:'FROZEN',reading:-18,...bad}]),/Describe what you did/,JSON.stringify(bad));
    const r = await save([{lineId:'p2',storage:'FROZEN',reading:-18,...bad}],{immediateAction:'Told the driver'});
    assert.equal(r.record.exception,true,JSON.stringify(bad));
    assert.match(r.record.exceptionReasons[0],/^Test peas: /);
  }
  const old = await save([{lineId:'p2',storage:'FROZEN',reading:-18}]);
  assert.equal(old.record.delivery.lines[0].packaging,'','older screens without receipt details still save');
});

test('a checklist remembers the workbook form it came from; unknown form keys are ignored', async () => {
  const f = fixture();
  const first = await f.checklist({templateKey:'opening'});
  assert.equal(first.checklist.templateKey,'opening');
  const second = await f.checklist({templateKey:'not-a-form',changeNote:'Reworded'},1);
  assert.equal(second.checklist.templateKey,'opening');
  const other = await f.run('manager',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'cl2',name:'Bar wipe-down',kind:'CLEANING',branchIds:['b1'],templateKey:'nope',items:[{id:'x',label:'Test',answer:'YES_NO'}],schedule:emptySchedule()}});
  assert.equal(other.checklist.templateKey,undefined);
});

test('a checklist can be linked to the H&T form it replaces, and unlinked again', async () => {
  const f = fixture();
  const own = await f.run('manager',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'cl2',name:'Kitchen cleaning daily',kind:'CLEANING',branchIds:['b1'],items:[{id:'x',label:'Wipe tables',answer:'YES_NO'}],schedule:emptySchedule()}});
  assert.equal(own.checklist.templateKey,undefined);
  const linked = await f.run('manager',{action:'ks-checklist-save',expectedVersion:1,checklist:{...own.checklist,templateKey:'clean-kitchen-daily',changeNote:'Linked to H&T form'}});
  assert.equal(linked.checklist.templateKey,'clean-kitchen-daily');
  assert.equal(linked.checklist.items[0].label,'Wipe tables','linking keeps the manager\'s own tasks');
  const unlinked = await f.run('manager',{action:'ks-checklist-save',expectedVersion:2,checklist:{...linked.checklist,templateKey:'',changeNote:'Unlinked'}});
  assert.equal(unlinked.checklist.templateKey,undefined);
});

test('one list of forms: a linked own checklist stands in for its H&T form, so nothing is listed twice', () => {
  const t = WORKBOOK_TEMPLATES.find(x=>x.key==='clean-kitchen-daily')!;
  const own = {id:'a',active:true,name:'Kitchen cleaning daily',kind:'CLEANING' as const};
  assert.equal(checklistForTemplate(t,[own]),undefined,'different name, not linked: H&T form not added');
  assert.ok(templatesNotAdded([own]).some(x=>x.key===t.key));
  const linked = {...own,templateKey:t.key};
  assert.equal(checklistForTemplate(t,[linked])?.id,'a');
  assert.ok(!templatesNotAdded([linked]).some(x=>x.key===t.key));
  assert.equal(checklistForTemplate(t,[{...linked,active:false}]),undefined,'an inactive checklist stands in for nothing');
  assert.equal(templateFitsChecklist(WORKBOOK_TEMPLATES.find(x=>x.key==='opening')!,own),false,'opening form only links to an opening checklist');
  assert.equal(templateFitsChecklist(t,{kind:'OTHER'}),true);
});

test('upload a form: AI drafts an own checklist for a manager to check; nothing is saved but the day count', async () => {
  const f = fixture();
  const png = Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]).toString('base64');
  const reply = JSON.stringify({name:'Toilet cleaning log',kind:'CLEANING',frequency:'DAILY',notes:'Row 4 is faint.',items:[
    {section:'Toilets',label:'Toilets cleaned and sanitised',answer:'YES_NO',expected:'YES'},
    {section:'',label:'Any signs of pests?',answer:'YES_NO',expected:'NO'},
    {section:'Sign off',label:'Cleaned by',answer:'TEXT',expected:'YES'},
    {section:'',label:'   ',answer:'YES_NO',expected:'YES'}]});
  let reads = 0;
  const reader:FormReader = async file => { reads++; assert.equal(file.mime,'image/png'); return {text:reply,model:'test-model'}; };
  const before = f.data.size;
  const r = await f.run('manager',{action:'ks-form-read',mime:'image/png',base64:png,fileName:'toilets.png'},reader);
  assert.equal(r.draft.name,'Toilet cleaning log');
  assert.equal(r.draft.kind,'CLEANING');
  assert.equal(r.draft.items.length,3,'empty rows are dropped');
  assert.equal(r.draft.items[1].expected,'NO');
  assert.equal(r.draft.items[2].answer,'TEXT');
  assert.ok(!('templateKey' in r.draft),'an uploaded form is never an H&T form');
  assert.equal(f.data.size,before+1,'only the day count is written');
  assert.equal(f.data.get('ks_ai_usage/2026-12-02').count,1);
  await assert.rejects(f.run('cook',{action:'ks-form-read',mime:'image/png',base64:png,fileName:'x.png'},reader),/manager/);
  await assert.rejects(f.run('manager',{action:'ks-form-read',mime:'text/plain',base64:png,fileName:'x.txt'},reader),/PDF, JPG and PNG/);
  await assert.rejects(f.run('manager',{action:'ks-form-read',mime:'image/png',base64:'A'.repeat(1_000_000),fileName:'big.png'},reader),/700 KB/);
  f.data.set('ks_ai_usage/2026-12-02',{count:50});
  await assert.rejects(f.run('manager',{action:'ks-form-read',mime:'image/png',base64:png,fileName:'x.png'},reader),/50 forms a day/);
  assert.equal(reads,1,'refused requests never reach the AI');
});

test('upload a form: unreadable or empty AI replies are refused; limits are never part of the draft', () => {
  assert.throws(()=>parseFormDraft('not json','m'),/could not be read/);
  assert.throws(()=>parseFormDraft(JSON.stringify({name:'X',items:[]}),'m'),/No checks/);
  const d = parseFormDraft(JSON.stringify({name:'',kind:'WEIRD',frequency:'HOURLY',items:[{label:'Fridge temperature',answer:'TEMPERATURE',draftMax:5}]}),'m');
  assert.equal(d.name,'Uploaded form'); assert.equal(d.kind,'OTHER'); assert.equal(d.frequency,'NONE');
  assert.deepEqual(Object.keys(d.items[0]).sort(),['answer','expected','label','section']);
  const req:any = openaiFormRequest({mime:'application/pdf',base64:'JVBERi0x',fileName:'a form.pdf'},'test-model');
  assert.equal(req.store,false);
  assert.equal(req.input[0].content[1].type,'input_file');
});

test('a checklist keeps the uploaded original form it was made from', async () => {
  const f = fixture();
  const saved = await f.run('manager',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'up1',name:'Toilet cleaning log',kind:'CLEANING',branchIds:['b1'],sourceDocId:'d_abc123',items:[{id:'x',label:'Toilets cleaned',answer:'YES_NO'}],schedule:emptySchedule()}});
  assert.equal(saved.checklist.sourceDocId,'d_abc123');
  assert.equal(saved.checklist.templateKey,undefined);
  const again = await f.run('manager',{action:'ks-checklist-save',expectedVersion:1,checklist:{...saved.checklist,sourceDocId:undefined,changeNote:'Reworded'}});
  assert.equal(again.checklist.sourceDocId,'d_abc123','kept once set');
  await assert.rejects(f.run('manager',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'up2',name:'Bad',kind:'CLEANING',branchIds:['b1'],sourceDocId:'../x',items:[{id:'x',label:'T',answer:'YES_NO'}],schedule:emptySchedule()}}),/Original form reference/);
});

test('HACCP manual: owner or GM edits and signs off; every change is a new draft version', async () => {
  const f = fixture();
  f.data.set('users/gm',{role:'GM',active:true,displayName:'Test GM'});
  const empty = await f.run('cook',{action:'ks-manual-list'});
  assert.deepEqual([empty.pages.length,empty.canEdit],[0,false]);
  // Branch managers with Setup rights still cannot change the company manual.
  await assert.rejects(f.run('manager',{action:'ks-manual-start'}),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-manual-save',requestId:'m1',expectedVersion:0,page:{chapter:'X',title:'Y'}}),{status:403});
  const loaded = await f.run('owner',{action:'ks-manual-start'});
  assert.ok(loaded.pages.length>=25);
  assert.ok(loaded.pages.every((p:any)=>p.status==='DRAFT'&&p.version===1), 'the imported manual starts as drafts');
  assert.ok(!loaded.pages.some((p:any)=>/Hello Allan|SIDEWAYS/.test(p.body)), 'the supplier sales letter is left out');
  await assert.rejects(f.run('owner',{action:'ks-manual-start'}),{status:409});
  const rice = loaded.pages.find((p:any)=>p.id==='rice');
  assert.deepEqual(rice.links,['rice','ph-meter']);
  assert.ok(f.data.has('ks_manual_versions/rice_v1'));
  // Approval needs the version that was read and a future review date.
  await assert.rejects(f.run('gm',{action:'ks-manual-approve',id:'rice',expectedVersion:2,reviewDue:'2027-12-01'}),{status:409});
  await assert.rejects(f.run('gm',{action:'ks-manual-approve',id:'rice',expectedVersion:1,reviewDue:'2026-12-01'}),/future/);
  await assert.rejects(f.run('manager',{action:'ks-manual-approve',id:'rice',expectedVersion:1,reviewDue:'2027-12-01'}),{status:403});
  const ok = await f.run('gm',{action:'ks-manual-approve',id:'rice',expectedVersion:1,reviewDue:'2027-12-01'});
  assert.deepEqual([ok.page.status,ok.page.approvedVersion,ok.page.approvedByName],['APPROVED',1,'Test GM']);
  await assert.rejects(f.run('gm',{action:'ks-manual-approve',id:'rice',expectedVersion:1,reviewDue:'2027-12-01'}),{status:409});
  // Editing an approved page makes a new draft and keeps the earlier approval in the history.
  const edited = await f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...rice,body:'Critical limit pH 4.3 or below.',links:['rice','probe']}});
  assert.deepEqual([edited.page.status,edited.page.version,edited.page.approvedVersion],['DRAFT',2,1]);
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...rice,body:'stale'}}),/Someone else changed/);
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:2,page:{...rice,links:['not-a-form']}}),/Choose forms/);
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:2,page:{...rice,reviewDue:'2026-13-45'}}),/valid date/);
  const versions = await f.run('cook',{action:'ks-manual-versions',id:'rice'});
  assert.deepEqual(versions.versions.map((v:any)=>v.version),[2,1]);
  assert.equal(versions.versions[1].body.includes('Sushi Rice Acidification'),true,'version 1 keeps the original wording');
  // New pages, and archived pages that staff no longer see.
  const added = await f.run('owner',{action:'ks-manual-save',requestId:'m1',expectedVersion:0,page:{chapter:'8. Parasites',title:'Raw fish freezing',body:'-20°C for 24 hours',links:[]}});
  await assert.rejects(f.run('owner',{action:'ks-manual-save',requestId:'m1',expectedVersion:0,page:{chapter:'8. Parasites',title:'Again'}}),{status:409});
  await f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...added.page,archived:true}});
  const staff = await f.run('cook',{action:'ks-manual-list'});
  assert.ok(!staff.pages.some((p:any)=>p.id===added.page.id));
  assert.ok((await f.run('owner',{action:'ks-manual-list'})).pages.some((p:any)=>p.id===added.page.id));
  assert.ok([...f.data.keys()].some(k=>k.startsWith('_audit_logs/')&&f.data.get(k).action==='KS_MANUAL_PAGE_APPROVED'));
});

test('HACCP manual: suggested updates are ticked off one by one, every change gives a reason, approvals build the change log', async () => {
  const f = fixture();
  f.data.set('users/gm',{role:'GM',active:true,displayName:'Test GM'});
  const loaded = await f.run('owner',{action:'ks-manual-start'});
  const duties = loaded.pages.find((p:any)=>p.id==='duties');
  assert.deepEqual(duties.suggestions.map((s:any)=>[s.id,s.status]),[['s1','OPEN']],'the starter notes become separate items');
  const general = loaded.pages.find((p:any)=>p.id==='general');
  assert.ok(general.suggestions.length>=4);
  // A change to an existing page needs a reason.
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...duties,changeReason:'',body:'free from pests'}}),/why you changed/);
  // Skipping needs a reason; who and when are set by the server, not the browser.
  const items = general.suggestions.map((s:any,i:number)=>i===0?{...s,status:'SKIPPED',note:''}:s);
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...general,changeReason:'Frozen deliveries',suggestions:items}}),/why a suggested update is skipped/);
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...general,changeReason:'x',suggestions:[{id:'bad id!',text:'x',status:'OPEN'}]}}),/reference is invalid/);
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...general,changeReason:'x',suggestions:[{id:'s1',text:'x',status:'MAYBE'}]}}),/status is invalid/);
  const next = general.suggestions.map((s:any,i:number)=>i===0?{id:s.id,text:'browser cannot rewrite this',status:'DONE',note:'',byName:'Someone else',at:'2020-01-01'}:i===1?{...s,status:'SKIPPED',note:'Not needed'}:s);
  next.push({id:'n1',text:'Add the new walk-in fridge',status:'OPEN',note:''});
  const saved = await f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...general,body:general.body+'\nReject frozen goods above -15°C.',changeReason:'Frozen deliveries now -15°C',suggestions:next}});
  const s = saved.page.suggestions;
  assert.deepEqual([s[0].status,s[0].text,s[0].byName,s[0].at],['DONE',general.suggestions[0].text,'Test owner',NOW]);
  assert.deepEqual([s[1].status,s[1].note],['SKIPPED','Not needed']);
  assert.equal(s.at(-1).text,'Add the new walk-in fridge');
  assert.ok(!saved.page.reviewNotes.includes(general.suggestions[0].text) && saved.page.reviewNotes.includes('walk-in fridge'),'the plain note keeps only open items');
  assert.equal(f.data.get('ks_manual_versions/general_v2').changeReason,'Frozen deliveries now -15°C');
  // A second edit before approval: both reasons go in the change log, and the approved wording is kept.
  const again = await f.run('owner',{action:'ks-manual-save',expectedVersion:2,page:{...saved.page,changeReason:'Reheat to 75°C',body:saved.page.body.replace('82','75')}});
  const ok = await f.run('gm',{action:'ks-manual-approve',id:'general',expectedVersion:3,reviewDue:'2027-12-01'});
  assert.deepEqual(ok.page.changeLog.map((c:any)=>[c.version,c.approvedByName,c.reasons]),[[3,'Test GM',['Loaded from the August 2026 manual','Frozen deliveries now -15°C','Reheat to 75°C']]]);
  assert.equal(ok.page.approvedBody,again.page.body);
  // Editing after approval keeps the approved wording for printing until the next sign-off.
  const draft = await f.run('owner',{action:'ks-manual-save',expectedVersion:3,page:{...ok.page,changeReason:'Typo',body:'changed'}});
  assert.deepEqual([draft.page.status,draft.page.approvedBody,draft.page.changeLog.length],['DRAFT',again.page.body,1]);
  const second = await f.run('owner',{action:'ks-manual-approve',id:'general',expectedVersion:4,reviewDue:'2027-12-01'});
  assert.deepEqual(second.page.changeLog.map((c:any)=>c.reasons),[['Loaded from the August 2026 manual','Frozen deliveries now -15°C','Reheat to 75°C'],['Typo']]);
  // A new page needs no reason; an older screen that sends only the plain note still works.
  const added = await f.run('owner',{action:'ks-manual-save',requestId:'m9',expectedVersion:0,page:{chapter:'8',title:'New',body:'x',reviewNotes:'Add A. Add B.'}});
  assert.deepEqual([added.page.changeReason,added.page.suggestions.map((x:any)=>x.text)],['New page',['Add A.','Add B.']]);
});

test('HACCP manual extras: chapter sign-off, two-person rule, CCP rows, read and sign, reviews, branch sections, comments', async () => {
  const f = fixture();
  f.data.set('users/gm',{role:'GM',active:true,displayName:'Test GM'});
  const loaded = await f.run('owner',{action:'ks-manual-start'});
  const chapter = loaded.pages.filter((p:any)=>p.chapter===loaded.pages.find((x:any)=>x.id==='team').chapter);
  assert.ok(chapter.length>=2);
  // I. A chapter is approved together, all or nothing.
  await assert.rejects(f.run('owner',{action:'ks-manual-approve-many',reviewDue:'2027-12-01',items:[...chapter.map((p:any)=>({id:p.id,expectedVersion:1})),{id:'rice',expectedVersion:9}]}),{status:409});
  assert.equal(f.data.get('ks_manual/team').status,'DRAFT','nothing was approved when one page failed');
  await assert.rejects(f.run('manager',{action:'ks-manual-approve-many',reviewDue:'2027-12-01',items:[{id:'team',expectedVersion:1}]}),{status:403});
  const many = await f.run('owner',{action:'ks-manual-approve-many',reviewDue:'2027-12-01',items:chapter.map((p:any)=>({id:p.id,expectedVersion:1}))});
  assert.ok(many.pages.every((p:any)=>p.status==='APPROVED'&&p.changeLog.length===1));
  // L. Two-person rule: whoever saved the latest version cannot approve it.
  const settings = await f.run('owner',{action:'ks-manual-settings-save',expectedVersion:0,twoPerson:true});
  assert.equal(settings.settings.twoPerson,true);
  await assert.rejects(f.run('manager',{action:'ks-manual-settings-save',expectedVersion:1,twoPerson:false}),{status:403});
  const ccp = loaded.pages.find((p:any)=>p.id==='ccp');
  // E. CCP rows are checked; links must be real forms.
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...ccp,changeReason:'CCP table',ccps:[{id:'c1',step:'',record:'cooking'}]}}),/needs a step/);
  await assert.rejects(f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...ccp,changeReason:'CCP table',ccps:[{id:'c1',step:'Cooking',record:'oven'}]}}),/Choose CCP records/);
  const saved = await f.run('owner',{action:'ks-manual-save',expectedVersion:1,page:{...ccp,changeReason:'CCP table',readBy:'ALL',ccps:[{id:'c1',step:'Cooking',hazard:'Bacteria',limit:'75°C core',record:'cooking'}]}});
  assert.deepEqual([saved.page.ccps[0].limit,saved.page.readBy,saved.page.updatedById],['75°C core','ALL','owner']);
  await assert.rejects(f.run('owner',{action:'ks-manual-approve',id:'ccp',expectedVersion:2,reviewDue:'2027-12-01'}),/Someone else must approve/);
  // H. Staff can't sign a page before it is approved; after approval they sign the approved version.
  await assert.rejects(f.run('cook',{action:'ks-manual-sign',id:'ccp',version:2}),/Only approved pages/);
  await f.run('gm',{action:'ks-manual-approve',id:'ccp',expectedVersion:2,reviewDue:'2027-12-01'});
  await assert.rejects(f.run('cook',{action:'ks-manual-sign',id:'ccp',version:1}),{status:409});
  await assert.rejects(f.run('cook',{action:'ks-manual-sign',id:'team',version:1}),/not on your reading list/);
  await f.run('cook',{action:'ks-manual-sign',id:'ccp',version:2});
  assert.deepEqual((await f.run('cook',{action:'ks-manual-list'})).signed,{ccp:2});
  const status = await f.run('gm',{action:'ks-manual-read-status',id:'ccp'});
  assert.equal(status.people.find((p:any)=>p.name==='Test cook').signedVersion,2);
  assert.equal(status.people.find((p:any)=>p.name==='Test manager').signedVersion,0);
  await assert.rejects(f.run('cook',{action:'ks-manual-read-status',id:'ccp'}),{status:403});
  // G. Reviews: who and what were found are needed to close; open actions need a closing note.
  await assert.rejects(f.run('cook',{action:'ks-manual-reviews'}),{status:403});
  const started = await f.run('owner',{action:'ks-manual-review-save',requestId:'r1',expectedVersion:0,review:{trigger:'NEW_SUPPLIER',title:'New fish supplier',pageIds:['sushi'],answers:{suppliers:'NO'},actions:[{id:'a1',text:'Get certificates',owner:'GM',due:'2026-12-20'}]}});
  await assert.rejects(f.run('owner',{action:'ks-manual-review-save',requestId:'r2',expectedVersion:0,review:{trigger:'BAD',title:'x'}}),/Choose why/);
  await assert.rejects(f.run('owner',{action:'ks-manual-review-save',requestId:'r3',expectedVersion:0,review:{trigger:'OTHER',title:'x',answers:{methods:'MAYBE'}}}),/yes, no or not applicable/);
  await assert.rejects(f.run('owner',{action:'ks-manual-review-close',id:started.review.id,expectedVersion:1}),/who took part/);
  const filled = await f.run('owner',{action:'ks-manual-review-save',expectedVersion:1,review:{...started.review,people:'Owner, GM',findings:'Sushi page needs the supplier.'}});
  await assert.rejects(f.run('owner',{action:'ks-manual-review-close',id:filled.review.id,expectedVersion:2}),/not done/);
  const done = await f.run('gm',{action:'ks-manual-review-save',expectedVersion:2,review:{...filled.review,actions:[{...filled.review.actions[0],done:true,doneByName:'forged'}]}});
  assert.equal(done.review.actions[0].doneByName,'Test GM');
  const closed = await f.run('owner',{action:'ks-manual-review-close',id:done.review.id,expectedVersion:3});
  assert.equal(closed.review.status,'CLOSED');
  await assert.rejects(f.run('owner',{action:'ks-manual-review-save',expectedVersion:4,review:closed.review}),/closed/);
  // J. Branch managers write their branch section; staff only see approved wording.
  await assert.rejects(f.run('cook',{action:'ks-manual-branch-save',branchId:'b1',pageId:'team',expectedVersion:0,text:'x'}),{status:403});
  await assert.rejects(f.run('manager',{action:'ks-manual-branch-save',branchId:'b2',pageId:'team',expectedVersion:0,text:'x'}),{status:403});
  await f.run('manager',{action:'ks-manual-branch-save',branchId:'b1',pageId:'team',expectedVersion:0,text:'Branch head chef: Test chef'});
  assert.deepEqual((await f.run('cook',{action:'ks-manual-branch-notes',branchId:'b1'})).notes,[]);
  await assert.rejects(f.run('manager',{action:'ks-manual-branch-approve',branchId:'b1',pageId:'team',expectedVersion:1}),{status:403});
  await f.run('gm',{action:'ks-manual-branch-approve',branchId:'b1',pageId:'team',expectedVersion:1});
  await f.run('manager',{action:'ks-manual-branch-save',branchId:'b1',pageId:'team',expectedVersion:1,text:'Unapproved change'});
  assert.deepEqual((await f.run('cook',{action:'ks-manual-branch-notes',branchId:'b1'})).notes.map((n:any)=>n.text),['Branch head chef: Test chef']);
  // L. Comments: managers ask, the writer or the owner/GM resolves.
  await assert.rejects(f.run('cook',{action:'ks-manual-comment',pageId:'team',requestId:'c1',text:'Hi'}),{status:403});
  const c = await f.run('manager',{action:'ks-manual-comment',pageId:'team',requestId:'c1',text:'Is the team list current?'});
  await assert.rejects(f.run('manager',{action:'ks-manual-comment',pageId:'team',requestId:'c1',text:'again'}));
  await f.run('gm',{action:'ks-manual-comment-resolve',id:c.comment.id});
  assert.deepEqual((await f.run('manager',{action:'ks-manual-comments',pageId:'team'})).comments.map((x:any)=>[x.resolved,x.resolvedByName]),[[true,'Test GM']]);
});

test('pH meter calibration: two buffers, draft tolerance only when set, held or removed meters flag', async () => {
  const f = fixture();
  const rec = (process:any, extra:any={}) => f.run('cook',{action:'ks-record',requestId:f.next(),record:{type:'PROCESS',branchId:'b1',observedAt:NOW,process,...extra}});
  const cal = {kind:'PH_CALIBRATION',method:'Hanna pH meter',reading:7.2,reading2:4.0};
  assert.equal((await rec(cal)).record.exception,false,'no tolerance set means no flag');
  await assert.rejects(f.run('owner',{action:'ks-process-limits-save',expectedVersion:0,phTolerance:2}),/between 0 and 1/);
  await f.run('owner',{action:'ks-process-limits-save',expectedVersion:0,phTolerance:0.1});
  await assert.rejects(rec(cal),/Describe what you did/);
  const off = await rec(cal,{immediateAction:'Recalibrated the meter'});
  assert.match(off.record.exceptionReasons[0],/pH 7.01 buffer read 7.2, outside the draft tolerance of ±0.1/);
  assert.equal(off.record.process.draftTolerance,0.1);
  assert.equal((await rec({...cal,reading:7.05})).record.exception,false);
  await assert.rejects(rec({...cal,reading2:15}),/between 0 and 14/);
  await assert.rejects(rec({...cal,method:''}),/pH meter is required/);
  const held = await rec({...cal,reading:7.01,outcome:'HELD'},{immediateAction:'Manager to check'});
  assert.match(held.record.exceptionReasons.join(),/held for a manager/);
});

test('raw fish parasite freezing: in-house freezing must meet the FSA time and temperature; supplier routes need evidence', async () => {
  const f = fixture();
  const rec = (process:any, extra:any={}) => f.run('cook',{action:'ks-record',requestId:f.next(),record:{type:'PROCESS',branchId:'b1',observedAt:NOW,process,...extra}});
  const hoursBefore = (h:number) => new Date(Date.parse(NOW)-h*3600_000).toISOString();
  const ok = await rec({kind:'PARASITE_FREEZE',product:'Wild tuna',batch:'D12',method:'FROZEN_IN_HOUSE',startedAt:hoursBefore(96),reading:-22});
  assert.equal(ok.record.exception,false,'four days in the freezer can be recorded');
  assert.equal(ok.record.process.elapsedMinutes,96*60);
  assert.equal((await rec({kind:'PARASITE_FREEZE',product:'Wild tuna',method:'FROZEN_IN_HOUSE',startedAt:hoursBefore(16),reading:-36})).record.exception,false);
  await assert.rejects(rec({kind:'PARASITE_FREEZE',product:'Wild tuna',method:'FROZEN_IN_HOUSE',startedAt:hoursBefore(20),reading:-22}),/Describe what you did/);
  const short = await rec({kind:'PARASITE_FREEZE',product:'Wild tuna',method:'FROZEN_IN_HOUSE',startedAt:hoursBefore(20),reading:-22},{immediateAction:'Back in the freezer'});
  assert.match(short.record.exceptionReasons[0],/does not meet the FSA parasite treatment.*Do not serve raw/);
  await assert.rejects(rec({kind:'PARASITE_FREEZE',product:'Wild tuna',method:'FROZEN_IN_HOUSE',startedAt:hoursBefore(-1),reading:-22}),/must be after it went in/);
  await assert.rejects(rec({kind:'PARASITE_FREEZE',product:'Wild tuna',method:'FROZEN_IN_HOUSE',reading:-22}),/went into the freezer/);
  await assert.rejects(rec({kind:'PARASITE_FREEZE',product:'Farmed salmon',method:'SUPPLIER_EXEMPT'}),/Supplier evidence/);
  const exempt = await rec({kind:'PARASITE_FREEZE',product:'Farmed salmon',method:'SUPPLIER_EXEMPT',evidence:'Supplier spec on file'});
  assert.equal(exempt.record.exception,false);
  await assert.rejects(rec({kind:'PARASITE_FREEZE',product:'Wild tuna',method:'GUESS'}),/how the fish was made safe/);
});

test('supplier certificates: expiry date required, warned 30 days ahead, kept per version', async () => {
  const f = fixture();
  const pdf = btoa('%PDF-1.4 synthetic certificate');
  const up = (extra:any) => f.run('manager',{action:'ks-doc-upload',requestId:f.next(),title:'BRCGS certificate',category:'Supplier certificate',fileName:'c.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1'],...extra});
  await assert.rejects(up({supplierName:'Test supplier'}),/date this certificate expires/);
  await assert.rejects(up({expiresOn:'2026-13-40'}),/valid date/);
  const v1 = await up({supplierName:'Test supplier',expiresOn:'2026-12-20'});
  assert.equal(v1.document.expiresOn,'2026-12-20');
  assert.equal(v1.document.supplierName,'Test supplier');
  const v2 = await up({expiresOn:'2027-12-20',replacesId:v1.document.id});
  assert.equal(v2.document.supplierName,'Test supplier','supplier carries to the new version');
  assert.equal(expiryState('2026-12-20','2026-12-02'),'DUE');
  assert.equal(expiryState('2027-12-20','2026-12-02'),'VALID');
  assert.equal(expiryState('2026-12-01','2026-12-02'),'EXPIRED');
  assert.equal(expiryState(undefined,'2026-12-02'),'');
  const plan = await f.run('manager',{action:'ks-doc-upload',requestId:f.next(),title:'Plan',category:'HACCP plan',fileName:'p.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1']});
  assert.equal(plan.document.expiresOn,undefined,'other documents do not need an expiry');
});

test('checklist copy: each branch gets its own list, a second copy updates it, scope and duplicates are checked', async () => {
  const f = fixture();
  await f.checklist();
  // A branch manager cannot copy to a branch outside their access.
  await assert.rejects(f.run('manager',{action:'ks-checklist-copy',checklistId:'cl1',branchIds:['b2'],requestId:'c1'}),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-checklist-copy',checklistId:'cl1',branchIds:['b2'],requestId:'c1'}),{status:403});
  await assert.rejects(f.run('owner',{action:'ks-checklist-copy',checklistId:'cl1',branchIds:[],requestId:'c1'}),/at least one branch/);
  await assert.rejects(f.run('owner',{action:'ks-checklist-copy',checklistId:'cl1',branchIds:['b1'],requestId:'c1'}),/already uses/);
  const first = await f.run('owner',{action:'ks-checklist-copy',checklistId:'cl1',branchIds:['b2'],requestId:'c1'});
  assert.equal(first.copies.length,1);
  assert.equal(first.copies[0].updated,false);
  const copy = f.data.get(`ks_checklists/${first.copies[0].checklistId}`);
  assert.deepEqual(copy.branchIds,['b2']);
  assert.equal(copy.items.length,2);
  assert.equal(copy.version,1);
  assert.equal(copy.procedureStatus,'AWAITING_HACCP_APPROVAL');
  assert.ok(f.data.has(`ks_checklist_versions/${copy.id}_v1`));
  // The original is unchanged and still only at b1.
  assert.deepEqual(f.data.get('ks_checklists/cl1').branchIds,['b1']);
  // Copying again after the original changed updates b2's own list as a new version, not a second "Opening checks".
  await f.checklist({changeNote:'Added a task',items:[{id:'i1',section:'Kitchen',label:'Hand wash basin stocked',answer:'YES_NO'},{id:'i3',section:'Kitchen',label:'Probe wipes stocked',answer:'YES_NO'},{id:'i4',section:'Bar',label:'Ice machine clean',answer:'YES_NO'}]},1);
  const second = await f.run('owner',{action:'ks-checklist-copy',checklistId:'cl1',branchIds:['b2'],requestId:'c2'});
  assert.equal(second.copies[0].updated,true);
  assert.equal(second.copies[0].checklistId,copy.id);
  const updated = f.data.get(`ks_checklists/${copy.id}`);
  assert.equal(updated.version,2);
  assert.equal(updated.items.length,3);
  const b2 = await f.run('owner',{action:'ks-setup',branchId:'b2'});
  assert.equal(b2.checklists.filter((c:any)=>c.name==='Opening checks').length,1);
  // A reused request id never overwrites another copy.
  await f.run('owner',{action:'ks-checklist-save',expectedVersion:0,checklist:{id:'other',name:'Bar close',kind:'CLOSING',branchIds:['b1'],items:[{id:'x',label:'Test',answer:'TEXT'}],schedule:emptySchedule()}});
  await assert.rejects(f.run('owner',{action:'ks-checklist-copy',checklistId:'other',branchIds:['b2'],requestId:'c1'}),/already saved/);
});

test('branches: group view follows the Settings > Branches order, not A to Z', async () => {
  const f = fixture();
  f.data.set('branches/b1',{name:'A first by name',active:true,displayOrder:2000});
  f.data.set('branches/b2',{name:'Z last by name',active:true,displayOrder:1000});
  const all = await f.run('owner',{action:'ks-dashboard',date:'2026-12-02'});
  assert.deepEqual(all.branches.map((b:any)=>b.branchId),['b2','b1']);
});

test('documents: owner shares branch documents with every branch, all versions together', async () => {
  const f = fixture();
  const pdf = btoa('%PDF-1.4 synthetic test document');
  const v1 = await f.run('manager',{action:'ks-doc-upload',requestId:'s1',title:'HACCP plan',category:'HACCP plan',fileName:'p.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1']});
  const v2 = await f.run('manager',{action:'ks-doc-upload',requestId:'s2',title:'HACCP plan',category:'HACCP plan',fileName:'p2.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1'],replacesId:v1.document.id});
  await f.run('manager',{action:'ks-doc-upload',requestId:'s3',title:'Pest visit',category:'Pest control',fileName:'x.pdf',mime:'application/pdf',base64:pdf,branchIds:['b1']});
  assert.equal((await f.run('owner',{action:'ks-doc-list',branchId:'b2'})).documents.length,0);
  // Only the owner or an all-branches manager can share group-wide.
  await assert.rejects(f.run('manager',{action:'ks-doc-share',id:v2.document.id}),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-doc-share',all:true}),{status:403});
  await assert.rejects(f.run('owner',{action:'ks-doc-share',id:'missing'}),{status:404});
  const one = await f.run('owner',{action:'ks-doc-share',id:v2.document.id});
  assert.equal(one.shared,1);
  const b2 = (await f.run('owner',{action:'ks-doc-list',branchId:'b2'})).documents;
  assert.deepEqual(b2.map((d:any)=>d.version).sort(),[1,2]);
  assert.ok(b2.every((d:any)=>d.branchIds.length===0));
  const all = await f.run('owner',{action:'ks-doc-share',all:true});
  assert.equal(all.shared,1);
  assert.equal((await f.run('cook',{action:'ks-doc-list',branchId:'b1'})).documents.length,3);
  // The owner can upload straight to every branch.
  const group = await f.run('owner',{action:'ks-doc-upload',requestId:'s4',title:'Cleaning policy',category:'Food safety policy',fileName:'c.pdf',mime:'application/pdf',base64:pdf,branchIds:[]});
  assert.deepEqual(group.document.branchIds,[]);
});

test('stage 4: a checklist added from a HACCP forms section keeps that section; unknown sections are ignored', async () => {
  const f = fixture();
  await f.checklist({formGroup:'Cleaning schedules'});
  assert.equal(f.data.get('ks_checklists/cl1').formGroup,'Cleaning schedules');
  await f.checklist({formGroup:'Made up',changeNote:'x'},1);
  assert.equal(f.data.get('ks_checklists/cl1').formGroup,'Cleaning schedules');
  await f.checklist({formGroup:'',changeNote:'back to other'},2);
  assert.equal(f.data.get('ks_checklists/cl1').formGroup,undefined);
});

test('stage 4: cooling timer gives the next reading every 30 minutes and the final one at the time limit', () => {
  const start = '2026-12-02T12:00:00.000Z';
  let t = coolingTimer({startedAt:start,steps:[]}, '2026-12-02T12:10:00.000Z', 90);
  assert.equal(COOLING_CHECK_MINUTES,30);
  assert.deepEqual([t.nextAt,t.minsToNext,t.final,t.late],['2026-12-02T12:30:00.000Z',20,false,false]);
  t = coolingTimer({startedAt:start,steps:[{recordId:'r',step:'CHECK',at:'2026-12-02T12:25:00.000Z',reading:40,byName:'A',exception:false}]}, '2026-12-02T13:00:00.000Z', 90);
  assert.deepEqual([t.nextAt,t.late,t.minsToNext],['2026-12-02T12:55:00.000Z',true,-5]);
  t = coolingTimer({startedAt:start,steps:[{recordId:'r',step:'CHECK',at:'2026-12-02T13:15:00.000Z',reading:20,byName:'A',exception:false}]}, '2026-12-02T13:20:00.000Z', 90);
  assert.deepEqual([t.nextAt,t.final,t.overTime],['2026-12-02T13:30:00.000Z',true,false]);
  t = coolingTimer({startedAt:start,steps:[]}, '2026-12-02T13:45:00.000Z', null);
  assert.deepEqual([t.deadlineAt,t.overTime],['2026-12-02T13:30:00.000Z',true]);
});

test('stage 5: alert rules - staff at due-by, manager 30 minutes later, nothing stale or carried over', () => {
  const task = (extra:any={}) => ({slot:'c:cl1:x',title:'Test opening checks',status:'OVERDUE',dueBy:'09:00',period:'AM',kind:'CHECKLIST',...extra}) as any;
  const at = (hhmm:string) => `2026-12-02T${hhmm}:00.000Z`;
  const run = (tasks:any[], hhmm:string) => kitchenAlerts({branchId:'b1',branchName:'Test branch',date:'2026-12-02',tasks,cooling:[]},at(hhmm)).map(a=>a.audience);
  assert.deepEqual(run([task()],'09:05'),['STAFF']);
  assert.deepEqual(run([task()],'09:35'),['STAFF','MANAGER']);
  assert.deepEqual(run([task({carriedFrom:'2026-11-30'})],'09:35'),[]);
  assert.deepEqual(run([task({status:'DONE_LATE'})],'09:35'),[]);
  assert.deepEqual(run([task()],'11:15'),['MANAGER']);
  assert.deepEqual(run([task()],'14:00'),[]);
  const cool = kitchenAlerts({branchId:'b1',branchName:'Test branch',date:'2026-12-02',tasks:[],cooling:[{id:'k1',product:'Test rice',startedAt:at('09:00'),steps:[]} as any]},at('09:40'));
  assert.equal(cool.length,1); assert.match(cool[0].title,/reading due for Test rice/);
  assert.equal(deptMatches({},undefined,'k'),true);
  assert.equal(deptMatches({allDepartments:false,departmentIds:['bar']},undefined,'k'),false);
  assert.equal(deptMatches({allDepartments:false,departmentIds:['k']},undefined,'k'),true);
});

test('stage 5: phone alerts are sent once to the right people, done checks stop alerts, gone phones are removed', async () => {
  const f = fixture();
  await f.checklist();
  await assert.rejects(f.run('viewer',{action:'ks-push-key'}),{status:403});
  const {publicKey} = await f.run('cook',{action:'ks-push-key'});
  assert.equal((await f.run('manager',{action:'ks-push-key'})).publicKey,publicKey);
  assert.equal(f.data.get('ks_push_keys/vapid').publicKey,publicKey);
  const sub = (n:string) => ({endpoint:`https://push.example.test/send/${n}-0123456789`,keys:{p256dh:'A'.repeat(40),auth:'B'.repeat(16)}});
  await assert.rejects(f.run('cook',{action:'ks-push-subscribe',branchId:'b1',subscription:{endpoint:'http://x',keys:{}}}),{status:400});
  await assert.rejects(f.run('cook',{action:'ks-push-subscribe',branchId:'b2',subscription:sub('cook')}),{status:403});
  await f.run('cook',{action:'ks-push-subscribe',branchId:'b1',subscription:sub('cook')});
  await f.run('manager',{action:'ks-push-subscribe',branchId:'b1',subscription:sub('manager')});
  const sent:{who:string;title:string}[] = [];
  let goneFor = '';
  const run = (hhmm:string) => runKitchenAlerts({db:f.db,generate:()=>{throw new Error('keys exist');},now:()=>`2026-12-02T${hhmm}:00.000Z`,
    send:async(s,payload)=>{if(s.uid===goneFor)return 'gone';sent.push({who:s.uid,title:JSON.parse(payload).title});return 'sent';}});
  await run('08:50');
  assert.equal(sent.length,0);
  await run('09:05');
  assert.deepEqual(sent.map(s=>s.who).sort(),['cook','manager']);
  assert.match(sent[0].title,/Check overdue: Opening checks/);
  await run('09:15');
  assert.equal(sent.length,2,'each alert goes once');
  await run('09:35');
  assert.deepEqual(sent.slice(2).map(s=>s.who),['manager'],'only managers hear 30 minutes later');
  assert.match(sent[2].title,/Still not done/);
  // A done check stops further alerts; a phone the push service reports gone is removed.
  const g = fixture(); await g.checklist();
  await g.run('cook',{action:'ks-push-key'});
  await g.run('cook',{action:'ks-push-subscribe',branchId:'b1',subscription:sub('cook')});
  goneFor = 'cook';
  await runKitchenAlerts({db:g.db,generate:()=>{throw new Error('keys exist');},now:()=>'2026-12-02T09:05:00.000Z',send:async()=>'gone'});
  assert.equal([...g.data.keys()].some(k=>k.startsWith('ks_push_subs/')),false);
  // Turning alerts off removes only your own phone.
  await f.run('manager',{action:'ks-push-unsubscribe',endpoint:sub('cook').endpoint});
  assert.equal([...f.data.keys()].filter(k=>k.startsWith('ks_push_subs/')).length,2);
  await f.run('cook',{action:'ks-push-unsubscribe',endpoint:sub('cook').endpoint});
  assert.equal([...f.data.keys()].filter(k=>k.startsWith('ks_push_subs/')).length,1);
});

test('stage 5: the alert job only accepts a GitHub token for this repository, audience and main branch', async () => {
  const {privateKey,publicKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  const jwks = {keys:[{...publicKey.export({format:'jwk'}),kid:'k1',alg:'RS256'}]};
  const enc = (o:any) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Date.parse('2026-12-02T10:00:00Z'), exp = now/1000+300;
  const token = (claims:any, kid='k1') => { const head = enc({alg:'RS256',kid}), body = enc(claims);
    return `${head}.${body}.${rsaSign('RSA-SHA256',Buffer.from(`${head}.${body}`),privateKey).toString('base64url')}`; };
  const good = {iss:'https://token.actions.githubusercontent.com',aud:'htos-kitchen-alerts',repository:'hthaccp-beep/htosuk',ref:'refs/heads/main',exp};
  assert.equal(await verifyGithubToken(token(good),{now,jwks}),true);
  assert.equal(await verifyGithubToken(token({...good,repository:'someone/else'}),{now,jwks}),false);
  assert.equal(await verifyGithubToken(token({...good,aud:'other'}),{now,jwks}),false);
  assert.equal(await verifyGithubToken(token({...good,ref:'refs/heads/feature'}),{now,jwks}),false);
  assert.equal(await verifyGithubToken(token({...good,exp:now/1000-10}),{now,jwks}),false);
  assert.equal(await verifyGithubToken(token(good,'k2'),{now,jwks}),false);
  const t = token(good); assert.equal(await verifyGithubToken(t.slice(0,-4)+'AAAA',{now,jwks}),false);
  assert.equal(await verifyGithubToken('not.a.token',{now,jwks}),false);
});

// HACCP flow study (owner, 9 Dec 2026): each check listed once, and a record counts wherever it was made.
test('one flow: cooking recorded anywhere with the same food name ticks the planned item', () => {
  const at = (d:string,t:string) => `${d}T${t}:00.000Z`;
  const plan = {id:'cook',use:'COOKING',name:'Cooking',kind:'COOKING',branchIds:[],active:true,version:1,
    items:[{id:'ch',name:'Chicken katsu',weekdays:[3]},{id:'gy',name:'Pork gyoza',weekdays:[3]}],freeDays:[5],freeMin:2,schedule:emptySchedule(),checks:[]} as unknown as ProcessPlan;
  const rec = (id:string,d:string,t:string,product:string,slot='',kind='COOKING') => ({id,type:'PROCESS',date:d,observedAt:at(d,t),slot,correctsRecordId:'',exception:false,process:{kind,product,reading:80}}) as unknown as KitchenRecord;
  // Saved from "Record something not on the list" (no slot), name in a different case: ticks Chicken katsu only.
  const wed = buildTasks('2026-12-02',at('2026-12-02','12:00'),[],[],[rec('a','2026-12-02','11:00',' chicken KATSU ')],undefined,[plan]);
  assert.deepEqual(wed.map(t=>[t.title,t.status,t.recordId]).sort(),[['Chicken katsu','DONE','a'],['Pork gyoza','DUE','']]);
  // One record never ticks two items, a different food ticks nothing, and reheating does not count as cooking.
  const other = buildTasks('2026-12-02',at('2026-12-02','12:00'),[],[],[rec('b','2026-12-02','11:00','Beef curry'),rec('c','2026-12-02','11:10','Pork gyoza','','REHEATING')],undefined,[plan]);
  assert.deepEqual(other.map(t=>t.status),['DUE','DUE']);
  // Friday, staff choose: records saved anywhere count towards the minimum.
  const fri = buildTasks('2026-12-04',at('2026-12-04','12:00'),[],[],[rec('d','2026-12-04','10:00','Salmon'),rec('e','2026-12-04','11:00','Tofu','k:cook:free')],undefined,[plan]);
  assert.deepEqual(fri.map(t=>[t.status,t.progress]),[['DONE',{done:2,need:2}]]);
});

test('one flow: a fridge reading any time in the AM or PM part of the day ticks that check', () => {
  const at = (t:string) => `2026-12-02T${t}:00.000Z`;
  const fridge = {id:'f1',branchId:'b1',name:'Walk-in',kind:'FRIDGE',active:true,draftMin:0,draftMax:5,responsibleRole:'',location:'',version:1,
    checks:[{name:'AM',dueFrom:'08:00',dueBy:'10:00'},{name:'PM',dueFrom:'17:00',dueBy:'19:00'}]} as unknown as Equipment;
  const rec = (id:string,t:string,slot='') => ({id,type:'TEMPERATURE',date:'2026-12-02',observedAt:at(t),slot,correctsRecordId:'',exception:false,equipment:{id:'f1'}}) as unknown as KitchenRecord;
  // 11:15 is after the AM window but still AM: it counts (done late), and does not tick PM.
  const day = buildTasks('2026-12-02',at('12:00'),[],[fridge],[rec('r1','11:15')]);
  assert.deepEqual(day.map(t=>[t.title,t.status,t.recordId]),[['Walk-in · PM','UPCOMING',''],['Walk-in · AM','DONE_LATE','r1']]);
  // An old check name in the slot (before AM/PM) still counts by time of day.
  assert.deepEqual(buildTasks('2026-12-02',at('20:00'),[],[fridge],[rec('r2','18:00','e:f1:Afternoon')]).find(t=>t.slot==='e:f1:PM')?.status,'DONE');
  // A slotted AM reading is never used for PM.
  assert.deepEqual(buildTasks('2026-12-02',at('20:00'),[],[fridge],[rec('r3','09:00','e:f1:AM')]).map(t=>[t.slot,t.status]).sort(),[['e:f1:AM','DONE'],['e:f1:PM','OVERDUE']]);
});

test('one flow: pH meters are equipment with no daily reading; H&T forms keep their workbook schedule', async () => {
  const meter = {id:'m1',branchId:'b1',name:'pH meter 1',kind:'PH_METER',active:true,draftMin:null,draftMax:null,responsibleRole:'',location:'',version:1,checks:[{name:'AM',dueFrom:'08:00',dueBy:'10:00'}]} as unknown as Equipment;
  assert.deepEqual(buildTasks('2026-12-02','2026-12-02T09:00:00.000Z',[],[meter],[]),[]);
  const {run} = fixture();
  const saved = await run('owner',{action:'ks-equipment-save',expectedVersion:0,equipment:{id:'m2',branchId:'b1',name:'pH meter 2',kind:'PH_METER',draftMin:4,checks:[{name:'AM',dueFrom:'08:00',dueBy:'10:00'}]}});
  assert.equal(saved.equipment.kind,'PH_METER');
  assert.deepEqual([saved.equipment.checks,saved.equipment.draftMin],[[],null]);
  const by = (key:string) => templateSchedule(WORKBOOK_TEMPLATES.find(t=>t.key===key)!);
  assert.deepEqual([by('opening').frequency,by('closing').frequency,by('self-audit').frequency],['DAILY','DAILY','NONE']);
  for (const t of WORKBOOK_TEMPLATES.filter(t=>t.kind==='CLEANING')) {
    const s = templateSchedule(t);
    assert.equal(s.frequency, /weekly/i.test(t.frequency)?'WEEKLY':/monthly/i.test(t.frequency)?'MONTHLY':'DAILY', t.name);
    if (s.frequency==='WEEKLY') assert.deepEqual(s.weekdays,[1]);
    if (s.frequency==='MONTHLY') assert.equal(s.monthDay,1);
  }
  // Fridge readings are their own rows, so the opening checklist no longer asks for them again.
  assert.ok(!WORKBOOK_TEMPLATES.find(t=>t.key==='opening')!.items.some(i=>/readings/i.test(i.label)));
});

test('daily tasks group by department and category, with one status per group', () => {
  const base = {window:'',dueFrom:'',dueBy:'',responsibleRole:'',recordId:'',exception:false,period:'AM' as const};
  const tasks = [
    {...base,slot:'e:f1:AM',kind:'TEMPERATURE' as const,title:'Fridge 1 · AM',departmentId:'kit',equipmentId:'f1',status:'DONE' as const},
    {...base,slot:'e:f2:AM',kind:'TEMPERATURE' as const,title:'Fridge 2 · AM',departmentId:'kit',equipmentId:'f2',status:'OVERDUE' as const},
    {...base,slot:'e:b1:AM',kind:'TEMPERATURE' as const,title:'Bar fridge · AM',departmentId:'bar',equipmentId:'b1',status:'DUE' as const},
    {...base,slot:'c:o1',kind:'CHECKLIST' as const,title:'Opening',departmentId:'kit',checklistId:'o1',status:'DUE' as const},
    {...base,slot:'c:o2',kind:'CHECKLIST' as const,title:'Opening 2',departmentId:'kit',checklistId:'o2',status:'DUE' as const},
    {...base,slot:'k:p1:a',kind:'PROCESS' as const,title:'Rice',departmentId:'kit',planId:'p1',processKind:'COOKING' as const,product:'Rice',status:'DUE' as const},
    {...base,slot:'p:p2:AM',kind:'PROCESS' as const,title:'Sushi rice pH',departmentId:'kit',planId:'p2',processKind:'RICE_PH' as const,status:'DUE' as const},
  ];
  const groups = groupTasks(tasks, ()=>'OPENING', ['bar','kit']);
  assert.deepEqual(groups.map(g=>[g.departmentId,g.kind,g.tasks.length]), [['bar','EQUIPMENT',1],['kit','EQUIPMENT',2],['kit','CHECKLISTS',2],['kit','COOKING',1],['kit','SINGLE',1]]);
  assert.equal(groups[1].label, 'Fridges, freezers and equipment');
  assert.equal(groupStatus(groups[1].tasks), 'OVERDUE');
  assert.equal(groupStatus([tasks[0]]), 'DONE');
});

test('rice pH checks and staff-choose cooking days become their own groups', () => {
  const base = {window:'',dueFrom:'',dueBy:'',responsibleRole:'',recordId:'',exception:false,period:'AM' as const,status:'DUE' as const};
  const groups = groupTasks([
    {...base,slot:'p:rice:AM',kind:'PROCESS' as const,title:'Rice pH · AM',departmentId:'sushi',planId:'rice',processKind:'RICE_PH' as const,session:'AM' as const},
    {...base,slot:'k:cook:free',kind:'PROCESS' as const,title:'Cooking: staff choose (at least 3)',departmentId:'kit',planId:'cook',processKind:'COOKING' as const,progress:{done:1,need:3}},
    {...base,slot:'p:thermo:Check',kind:'PROCESS' as const,title:'Thermometer calibration',departmentId:'kit',planId:'thermo',processKind:'PROBE_CALIBRATION' as const},
  ], ()=>undefined, ['kit','sushi']);
  assert.deepEqual(groups.map(g=>[g.kind,g.label]), [['FREE_COOKING','Cooking: staff choose (at least 3)'],['SINGLE','Thermometer calibration'],['RICE','Rice pH']]);
});

test('product storage: a legacy remembered type is still read; products split into probe, not set and no probe', async () => {
  const {deliveryProbeGroups} = await import('../shared/product-storage.ts');
  const f = fixture();
  f.data.set('ks_product_storage/p2',{storage:'FROZEN'});
  f.data.set('orders/o3',{status:'PLACED',branchId:'b1',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',items:[{productId:'p1',productNameSnapshot:'Test chicken'},{productId:'p2',productNameSnapshot:'Test peas'},{productId:'p3',productNameSnapshot:'Test rice'}],manualItems:[]});
  const got = await f.run('cook',{action:'ks-delivery-get',orderId:'o3'});
  assert.deepEqual(got.storage,{p2:'FROZEN',p3:'AMBIENT'});
  const groups = deliveryProbeGroups(got.lines,got.storage);
  assert.deepEqual(groups.probe.map((l:any)=>l.lineId),['p2']);
  assert.deepEqual(groups.notSet.map((l:any)=>l.lineId),['p1']);
  assert.deepEqual(groups.other.map((l:any)=>l.lineId),['p3']);
});

test('T1: handwritten delivery temperatures are read from the photo, never saved until staff send them', async () => {
  const f = fixture();
  const jpg = Buffer.from([255,216,255,224,0,16,74,70,73,70]).toString('base64');
  let reads = 0;
  const reply = JSON.stringify({readings:[{lineId:'p1',reading:3.46,sure:true},{lineId:'p2',reading:-18,sure:false},{lineId:'x9',reading:4,sure:true},{lineId:'m1',reading:99,sure:true}]});
  const reader:TemperatureReader = async (pages,items) => { reads++; assert.equal(pages[0].mime,'image/jpeg'); assert.ok(items.every(i=>i.name)); return {text:reply,model:'test-model'}; };
  const run = (uid:string, body:any) => kitchenAction(f.db,uid,body,()=>NOW,undefined,reader) as Promise<any>;
  const items = [{lineId:'p1',name:'Test chicken'},{lineId:'p2',name:'Test prawns'},{lineId:'m1',name:'Test rice'}];
  const before = f.data.size;
  const r = await run('cook',{action:'ks-delivery-read-temperatures',pages:[{mime:'image/jpeg',base64:jpg}],items});
  assert.deepEqual(r.readings,[{lineId:'p1',reading:3.5,sure:true},{lineId:'p2',reading:-18,sure:false},{lineId:'m1',reading:null,sure:false}],'only listed items, believable readings, one decimal');
  assert.equal(f.data.size,before+1,'only the day count is written');
  // Same rule as recording delivery temperatures: a login that cannot record them cannot read them either.
  await assert.rejects(run('orders',{action:'ks-delivery-read-temperatures',pages:[{mime:'image/jpeg',base64:jpg}],items}),/does not record/);
  await assert.rejects(run('viewer',{action:'ks-delivery-read-temperatures',pages:[{mime:'image/jpeg',base64:jpg}],items}),{status:403});
  await assert.rejects(run('cook',{action:'ks-delivery-read-temperatures',pages:[{mime:'application/pdf',base64:jpg}],items}),/JPG or PNG/);
  await assert.rejects(run('cook',{action:'ks-delivery-read-temperatures',pages:[{mime:'image/jpeg',base64:'A'.repeat(1_000_000)}],items}),/700 KB/);
  await assert.rejects(run('cook',{action:'ks-delivery-read-temperatures',pages:[{mime:'image/jpeg',base64:jpg}],items:[]}),/no items/);
  f.data.set('ks_ai_usage/delivery-2026-12-02',{count:400});
  await assert.rejects(run('cook',{action:'ks-delivery-read-temperatures',pages:[{mime:'image/jpeg',base64:jpg}],items}),/limit/);
  assert.equal(reads,1,'refused requests never reach the AI');
  // Saved through the normal delivery record, marked as read from the photo.
  await f.run('owner',{action:'ks-limits-save',expectedVersion:0,chilledMax:5,frozenMax:-15});
  const saved = await f.run('cook',{action:'ks-delivery-record',requestId:'ph1',orderId:'o1',observedAt:NOW,lines:[{lineId:'p1',storage:'CHILLED',reading:3.5,fromPhoto:true},{lineId:'p2',storage:'FROZEN',reading:-18,fromPhoto:'yes'}]});
  assert.equal(saved.record.delivery.lines[0].fromPhoto,true);
  assert.ok(!('fromPhoto' in saved.record.delivery.lines[1]),'only a real true counts');
});

test('T1: the temperature prompt asks only for handwriting, and bad replies read as "not read"', () => {
  const req:any = temperatureRequest([{mime:'image/jpeg',base64:'AAAA'}],[{lineId:'p1',name:'Salmon'}],'m');
  assert.match(req.instructions,/HANDWRITTEN/);
  assert.match(req.instructions,/never temperatures/);
  assert.equal(req.text.format.strict,true);
  assert.match(req.input[0].content[0].text,/p1: Salmon/);
  assert.throws(()=>parseTemperatureReadings('not json',[{lineId:'p1',name:'Salmon'}]),/Type the temperatures/);
  assert.deepEqual(parseTemperatureReadings('{"readings":[{"lineId":"p1","reading":"3","sure":true}]}',[{lineId:'p1',name:'Salmon'}]),[{lineId:'p1',reading:null,sure:false}]);
});
