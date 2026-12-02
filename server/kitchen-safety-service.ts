import type {Firestore, Transaction} from 'firebase-admin/firestore';
import {checkUserActionPermission, type AuthenticatedUser} from './order-authorization.ts';
import {assignedBranches, hasBranchScope, hasSupplierScope} from '../shared/order-scope.ts';
import {createAuditLogEntry} from './audit-log-service.ts';
import {
  PROCEDURE_STATUS, answerException, buildTasks, londonDate, outsideDraft, validTime, equipmentKinds, checklistKinds, answerTypes, frequencies, storageLabels,
  type Answer, type Checklist, type ChecklistItem, type CorrectiveAction, type DeliveryLimits, type DeliveryLine, type DueWindow, type Equipment,
  type KitchenRecord, type Review, type Schedule, type Storage,
} from '../shared/kitchen-safety.ts';

// Kitchen Safety records live in server-only collections (Firestore rules deny all client access).
// Every write goes through this service so records stay immutable and branch-scoped.
export class KitchenError extends Error { status:number; constructor(message:string, status=400){super(message);this.status=status;} }
const C = {equipment:'ks_equipment',checklists:'ks_checklists',versions:'ks_checklist_versions',records:'ks_records',actions:'ks_actions',reviews:'ks_reviews',storage:'ks_product_storage',settings:'ks_settings'};
type Ctx = {db:Firestore;tx:Transaction;uid:string;user:AuthenticatedUser;roles:Record<string,string[]>;name:string;now:string;audits:any[]};

const idPattern = /^[A-Za-z0-9_-]{1,80}$/;
export function ksId(value:unknown, label='Record'):string {
  if (typeof value!=='string' || !idPattern.test(value)) throw new KitchenError(`${label} reference is invalid.`);
  return value;
}
function text(value:unknown, label:string, max:number, required=false):string {
  if (value!=null && typeof value!=='string') throw new KitchenError(`${label} must be text.`);
  const v = (value as string||'').trim();
  if (required && !v) throw new KitchenError(`${label} is required.`);
  if (v.length>max) throw new KitchenError(`${label} must be ${max} characters or fewer.`);
  return v;
}
function optionalNumber(value:unknown, label:string):number|null {
  if (value==null || value==='') return null;
  const n = typeof value==='number'?value:Number(value);
  if (!Number.isFinite(n) || n<-80 || n>300) throw new KitchenError(`${label} must be a number between -80 and 300.`);
  return Math.round(n*10)/10;
}
function reading(value:unknown, label='Temperature'):number {
  const n = optionalNumber(value,label);
  if (n==null) throw new KitchenError(`${label} is required.`);
  return n;
}
function oneOf<T extends string>(value:unknown, options:Record<T,string>, label:string):T {
  if (typeof value!=='string' || !(value in options)) throw new KitchenError(`Choose a valid ${label}.`);
  return value as T;
}
function time(value:unknown, label:string):string {
  if (value==null || value==='') return '';
  if (!validTime(value)) throw new KitchenError(`${label} must be a time like 08:30.`);
  return value;
}
function observedAt(value:unknown, now:string):string {
  if (typeof value!=='string' || !Number.isFinite(Date.parse(value))) throw new KitchenError('Enter the time the check was actually made.');
  const t = Date.parse(value), n = Date.parse(now);
  if (t>n+5*60_000) throw new KitchenError('The check time cannot be in the future.');
  if (t<n-48*3600_000) throw new KitchenError('Checks older than 48 hours cannot be entered. Record a note in a corrective action instead.');
  return new Date(t).toISOString();
}

