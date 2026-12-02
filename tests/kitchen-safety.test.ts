import test from 'node:test';
import assert from 'node:assert/strict';
import {kitchenAction} from '../server/kitchen-safety-service.ts';
import {menuAccessChangeError} from '../server/menu-access-guard.ts';
import {buildTasks, londonDate, scheduleApplies, taskStatus, emptySchedule, type Checklist, type Equipment, type KitchenRecord} from '../shared/kitchen-safety.ts';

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
    'orders/o1':{status:'PLACED',branchId:'b1',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',items:[{productId:'p1',productNameSnapshot:'Test chicken'},{productId:'p2',productNameSnapshot:'Test peas'}],manualItems:[{id:'m1',description:'Test manual item'}]},
    'orders/o2':{status:'PLACED',branchId:'b2',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',items:[{productId:'p1',productNameSnapshot:'Test chicken'}],manualItems:[]},
  }));
  const snapshot = (path:string) => ({id:path.split('/').at(-1),exists:data.has(path),data:()=>structuredClone(data.get(path))});
  class Query {
    filters:Array<[string,unknown]>=[];count=1000;
    constructor(public path:string){}
    copy(){return Object.assign(new Query(this.path),this);}
    where(key:string,_op:string,value:unknown){const q=this.copy();q.filters=[...this.filters,[key,value]];return q;}
    orderBy(){return this.copy();}
    limit(count:number){const q=this.copy();q.count=count;return q;}
  }
  const db:any = {doc:(path:string)=>({path}),collection:(path:string)=>new Query(path),runTransaction:async(fn:any)=>{
    const writes:Array<{path:string;value:any;create:boolean}>=[];
    const result = await fn({get:async(ref:any)=>{
      assert.equal(writes.length,0,'Transactions must finish all reads before writes.');
      if (!(ref instanceof Query)) return snapshot(ref.path);
      const paths = [...data.keys()].filter(p=>p.startsWith(ref.path+'/')&&p.split('/').length===2&&ref.filters.every(([k,v])=>data.get(p)[k]===v)).sort().slice(0,ref.count);
      return {docs:paths.map(snapshot),size:paths.length};
    },create:(ref:any,value:any)=>writes.push({path:ref.path,value,create:true}),set:(ref:any,value:any)=>writes.push({path:ref.path,value,create:false})});
    for (const w of writes) if (w.create && data.has(w.path)) throw new Error('Duplicate document');
    for (const w of writes) data.set(w.path,structuredClone(w.value));
    return result;
  }};
  let n = 0;
  const run = (uid:string, body:any) => kitchenAction(db,uid,body,()=>NOW) as Promise<any>;
  const fridge = (extra:any={}) => run('manager',{action:'ks-equipment-save',expectedVersion:0,equipment:{id:'eq1',branchId:'b1',name:'Test fridge',kind:'FRIDGE',location:'Kitchen',draftMin:0,draftMax:5,checks:[{name:'Morning',dueFrom:'08:00',dueBy:'11:00'}],...extra}});
  const temp = (uid:string, reading:number, extra:any={}) => run(uid,{action:'ks-record',requestId:`t${++n}`,record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'eq1',observedAt:NOW,reading,...extra}});
  const checklist = (extra:any={}, version=0) => run('manager',{action:'ks-checklist-save',expectedVersion:version,checklist:{id:'cl1',name:'Opening checks',kind:'OPENING',branchIds:['b1'],
    items:[{id:'i1',section:'Kitchen',label:'Hand wash basin stocked',answer:'YES_NO'},{id:'i2',section:'Kitchen',label:'Drainage system running freely',answer:'YES_NO',supplement:true}],
    schedule:{frequency:'DAILY',dueFrom:'07:00',dueBy:'09:00',responsibleRole:'MANAGER'},...extra}});
  return {data,run,fridge,temp,checklist,next:()=>`q${++n}`};
}

test('access: Kitchen Safety needs its own permissions and branch scope', async () => {
  const f = fixture();
  await assert.rejects(f.run('orders',{action:'ks-setup',branchId:'b1'}),{status:403});
  await f.fridge();
  await assert.rejects(f.temp('viewer',3),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-setup',branchId:'b2'}),{status:403});
  await assert.rejects(f.run('cook',{action:'ks-equipment-save',expectedVersion:0,equipment:{id:'eq9',branchId:'b1',name:'X',kind:'FRIDGE',checks:[]}}),{status:403});
  await assert.rejects(f.run('owner',{action:'ks-unknown'}),/Unknown Kitchen Safety action/);
  const setup = await f.run('cook',{action:'ks-setup',branchId:'b1'});
  assert.deepEqual(setup.permissions,['view_kitchen_safety','record_kitchen_checks']);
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
  const closed = await f.run('manager',{action:'ks-action-close',id,expectedVersion:noted.action.version,text:'Seal replaced'});
  assert.equal(closed.action.status,'CLOSED');
  assert.deepEqual(closed.action.events.map((e:any)=>e.kind),['OPENED','NOTE','CLOSED']);
  const audits = [...f.data.keys()].filter(k=>k.startsWith('_audit_logs/')).map(k=>f.data.get(k).action);
  assert.ok(audits.includes('KS_RECORD_REVIEWED') && audits.includes('KS_ACTION_CLOSED') && audits.includes('KS_EQUIPMENT_ADDED'));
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

test('today board lists the branch tasks from the server', async () => {
  const f = fixture();
  await f.fridge();
  await f.checklist();
  await f.temp('cook',3,{slot:'e:eq1:Morning'});
  const today = await f.run('cook',{action:'ks-today',branchId:'b1',date:'2026-12-02'});
  assert.deepEqual(today.tasks.map((t:any)=>[t.title,t.status]),[['Opening checks','OVERDUE'],['Test fridge · Morning','DONE']]);
});

test('only the owner or GM can grant Kitchen Safety review or setup', () => {
  const manager = {id:'m',role:'MANAGER'};
  const staff = {id:'s',role:'STAFF',permissionMode:'CUSTOM',customPermissions:['view_kitchen_safety']};
  assert.match(menuAccessChangeError(manager,staff,{customPermissions:['view_kitchen_safety','manage_kitchen_safety']})||'',/Kitchen Safety/);
  assert.equal(menuAccessChangeError(manager,staff,{customPermissions:['view_kitchen_safety','record_kitchen_checks']}),null);
  assert.equal(menuAccessChangeError({id:'o',role:'CREATOR'},staff,{customPermissions:['manage_kitchen_safety']}),null);
});