function allowed(ctx:Ctx, permission:string) { return checkUserActionPermission(ctx.user, permission, ctx.roles); }
function needs(ctx:Ctx, permission:string, message='Your account does not have access to this Kitchen Safety action.') {
  if (!allowed(ctx,'view_kitchen_safety') || !allowed(ctx,permission)) throw new KitchenError(message,403);
}
async function branchFor(ctx:Ctx, value:unknown) {
  const branchId = ksId(value,'Branch');
  if (!hasBranchScope(ctx.user,branchId)) throw new KitchenError('This branch is outside your account’s access.',403);
  const branch = (await ctx.tx.get(ctx.db.doc(`branches/${branchId}`))).data();
  if (!branch || branch.active===false) throw new KitchenError('Choose an active branch.',404);
  return {branchId, branchName:String(branch.name||branchId)};
}
function audit(ctx:Ctx, action:string, entityId:string, branchId:string, details:Record<string,unknown>) {
  ctx.audits.push(createAuditLogEntry({userId:ctx.uid,userEmail:String((ctx.user as any).username||''),userName:ctx.name,action,entityType:'KITCHEN_SAFETY',entityId,branchId,details}));
}
const clean = <T,>(value:T):T => JSON.parse(JSON.stringify(value));
const appliesTo = (c:Checklist, branchId:string) => !c.branchIds.length || c.branchIds.includes(branchId);
const checklistInScope = (user:AuthenticatedUser, c:Checklist) => { const mine = assignedBranches(user); return mine===null || c.branchIds.length>0 && c.branchIds.every(id=>mine.includes(id)); };

// ---------- validation of setup ----------
function validWindows(value:unknown):DueWindow[] {
  if (!Array.isArray(value) || value.length>8) throw new KitchenError('Add up to eight daily check times.');
  const names = new Set<string>();
  return value.map((w:any) => {
    const name = text(w?.name,'Check name',40,true);
    if (names.has(name.toLowerCase())) throw new KitchenError('Each daily check needs a different name.');
    names.add(name.toLowerCase());
    const dueFrom = time(w?.dueFrom,'Due from'), dueBy = time(w?.dueBy,'Due by');
    if (!dueBy) throw new KitchenError(`Set a due-by time for “${name}”.`);
    if (dueFrom && dueFrom>=dueBy) throw new KitchenError(`“${name}” must start before its due-by time.`);
    return {name, dueFrom, dueBy};
  });
}
function validSchedule(value:any):Schedule {
  const frequency = oneOf(value?.frequency??'NONE', frequencies, 'frequency');
  const weekdays = frequency==='WEEKLY' ? [...new Set((Array.isArray(value?.weekdays)?value.weekdays:[]).filter((d:unknown)=>Number.isInteger(d)&&(d as number)>=0&&(d as number)<=6))].sort() as number[] : [];
  if (frequency==='WEEKLY' && !weekdays.length) throw new KitchenError('Choose at least one weekday.');
  const monthDay = frequency==='MONTHLY' ? Number(value?.monthDay) : null;
  if (frequency==='MONTHLY' && !(Number.isInteger(monthDay) && monthDay!>=1 && monthDay!<=31)) throw new KitchenError('Choose a day of the month from 1 to 31.');
  const dueFrom = frequency==='NONE'?'':time(value?.dueFrom,'Due from'), dueBy = frequency==='NONE'?'':time(value?.dueBy,'Due by');
  if (frequency!=='NONE' && !dueBy) throw new KitchenError('Set a due-by time so missed and overdue checks can be shown.');
  if (dueFrom && dueBy && dueFrom>=dueBy) throw new KitchenError('The due window must start before its due-by time.');
  return {frequency, weekdays, monthDay, dueFrom, dueBy, responsibleRole:frequency==='NONE'?'':text(value?.responsibleRole,'Responsible role',40)};
}
function validItems(value:unknown):ChecklistItem[] {
  if (!Array.isArray(value) || !value.length || value.length>80) throw new KitchenError('A checklist needs between 1 and 80 checks.');
  const ids = new Set<string>();
  return value.map((item:any) => {
    const id = ksId(item?.id,'Check');
    if (ids.has(id)) throw new KitchenError('Each check needs its own reference.');
    ids.add(id);
    const answer = oneOf(item?.answer, answerTypes, 'answer type');
    const numeric = answer==='NUMBER' || answer==='TEMPERATURE';
    const draftMin = numeric?optionalNumber(item?.draftMin,'Draft minimum'):null, draftMax = numeric?optionalNumber(item?.draftMax,'Draft maximum'):null;
    if (draftMin!=null && draftMax!=null && draftMin>draftMax) throw new KitchenError('A draft minimum cannot be above its maximum.');
    return {id, section:text(item?.section,'Section',60), label:text(item?.label,'Check wording',200,true), answer, required:item?.required!==false,
      expected:answer==='YES_NO'&&item?.expected==='NO'?'NO':'YES', draftMin, draftMax, supplement:item?.supplement===true} as ChecklistItem;
  });
}

// ---------- reads ----------
async function listChecklists(ctx:Ctx):Promise<Checklist[]> {
  const page = await ctx.tx.get(ctx.db.collection(C.checklists).orderBy('__name__').limit(200));
  return page.docs.map(d=>({...d.data(),id:d.id}) as Checklist);
}
async function listEquipment(ctx:Ctx, branchId:string):Promise<Equipment[]> {
  const page = await ctx.tx.get(ctx.db.collection(C.equipment).where('branchId','==',branchId).limit(200));
  return page.docs.map(d=>({...d.data(),id:d.id}) as Equipment).sort((a,b)=>a.name.localeCompare(b.name));
}
async function recordsFor(ctx:Ctx, branchId:string, date:string):Promise<KitchenRecord[]> {
  const page = await ctx.tx.get(ctx.db.collection(C.records).where('branchId','==',branchId).where('date','==',date).limit(500));
  return page.docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord).sort((a,b)=>b.observedAt.localeCompare(a.observedAt));
}
async function deliveryLimits(ctx:Ctx):Promise<DeliveryLimits> {
  const data = (await ctx.tx.get(ctx.db.doc(`${C.settings}/delivery_limits`))).data();
  return {chilledMax:data?.chilledMax??null, frozenMax:data?.frozenMax??null, version:data?.version||0, updatedAt:data?.updatedAt||'', updatedByName:data?.updatedByName||''};
}
function date(value:unknown):string {
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value+'T00:00:00Z'))) throw new KitchenError('Choose a valid date.');
  return value;
}

// ---------- record creation ----------
async function existingFor(ctx:Ctx, id:string) {
  const snap = await ctx.tx.get(ctx.db.doc(`${C.records}/${id}`));
  if (!snap.exists) return null;
  const record = snap.data() as KitchenRecord;
  if (record.recordedBy!==ctx.uid) throw new KitchenError('This save reference is already used. Reload and try again.',409);
  return {...record,id};
}
async function correctionTarget(ctx:Ctx, body:any, branchId:string, type:string) {
  if (!body.correctsRecordId) return {correctsRecordId:'',correctionReason:''};
  const correctsRecordId = ksId(body.correctsRecordId,'Corrected record');
  const original = (await ctx.tx.get(ctx.db.doc(`${C.records}/${correctsRecordId}`))).data() as KitchenRecord|undefined;
  if (!original || original.branchId!==branchId || original.type!==type) throw new KitchenError('The record being corrected was not found for this branch.',404);
  if (original.correctsRecordId) throw new KitchenError('Correct the original record, not an earlier correction.');
  return {correctsRecordId, correctionReason:text(body.correctionReason,'Reason for correction',500,true)};
}
function finishRecord(ctx:Ctx, record:KitchenRecord, branchName:string, actionTitle:string) {
  if (record.exception) {
    if (record.immediateAction.length<3) throw new KitchenError('Something needs attention. Describe what you did straight away before saving.');
    const action:CorrectiveAction = {id:`a_${record.id}`,branchId:record.branchId,branchName,recordId:record.id,title:actionTitle,status:'OPEN',
      openedAt:ctx.now,openedBy:ctx.uid,openedByName:ctx.name,closedAt:'',version:1,
      events:[{at:ctx.now,by:ctx.uid,byName:ctx.name,kind:'OPENED',text:record.immediateAction}]};
    record.actionId = action.id;
    ctx.tx.create(ctx.db.doc(`${C.actions}/${action.id}`), clean(action));
  }
  ctx.tx.create(ctx.db.doc(`${C.records}/${record.id}`), clean(record));
  return record;
}
function baseRecord(ctx:Ctx, id:string, type:KitchenRecord['type'], branchId:string, branchName:string, at:string, body:any, correction:{correctsRecordId:string;correctionReason:string}):KitchenRecord {
  return {id,type,branchId,branchName,date:londonDate(at),observedAt:at,savedAt:ctx.now,recordedBy:ctx.uid,recordedByName:ctx.name,
    notes:text(body.notes,'Notes',1000),exception:false,exceptionReasons:[],immediateAction:text(body.immediateAction,'What you did',1000),actionId:'',
    slot:body.slot?text(body.slot,'Scheduled check',160):'',procedureStatus:PROCEDURE_STATUS,...correction};
}

async function saveRecord(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  const input = body.record || {};
  const id = `r_${ksId(body.requestId,'Save')}`;
  const existing = await existingFor(ctx,id);
  if (existing) return {record:existing,duplicate:true};
  const {branchId,branchName} = await branchFor(ctx,input.branchId);
  const at = observedAt(input.observedAt,ctx.now);
  if (input.type==='TEMPERATURE') {
    const equipmentId = ksId(input.equipmentId,'Equipment');
    const eq = (await ctx.tx.get(ctx.db.doc(`${C.equipment}/${equipmentId}`))).data() as Equipment|undefined;
    if (!eq || eq.branchId!==branchId || !eq.active || eq.kind==='PROBE') throw new KitchenError('Choose active equipment at this branch.',404);
    const correction = await correctionTarget(ctx,input,branchId,'TEMPERATURE');
    const value = reading(input.reading);
    const record = baseRecord(ctx,id,'TEMPERATURE',branchId,branchName,at,input,correction);
    Object.assign(record,{equipment:{id:equipmentId,name:eq.name,kind:eq.kind,draftMin:eq.draftMin,draftMax:eq.draftMax},reading:value});
    if (outsideDraft(value,eq.draftMin,eq.draftMax)) record.exceptionReasons.push(`${value}°C is outside the draft limit (awaiting HACCP approval).`);
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    return {record:finishRecord(ctx,record,branchName,`${eq.name}: ${value}°C needs follow-up`)};
  }
  if (input.type==='CHECKLIST') {
    const checklistId = ksId(input.checklistId,'Checklist');
    const snap = (await ctx.tx.get(ctx.db.doc(`${C.checklists}/${checklistId}`))).data() as Checklist|undefined;
    if (!snap || !snap.active || !appliesTo(snap,branchId)) throw new KitchenError('This checklist is not in use at this branch.',404);
    if (input.checklistVersion!==snap.version) throw new KitchenError('This checklist was updated while you were filling it in. Reopen it; nothing has been saved.',409);
    const correction = await correctionTarget(ctx,input,branchId,'CHECKLIST');
    const given = new Map<string,string>((Array.isArray(input.answers)?input.answers:[]).map((a:any)=>[String(a?.itemId),typeof a?.value==='string'?a.value.trim():'']));
    const answers:Answer[] = snap.items.map(item => {
      const value = given.get(item.id)||'';
      if (!value && item.required) throw new KitchenError(`Answer “${item.label}”.`);
      if (value && item.answer==='YES_NO' && !['YES','NO'].includes(value)) throw new KitchenError(`Answer “${item.label}” with Yes or No.`);
      if (value && (item.answer==='NUMBER'||item.answer==='TEMPERATURE') && optionalNumber(value,item.label)==null) throw new KitchenError(`Enter a number for “${item.label}”.`);
      if (value.length>500) throw new KitchenError(`“${item.label}” answer is too long.`);
      return {itemId:item.id,section:item.section,label:item.label,answer:item.answer,value,exception:answerException(item,value)};
    });
    const record = baseRecord(ctx,id,'CHECKLIST',branchId,branchName,at,input,correction);
    Object.assign(record,{checklist:{id:checklistId,version:snap.version,name:snap.name,kind:snap.kind},answers});
    record.exceptionReasons = answers.filter(a=>a.exception).map(a=>`${a.label}: ${a.answer==='YES_NO'?(a.value==='YES'?'Yes':'No'):a.value}`);
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    return {record:finishRecord(ctx,record,branchName,`${snap.name}: ${record.exceptionReasons.length===1?'1 item needs':`${record.exceptionReasons.length} items need`} follow-up`)};
  }
  throw new KitchenError('Choose a temperature or checklist record.');
}

// ---------- deliveries (captured once at Orders > Receiving) ----------
async function orderFor(ctx:Ctx, value:unknown) {
  const orderId = ksId(value,'Order');
  const order = (await ctx.tx.get(ctx.db.doc(`orders/${orderId}`))).data();
  if (!order || order.status==='DRAFT') throw new KitchenError('This order was not found.',404);
  if (!hasBranchScope(ctx.user,order.branchId) || !hasSupplierScope(ctx.user,order.supplierId)) throw new KitchenError('This order is outside your account’s access.',403);
  const lines = [...(order.items||[]).map((i:any)=>({lineId:String(i.productId),name:String(i.productNameSnapshot||''),productId:String(i.productId)})),
    ...(order.manualItems||[]).map((i:any)=>({lineId:String(i.id),name:String(i.description||''),productId:''}))].slice(0,150);
  return {orderId, order, lines};
}
async function deliveryGet(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  const {orderId,order,lines} = await orderFor(ctx,body.orderId);
  const records = (await ctx.tx.get(ctx.db.collection(C.records).where('orderId','==',orderId).limit(50))).docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord).sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
  const probes = (await listEquipment(ctx,order.branchId)).filter(e=>e.kind==='PROBE' && e.active).map(e=>({id:e.id,name:e.name}));
  const storage:Record<string,Storage> = {};
  for (const line of lines.filter(l=>l.productId)) {
    const tag = (await ctx.tx.get(ctx.db.doc(`${C.storage}/${line.productId}`))).data();
    if (tag?.storage) storage[line.lineId] = tag.storage;
  }
  return {orderId,branchId:order.branchId,supplierName:order.supplierNameSnapshot||'',lines:lines.map(({lineId,name})=>({lineId,name})),records,probes,storage,limits:await deliveryLimits(ctx)};
}
async function deliveryRecord(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  const id = `r_${ksId(body.requestId,'Save')}`;
  const existing = await existingFor(ctx,id);
  if (existing) return {record:existing,duplicate:true};
  const {orderId,order,lines} = await orderFor(ctx,body.orderId);
  const {branchId,branchName} = await branchFor(ctx,order.branchId);
  const at = observedAt(body.observedAt,ctx.now);
  const probeId = body.probeId?ksId(body.probeId,'Probe'):'';
  const probe = probeId?(await ctx.tx.get(ctx.db.doc(`${C.equipment}/${probeId}`))).data() as Equipment|undefined:undefined;
  if (probeId && (!probe || probe.branchId!==branchId || probe.kind!=='PROBE')) throw new KitchenError('Choose a probe registered at this branch.');
  const limits = await deliveryLimits(ctx);
  const correction = await correctionTarget(ctx,body,branchId,'DELIVERY_TEMPERATURE');
  const input = Array.isArray(body.lines)?body.lines:[];
  if (!input.length || input.length>150) throw new KitchenError('Enter at least one chilled or frozen reading.');
  const seen = new Set<string>();
  const readings:DeliveryLine[] = input.map((l:any) => {
    const line = lines.find(x=>x.lineId===l?.lineId);
    if (!line) throw new KitchenError('A reading does not match an item on this order.');
    if (seen.has(line.lineId)) throw new KitchenError(`“${line.name}” has more than one reading.`);
    seen.add(line.lineId);
    const storage = oneOf<Storage>(l.storage,storageLabels,'storage type');
    const value = reading(l.reading,`${line.name} temperature`);
    return {lineId:line.lineId,name:line.name,storage,reading:value,exception:outsideDraft(value,null,storage==='CHILLED'?limits.chilledMax:limits.frozenMax)};
  });
  const tags:Array<{productId:string;storage:Storage}> = [];
  for (const r of readings) {
    const productId = lines.find(l=>l.lineId===r.lineId)!.productId;
    if (productId && !(await ctx.tx.get(ctx.db.doc(`${C.storage}/${productId}`))).exists) tags.push({productId,storage:r.storage});
  }
  const record = baseRecord(ctx,id,'DELIVERY_TEMPERATURE',branchId,branchName,at,body,correction);
  Object.assign(record,{orderId,delivery:{orderId,supplierName:String(order.supplierNameSnapshot||''),probeId,probeName:probe?.name||'',lines:readings,draftChilledMax:limits.chilledMax,draftFrozenMax:limits.frozenMax}});
  record.exceptionReasons = readings.filter(r=>r.exception).map(r=>`${r.name}: ${r.reading}°C is outside the draft ${storageLabels[r.storage].toLowerCase()} limit (awaiting HACCP approval).`);
  if (body.concern===true) record.exceptionReasons.push('Staff raised a concern.');
  record.exception = record.exceptionReasons.length>0;
  for (const tag of tags) ctx.tx.create(ctx.db.doc(`${C.storage}/${tag.productId}`),{storage:tag.storage,setAt:ctx.now,setBy:ctx.uid,setByName:ctx.name,source:id});
  return {record:finishRecord(ctx,record,branchName,`Delivery from ${record.delivery!.supplierName||'supplier'}: temperature needs follow-up`)};
}

// ---------- setup ----------
async function saveEquipment(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const input = body.equipment||{};
  const id = ksId(input.id,'Equipment');
  const ref = ctx.db.doc(`${C.equipment}/${id}`);
  const current = (await ctx.tx.get(ref)).data() as Equipment|undefined;
  if ((current?.version||0)!==body.expectedVersion) throw new KitchenError('This equipment changed elsewhere. Reopen it before saving.',409);
  const {branchId} = await branchFor(ctx,input.branchId);
  if (current && current.branchId!==branchId) throw new KitchenError('Equipment cannot move between branches. Add it at the new branch instead.');
  const kind = oneOf(input.kind,equipmentKinds,'equipment type');
  const draftMin = kind==='PROBE'?null:optionalNumber(input.draftMin,'Draft minimum'), draftMax = kind==='PROBE'?null:optionalNumber(input.draftMax,'Draft maximum');
  if (draftMin!=null && draftMax!=null && draftMin>draftMax) throw new KitchenError('A draft minimum cannot be above its maximum.');
  const next:Equipment = {id,branchId,name:text(input.name,'Name',80,true),kind,location:text(input.location,'Location',80),active:input.active!==false,
    draftMin,draftMax,checks:kind==='PROBE'?[]:validWindows(input.checks||[]),responsibleRole:text(input.responsibleRole,'Responsible role',40),
    version:(current?.version||0)+1,updatedAt:ctx.now,updatedBy:ctx.uid,updatedByName:ctx.name};
  audit(ctx,current?'KS_EQUIPMENT_UPDATED':'KS_EQUIPMENT_ADDED',id,branchId,{name:next.name,version:next.version,draftMin,draftMax});
  ctx.tx.set(ref,clean(next));
  return {equipment:next};
}
async function saveChecklist(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const input = body.checklist||{};
  const id = ksId(input.id,'Checklist');
  const ref = ctx.db.doc(`${C.checklists}/${id}`);
  const current = (await ctx.tx.get(ref)).data() as Checklist|undefined;
  if ((current?.version||0)!==body.expectedVersion) throw new KitchenError('This checklist changed elsewhere. Reopen it before saving.',409);
  if (current && !checklistInScope(ctx.user,current)) throw new KitchenError('This checklist is used at branches outside your access. Ask the owner to change it.',403);
  const branchIds = [...new Set((Array.isArray(input.branchIds)?input.branchIds:[]).map((b:unknown)=>ksId(b,'Branch')))] as string[];
  for (const b of branchIds) await branchFor(ctx,b);
  const next:Checklist = {id,name:text(input.name,'Checklist name',80,true),kind:oneOf(input.kind,checklistKinds,'checklist type'),branchIds,
    items:validItems(input.items),schedule:validSchedule(input.schedule),active:input.active!==false,version:(current?.version||0)+1,
    procedureStatus:PROCEDURE_STATUS,changeNote:text(input.changeNote,'What changed',300,!!current),updatedAt:ctx.now,updatedBy:ctx.uid,updatedByName:ctx.name};
  if (!checklistInScope(ctx.user,next)) throw new KitchenError('Choose the branches this checklist is for. Only the owner can create checklists for every branch.',403);
  audit(ctx,current?'KS_CHECKLIST_UPDATED':'KS_CHECKLIST_ADDED',id,branchIds[0]||'',{name:next.name,version:next.version,changeNote:next.changeNote});
  ctx.tx.set(ref,clean(next));
  ctx.tx.create(ctx.db.doc(`${C.versions}/${id}_v${next.version}`),clean({...next,checklistId:id}));
  return {checklist:next};
}
async function saveLimits(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  if (assignedBranches(ctx.user)!==null) throw new KitchenError('Only the owner or an all-branches manager can change workspace draft limits.',403);
  const current = await deliveryLimits(ctx);
  if (current.version!==body.expectedVersion) throw new KitchenError('These limits changed elsewhere. Reopen them before saving.',409);
  const next:DeliveryLimits = {chilledMax:optionalNumber(body.chilledMax,'Chilled draft maximum'),frozenMax:optionalNumber(body.frozenMax,'Frozen draft maximum'),version:current.version+1,updatedAt:ctx.now,updatedByName:ctx.name};
  audit(ctx,'KS_DELIVERY_LIMITS_UPDATED','delivery_limits','',{chilledMax:next.chilledMax,frozenMax:next.frozenMax,version:next.version});
  ctx.tx.set(ctx.db.doc(`${C.settings}/delivery_limits`),clean({...next,updatedBy:ctx.uid}));
  return {limits:next};
}

// ---------- review and corrective actions ----------
async function review(ctx:Ctx, body:any) {
  needs(ctx,'review_kitchen_records','Manager review access is required.');
  const recordId = ksId(body.recordId);
  const record = (await ctx.tx.get(ctx.db.doc(`${C.records}/${recordId}`))).data() as KitchenRecord|undefined;
  if (!record || !hasBranchScope(ctx.user,record.branchId)) throw new KitchenError('Record not found.',404);
  const ref = ctx.db.doc(`${C.reviews}/${recordId}`);
  if ((await ctx.tx.get(ref)).exists) throw new KitchenError('This record has already been reviewed.',409);
  const result:Review = {id:recordId,recordId,branchId:record.branchId,reviewedAt:ctx.now,reviewedBy:ctx.uid,reviewedByName:ctx.name,notes:text(body.notes,'Review notes',1000)};
  audit(ctx,'KS_RECORD_REVIEWED',recordId,record.branchId,{});
  ctx.tx.create(ref,clean(result));
  return {review:result};
}
async function actionUpdate(ctx:Ctx, body:any, close:boolean) {
  if (close) needs(ctx,'review_kitchen_records','Manager review access is required to close a corrective action.');
  else needs(ctx,'record_kitchen_checks');
  const id = ksId(body.id,'Corrective action');
  const ref = ctx.db.doc(`${C.actions}/${id}`);
  const action = (await ctx.tx.get(ref)).data() as CorrectiveAction|undefined;
  if (!action || !hasBranchScope(ctx.user,action.branchId)) throw new KitchenError('Corrective action not found.',404);
  if (action.version!==body.expectedVersion) throw new KitchenError('This corrective action changed elsewhere. Reopen it.',409);
  if (action.status!=='OPEN') throw new KitchenError('This corrective action is already closed.',409);
  const note = text(body.text,close?'Outcome':'Note',1000,true);
  const next:CorrectiveAction = {...action,id,version:action.version+1,events:[...action.events,{at:ctx.now,by:ctx.uid,byName:ctx.name,kind:close?'CLOSED':'NOTE',text:note}],
    ...(close?{status:'CLOSED',closedAt:ctx.now}:{})};
  if (close) audit(ctx,'KS_ACTION_CLOSED',id,action.branchId,{recordId:action.recordId});
  ctx.tx.set(ref,clean(next));
  return {action:next};
}

export async function kitchenAction(db:Firestore, uid:string, body:any, now=()=>new Date().toISOString()) {
  const supported = ['ks-setup','ks-today','ks-records','ks-record-get','ks-record','ks-review','ks-actions','ks-action-note','ks-action-close',
    'ks-equipment-save','ks-checklist-save','ks-checklist-versions','ks-limits-save','ks-delivery-get','ks-delivery-record'];
  if (!body || !supported.includes(body.action)) throw new KitchenError('Unknown Kitchen Safety action.');
  const action = body.action as string;
  return db.runTransaction(async tx => {
    const profile = (await tx.get(db.doc(`users/${uid}`))).data();
    const roles = (await tx.get(db.doc('settings/role_permissions'))).data()?.map || {};
    const user = {...profile,id:uid} as AuthenticatedUser;
    const ctx:Ctx = {db,tx,uid,user,roles,name:String(profile?.displayName||profile?.username||'HTOS user'),now:now(),audits:[]};
    needs(ctx,'view_kitchen_safety');
    let result:any;
    if (action==='ks-setup') {
      const {branchId} = await branchFor(ctx,body.branchId);
      const checklists = (await listChecklists(ctx)).filter(c=>appliesTo(c,branchId));
      result = {equipment:await listEquipment(ctx,branchId),checklists,limits:await deliveryLimits(ctx),
        permissions:['view_kitchen_safety','record_kitchen_checks','review_kitchen_records','manage_kitchen_safety'].filter(p=>allowed(ctx,p))};
    }
    else if (action==='ks-today') {
      const {branchId} = await branchFor(ctx,body.branchId);
      const day = date(body.date);
      const checklists = (await listChecklists(ctx)).filter(c=>appliesTo(c,branchId));
      const equipment = await listEquipment(ctx,branchId);
      const records = await recordsFor(ctx,branchId,day);
      const open = await ctx.tx.get(db.collection(C.actions).where('branchId','==',branchId).where('status','==','OPEN').limit(100));
      result = {date:day,now:ctx.now,tasks:buildTasks(day,ctx.now,checklists,equipment,records),openActions:open.size,recordCount:records.length};
    }
    else if (action==='ks-records') {
      const {branchId} = await branchFor(ctx,body.branchId);
      const records = await recordsFor(ctx,branchId,date(body.date));
      const reviews:Record<string,Review> = {};
      for (const r of records) { const snap = await tx.get(db.doc(`${C.reviews}/${r.id}`)); if (snap.exists) reviews[r.id] = snap.data() as Review; }
      result = {records,reviews};
    }
    else if (action==='ks-record-get') {
      const id = ksId(body.id);
      const record = (await tx.get(db.doc(`${C.records}/${id}`))).data() as KitchenRecord|undefined;
      if (!record || !hasBranchScope(user,record.branchId)) throw new KitchenError('Record not found.',404);
      const corrections = (await tx.get(db.collection(C.records).where('correctsRecordId','==',id).limit(20))).docs.map(d=>({...d.data(),id:d.id}));
      const reviewSnap = await tx.get(db.doc(`${C.reviews}/${id}`));
      const actionSnap = record.actionId?await tx.get(db.doc(`${C.actions}/${record.actionId}`)):null;
      result = {record:{...record,id},corrections,review:reviewSnap.exists?reviewSnap.data():null,action:actionSnap?.exists?{...actionSnap.data(),id:record.actionId}:null};
    }
    else if (action==='ks-actions') {
      const {branchId} = await branchFor(ctx,body.branchId);
      const status = body.status==='CLOSED'?'CLOSED':'OPEN';
      const page = await tx.get(db.collection(C.actions).where('branchId','==',branchId).where('status','==',status).limit(200));
      result = {actions:page.docs.map(d=>({...d.data(),id:d.id}) as CorrectiveAction).sort((a,b)=>b.openedAt.localeCompare(a.openedAt))};
    }
    else if (action==='ks-checklist-versions') {
      const id = ksId(body.id,'Checklist');
      const page = await tx.get(db.collection(C.versions).where('checklistId','==',id).limit(200));
      result = {versions:page.docs.map(d=>d.data()).sort((a:any,b:any)=>b.version-a.version)};
    }
    else if (action==='ks-record') result = await saveRecord(ctx,body);
    else if (action==='ks-delivery-get') result = await deliveryGet(ctx,body);
    else if (action==='ks-delivery-record') result = await deliveryRecord(ctx,body);
    else if (action==='ks-review') result = await review(ctx,body);
    else if (action==='ks-action-note') result = await actionUpdate(ctx,body,false);
    else if (action==='ks-action-close') result = await actionUpdate(ctx,body,true);
    else if (action==='ks-equipment-save') result = await saveEquipment(ctx,body);
    else if (action==='ks-checklist-save') result = await saveChecklist(ctx,body);
    else if (action==='ks-limits-save') result = await saveLimits(ctx,body);
    for (const entry of ctx.audits) tx.create(db.doc(`_audit_logs/${entry.id}`),clean(entry));
    return result;
  });
}
