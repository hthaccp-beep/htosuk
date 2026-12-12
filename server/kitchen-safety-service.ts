import {defaultFormReader,draftChecklistFromForm,FormReadError,type FormReader} from './kitchen-form-ai.ts';
import {defaultTemperatureReader,readDeliveryTemperatures,TemperatureReadError,type TemperatureReader} from './delivery-temperature-ai.ts';
import {WORKBOOK_TEMPLATES} from '../shared/kitchen-templates.ts';
import {PUSH,subId,validSubscription,type PushSub} from '../shared/kitchen-alerts.ts';
import {BRANCH_NOTE_LIMIT,CCP_FIELDS,CCP_LIMITS,COMMENT_LIMIT,MANUAL_EDITOR_ROLES,MANUAL_LIMITS,REVIEW_LIMITS,REVIEW_QUESTIONS,REVIEW_TRIGGERS,manualFormLinks,mustRead,type CcpRow,type ManualBranchNote,type ManualComment,type ManualFormLink,type ManualPage,type ManualReadBy,type ManualReview,type ManualSettings,type ReviewTrigger} from '../shared/haccp-manual.ts';
import {STARTER_MANUAL} from '../shared/haccp-manual-starter.ts';
import {SUGGESTION_LIMITS,pageSuggestions,splitSuggestions,suggestionStatuses,suggestionsToNotes,type ManualSuggestion} from '../shared/haccp-manual-tools.ts';
import type {Firestore, Transaction} from 'firebase-admin/firestore';
import {checkUserActionPermission, type AuthenticatedUser} from './order-authorization.ts';
import {assignedBranches, hasBranchScope, hasSupplierScope} from '../shared/order-scope.ts';
import {savedListOrder} from '../shared/list-order.ts';
import {createAuditLogEntry} from './audit-log-service.ts';
import {DELIVERY_TEMPERATURE_ACTIONS,deliveryTemperatureUser} from '../shared/workspace-access.ts';
import {isProductStorage,productStorageLabels,type ProductStorage} from '../shared/product-storage.ts';
import {FORM_GROUPS,
  PROCEDURE_STATUS, answerException, buildTasks, isMeter, CARRY_DAYS, branchClosed, branchDay, closingTime, type BranchDay, londonDate, outsideDraft, validTime, equipmentKinds, checklistKinds, answerTypes, frequencies, storageLabels,
  processKinds, washMethods, parasiteMethods, parasiteFreezeOk, PH_BUFFERS, documentCategories, CERTIFICATE_CATEGORY, readingTypes, sessions, probeOutcomes, packagingLabels, thawingLabels, receiptDecisions, actionStage, actionStages, type ActionStage, emptyReminders, type ReminderSettings, dayScore, addDays, ALLERGENS, type CoolingBatch, type DayScore, type KitchenDocument, type ProcessDetail, type ProcessLimits,
  type Answer, type Checklist, type ChecklistItem, type CorrectiveAction, type DeliveryLimits, type DeliveryLine, type DueWindow, type Equipment,
  type KitchenRecord, type Review, type Schedule, type Storage, type ProcessPlan, type PlanItem, type ProcessKind, type PhotoRule, type DeliveryCondition, photoNeed, photoRuleLabels, deliveryConditions, COOK_KINDS, ROUTINE_KINDS, FREE_MIN_DEFAULT,
} from '../shared/kitchen-safety.ts';

// Kitchen Safety records live in server-only collections (Firestore rules deny all client access).
// Every write goes through this service so records stay immutable and branch-scoped.
export class KitchenError extends Error { status:number; constructor(message:string, status=400){super(message);this.status=status;} }
const C = {equipment:'ks_equipment',checklists:'ks_checklists',versions:'ks_checklist_versions',records:'ks_records',actions:'ks_actions',reviews:'ks_reviews',storage:'ks_product_storage',settings:'ks_settings',cooling:'ks_cooling',documents:'ks_documents',files:'ks_document_files',photos:'ks_record_photos',manual:'ks_manual',manualVersions:'ks_manual_versions',manualReviews:'ks_manual_reviews',manualReads:'ks_manual_reads',manualBranch:'ks_manual_branch',manualComments:'ks_manual_comments',plans:'ks_process_plans'};
type Ctx = {db:Firestore;tx:Transaction;uid:string;user:AuthenticatedUser;roles:Record<string,string[]>;name:string;now:string;audits:any[];photos?:unknown;photoRules?:Record<string,string>};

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
function needs(ctx:Ctx, permission:string, message='Your account does not have access to this HACCP action.') {
  if (!allowed(ctx,'view_kitchen_safety') || !allowed(ctx,permission)) throw new KitchenError(message,403);
}
async function branchFor(ctx:Ctx, value:unknown) {
  const branchId = ksId(value,'Branch');
  if (!hasBranchScope(ctx.user,branchId)) throw new KitchenError('This branch is outside your account’s access.',403);
  const branch = (await ctx.tx.get(ctx.db.doc(`branches/${branchId}`))).data();
  if (!branch || branch.active===false) throw new KitchenError('Choose an active branch.',404);
  return {branchId, branchName:String(branch.name||branchId), day:branchDay(branch)};
}
/** The departments this branch has: every active department unless the branch lists its own. */
async function departmentsFor(ctx:Ctx, day:BranchDay) {
  const all = (await ctx.tx.get(ctx.db.collection('departments').limit(50))).docs.map(d=>({id:d.id,name:String(d.data().name||d.id),archived:d.data().archived===true,displayOrder:Number(d.data().displayOrder)||0}))
    .filter(d=>!d.archived).sort((a,b)=>a.displayOrder-b.displayOrder||a.name.localeCompare(b.name));
  const mine = day.haccpDepartmentIds?.length ? all.filter(d=>day.haccpDepartmentIds!.includes(d.id)) : all;
  return mine.map(({id,name})=>({id,name}));
}
async function departmentId(ctx:Ctx, value:unknown):Promise<string> {
  if (value==null || value==='') return '';
  const id = ksId(value,'Department');
  const d = (await ctx.tx.get(ctx.db.doc(`departments/${id}`))).data();
  if (!d || d.archived===true) throw new KitchenError('Choose a department that is in use.');
  return id;
}
function audit(ctx:Ctx, action:string, entityId:string, branchId:string, details:Record<string,unknown>) {
  ctx.audits.push(createAuditLogEntry({userId:ctx.uid,userEmail:String((ctx.user as any).username||''),userName:ctx.name,action,entityType:'KITCHEN_SAFETY',entityId,branchId,details}));
}
const clean = <T,>(value:T):T => JSON.parse(JSON.stringify(value));
const appliesTo = (c:Checklist, branchId:string) => !c.branchIds.length || c.branchIds.includes(branchId);
const checklistInScope = (user:AuthenticatedUser, c:{branchIds:string[]}) => { const mine = assignedBranches(user); return mine===null || c.branchIds.length>0 && c.branchIds.every(id=>mine.includes(id)); };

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
// One branch's checklists only: those shared with every branch (branchIds []) plus those naming it.
// Reading every branch's checklists on each HACCP screen grew with every branch copy (9.51).
async function checklistsFor(ctx:Ctx, branchId:string):Promise<Checklist[]> {
  const [all, mine] = await Promise.all([
    ctx.tx.get(ctx.db.collection(C.checklists).where('branchIds','==',[]).limit(200)),
    ctx.tx.get(ctx.db.collection(C.checklists).where('branchIds','array-contains',branchId).limit(200))]);
  const seen = new Map<string,Checklist>();
  for (const d of [...all.docs, ...mine.docs]) seen.set(d.id,{...d.data(),id:d.id} as Checklist);
  return [...seen.values()].sort((a,b)=>a.id.localeCompare(b.id)).filter(c=>appliesTo(c,branchId));
}
// Cooking methods and scheduled routines (stage 2), shared or per branch like checklists.
const planApplies = (p:ProcessPlan, branchId:string) => !p.branchIds.length || p.branchIds.includes(branchId);
async function listPlans(ctx:Ctx):Promise<ProcessPlan[]> {
  return (await ctx.tx.get(ctx.db.collection(C.plans).limit(300))).docs.map(d=>({...d.data(),id:d.id}) as ProcessPlan);
}
async function plansFor(ctx:Ctx, branchId:string):Promise<ProcessPlan[]> {
  const [all, mine] = await Promise.all([
    ctx.tx.get(ctx.db.collection(C.plans).where('branchIds','==',[]).limit(200)),
    ctx.tx.get(ctx.db.collection(C.plans).where('branchIds','array-contains',branchId).limit(200))]);
  const seen = new Map<string,ProcessPlan>();
  for (const d of [...all.docs, ...mine.docs]) seen.set(d.id,{...d.data(),id:d.id} as ProcessPlan);
  return [...seen.values()].filter(p=>planApplies(p,branchId)).sort((a,b)=>a.name.localeCompare(b.name));
}
async function listEquipment(ctx:Ctx, branchId:string):Promise<Equipment[]> {
  const page = await ctx.tx.get(ctx.db.collection(C.equipment).where('branchId','==',branchId).limit(200));
  return page.docs.map(d=>({...d.data(),id:d.id}) as Equipment).sort((a,b)=>a.name.localeCompare(b.name));
}
async function recordsFor(ctx:Ctx, branchId:string, date:string):Promise<KitchenRecord[]> {
  const page = await ctx.tx.get(ctx.db.collection(C.records).where('branchId','==',branchId).where('date','==',date).limit(500));
  return page.docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord).sort((a,b)=>b.observedAt.localeCompare(a.observedAt));
}
/**
 * Records for several days in one read (Firestore "in" takes up to 30 values). Used only when a weekly or monthly
 * list exists, so carried-over and done-late tasks can be worked out without a read per day.
 */
async function recordsOnDays(ctx:Ctx, branchId:string, days:string[]):Promise<KitchenRecord[]> {
  const out:KitchenRecord[] = [];
  for (let i=0;i<days.length;i+=30) {
    const page = await ctx.tx.get(ctx.db.collection(C.records).where('branchId','==',branchId).where('date','in',days.slice(i,i+30)).limit(2000));
    out.push(...page.docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord));
  }
  return out.sort((a,b)=>b.observedAt.localeCompare(a.observedAt));
}
const longSchedule = (s:Schedule) => s.frequency==='WEEKLY'||s.frequency==='MONTHLY';
const hasLong = (checklists:Checklist[], plans:ProcessPlan[]=[]) => checklists.some(c=>c.active&&longSchedule(c.schedule)) || plans.some(p=>p.active&&p.use==='ROUTINE'&&longSchedule(p.schedule));
/** One day's records, plus the days before it when weekly or monthly lists can be carried over onto it. */
async function recordsForTasks(ctx:Ctx, branchId:string, day:string, checklists:Checklist[], plans:ProcessPlan[]=[]):Promise<KitchenRecord[]> {
  if (!hasLong(checklists,plans)) return recordsFor(ctx,branchId,day);
  return recordsOnDays(ctx,branchId,Array.from({length:CARRY_DAYS+1},(_,i)=>addDays(day,-CARRY_DAYS+i)));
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
const PHOTO_MAX = 3;
/** Photos are optional evidence saved once with the record (never added or removed later). JPG or PNG, up to 700 KB each. */
function validPhotos(value:unknown) {
  if (value==null) return [];
  if (!Array.isArray(value) || value.length>PHOTO_MAX) throw new KitchenError(`Add up to ${PHOTO_MAX} photos.`);
  return value.map((p:any)=>{
    if (!p || !['image/jpeg','image/png'].includes(p.mime)) throw new KitchenError('Photos must be JPG or PNG.');
    return {...validFile(p),base64:p.base64 as string};
  });
}
function finishRecord(ctx:Ctx, record:KitchenRecord, branchName:string, actionTitle:string) {
  let photos = validPhotos(ctx.photos);
  // Photo rule for this person's role (stage 3). Corrections and "not made" lines never need one.
  const need = record.correctsRecordId||record.process?.notMade ? 'OPTIONAL' : photoNeed(ctx.photoRules,String(ctx.user.role||''),record.exception);
  if (need==='OFF') photos = [];
  if (need==='REQUIRED' && !photos.length) throw new KitchenError(record.exception?'Add a photo of the problem before saving.':'Add a photo before saving. Your role needs one for every check.');
  if (photos.length) {
    record.photos = photos.map((p,i)=>({id:`${record.id}_p${i+1}`,mime:p.mime,bytes:p.bytes}));
    photos.forEach((p,i)=>ctx.tx.create(ctx.db.doc(`${C.photos}/${record.id}_p${i+1}`),{base64:p.base64,recordId:record.id,branchId:record.branchId}));
  }
  if (record.exception) {
    if (record.immediateAction.length<3) throw new KitchenError('Something needs attention. Describe what you did straight away before saving.');
    const action:CorrectiveAction = {id:`a_${record.id}`,branchId:record.branchId,branchName,recordId:record.id,title:actionTitle,status:'OPEN',stage:'OPEN',month:londonDate(ctx.now).slice(0,7),
      openedAt:ctx.now,openedBy:ctx.uid,openedByName:ctx.name,closedAt:'',version:1,
      events:[{at:ctx.now,by:ctx.uid,byName:ctx.name,kind:'OPENED',text:record.immediateAction,stage:'OPEN'}]};
    record.actionId = action.id;
    ctx.tx.create(ctx.db.doc(`${C.actions}/${action.id}`), clean(action));
  }
  ctx.tx.create(ctx.db.doc(`${C.records}/${record.id}`), clean(record));
  return record;
}
function baseRecord(ctx:Ctx, id:string, type:KitchenRecord['type'], branchId:string, branchName:string, at:string, body:any, correction:{correctsRecordId:string;correctionReason:string}):KitchenRecord {
  const day = londonDate(at);
  return {id,type,branchId,branchName,date:day,month:day.slice(0,7),observedAt:at,savedAt:ctx.now,recordedBy:ctx.uid,recordedByName:ctx.name,
    notes:text(body.notes,'Notes',1000),exception:false,exceptionReasons:[],immediateAction:text(body.immediateAction,'What you did',1000),actionId:'',
    slot:body.slot?text(body.slot,'Scheduled check',160):'',procedureStatus:PROCEDURE_STATUS,...correction};
}

async function saveRecord(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  const input = body.record || {};
  const id = `r_${ksId(body.requestId,'Save')}`;
  const existing = await existingFor(ctx,id);
  if (existing) return {record:existing,duplicate:true};
  ctx.photoRules = (await photoRules(ctx)).byRole;
  const {branchId,branchName} = await branchFor(ctx,input.branchId);
  const at = observedAt(input.observedAt,ctx.now);
  ctx.photos = input.photos;
  if (input.type==='TEMPERATURE') {
    const equipmentId = ksId(input.equipmentId,'Equipment');
    const eq = (await ctx.tx.get(ctx.db.doc(`${C.equipment}/${equipmentId}`))).data() as Equipment|undefined;
    if (!eq || eq.branchId!==branchId || !eq.active || isMeter(eq.kind)) throw new KitchenError('Choose active equipment at this branch.',404);
    const correction = await correctionTarget(ctx,input,branchId,'TEMPERATURE');
    const value = reading(input.reading);
    // What was measured (air, food or setpoint). Optional so checks saved offline by an older screen still upload.
    const readingType = input.readingType==null||input.readingType===''?undefined:oneOf(input.readingType,readingTypes,'reading type');
    const record = baseRecord(ctx,id,'TEMPERATURE',branchId,branchName,at,input,correction);
    Object.assign(record,{equipment:{id:equipmentId,name:eq.name,kind:eq.kind,draftMin:eq.draftMin,draftMax:eq.draftMax},reading:value,...(readingType?{readingType}:{})});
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
    const remarks = new Map<string,unknown>((Array.isArray(input.answers)?input.answers:[]).map((a:any)=>[String(a?.itemId),a?.remark]));
    const answers:Answer[] = snap.items.map(item => {
      const value = given.get(item.id)||'';
      if (!value && item.required) throw new KitchenError(`Answer “${item.label}”.`);
      if (value && item.answer==='YES_NO' && !['YES','NO'].includes(value)) throw new KitchenError(`Answer “${item.label}” with Yes or No.`);
      if (value && (item.answer==='NUMBER'||item.answer==='TEMPERATURE') && optionalNumber(value,item.label)==null) throw new KitchenError(`Enter a number for “${item.label}”.`);
      if (value.length>500) throw new KitchenError(`“${item.label}” answer is too long.`);
      const remark = text(remarks.get(item.id),`Remark on “${item.label}”`,300);
      return {itemId:item.id,section:item.section,label:item.label,answer:item.answer,value,exception:answerException(item,value),...(remark?{remark}:{})};
    });
    const record = baseRecord(ctx,id,'CHECKLIST',branchId,branchName,at,input,correction);
    Object.assign(record,{checklist:{id:checklistId,version:snap.version,name:snap.name,kind:snap.kind},answers});
    record.exceptionReasons = answers.filter(a=>a.exception).map(a=>`${a.label}: ${a.answer==='YES_NO'?(a.value==='YES'?'Yes':'No'):a.value}`);
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    return {record:finishRecord(ctx,record,branchName,`${snap.name}: ${record.exceptionReasons.length===1?'1 item needs':`${record.exceptionReasons.length} items need`} follow-up`)};
  }
  if (input.type==='PROCESS') return saveProcess(ctx,id,input,branchId,branchName,at);
  throw new KitchenError('Choose a temperature, checklist or process record.');
}

// ---------- cooking, reheating, cooling and probe calibration ----------
async function processLimits(ctx:Ctx):Promise<ProcessLimits> {
  const d = (await ctx.tx.get(ctx.db.doc(`${C.settings}/process_limits`))).data();
  return {cookingMin:d?.cookingMin??null,reheatingMin:d?.reheatingMin??null,hotHoldMin:d?.hotHoldMin??null,coldHoldMax:d?.coldHoldMax??null,coolingTargetMax:d?.coolingTargetMax??null,coolingMaxMinutes:d?.coolingMaxMinutes??null,probeTolerance:d?.probeTolerance??null,riceMaxPh:d?.riceMaxPh??null,phTolerance:d?.phTolerance??null,version:d?.version||0,updatedAt:d?.updatedAt||'',updatedByName:d?.updatedByName||''};
}
async function probeFor(ctx:Ctx, value:unknown, branchId:string, required:boolean) {
  if (!value) { if (required) throw new KitchenError('Choose the probe being checked.'); return {probeId:'',probeName:''}; }
  const probeId = ksId(value,'Probe');
  const probe = (await ctx.tx.get(ctx.db.doc(`${C.equipment}/${probeId}`))).data() as Equipment|undefined;
  if (!probe || probe.branchId!==branchId || probe.kind!=='PROBE') throw new KitchenError('Choose a probe registered at this branch.');
  return {probeId,probeName:probe.name};
}
async function saveProcess(ctx:Ctx, id:string, input:any, branchId:string, branchName:string, at:string) {
  const kind = oneOf(input.process?.kind,processKinds,'process');
  const p = input.process;
  const limits = await processLimits(ctx);
  const record = baseRecord(ctx,id,'PROCESS',branchId,branchName,at,input,{correctsRecordId:'',correctionReason:''});
  if (kind==='COOLING') {
    const step = oneOf(p.step,{START:'',CHECK:'',FINAL:''},'cooling step') as 'START'|'CHECK'|'FINAL';
    const {probeId,probeName} = await probeFor(ctx,p.probeId,branchId,false);
    const value = reading(p.reading);
    if (step==='START') {
      const batch:CoolingBatch = {id:`c_${id}`,branchId,branchName,product:text(p.product,'Food being cooled',120,true),batch:text(p.batch,'Batch',60),method:text(p.method,'Cooling method',120),
        status:'ACTIVE',startedAt:at,startReading:value,steps:[{recordId:id,step,at,reading:value,byName:ctx.name,exception:false}],finishedAt:'',stopReason:'',version:1};
      record.process = {kind,product:batch.product,batch:batch.batch,method:batch.method,probeId,probeName,reading:value,reading2:null,step,coolingId:batch.id,elapsedMinutes:0,
        draftMin:null,draftMax:limits.coolingTargetMax,draftMaxMinutes:limits.coolingMaxMinutes,draftTolerance:null};
      ctx.tx.create(ctx.db.doc(`${C.cooling}/${batch.id}`),clean(batch));
      return {record:finishRecord(ctx,record,branchName,''),cooling:batch};
    }
    const coolingId = ksId(p.coolingId,'Cooling batch');
    const ref = ctx.db.doc(`${C.cooling}/${coolingId}`);
    const batch = (await ctx.tx.get(ref)).data() as CoolingBatch|undefined;
    if (!batch || batch.branchId!==branchId) throw new KitchenError('This cooling batch was not found at this branch.',404);
    if (batch.status!=='ACTIVE') throw new KitchenError('This cooling batch is already finished.',409);
    if (batch.version!==p.expectedVersion) throw new KitchenError('Someone else added a reading to this batch. Reopen it; nothing has been saved.',409);
    const elapsed = Math.round((Date.parse(at)-Date.parse(batch.startedAt))/60000);
    if (elapsed<0) throw new KitchenError('This reading is earlier than the start of cooling.');
    const last = batch.steps[batch.steps.length-1];
    if (last && Date.parse(at)<=Date.parse(last.at)) throw new KitchenError('Each cooling reading must be later than the one before it.');
    const overTime = limits.coolingMaxMinutes!=null && elapsed>limits.coolingMaxMinutes;
    const overTemp = outsideDraft(value,null,limits.coolingTargetMax);
    if (step==='FINAL' && overTemp) record.exceptionReasons.push(`${value}°C at the end of cooling is above the draft target (awaiting HACCP approval).`);
    if (overTime && overTemp) record.exceptionReasons.push(`Still ${value}°C after ${elapsed} minutes, longer than the draft cooling time (awaiting HACCP approval).`);
    // Food that is cooling should not get warmer. This needs no approved limit, so it always flags.
    if (last && value>last.reading) record.exceptionReasons.push(`Temperature went up from ${last.reading}°C to ${value}°C since the last reading.`);
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    record.process = {kind,product:batch.product,batch:batch.batch,method:batch.method,probeId,probeName,reading:value,reading2:null,step,coolingId,elapsedMinutes:elapsed,
      draftMin:null,draftMax:limits.coolingTargetMax,draftMaxMinutes:limits.coolingMaxMinutes,draftTolerance:null};
    const next:CoolingBatch = {...batch,id:coolingId,version:batch.version+1,steps:[...batch.steps,{recordId:id,step,at,reading:value,byName:ctx.name,exception:record.exception}],
      ...(step==='FINAL'?{status:'FINISHED',finishedAt:at}:{})};
    const saved = finishRecord(ctx,record,branchName,`Cooling ${batch.product}: ${value}°C after ${elapsed} minutes needs follow-up`);
    ctx.tx.set(ref,clean(next));
    return {record:saved,cooling:next};
  }
  const correction = await correctionTarget(ctx,input,branchId,'PROCESS');
  record.correctsRecordId = correction.correctsRecordId; record.correctionReason = correction.correctionReason;
  if (kind==='RICE_PH') {
    const ph = typeof p.reading==='number'?p.reading:Number(p.reading===''||p.reading==null?NaN:p.reading);
    if (!Number.isFinite(ph) || ph<0 || ph>14) throw new KitchenError('pH must be a number between 0 and 14.');
    const temp = reading(p.reading2,'Rice temperature');
    const acidifiedAt = p.acidifiedAt?observedAt(p.acidifiedAt,ctx.now):'';
    if (!acidifiedAt) throw new KitchenError('Enter the time the rice was acidified.');
    if (Date.parse(acidifiedAt)>Date.parse(at)) throw new KitchenError('The pH reading cannot be before the rice was acidified.');
    const {probeId,probeName} = await probeFor(ctx,p.probeId,branchId,false);
    const max = limits.riceMaxPh;
    const phValue = Math.round(ph*100)/100;
    if (max!=null && phValue>max) record.exceptionReasons.push(`pH ${phValue} is above the draft maximum of ${max} (awaiting HACCP approval).`);
    record.process = {kind,product:'Sushi rice',batch:text(p.batch,'Batch',60,true),method:text(p.method,'pH strips or meter used',120,true),probeId,probeName,reading:phValue,reading2:temp,
      session:oneOf(p.session,sessions,'session (AM or PM)'),acidifiedAt,calibrationRef:text(p.calibrationRef,'Meter calibration reference',120),draftMin:null,draftMax:max,draftMaxMinutes:null,draftTolerance:null};
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    return {record:finishRecord(ctx,record,branchName,`Sushi rice ${record.process.batch}: needs follow-up`)};
  }
  if (kind==='PH_CALIBRATION') {
    const ph = (v:unknown,label:string) => { const n = typeof v==='number'?v:Number(v===''||v==null?NaN:v); if (!Number.isFinite(n)||n<0||n>14) throw new KitchenError(`${label} must be a pH between 0 and 14.`); return Math.round(n*100)/100; };
    const neutral = ph(p.reading,'pH 7.01 buffer reading'), acid = ph(p.reading2,'pH 4.01 buffer reading');
    const tol = limits.phTolerance;
    if (tol!=null && Math.abs(neutral-PH_BUFFERS.neutral)>tol) record.exceptionReasons.push(`pH 7.01 buffer read ${neutral}, outside the draft tolerance of ±${tol} (awaiting HACCP approval).`);
    if (tol!=null && Math.abs(acid-PH_BUFFERS.acid)>tol) record.exceptionReasons.push(`pH 4.01 buffer read ${acid}, outside the draft tolerance of ±${tol} (awaiting HACCP approval).`);
    const outcome = p.outcome==null||p.outcome===''?undefined:oneOf(p.outcome,probeOutcomes,'meter outcome');
    if (outcome==='HELD') record.exceptionReasons.push('pH meter held for a manager to check.');
    if (outcome==='REMOVED') record.exceptionReasons.push('pH meter removed from use.');
    record.process = {kind,product:'',batch:'',method:text(p.method,'pH meter',120,true),probeId:'',probeName:'',reading:neutral,reading2:acid,draftMin:null,draftMax:null,draftMaxMinutes:null,draftTolerance:tol,...(outcome?{outcome}:{})};
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    return {record:finishRecord(ctx,record,branchName,`pH meter ${record.process.method}: needs follow-up`)};
  }
  if (kind==='PARASITE_FREEZE') {
    const method = oneOf(p.method,parasiteMethods,'how the fish was made safe');
    const product = text(p.product,'Fish',120,true), batch = text(p.batch,'Batch or delivery',60);
    if (method==='FROZEN_IN_HOUSE') {
      // The fish can stay frozen for days, so only the "came out" time is held to the 48-hour entry window.
      if (typeof p.startedAt!=='string' || !Number.isFinite(Date.parse(p.startedAt))) throw new KitchenError('Enter when the fish went into the freezer.');
      const startedAt = new Date(Date.parse(p.startedAt)).toISOString();
      if (Date.parse(at)-Date.parse(startedAt)>60*86400_000) throw new KitchenError('The freezer start time must be within the last 60 days.');
      if (Date.parse(startedAt)>=Date.parse(at)) throw new KitchenError('The time it came out must be after it went in.');
      const value = reading(p.reading,'Freezer temperature');
      const minutes = Math.round((Date.parse(at)-Date.parse(startedAt))/60000);
      const {probeId,probeName} = await probeFor(ctx,p.probeId,branchId,false);
      if (!parasiteFreezeOk(value,minutes/60)) record.exceptionReasons.push(`${value}°C for ${Math.floor(minutes/60)} h ${minutes%60} min does not meet the FSA parasite treatment (-20°C or colder for 24 hours, or -35°C or colder for 15 hours). Do not serve raw.`);
      record.process = {kind,product,batch,method:parasiteMethods[method],probeId,probeName,reading:value,reading2:null,startedAt,elapsedMinutes:minutes,draftMin:null,draftMax:null,draftMaxMinutes:null,draftTolerance:null};
    } else {
      record.process = {kind,product,batch,method:parasiteMethods[method],probeId:'',probeName:'',reading:null,reading2:null,evidence:text(p.evidence,'Supplier evidence (document or delivery note)',200,true),draftMin:null,draftMax:null,draftMaxMinutes:null,draftTolerance:null};
    }
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    return {record:finishRecord(ctx,record,branchName,`Parasite freezing ${product}: needs follow-up`)};
  }
  if (kind==='FOOD_WASHING') {
    record.process = {kind,product:text(p.product,'Food',120,true),batch:text(p.batch,'Batch',60),method:washMethods[oneOf(p.method,washMethods,'washing method')],probeId:'',probeName:'',reading:null,reading2:null,draftMin:null,draftMax:null,draftMaxMinutes:null,draftTolerance:null};
    if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
    record.exception = record.exceptionReasons.length>0;
    return {record:finishRecord(ctx,record,branchName,`Food washing ${record.process.product}: needs follow-up`)};
  }
  // A planned cooking item that was not made today (owner, 9 Dec 2026): a reason, no reading, never an exception.
  if (p.notMade!=null && p.notMade!=='') {
    if (!COOK_KINDS.includes(kind)) throw new KitchenError('Only cooking items can be marked as not made today.');
    if (!record.slot.startsWith('k:')) throw new KitchenError('Open the item from today’s cooking list to mark it as not made.');
    record.process = {kind,product:text(p.product,'Food',120,true),batch:'',method:'',probeId:'',probeName:'',reading:null,reading2:null,notMade:text(p.notMade,'Why it was not made',200,true),draftMin:null,draftMax:null,draftMaxMinutes:null,draftTolerance:null};
    return {record:finishRecord(ctx,record,branchName,'')};
  }
  const value = reading(p.reading, kind==='PROBE_CALIBRATION'?'Iced water reading':'Core temperature');
  if (kind==='PROBE_CALIBRATION') {
    const {probeId,probeName} = await probeFor(ctx,p.probeId,branchId,true);
    const boil = optionalNumber(p.reading2,'Boiling water reading');
    const tol = limits.probeTolerance;
    if (tol!=null && Math.abs(value)>tol) record.exceptionReasons.push(`Iced water read ${value}°C, outside the draft tolerance of ±${tol}°C (awaiting HACCP approval).`);
    if (tol!=null && boil!=null && Math.abs(boil-100)>tol) record.exceptionReasons.push(`Boiling water read ${boil}°C, outside the draft tolerance of ±${tol}°C (awaiting HACCP approval).`);
    // Optional so probe checks queued offline by an older screen still upload.
    const outcome = p.outcome==null||p.outcome===''?undefined:oneOf(p.outcome,probeOutcomes,'probe outcome');
    if (outcome==='HELD') record.exceptionReasons.push('Probe held for a manager to check.');
    if (outcome==='REMOVED') record.exceptionReasons.push('Probe removed from use.');
    record.process = {kind,product:'',batch:'',method:text(p.method,'Reference method',120),probeId,probeName,reading:value,reading2:boil,draftMin:null,draftMax:null,draftMaxMinutes:null,draftTolerance:tol,...(outcome?{outcome}:{})};
  } else {
    const {probeId,probeName} = await probeFor(ctx,p.probeId,branchId,false);
    // Spot checks, vacuum packing and sous vide have no workspace draft limit yet, so only a staff concern flags them.
    const min = kind==='COOKING'?limits.cookingMin:kind==='HOT_HOLDING'?limits.hotHoldMin:kind==='REHEATING'?limits.reheatingMin:null;
    const max = kind==='COLD_HOLDING'?limits.coldHoldMax:null;
    if (outsideDraft(value,min,null)) record.exceptionReasons.push(`${kind==='HOT_HOLDING'?'Hot holding':'Core'} temperature ${value}°C is below the draft minimum (awaiting HACCP approval).`);
    if (outsideDraft(value,null,max)) record.exceptionReasons.push(`Cold holding temperature ${value}°C is above the draft maximum (awaiting HACCP approval).`);
    // Sous vide: reading2 is the water bath temperature.
    const bath = kind==='SOUS_VIDE'?optionalNumber(p.reading2,'Water bath temperature'):null;
    record.process = {kind,product:text(p.product,'Food',120,true),batch:text(p.batch,'Batch',60),method:'',probeId,probeName,reading:value,reading2:bath,draftMin:min,draftMax:max,draftMaxMinutes:null,draftTolerance:null};
  }
  if (input.concern===true) record.exceptionReasons.push('Staff raised a concern.');
  record.exception = record.exceptionReasons.length>0;
  const what = kind==='PROBE_CALIBRATION'?`Probe ${record.process.probeName}`:`${processKinds[kind]} ${record.process.product}`;
  return {record:finishRecord(ctx,record,branchName,`${what}: needs follow-up`)};
}
async function coolingStop(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  const id = ksId(body.id,'Cooling batch');
  const ref = ctx.db.doc(`${C.cooling}/${id}`);
  const batch = (await ctx.tx.get(ref)).data() as CoolingBatch|undefined;
  if (!batch || !hasBranchScope(ctx.user,batch.branchId)) throw new KitchenError('Cooling batch not found.',404);
  if (batch.status!=='ACTIVE') throw new KitchenError('This cooling batch is already finished.',409);
  if (batch.version!==body.expectedVersion) throw new KitchenError('This cooling batch changed elsewhere. Reopen it.',409);
  const next:CoolingBatch = {...batch,id,status:'STOPPED',finishedAt:ctx.now,stopReason:text(body.reason,'Why cooling was stopped',300,true),version:batch.version+1};
  audit(ctx,'KS_COOLING_STOPPED',id,batch.branchId,{reason:next.stopReason});
  ctx.tx.set(ref,clean(next));
  return {cooling:next};
}
async function reminders(ctx:Ctx, branchId:string):Promise<ReminderSettings> {
  const d = (await ctx.tx.get(ctx.db.doc(`${C.settings}/reminders_${branchId}`))).data();
  return d?{enabled:d.enabled===true,recipients:Array.isArray(d.recipients)?d.recipients:[],version:d.version||0,updatedAt:d.updatedAt||'',updatedByName:d.updatedByName||''}:emptyReminders();
}
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
async function saveReminders(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const {branchId} = await branchFor(ctx,body.branchId);
  const current = await reminders(ctx,branchId);
  if (current.version!==body.expectedVersion) throw new KitchenError('These reminder settings changed elsewhere. Reopen them before saving.',409);
  const raw = typeof body.recipients==='string'?body.recipients.split(/[,;\s]+/):Array.isArray(body.recipients)?body.recipients:[];
  const recipients = [...new Set(raw.map((r:unknown)=>String(r).trim().toLowerCase()).filter(Boolean))] as string[];
  if (recipients.length>10) throw new KitchenError('Use at most 10 email addresses.');
  const bad = recipients.find(r=>r.length>254||!emailPattern.test(r));
  if (bad) throw new KitchenError(`“${bad.slice(0,80)}” is not a valid email address.`);
  const enabled = body.enabled===true;
  if (enabled && !recipients.length) throw new KitchenError('Add at least one email address to turn on the daily summary.');
  const next:ReminderSettings = {enabled,recipients,version:current.version+1,updatedAt:ctx.now,updatedByName:ctx.name};
  audit(ctx,'KS_REMINDERS_UPDATED',`reminders_${branchId}`,branchId,{enabled,recipients:recipients.length});
  ctx.tx.set(ctx.db.doc(`${C.settings}/reminders_${branchId}`),clean({...next,kind:'reminders',branchId,updatedBy:ctx.uid}));
  return {reminders:next};
}
async function saveProcessLimits(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  if (assignedBranches(ctx.user)!==null) throw new KitchenError('Only the owner or an all-branches manager can change workspace draft limits.',403);
  const current = await processLimits(ctx);
  if (current.version!==body.expectedVersion) throw new KitchenError('These limits changed elsewhere. Reopen them before saving.',409);
  const minutes = body.coolingMaxMinutes==null||body.coolingMaxMinutes===''?null:Number(body.coolingMaxMinutes);
  if (minutes!=null && !(Number.isInteger(minutes) && minutes>0 && minutes<=24*60)) throw new KitchenError('Cooling time must be whole minutes, up to 24 hours.');
  const tol = optionalNumber(body.probeTolerance,'Probe tolerance');
  if (tol!=null && (tol<0 || tol>10)) throw new KitchenError('Probe tolerance must be between 0 and 10°C.');
  const phTol = optionalNumber(body.phTolerance,'pH meter tolerance');
  if (phTol!=null && (phTol<0 || phTol>1)) throw new KitchenError('pH meter tolerance must be between 0 and 1 pH.');
  const ph = body.riceMaxPh==null||body.riceMaxPh===''?null:Number(body.riceMaxPh);
  if (ph!=null && !(Number.isFinite(ph) && ph>0 && ph<14)) throw new KitchenError('Sushi rice draft pH maximum must be between 0 and 14.');
  const next:ProcessLimits = {cookingMin:optionalNumber(body.cookingMin,'Cooking draft minimum'),reheatingMin:optionalNumber(body.reheatingMin,'Reheating draft minimum'),
    hotHoldMin:optionalNumber(body.hotHoldMin,'Hot holding draft minimum'),coldHoldMax:optionalNumber(body.coldHoldMax,'Cold holding draft maximum'),riceMaxPh:ph==null?null:Math.round(ph*100)/100,coolingTargetMax:optionalNumber(body.coolingTargetMax,'Cooling draft target'),coolingMaxMinutes:minutes,probeTolerance:tol,phTolerance:phTol,version:current.version+1,updatedAt:ctx.now,updatedByName:ctx.name};
  audit(ctx,'KS_PROCESS_LIMITS_UPDATED','process_limits','',{...next});
  ctx.tx.set(ctx.db.doc(`${C.settings}/process_limits`),clean({...next,updatedBy:ctx.uid}));
  return {processLimits:next};
}

// ---------- group dashboard, scores and inspection pack ----------
async function branchesInScope(ctx:Ctx) {
  const mine = assignedBranches(ctx.user);
  // Same order as Settings > Branches and the Orders workspace (owner, 7 Dec 2026), not A to Z.
  const ordered = (rows:{branchId:string;branchName:string;displayOrder?:number}[]) => savedListOrder(rows.map(r=>({...r,id:r.branchId}))).map(({branchId,branchName})=>({branchId,branchName}));
  const days = new Map<string,BranchDay>();
  const withDay = (list:{branchId:string;branchName:string}[]) => list.map(b=>({...b,day:days.get(b.branchId)||{}}));
  if (mine===null) {
    const docs = (await ctx.tx.get(ctx.db.collection('branches').limit(60))).docs.filter(d=>d.data().active!==false);
    for (const d of docs) days.set(d.id,branchDay(d.data()));
    return withDay(ordered(docs.map(d=>({branchId:d.id,branchName:String(d.data().name||d.id),displayOrder:d.data().displayOrder}))));
  }
  const out:{branchId:string;branchName:string;displayOrder?:number}[] = [];
  for (const id of mine.slice(0,60)) { const b = (await ctx.tx.get(ctx.db.doc(`branches/${id}`))).data(); if (b && b.active!==false) { out.push({branchId:id,branchName:String(b.name||id),displayOrder:b.displayOrder}); days.set(id,branchDay(b)); } }
  return withDay(ordered(out));
}
async function dashboard(ctx:Ctx, body:any) {
  const day = date(body.date);
  const all = await listChecklists(ctx), allPlans = await listPlans(ctx);
  const rows = [];
  for (const {branchId,branchName,day:hours} of await branchesInScope(ctx)) {
    const mine = all.filter(c=>appliesTo(c,branchId)), plans = allPlans.filter(p=>planApplies(p,branchId));
    const tasks = buildTasks(day,ctx.now,mine,await listEquipment(ctx,branchId),await recordsForTasks(ctx,branchId,day,mine,plans),hours,plans);
    const open = await ctx.tx.get(ctx.db.collection(C.actions).where('branchId','==',branchId).where('status','==','OPEN').limit(100));
    const cooling = await ctx.tx.get(ctx.db.collection(C.cooling).where('branchId','==',branchId).where('status','==','ACTIVE').limit(50));
    rows.push({branchId,branchName,score:dayScore(day,tasks),overdue:tasks.filter(t=>t.status==='OVERDUE').map(t=>t.title),openActions:open.size,activeCooling:cooling.size});
  }
  return {date:day,branches:rows};
}
async function scores(ctx:Ctx, body:any) {
  const {branchId,day:hours} = await branchFor(ctx,body.branchId);
  const today = londonDate(ctx.now);
  const days = Math.min(31,Math.max(1,Number(body.days)||7));
  const checklists = await checklistsFor(ctx,branchId);
  const equipment = await listEquipment(ctx,branchId);
  const plans = await plansFor(ctx,branchId);
  const result:DayScore[] = [];
  const people = new Map<string,{name:string;records:number;onTime:number;exceptionsRaised:number}>();
  const byDay = new Map<string,KitchenRecord[]>();
  for (let i=days-1;i>=0;i--) { const day = addDays(today,-i); byDay.set(day,await recordsFor(ctx,branchId,day)); }
  const all = [...byDay.values()].flat();
  for (let i=days-1;i>=0;i--) {
    const day = addDays(today,-i);
    const records = byDay.get(day)||[];
    const tasks = buildTasks(day,ctx.now,checklists,equipment,all,hours,plans);
    result.push(dayScore(day,tasks));
    for (const r of records.filter(r=>!r.correctsRecordId)) {
      const p = people.get(r.recordedBy)||{name:r.recordedByName,records:0,onTime:0,exceptionsRaised:0};
      p.records++; if (r.exception) p.exceptionsRaised++;
      if (tasks.some(t=>t.recordId===r.id && t.status==='DONE')) p.onTime++;
      people.set(r.recordedBy,p);
    }
  }
  return {days:result,people:[...people.values()].sort((a,b)=>b.onTime-a.onTime||b.records-a.records)};
}
function month(value:unknown):string {
  if (typeof value!=='string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw new KitchenError('Choose a month.');
  return value;
}
async function exportPack(ctx:Ctx, body:any) {
  needs(ctx,'review_kitchen_records','Manager review access is required to download the inspection pack.');
  const {branchId,branchName} = await branchFor(ctx,body.branchId);
  const m = month(body.month);
  const page = await ctx.tx.get(ctx.db.collection(C.records).where('branchId','==',branchId).where('month','==',m).limit(5000));
  const records = page.docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord).sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
  const actions = (await ctx.tx.get(ctx.db.collection(C.actions).where('branchId','==',branchId).where('month','==',m).limit(2000))).docs.map(d=>({...d.data(),id:d.id}) as CorrectiveAction);
  const reviews = (await ctx.tx.get(ctx.db.collection(C.reviews).where('branchId','==',branchId).where('recordMonth','==',m).limit(5000))).docs.map(d=>d.data() as Review);
  audit(ctx,'KS_INSPECTION_PACK_DOWNLOADED',`${branchId}_${m}`,branchId,{month:m,records:records.length});
  return {branchName,month:m,generatedAt:ctx.now,generatedByName:ctx.name,records,actions,reviews,truncated:page.size>=5000};
}

// ---------- EHO report (ukfoodsafety.app study, owner 5 Dec 2026) ----------
/** One page for an Environmental Health Officer visit: scores per area, a record count per record type,
 *  issues by day, every failure with its corrective action, missed checks, certificates and the HACCP manual.
 *  A score is null when nothing was recorded: never show 100% for an empty period. */
const EHO_ROWS:{key:string;label:string;match:(r:KitchenRecord)=>boolean}[] = [
  {key:'temps',label:'Fridge and freezer temperatures',match:r=>r.type==='TEMPERATURE'},
  {key:'checklists',label:'Opening, closing and other checklists',match:r=>r.type==='CHECKLIST'},
  {key:'deliveries',label:'Delivery checks',match:r=>r.type==='DELIVERY_TEMPERATURE'},
  {key:'cooking',label:'Cooking and reheating',match:r=>r.type==='PROCESS'&&['COOKING','REHEATING'].includes(r.process?.kind||'')},
  {key:'holding',label:'Hot and cold holding',match:r=>r.type==='PROCESS'&&['HOT_HOLDING','COLD_HOLDING','SPOT_CHECK'].includes(r.process?.kind||'')},
  {key:'cooling',label:'Cooling',match:r=>r.type==='PROCESS'&&r.process?.kind==='COOLING'},
  {key:'probes',label:'Probe and pH meter calibration',match:r=>r.type==='PROCESS'&&['PROBE_CALIBRATION','PH_CALIBRATION'].includes(r.process?.kind||'')},
  {key:'acidity',label:'Sushi rice acidity',match:r=>r.type==='PROCESS'&&r.process?.kind==='RICE_PH'},
  {key:'vacuum',label:'Vacuum packing',match:r=>r.type==='PROCESS'&&r.process?.kind==='VACUUM_PACKING'},
  {key:'parasite',label:'Raw fish parasite freezing',match:r=>r.type==='PROCESS'&&r.process?.kind==='PARASITE_FREEZE'},
  {key:'other',label:'Other food records',match:r=>r.type==='PROCESS'&&['SOUS_VIDE','FOOD_WASHING'].includes(r.process?.kind||'')},
];
async function ehoReport(ctx:Ctx, body:any) {
  needs(ctx,'review_kitchen_records','Manager review access is required for the EHO report.');
  const {branchId,branchName,day:hours} = await branchFor(ctx,body.branchId);
  const period = ['3','6','12','year'].includes(String(body.period))?String(body.period):'3';
  const to = londonDate(ctx.now);
  const from = period==='year'?`${to.slice(0,4)}-01-01`:(()=>{const d=new Date(`${to}T12:00:00Z`);d.setUTCMonth(d.getUTCMonth()-Number(period));d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);})();
  const months:string[] = []; for (let m=from.slice(0,7); m<=to.slice(0,7); m=(()=>{const d=new Date(`${m}-15T12:00:00Z`);d.setUTCMonth(d.getUTCMonth()+1);return d.toISOString().slice(0,7);})()) months.push(m);
  let records:KitchenRecord[] = [], actions:CorrectiveAction[] = [], truncated = false;
  for (const m of months) {
    const page = await ctx.tx.get(ctx.db.collection(C.records).where('branchId','==',branchId).where('month','==',m).limit(5000));
    truncated ||= page.size>=5000;
    records.push(...page.docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord));
    actions.push(...(await ctx.tx.get(ctx.db.collection(C.actions).where('branchId','==',branchId).where('month','==',m).limit(2000))).docs.map(d=>({...d.data(),id:d.id}) as CorrectiveAction));
  }
  records = records.filter(r=>r.date>=from&&r.date<=to);
  const current = records.filter(r=>!r.correctsRecordId);
  const pct = (ok:number,total:number) => total?Math.round(ok/total*100):null;
  const rows = EHO_ROWS.map(row=>{const list=current.filter(row.match);const flagged=list.filter(r=>r.exception).length;return {key:row.key,label:row.label,records:list.length,flagged,withinLimits:pct(list.length-flagged,list.length),last:list.reduce((m,r)=>r.observedAt>m?r.observedAt:m,'')};});
  // Scheduled checks done, using the checklists and equipment set up now.
  const checklists = await checklistsFor(ctx,branchId);
  const equipment = await listEquipment(ctx,branchId);
  const plans = await plansFor(ctx,branchId);
  const byDay = new Map<string,KitchenRecord[]>(); for (const r of records) byDay.set(r.date,[...(byDay.get(r.date)||[]),r]);
  let scheduled = 0, done = 0; const missedByDay:Record<string,number> = {};
  // Count scheduled checks only from the first day this branch recorded anything, so days before HACCP was set up don't count as missed.
  const started = records.reduce((m,r)=>r.date<m?r.date:m,to);
  for (let d=records.length?started:addDays(to,1); d<=to; d=addDays(d,1)) {
    // This day's records plus the next few, so a weekly or monthly task done a day or two late counts as done late.
    const around = Array.from({length:CARRY_DAYS+1},(_,i)=>byDay.get(addDays(d,i))||[]).flat();
    const tasks = buildTasks(d,ctx.now,checklists,equipment,around,hours,plans).filter(t=>!t.carriedFrom&&t.status!=='FUTURE'&&t.status!=='UPCOMING'&&t.status!=='DUE');
    scheduled += tasks.length; done += tasks.filter(t=>t.status==='DONE'||t.status==='DONE_LATE').length;
    const missed = tasks.filter(t=>t.status==='MISSED').length; if (missed) missedByDay[d] = missed;
  }
  const issuesByDay:Record<string,number> = {}; for (const r of current.filter(r=>r.exception)) issuesByDay[r.date] = (issuesByDay[r.date]||0)+1;
  const closed = actions.filter(a=>a.status==='CLOSED'&&a.closedAt);
  const avgCloseDays = closed.length?Math.round(closed.reduce((n,a)=>n+(Date.parse(a.closedAt)-Date.parse(a.openedAt)),0)/closed.length/86400000*10)/10:null;
  const failures = current.filter(r=>r.exception).sort((a,b)=>b.observedAt.localeCompare(a.observedAt)).slice(0,300)
    .map(r=>({record:r,action:actions.find(a=>a.id===r.actionId||a.recordId===r.id)||null}));
  const docs = (await ctx.tx.get(ctx.db.collection(C.documents).limit(500))).docs.map(d=>({...d.data(),id:d.id}) as KitchenDocument).filter(d=>docApplies(d,branchId)&&!d.supersededBy);
  const certificates = docs.filter(d=>d.expiresOn).map(d=>({title:d.title,supplierName:d.supplierName||'',expiresOn:d.expiresOn!})).sort((a,b)=>a.expiresOn.localeCompare(b.expiresOn));
  const manual = (await manualPages(ctx)).filter(p=>!p.archived);
  const flaggedAll = current.filter(r=>r.exception).length;
  audit(ctx,'KS_EHO_REPORT_VIEWED',`${branchId}_${from}_${to}`,branchId,{from,to,records:records.length});
  return {branchName,from,to,period,countedFrom:records.length?started:'',generatedAt:ctx.now,generatedByName:ctx.name,truncated,
    scores:{checksDone:pct(done,scheduled),scheduled,done,withinLimits:pct(current.length-flaggedAll,current.length),records:current.length,flagged:flaggedAll,
      actionsClosed:pct(closed.length,actions.length),actions:actions.length,openActions:actions.filter(a=>a.status==='OPEN').length,avgCloseDays},
    rows,corrections:records.length-current.length,issuesByDay,missedByDay,failures,certificates,documents:docs.length,
    manual:{pages:manual.length,approved:manual.filter(p=>p.status==='APPROVED'||p.approvedVersion>0).length,nextReview:manual.map(p=>p.reviewDue).filter(Boolean).sort()[0]||''}};
}

// ---------- documents ----------
const DOC_MAX_BYTES = 700*1024;
function validFile(body:any) {
  const mime = oneOf(body.mime,{'application/pdf':'','image/jpeg':'','image/png':''},'file type (PDF, JPG or PNG)');
  if (typeof body.base64!=='string' || !body.base64 || body.base64.length>Math.ceil(DOC_MAX_BYTES/3)*4+4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64)) throw new KitchenError('Choose a PDF, JPG or PNG up to 700 KB.');
  const head = atob(body.base64.slice(0,12));
  const ok = mime==='application/pdf'?head.startsWith('%PDF-'):mime==='image/png'?head.charCodeAt(0)===137&&head.slice(1,4)==='PNG':head.charCodeAt(0)===255&&head.charCodeAt(1)===216;
  if (!ok) throw new KitchenError('The file does not match its type. Choose a real PDF, JPG or PNG.');
  return {mime,bytes:Math.floor(body.base64.length*3/4)-(body.base64.endsWith('==')?2:body.base64.endsWith('=')?1:0)};
}
const docApplies = (d:KitchenDocument, branchId:string) => !d.branchIds.length || d.branchIds.includes(branchId);
async function documentList(ctx:Ctx, body:any) {
  const {branchId} = await branchFor(ctx,body.branchId);
  const page = await ctx.tx.get(ctx.db.collection(C.documents).limit(500));
  const docs = page.docs.map(d=>({...d.data(),id:d.id}) as KitchenDocument).filter(d=>docApplies(d,branchId));
  return {documents:docs.sort((a,b)=>a.category.localeCompare(b.category)||a.title.localeCompare(b.title)||b.version-a.version)};
}
async function documentUpload(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const id = `d_${ksId(body.requestId,'Upload')}`;
  if ((await ctx.tx.get(ctx.db.doc(`${C.documents}/${id}`))).exists) throw new KitchenError('This upload was already saved.',409);
  const file = validFile(body);
  const branchIds = [...new Set((Array.isArray(body.branchIds)?body.branchIds:[]).map((b:unknown)=>ksId(b,'Branch')))] as string[];
  for (const b of branchIds) await branchFor(ctx,b);
  if (assignedBranches(ctx.user)!==null && !branchIds.length) throw new KitchenError('Choose the branches this document is for.',403);
  let docKey = id, version = 1, previous:KitchenDocument|undefined;
  if (body.replacesId) {
    const prevId = ksId(body.replacesId,'Document');
    previous = (await ctx.tx.get(ctx.db.doc(`${C.documents}/${prevId}`))).data() as KitchenDocument|undefined;
    if (!previous || previous.supersededBy) throw new KitchenError('Replace the latest version of this document.',409);
    const mine = assignedBranches(ctx.user);
    if (mine!==null && (!previous.branchIds.length || previous.branchIds.some(b=>!mine.includes(b)))) throw new KitchenError('This document is used at branches outside your access.',403);
    docKey = previous.docKey; version = previous.version+1;
  }
  // A standard folder, or the manager's own folder name (Leafe-style custom folders).
  const custom = typeof body.category==='string'?body.category.trim().replace(/\s+/g,' '):'';
  const category = documentCategories.includes(body.category)?body.category:custom?text(custom,'Folder name',40):'Other';
  const supplierName = text(body.supplierName??previous?.supplierName??'','Supplier',120);
  let expiresOn = '';
  if (body.expiresOn!=null && body.expiresOn!=='') {
    if (typeof body.expiresOn!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.expiresOn) || Number.isNaN(Date.parse(`${body.expiresOn}T00:00:00Z`))) throw new KitchenError('Expiry date must be a valid date.');
    expiresOn = body.expiresOn;
  }
  if (category===CERTIFICATE_CATEGORY && !expiresOn) throw new KitchenError('Enter the date this certificate expires.');
  const doc:KitchenDocument = {id,docKey,title:text(body.title,'Title',120,true),category,branchIds,
    fileName:text(body.fileName,'File name',150,true),mime:file.mime,bytes:file.bytes,version,uploadedAt:ctx.now,uploadedByName:ctx.name,supersededBy:'',
    ...(supplierName?{supplierName}:{}),...(expiresOn?{expiresOn}:{})};
  audit(ctx,'KS_DOCUMENT_UPLOADED',id,branchIds[0]||'',{title:doc.title,version,...(expiresOn?{expiresOn}:{})});
  if (previous) ctx.tx.set(ctx.db.doc(`${C.documents}/${previous.id}`),clean({...previous,supersededBy:id}));
  ctx.tx.create(ctx.db.doc(`${C.documents}/${id}`),clean({...doc,uploadedBy:ctx.uid}));
  ctx.tx.create(ctx.db.doc(`${C.files}/${id}`),{base64:body.base64});
  return {document:doc};
}
/**
 * HACCP documents are the same for every location (owner, 7 Dec 2026): the owner or an all-branches manager
 * can make one document, or every document, group-wide. All versions of a document move together.
 */
async function documentShare(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  if (assignedBranches(ctx.user)!==null) throw new KitchenError('Only the owner or an all-branches manager can share documents with every branch.',403);
  const all = (await ctx.tx.get(ctx.db.collection(C.documents).limit(500))).docs.map(d=>({...d.data(),id:d.id}) as KitchenDocument);
  let keys:Set<string>;
  if (body.all===true) keys = new Set(all.filter(d=>d.branchIds.length>0).map(d=>d.docKey));
  else {
    const id = ksId(body.id,'Document');
    const doc = all.find(d=>d.id===id);
    if (!doc) throw new KitchenError('Document not found.',404);
    keys = new Set([doc.docKey]);
  }
  const changed = all.filter(d=>keys.has(d.docKey)&&d.branchIds.length>0);
  for (const d of changed) {
    const {id,...rest} = d;
    ctx.tx.set(ctx.db.doc(`${C.documents}/${id}`),clean({...rest,branchIds:[],sharedAt:ctx.now,sharedBy:ctx.uid}));
  }
  const latest = changed.filter(d=>!d.supersededBy);
  if (latest.length) audit(ctx,'KS_DOCUMENT_SHARED',body.all===true?'all':latest[0].id,'',{documents:latest.length,titles:latest.slice(0,20).map(d=>d.title)});
  return {shared:latest.length};
}
async function documentDownload(ctx:Ctx, body:any) {
  const id = ksId(body.id,'Document');
  const doc = (await ctx.tx.get(ctx.db.doc(`${C.documents}/${id}`))).data() as KitchenDocument|undefined;
  const mine = assignedBranches(ctx.user);
  if (!doc || (mine!==null && doc.branchIds.length>0 && !doc.branchIds.some(b=>mine.includes(b)))) throw new KitchenError('Document not found.',404);
  const file = (await ctx.tx.get(ctx.db.doc(`${C.files}/${id}`))).data();
  return {document:{...doc,id},base64:file?.base64||''};
}

// ---------- allergens (read-only view of Menu & Recipes) ----------
async function allergenMatrix(ctx:Ctx) {
  const page = await ctx.tx.get(ctx.db.collection('menu_recipes').limit(300));
  // A dish counts as reviewed only while its approval stands. Menu & Recipes sets allergenReopenedAt when a linked product or spec changes.
  const reviewed = (r:any) => r.allergenStatus==='reviewed' && !(r.allergenReopenedAt && String(r.allergenReopenedAt)>=String(r.allergenReviewedAt||''));
  const dishes = page.docs.map(d=>({id:d.id,...d.data()} as any)).filter(r=>r.kind==='dish').map(r=>({
    id:r.id,code:String(r.code||''),name:String(r.name||''),category:String(r.category||''),status:r.status==='approved'?'approved':'draft',
    allergenStatus:reviewed(r)?'reviewed':'not_reviewed',allergenReviewedByName:String(r.allergenReviewedByName||''),allergenReviewedAt:String(r.allergenReviewedAt||''),
    allergens:Object.fromEntries(ALLERGENS.map(a=>[a,['CONTAINS','MAY_CONTAIN','FREE'].includes(r.allergens?.[a])&&reviewed(r)?r.allergens[a]:''])),
  })).sort((a,b)=>a.category.localeCompare(b.category)||a.name.localeCompare(b.name));
  return {allergens:ALLERGENS,dishes};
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
/** A supplier from HTOS Orders, for a delivery that was not ordered through HTOS (Leafe-style "pick the supplier"). */
async function supplierFor(ctx:Ctx, value:unknown) {
  const supplierId = ksId(value,'Supplier');
  const supplier = (await ctx.tx.get(ctx.db.doc(`suppliers/${supplierId}`))).data();
  if (!supplier) throw new KitchenError('This supplier was not found.',404);
  if (!hasSupplierScope(ctx.user,supplierId)) throw new KitchenError('This supplier is outside your account’s access.',403);
  return {supplierId,supplierName:String(supplier.name||'')};
}
async function unplannedDeliveryGet(ctx:Ctx, body:any) {
  const {supplierId,supplierName} = await supplierFor(ctx,body.supplierId);
  const {branchId} = await branchFor(ctx,body.branchId);
  const records = (await recordsFor(ctx,branchId,londonDate(ctx.now))).filter(r=>r.type==='DELIVERY_TEMPERATURE'&&r.delivery?.unplanned&&r.delivery.supplierId===supplierId).sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
  const probes = (await listEquipment(ctx,branchId)).filter(e=>e.kind==='PROBE' && e.active).map(e=>({id:e.id,name:e.name}));
  return {orderId:'',supplierId,branchId,supplierName,unplanned:true,lines:[],records,probes,storage:{},limits:await deliveryLimits(ctx),photoRules:(await photoRules(ctx)).byRole};
}
async function photoRules(ctx:Ctx):Promise<{byRole:Record<string,PhotoRule>;version:number;updatedAt:string;updatedByName:string}> {
  const d = (await ctx.tx.get(ctx.db.doc(`${C.settings}/photo_rules`))).data();
  return {byRole:d?.byRole||{},version:d?.version||0,updatedAt:d?.updatedAt||'',updatedByName:d?.updatedByName||''};
}
async function savePhotoRules(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  if (assignedBranches(ctx.user)!==null) throw new KitchenError('Only the owner or an all-branches manager can change the photo rules.',403);
  const current = await photoRules(ctx);
  if (current.version!==body.expectedVersion) throw new KitchenError('The photo rules changed elsewhere. Reopen them before saving.',409);
  const input = body.byRole && typeof body.byRole==='object' ? body.byRole : {};
  const byRole:Record<string,PhotoRule> = {};
  for (const [role,rule] of Object.entries(input).slice(0,40)) { if (!/^[A-Za-z0-9_-]{1,40}$/.test(role)) throw new KitchenError('Role reference is invalid.'); if (rule!=='OPTIONAL') byRole[role] = oneOf(rule,photoRuleLabels,'photo rule') as PhotoRule; }
  const next = {kind:'photo_rules',byRole,version:current.version+1,updatedAt:ctx.now,updatedBy:ctx.uid,updatedByName:ctx.name};
  audit(ctx,'KS_PHOTO_RULES_UPDATED','photo_rules','',{byRole,version:next.version});
  ctx.tx.set(ctx.db.doc(`${C.settings}/photo_rules`),clean(next));
  return {photoRules:next};
}
async function deliveryGet(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  if (!body.orderId) return unplannedDeliveryGet(ctx,body);
  const {orderId,order,lines} = await orderFor(ctx,body.orderId);
  const records = (await ctx.tx.get(ctx.db.collection(C.records).where('orderId','==',orderId).limit(50))).docs.map(d=>({...d.data(),id:d.id}) as KitchenRecord).sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
  const probes = (await listEquipment(ctx,order.branchId)).filter(e=>e.kind==='PROBE' && e.active).map(e=>({id:e.id,name:e.name}));
  const storage = await productStorageFor(ctx,lines);
  return {orderId,branchId:order.branchId,supplierName:order.supplierNameSnapshot||'',lines:lines.map(({lineId,name,productId})=>({lineId,name,product:!!productId})),records,probes,storage,limits:await deliveryLimits(ctx),photoRules:(await photoRules(ctx)).byRole};
}
/**
 * Each product's storage: set on the product (Products › Bulk edit, or corrected by staff at delivery).
 * Before 9.80 it was remembered in ks_product_storage the first time a product was probed; that is still read when the product has none.
 */
async function productStorageFor(ctx:Ctx, lines:{lineId:string;productId:string}[]) {
  const storage:Record<string,ProductStorage> = {};
  for (const line of lines.filter(l=>l.productId)) {
    const product = (await ctx.tx.get(ctx.db.doc(`products/${line.productId}`))).data();
    if (isProductStorage(product?.storage)) { storage[line.lineId] = product!.storage; continue; }
    const tag = (await ctx.tx.get(ctx.db.doc(`${C.storage}/${line.productId}`))).data();
    if (isProductStorage(tag?.storage)) storage[line.lineId] = tag!.storage;
  }
  return storage;
}
/** Staff correct how a product on this delivery is stored (Chilled, Frozen, or no probe needed). It is kept for every later delivery. */
async function deliveryStorage(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  const {orderId,order,lines} = await orderFor(ctx,body.orderId);
  const line = lines.find(l=>l.productId && l.lineId===body.lineId);
  if (!line) throw new KitchenError('This item is not on the order. Reload and try again.');
  if (!isProductStorage(body.storage)) throw new KitchenError('Choose Chilled, Frozen or No probe needed.');
  const ref = ctx.db.doc(`products/${line.productId}`);
  const product = (await ctx.tx.get(ref)).data();
  if (!product) throw new KitchenError('This product is no longer in the catalogue.',404);
  const before = isProductStorage(product.storage)?product.storage:'';
  if (before!==body.storage) {
    ctx.tx.update(ref,{storage:body.storage});
    audit(ctx,'KS_PRODUCT_STORAGE',line.productId,order.branchId,{orderId,product:line.name,before:before?productStorageLabels[before as ProductStorage]:'Not set',after:productStorageLabels[body.storage as ProductStorage]});
  }
  return {lineId:line.lineId,storage:body.storage,byName:ctx.name};
}
async function deliveryRecord(ctx:Ctx, body:any) {
  needs(ctx,'record_kitchen_checks');
  const id = `r_${ksId(body.requestId,'Save')}`;
  const existing = await existingFor(ctx,id);
  if (existing) return {record:existing,duplicate:true};
  ctx.photoRules = (await photoRules(ctx)).byRole;
  // No order: a delivery not ordered in HTOS. Staff name each item themselves.
  const unplanned = !body.orderId;
  const planned = unplanned?null:await orderFor(ctx,body.orderId);
  const supplier = unplanned?await supplierFor(ctx,body.supplierId):null;
  const orderId = planned?.orderId||'';
  const order = planned?.order||{branchId:body.branchId,supplierNameSnapshot:supplier!.supplierName};
  const lines:{lineId:string;name:string;productId:string}[] = planned?planned.lines
    :(Array.isArray(body.lines)?body.lines:[]).slice(0,150).map((l:any,i:number)=>({lineId:`u${i+1}`,name:text(l?.name,`Item ${i+1} name`,80,true),productId:''}));
  if (unplanned && Array.isArray(body.lines)) body.lines = body.lines.map((l:any,i:number)=>({...l,lineId:`u${i+1}`}));
  const {branchId,branchName} = await branchFor(ctx,order.branchId);
  const at = observedAt(body.observedAt,ctx.now);
  ctx.photos = body.photos;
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
    const reasons:string[] = [];
    if (outsideDraft(value,null,storage==='CHILLED'?limits.chilledMax:limits.frozenMax)) reasons.push(`${value}°C is outside the draft ${storageLabels[storage].toLowerCase()} limit (awaiting HACCP approval)`);
    // Receipt details are optional so readings queued offline by an older screen still upload.
    const pick = <T extends string>(v:unknown, options:Record<T,string>, label:string):T|'' => v==null||v===''?'':oneOf(v,options,`${label} for “${line.name}”`);
    const useBy = l.useBy==null||l.useBy===''?'':date(l.useBy);
    const packaging = pick(l.packaging,packagingLabels,'packaging'), thawing = pick(l.thawing,thawingLabels,'thawing check'), decision = pick(l.decision,receiptDecisions,'decision');
    if (packaging && packaging!=='INTACT') reasons.push(`packaging ${packagingLabels[packaging].toLowerCase()}`);
    if (thawing==='SUSPECTED') reasons.push('signs of thawing or refreezing');
    if (decision==='REJECTED'||decision==='HELD') reasons.push(receiptDecisions[decision].toLowerCase());
    if (useBy && useBy<londonDate(at)) reasons.push(`use-by date ${useBy} has passed`);
    // Stage 3: quick condition choices; anything but Good needs follow-up.
    if (l.condition!=null && !Array.isArray(l.condition)) throw new KitchenError(`Choose the condition of “${line.name}”.`);
    const condition = [...new Set((l.condition||[]).map((c:unknown)=>oneOf(c,deliveryConditions,`condition of “${line.name}”`)))] as DeliveryCondition[];
    if (condition.includes('GOOD') && condition.length>1) throw new KitchenError(`“${line.name}” cannot be Good and have a problem.`);
    for (const c of condition.filter(c=>c!=='GOOD')) reasons.push(deliveryConditions[c].toLowerCase());
    const remark = text(l.remark,`Remark for “${line.name}”`,300);
    return {lineId:line.lineId,name:line.name,storage,reading:value,exception:reasons.length>0,batch:text(l.batch,`Batch for “${line.name}”`,60),useBy,packaging,thawing,decision,reasons,
      ...(condition.length?{condition}:{}),...(remark?{remark}:{}),...(l.fromPhoto===true?{fromPhoto:true}:{})};
  });
  // A product probed for the first time keeps that storage type for later deliveries (staff can still change it).
  const tags:Array<{productId:string;storage:Storage}> = [];
  const known = planned?await productStorageFor(ctx,lines):{};
  for (const r of readings) {
    const productId = lines.find(l=>l.lineId===r.lineId)!.productId;
    if (productId && !known[r.lineId] && (await ctx.tx.get(ctx.db.doc(`products/${productId}`))).exists) tags.push({productId,storage:r.storage});
  }
  const record = baseRecord(ctx,id,'DELIVERY_TEMPERATURE',branchId,branchName,at,body,correction);
  Object.assign(record,orderId?{orderId}:{},{delivery:{orderId,supplierName:String(order.supplierNameSnapshot||''),...(supplier?{supplierId:supplier.supplierId,unplanned:true}:{}),probeId,probeName:probe?.name||'',lines:readings,draftChilledMax:limits.chilledMax,draftFrozenMax:limits.frozenMax}});
  record.exceptionReasons = readings.filter(r=>r.exception).map(r=>`${r.name}: ${r.reasons!.join('; ')}.`);
  if (body.concern===true) record.exceptionReasons.push('Staff raised a concern.');
  record.exception = record.exceptionReasons.length>0;
  for (const tag of tags) ctx.tx.update(ctx.db.doc(`products/${tag.productId}`),{storage:tag.storage});
  return {record:finishRecord(ctx,record,branchName,`Delivery from ${record.delivery!.supplierName||'supplier'}: needs follow-up`)};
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
  const draftMin = isMeter(kind)?null:optionalNumber(input.draftMin,'Draft minimum'), draftMax = isMeter(kind)?null:optionalNumber(input.draftMax,'Draft maximum');
  if (draftMin!=null && draftMax!=null && draftMin>draftMax) throw new KitchenError('A draft minimum cannot be above its maximum.');
  const next:Equipment = {id,branchId,name:text(input.name,'Name',80,true),kind,location:text(input.location,'Location',80),active:input.active!==false,
    draftMin,draftMax,checks:isMeter(kind)?[]:validWindows(input.checks||[]),responsibleRole:text(input.responsibleRole,'Responsible role',40),
    departmentId:await departmentId(ctx,input.departmentId),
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
    departmentId:await departmentId(ctx,input.departmentId),
    // '' unlinks the H&T form; an unknown key keeps what was there.
    templateKey:input.templateKey===''?undefined:typeof input.templateKey==='string'&&WORKBOOK_TEMPLATES.some(t=>t.key===input.templateKey)?input.templateKey:current?.templateKey,
    // The uploaded original form this checklist was made from (a document in Documents), kept once set.
    sourceDocId:typeof input.sourceDocId==='string'&&input.sourceDocId?ksId(input.sourceDocId,'Original form'):current?.sourceDocId,
    // HACCP forms section; '' moves it back to "Your other checklists", an unknown value keeps what was there.
    formGroup:input.formGroup===''?undefined:(FORM_GROUPS as readonly string[]).includes(input.formGroup)?input.formGroup:current?.formGroup,
    procedureStatus:PROCEDURE_STATUS,changeNote:text(input.changeNote,'What changed',300,!!current),updatedAt:ctx.now,updatedBy:ctx.uid,updatedByName:ctx.name};
  if (!checklistInScope(ctx.user,next)) throw new KitchenError('Choose the branches this checklist is for. Only the owner can create checklists for every branch.',403);
  audit(ctx,current?'KS_CHECKLIST_UPDATED':'KS_CHECKLIST_ADDED',id,branchIds[0]||'',{name:next.name,version:next.version,changeNote:next.changeNote});
  ctx.tx.set(ref,clean(next));
  ctx.tx.create(ctx.db.doc(`${C.versions}/${id}_v${next.version}`),clean({...next,checklistId:id}));
  return {checklist:next};
}
const weekdays = (value:unknown, label:string):number[] => {
  if (value!=null && !Array.isArray(value)) throw new KitchenError(`${label} must be a list of weekdays.`);
  return [...new Set(((value as unknown[])||[]).filter(d=>Number.isInteger(d)&&(d as number)>=0&&(d as number)<=6))].sort() as number[];
};
/** Cooking methods with their items, and scheduled routines such as calibration and rice pH (stage 2, owner 9 Dec 2026). */
async function savePlan(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const input = body.plan||{};
  const id = ksId(input.id,'Plan');
  const ref = ctx.db.doc(`${C.plans}/${id}`);
  const current = (await ctx.tx.get(ref)).data() as ProcessPlan|undefined;
  if ((current?.version||0)!==body.expectedVersion) throw new KitchenError('This was changed elsewhere. Reopen it before saving.',409);
  if (current && !checklistInScope(ctx.user,current)) throw new KitchenError('This is used at branches outside your access. Ask the owner to change it.',403);
  const use = oneOf(input.use,{COOKING:'',ROUTINE:''},'type') as ProcessPlan['use'];
  const kind = oneOf(input.kind,processKinds,'process') as ProcessKind;
  if (!(use==='COOKING'?COOK_KINDS:ROUTINE_KINDS).includes(kind)) throw new KitchenError(use==='COOKING'?'Choose cooking, reheating, hot holding or cold holding.':'Choose thermometer calibration, pH meter calibration or rice pH.');
  const branchIds = [...new Set((Array.isArray(input.branchIds)?input.branchIds:[]).map((b:unknown)=>ksId(b,'Branch')))] as string[];
  for (const b of branchIds) await branchFor(ctx,b);
  let items:PlanItem[] = [], freeDays:number[] = [], freeMin = FREE_MIN_DEFAULT, schedule = {frequency:'NONE',weekdays:[],monthDay:null,dueFrom:'',dueBy:'',responsibleRole:''} as Schedule, checks:DueWindow[] = [];
  if (use==='COOKING') {
    if (!Array.isArray(input.items) || input.items.length>100) throw new KitchenError('Add up to 100 items.');
    const ids = new Set<string>(), names = new Set<string>();
    freeDays = weekdays(input.freeDays,'Staff choose days');
    items = input.items.map((i:any) => {
      const itemId = ksId(i?.id,'Item'), name = text(i?.name,'Item name',120,true);
      if (ids.has(itemId)) throw new KitchenError('Each item needs its own reference.');
      if (names.has(name.toLowerCase())) throw new KitchenError(`“${name}” is listed twice.`);
      ids.add(itemId); names.add(name.toLowerCase());
      return {id:itemId,name,weekdays:weekdays(i?.weekdays,'Days').filter(d=>!freeDays.includes(d))};
    });
    if (!items.length && !freeDays.length) throw new KitchenError('Add at least one item, or choose a day when staff pick what they cook.');
    freeMin = input.freeMin==null||input.freeMin===''?FREE_MIN_DEFAULT:Number(input.freeMin);
    if (!Number.isInteger(freeMin) || freeMin<1 || freeMin>20) throw new KitchenError('The minimum on staff choose days must be from 1 to 20.');
  } else {
    checks = validWindows(input.checks);
    if (!checks.length) throw new KitchenError('Add a check time.');
    schedule = validSchedule({...input.schedule,dueFrom:checks[0].dueFrom,dueBy:checks[0].dueBy});
    if (schedule.frequency==='NONE') throw new KitchenError('Choose how often this is due.');
    if (schedule.frequency!=='DAILY') checks = checks.slice(0,1);
  }
  const next:ProcessPlan = {id,use,name:text(input.name,'Name',80,true),kind,branchIds,departmentId:await departmentId(ctx,input.departmentId),active:input.active!==false,
    items,freeDays,freeMin,schedule,checks,version:(current?.version||0)+1,updatedAt:ctx.now,updatedBy:ctx.uid,updatedByName:ctx.name};
  if (!checklistInScope(ctx.user,next)) throw new KitchenError('Choose the branches this is for. Only the owner can set it up for every branch.',403);
  audit(ctx,current?'KS_PLAN_UPDATED':'KS_PLAN_ADDED',id,branchIds[0]||'',{name:next.name,use,kind,version:next.version});
  ctx.tx.set(ref,clean(next));
  return {plan:next};
}
/**
 * Copy a checklist to other branches (owner, 7 Dec 2026). Each branch gets its own list it can change later.
 * A branch that already has its own list with the same name and type gets the copied tasks as a new version,
 * so copying twice never leaves two "Opening checklist"s at one branch. Records keep the version they were made with.
 */
async function copyChecklist(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const sourceId = ksId(body.checklistId,'Checklist');
  const requestId = ksId(body.requestId,'Copy');
  if (requestId.length>60) throw new KitchenError('Copy reference is invalid.');
  const source = (await ctx.tx.get(ctx.db.doc(`${C.checklists}/${sourceId}`))).data() as Checklist|undefined;
  if (!source || !source.active) throw new KitchenError('This checklist is no longer in use.',404);
  if (source.branchIds.length && !source.branchIds.some(b=>hasBranchScope(ctx.user,b))) throw new KitchenError('This checklist is outside your account’s access.',403);
  const targets = [...new Set((Array.isArray(body.branchIds)?body.branchIds:[]).map((b:unknown)=>ksId(b,'Branch')))] as string[];
  if (!targets.length) throw new KitchenError('Choose at least one branch to copy to.');
  if (targets.length>60) throw new KitchenError('Choose fewer branches.');
  const all = await listChecklists(ctx);
  const same = (c:Checklist, b:string) => c.active && c.id!==source.id && c.branchIds.length===1 && c.branchIds[0]===b && c.kind===source.kind && (c.departmentId||'')===(source.departmentId||'') && c.name.trim().toLowerCase()===source.name.trim().toLowerCase();
  const out:{branchId:string;branchName:string;checklistId:string;updated:boolean}[] = [];
  for (const [n,target] of targets.entries()) {
    const {branchId,branchName} = await branchFor(ctx,target);
    if (appliesTo(source,branchId)) throw new KitchenError(`${branchName} already uses this checklist.`,409);
    const current = all.find(c=>same(c,branchId));
    const id = current?.id || `${requestId}_${n}`;
    if (!current && (await ctx.tx.get(ctx.db.doc(`${C.checklists}/${id}`))).exists) throw new KitchenError('This copy was already saved.',409);
    const next:Checklist = {id,name:source.name,kind:source.kind,branchIds:[branchId],items:clean(source.items),schedule:clean(source.schedule),active:true,
      version:(current?.version||0)+1,...(source.templateKey?{templateKey:source.templateKey}:{}),...(source.departmentId?{departmentId:source.departmentId}:{}),procedureStatus:PROCEDURE_STATUS,
      changeNote:`Copied from “${source.name}” version ${source.version}`,updatedAt:ctx.now,updatedBy:ctx.uid,updatedByName:ctx.name};
    audit(ctx,current?'KS_CHECKLIST_UPDATED':'KS_CHECKLIST_ADDED',id,branchId,{name:next.name,version:next.version,changeNote:next.changeNote,copiedFrom:source.id});
    ctx.tx.set(ctx.db.doc(`${C.checklists}/${id}`),clean(next));
    ctx.tx.create(ctx.db.doc(`${C.versions}/${id}_v${next.version}`),clean({...next,checklistId:id}));
    out.push({branchId,branchName,checklistId:id,updated:!!current});
  }
  return {copies:out};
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
  const result:Review = {id:recordId,recordId,recordMonth:record.month||record.date?.slice(0,7)||'',branchId:record.branchId,reviewedAt:ctx.now,reviewedBy:ctx.uid,reviewedByName:ctx.name,notes:text(body.notes,'Review notes',1000)};
  audit(ctx,'KS_RECORD_REVIEWED',recordId,record.branchId,{});
  ctx.tx.create(ref,clean(result));
  return {review:result};
}
// Follow-up stages: Open → In progress / On hold → Awaiting review → Closed (or returned to In progress).
// Only someone with review access closes, and never the person who sent it for review.
const STAFF_STAGES:ActionStage[] = ['IN_PROGRESS','ON_HOLD','AWAITING_REVIEW'];
async function actionUpdate(ctx:Ctx, body:any, close:boolean) {
  if (close) needs(ctx,'review_kitchen_records','Manager review access is required to close a corrective action.');
  else needs(ctx,'record_kitchen_checks');
  const id = ksId(body.id,'Corrective action');
  const ref = ctx.db.doc(`${C.actions}/${id}`);
  const action = (await ctx.tx.get(ref)).data() as CorrectiveAction|undefined;
  if (!action || !hasBranchScope(ctx.user,action.branchId)) throw new KitchenError('Corrective action not found.',404);
  if (action.version!==body.expectedVersion) throw new KitchenError('This corrective action changed elsewhere. Reopen it.',409);
  if (action.status!=='OPEN') throw new KitchenError('This corrective action is already closed.',409);
  const current = actionStage(action);
  const note = text(body.text,close?'Outcome':'Note',1000,true);
  let next:CorrectiveAction;
  if (close) {
    if (current!=='AWAITING_REVIEW') throw new KitchenError('Send this action for review before it is closed.',409);
    const sentBy = [...action.events].reverse().find(e=>e.stage==='AWAITING_REVIEW')?.by;
    if (sentBy===ctx.uid) throw new KitchenError('Someone other than the person who sent it for review must close this action.',403);
    next = {...action,id,version:action.version+1,stage:'CLOSED',status:'CLOSED',closedAt:ctx.now,events:[...action.events,{at:ctx.now,by:ctx.uid,byName:ctx.name,kind:'CLOSED',text:note,stage:'CLOSED'}]};
    audit(ctx,'KS_ACTION_CLOSED',id,action.branchId,{recordId:action.recordId});
  } else if (body.stage==='RETURNED') {
    needs(ctx,'review_kitchen_records','Manager review access is required to return an action for more work.');
    if (current!=='AWAITING_REVIEW') throw new KitchenError('Only an action awaiting review can be returned.',409);
    next = {...action,id,version:action.version+1,stage:'IN_PROGRESS',events:[...action.events,{at:ctx.now,by:ctx.uid,byName:ctx.name,kind:'RETURNED',text:note,stage:'IN_PROGRESS'}]};
    audit(ctx,'KS_ACTION_RETURNED',id,action.branchId,{recordId:action.recordId});
  } else {
    const stage = body.stage==null||body.stage===''?current:oneOf(body.stage,actionStages,'stage') as ActionStage;
    if (stage!==current && !STAFF_STAGES.includes(stage)) throw new KitchenError('Choose In progress, On hold or Awaiting review.');
    if (stage!==current && current==='AWAITING_REVIEW') throw new KitchenError('This action is waiting for review. A reviewer can close it or return it for more work.',409);
    next = {...action,id,version:action.version+1,stage,events:[...action.events,stage===current?{at:ctx.now,by:ctx.uid,byName:ctx.name,kind:'NOTE',text:note}:{at:ctx.now,by:ctx.uid,byName:ctx.name,kind:'STAGE',text:note,stage}]};
    if (stage!==current) audit(ctx,'KS_ACTION_STAGE',id,action.branchId,{from:current,to:stage});
  }
  ctx.tx.set(ref,clean(next));
  return {action:next};
}

// ---------- HACCP manual (company-wide pages, versioned, signed off by the owner or a GM) ----------
function manualEditor(ctx:Ctx) {
  needs(ctx,'manage_kitchen_safety','Only the owner or a GM can change the HACCP manual.');
  if (!MANUAL_EDITOR_ROLES.includes(String(ctx.user.role||''))) throw new KitchenError('Only the owner or a GM can change the HACCP manual.',403);
}
const canEditManual = (ctx:Ctx) => allowed(ctx,'manage_kitchen_safety') && MANUAL_EDITOR_ROLES.includes(String(ctx.user.role||''));
function reviewDate(value:unknown):string {
  if (value==null || value==='') return '';
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new KitchenError('Review date must be a valid date.');
  return value;
}
async function manualPages(ctx:Ctx):Promise<ManualPage[]> {
  const page = await ctx.tx.get(ctx.db.collection(C.manual).limit(300));
  return page.docs.map(d=>({...d.data(),id:d.id}) as ManualPage).sort((a,b)=>a.order-b.order||a.title.localeCompare(b.title));
}
function writeManual(ctx:Ctx, page:ManualPage, create:boolean) {
  const ref = ctx.db.doc(`${C.manual}/${page.id}`);
  if (create) ctx.tx.create(ref,clean(page)); else ctx.tx.set(ref,clean(page));
  // Versions are never overwritten: a second save of the same version fails the transaction.
  ctx.tx.create(ctx.db.doc(`${C.manualVersions}/${page.id}_v${page.version}`),clean({...page,pageId:page.id,savedBy:ctx.uid}));
}
async function manualStart(ctx:Ctx) {
  manualEditor(ctx);
  if ((await manualPages(ctx)).length) throw new KitchenError('The HACCP manual has already been loaded.',409);
  const pages = STARTER_MANUAL.map(s=>({id:s.id,chapter:s.chapter,title:s.title,order:s.order,body:s.body,links:s.links.filter(l=>manualFormLinks.includes(l as ManualFormLink)) as ManualFormLink[],
    reviewNotes:s.reviewNotes,suggestions:splitSuggestions(s.reviewNotes).map((text,i)=>({id:`s${i+1}`,text,status:'OPEN',note:'',byName:'',at:''})),
    changeReason:'Loaded from the August 2026 manual',status:'DRAFT',version:1,archived:false,updatedAt:ctx.now,updatedByName:ctx.name,approvedVersion:0,approvedAt:'',approvedByName:'',reviewDue:'',sourcePages:s.sourcePages}) as ManualPage);
  for (const p of pages) writeManual(ctx,p,true);
  audit(ctx,'KS_MANUAL_LOADED','manual','',{pages:pages.length,source:'Hare & Tortoise HACCP Food Safety Manual, Aug 2026'});
  return {pages};
}
async function manualSave(ctx:Ctx, body:any) {
  manualEditor(ctx);
  const input = body.page||{};
  const expected = Number(body.expectedVersion);
  if (!Number.isInteger(expected) || expected<0) throw new KitchenError('Reload the manual and try again.');
  const id = expected===0 ? `m_${ksId(body.requestId,'Save')}` : ksId(input.id,'Manual page');
  const snap = await ctx.tx.get(ctx.db.doc(`${C.manual}/${id}`));
  const current = snap.exists ? {...snap.data(),id} as ManualPage : undefined;
  if (expected===0 && current) throw new KitchenError('This page was already saved.',409);
  if (expected>0 && (!current || current.version!==expected)) throw new KitchenError('Someone else changed this page. Reload it and try again.',409);
  const links = [...new Set(Array.isArray(input.links)?input.links:[])];
  if (links.some(l=>!manualFormLinks.includes(l as ManualFormLink))) throw new KitchenError('Choose forms from the list.');
  const changeReason = text(input.changeReason,'Reason for the change',MANUAL_LIMITS.reason) || (current?'':'New page');
  if (!changeReason) throw new KitchenError('Say briefly why you changed this page.');
  const suggestions = manualSuggestions(ctx,input,current);
  const order = input.order==null||input.order==='' ? (current?.order ?? 10000) : Number(input.order);
  if (!Number.isFinite(order) || order<0 || order>100000) throw new KitchenError('Order must be a number from 0 to 100000.');
  const page:ManualPage = {
    id,chapter:text(input.chapter,'Chapter',MANUAL_LIMITS.chapter,true),title:text(input.title,'Title',MANUAL_LIMITS.title,true),order,
    body:text(input.body,'Page text',MANUAL_LIMITS.body),links:links as ManualFormLink[],reviewNotes:suggestionsToNotes(suggestions).slice(0,MANUAL_LIMITS.notes),suggestions,changeReason,
    // Any change needs a new sign-off. The last approved version stays in the history.
    status:'DRAFT',version:(current?.version||0)+1,archived:input.archived===true,updatedAt:ctx.now,updatedByName:ctx.name,
    approvedVersion:current?.approvedVersion||0,approvedAt:current?.approvedAt||'',approvedByName:current?.approvedByName||'',
    reviewDue:reviewDate(input.reviewDue),sourcePages:current?.sourcePages||[],
    approvedChapter:current?.approvedChapter||'',approvedTitle:current?.approvedTitle||'',approvedBody:current?.approvedBody||'',changeLog:current?.changeLog||[],
    ccps:input.ccps==null?(current?.ccps||[]):ccpRows(input.ccps),readBy:readByValue(input.readBy??current?.readBy),updatedById:ctx.uid,
  };
  writeManual(ctx,page,!current);
  audit(ctx,current?'KS_MANUAL_PAGE_CHANGED':'KS_MANUAL_PAGE_ADDED',id,'',{title:page.title,version:page.version,archived:page.archived});
  return {page};
}
/** Suggested updates sent by the editor. Who changed an item, and when, is set here, never by the browser. */
function manualSuggestions(ctx:Ctx, input:any, current?:ManualPage):ManualSuggestion[] {
  const before = current ? pageSuggestions(current) : [];
  if (input.suggestions==null) {
    // An older screen sent the single note: keep the items that are still in it.
    const notes = text(input.reviewNotes,'Suggested updates',MANUAL_LIMITS.notes);
    return notes===suggestionsToNotes(before) ? before : splitSuggestions(notes).map((t,i)=>({id:`s${Date.now()}_${i}`,text:t,status:'OPEN',note:'',byName:ctx.name,at:ctx.now}));
  }
  if (!Array.isArray(input.suggestions) || input.suggestions.length>SUGGESTION_LIMITS.count) throw new KitchenError(`Keep suggested updates to ${SUGGESTION_LIMITS.count} or fewer.`);
  const seen = new Set<string>();
  return input.suggestions.map((s:any)=>{
    const id = String(s?.id||'');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id)) throw new KitchenError('Suggested update reference is invalid.');
    seen.add(id);
    const status = suggestionStatuses.includes(s.status) ? s.status as ManualSuggestion['status'] : (()=>{throw new KitchenError('Suggested update status is invalid.');})();
    const note = text(s.note,'Note',SUGGESTION_LIMITS.note);
    if (status==='SKIPPED' && !note) throw new KitchenError('Say why a suggested update is skipped.');
    const old = before.find(b=>b.id===id);
    const itemText = old ? old.text : text(s.text,'Suggested update',SUGGESTION_LIMITS.text,true);
    const changed = !old || old.status!==status || old.note!==note;
    return {id,text:itemText,status,note,byName:changed?ctx.name:old.byName,at:changed?ctx.now:old.at};
  });
}
function ccpRows(value:unknown):CcpRow[] {
  if (!Array.isArray(value) || value.length>CCP_LIMITS.rows) throw new KitchenError(`Keep the CCP table to ${CCP_LIMITS.rows} rows or fewer.`);
  const seen = new Set<string>();
  return value.map((r:any)=>{
    const id = String(r?.id||'');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id)) throw new KitchenError('CCP row reference is invalid.');
    seen.add(id);
    const record = r.record ? String(r.record) : '';
    if (record && !manualFormLinks.includes(record as ManualFormLink)) throw new KitchenError('Choose CCP records from the list.');
    const row:any = {id,record};
    for (const f of CCP_FIELDS) row[f.key] = text(r[f.key],`CCP ${f.label.toLowerCase()}`,CCP_LIMITS.field);
    if (!row.step) throw new KitchenError('Each CCP row needs a step.');
    return row as CcpRow;
  });
}
function readByValue(value:unknown):ManualReadBy {
  if (value==null || value==='') return '';
  if (value!=='ALL' && value!=='MANAGERS') throw new KitchenError('Choose who must read this page.');
  return value;
}
async function manualSettings(ctx:Ctx):Promise<ManualSettings> {
  const d = (await ctx.tx.get(ctx.db.doc(`${C.settings}/manual`))).data();
  return {twoPerson:d?.twoPerson===true,version:d?.version||0,updatedAt:d?.updatedAt||'',updatedByName:d?.updatedByName||''};
}
/** Reads for one approval. Every read happens before any write, as Firestore transactions need. */
async function prepareApproval(ctx:Ctx, item:any, reviewDue:string, settings:ManualSettings):Promise<ManualPage> {
  const id = ksId(item.id,'Manual page');
  const snap = await ctx.tx.get(ctx.db.doc(`${C.manual}/${id}`));
  const current = snap.exists ? {...snap.data(),id} as ManualPage : undefined;
  if (!current) throw new KitchenError('Manual page not found.',404);
  if (current.version!==Number(item.expectedVersion)) throw new KitchenError(`“${current.title}” changed since you opened it. Read the latest version before approving.`,409);
  if (current.status==='APPROVED') throw new KitchenError(`“${current.title}” is already approved.`,409);
  if (current.archived) throw new KitchenError(`Restore “${current.title}” before approving it.`);
  if (settings.twoPerson && current.updatedById===ctx.uid) throw new KitchenError(`You wrote the latest change to “${current.title}”. Someone else must approve it.`,403);
  // Reasons given for every version since the last sign-off go into the change log.
  const saved = await ctx.tx.get(ctx.db.collection(C.manualVersions).where('pageId','==',id).limit(200));
  const reasons = saved.docs.map(d=>d.data() as ManualPage).filter(v=>v.version>(current.approvedVersion||0)&&v.version<=current.version)
    .sort((a,b)=>a.version-b.version).map(v=>String(v.changeReason||'').trim()).filter(Boolean);
  const changeLog = [...(current.changeLog||[]),{version:current.version,approvedAt:ctx.now,approvedByName:ctx.name,reasons:[...new Set(reasons)].slice(0,20)}].slice(-MANUAL_LIMITS.changeLog);
  return {...current,status:'APPROVED',approvedVersion:current.version,approvedAt:ctx.now,approvedByName:ctx.name,reviewDue,
    approvedChapter:current.chapter,approvedTitle:current.title,approvedBody:current.body,changeLog};
}
function futureReviewDate(value:unknown, ctx:Ctx) {
  const reviewDue = reviewDate(value);
  if (!reviewDue || reviewDue<=ctx.now.slice(0,10)) throw new KitchenError('Set a next review date in the future.');
  return reviewDue;
}
async function manualApprove(ctx:Ctx, body:any) {
  manualEditor(ctx);
  const reviewDue = futureReviewDate(body.reviewDue,ctx);
  const page = await prepareApproval(ctx,body,reviewDue,await manualSettings(ctx));
  // Approval is recorded on the current page and in the audit log; the version snapshot keeps the text that was approved.
  ctx.tx.set(ctx.db.doc(`${C.manual}/${page.id}`),clean(page));
  audit(ctx,'KS_MANUAL_PAGE_APPROVED',page.id,'',{title:page.title,version:page.version,reviewDue});
  return {page};
}
/** Sign off several pages of a chapter at once. Each page still gets its own approval and change log entry. */
async function manualApproveMany(ctx:Ctx, body:any) {
  manualEditor(ctx);
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length || items.length>40) throw new KitchenError('Choose from 1 to 40 pages to approve.');
  if (new Set(items.map((i:any)=>i?.id)).size!==items.length) throw new KitchenError('Each page can only be approved once.');
  const reviewDue = futureReviewDate(body.reviewDue,ctx), settings = await manualSettings(ctx);
  const pages:ManualPage[] = [];
  for (const item of items) pages.push(await prepareApproval(ctx,item,reviewDue,settings));
  for (const page of pages) { ctx.tx.set(ctx.db.doc(`${C.manual}/${page.id}`),clean(page)); audit(ctx,'KS_MANUAL_PAGE_APPROVED',page.id,'',{title:page.title,version:page.version,reviewDue,together:pages.length}); }
  return {pages};
}
async function manualSettingsSave(ctx:Ctx, body:any) {
  manualEditor(ctx);
  const current = await manualSettings(ctx);
  if (current.version!==Number(body.expectedVersion)) throw new KitchenError('These settings changed. Reload and try again.',409);
  const next:ManualSettings = {twoPerson:body.twoPerson===true,version:current.version+1,updatedAt:ctx.now,updatedByName:ctx.name};
  ctx.tx.set(ctx.db.doc(`${C.settings}/manual`),clean(next));
  audit(ctx,'KS_MANUAL_SETTINGS_CHANGED','manual','',{twoPerson:next.twoPerson});
  return {settings:next};
}

// ---------- read and sign ----------
async function manualSign(ctx:Ctx, body:any) {
  const id = ksId(body.id,'Manual page');
  const page = (await ctx.tx.get(ctx.db.doc(`${C.manual}/${id}`))).data() as ManualPage|undefined;
  if (!page || page.archived) throw new KitchenError('Manual page not found.',404);
  if (!page.approvedVersion) throw new KitchenError('Only approved pages can be signed.');
  if (Number(body.version)!==page.approvedVersion) throw new KitchenError('A newer approved version of this page is available. Read it before signing.',409);
  if (!mustRead(page.readBy,String(ctx.user.role||''))) throw new KitchenError('This page is not on your reading list.');
  const read = {pageId:id,uid:ctx.uid,name:ctx.name,role:String(ctx.user.role||''),version:page.approvedVersion,at:ctx.now};
  ctx.tx.set(ctx.db.doc(`${C.manualReads}/${id}_${ctx.uid}`),read);
  audit(ctx,'KS_MANUAL_PAGE_SIGNED',id,'',{title:page.title,version:page.approvedVersion});
  return {read};
}
async function manualReadStatus(ctx:Ctx, body:any) {
  manualEditor(ctx);
  const id = ksId(body.id,'Manual page');
  const page = (await ctx.tx.get(ctx.db.doc(`${C.manual}/${id}`))).data() as ManualPage|undefined;
  if (!page) throw new KitchenError('Manual page not found.',404);
  const reads = (await ctx.tx.get(ctx.db.collection(C.manualReads).where('pageId','==',id).limit(500))).docs.map(d=>d.data());
  const users = (await ctx.tx.get(ctx.db.collection('users').where('active','==',true).limit(500))).docs
    .map(d=>({id:d.id,...d.data()} as any)).filter(u=>checkUserActionPermission(u,'view_kitchen_safety',ctx.roles)&&mustRead(page.readBy,String(u.role||'')));
  return {people:users.map(u=>{const r = reads.find(x=>x.uid===u.id);return {name:String(u.displayName||u.username||'HTOS user'),role:String(u.role||''),signedVersion:r?.version||0,signedAt:r?.at||''};})
    .sort((a,b)=>a.name.localeCompare(b.name)),approvedVersion:page.approvedVersion||0};
}

// ---------- reviews ----------
function reviewEditor(ctx:Ctx) { manualEditor(ctx); }
async function manualReviews(ctx:Ctx) {
  manualEditor(ctx);
  const docs = (await ctx.tx.get(ctx.db.collection(C.manualReviews).limit(200))).docs.map(d=>({...d.data(),id:d.id}) as ManualReview);
  return {reviews:docs.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))};
}
async function manualReviewSave(ctx:Ctx, body:any) {
  reviewEditor(ctx);
  const input = body.review||{}, expected = Number(body.expectedVersion);
  if (!Number.isInteger(expected) || expected<0) throw new KitchenError('Reload the reviews and try again.');
  const id = expected===0 ? `r_${ksId(body.requestId,'Save')}` : ksId(input.id,'Review');
  const snap = await ctx.tx.get(ctx.db.doc(`${C.manualReviews}/${id}`));
  const current = snap.exists ? {...snap.data(),id} as ManualReview : undefined;
  if (expected===0 && current) throw new KitchenError('This review was already saved.',409);
  if (expected>0 && (!current || current.version!==expected)) throw new KitchenError('Someone else changed this review. Reload it and try again.',409);
  if (current?.status==='CLOSED') throw new KitchenError('This review is closed.');
  const trigger = input.trigger as ReviewTrigger;
  if (!(trigger in REVIEW_TRIGGERS)) throw new KitchenError('Choose why the manual is being reviewed.');
  const pageIds = [...new Set(Array.isArray(input.pageIds)?input.pageIds:[])].map(v=>ksId(v,'Manual page')).slice(0,300);
  const answers:Record<string,'YES'|'NO'|'NA'> = {};
  for (const q of REVIEW_QUESTIONS) { const a = input.answers?.[q.id]; if (a==null||a==='') continue; if (!['YES','NO','NA'].includes(a)) throw new KitchenError('Answer each question yes, no or not applicable.'); answers[q.id] = a; }
  const items = Array.isArray(input.actions) ? input.actions : [];
  if (items.length>REVIEW_LIMITS.actions) throw new KitchenError(`Keep actions to ${REVIEW_LIMITS.actions} or fewer.`);
  const seen = new Set<string>();
  const actions = items.map((a:any)=>{
    const aid = String(a?.id||'');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(aid) || seen.has(aid)) throw new KitchenError('Action reference is invalid.');
    seen.add(aid);
    const due = reviewDate(a.due), done = a.done===true, old = current?.actions.find(x=>x.id===aid);
    const changed = !old || old.done!==done;
    return {id:aid,text:text(a.text,'Action',REVIEW_LIMITS.action,true),owner:text(a.owner,'Action owner',REVIEW_LIMITS.owner,true),due,done,
      doneAt:done?(changed?ctx.now:old!.doneAt):'',doneByName:done?(changed?ctx.name:old!.doneByName):''};
  });
  const review:ManualReview = {id,trigger,title:text(input.title,'Review title',REVIEW_LIMITS.title,true),details:text(input.details,'What changed',REVIEW_LIMITS.details),pageIds,answers,
    people:text(input.people,'Who took part',REVIEW_LIMITS.people),findings:text(input.findings,'What the review found',REVIEW_LIMITS.findings),actions,status:'OPEN',
    createdAt:current?.createdAt||ctx.now,createdByName:current?.createdByName||ctx.name,closedAt:'',closedByName:'',closeNote:'',version:(current?.version||0)+1,updatedAt:ctx.now,updatedByName:ctx.name};
  if (current) ctx.tx.set(ctx.db.doc(`${C.manualReviews}/${id}`),clean(review)); else ctx.tx.create(ctx.db.doc(`${C.manualReviews}/${id}`),clean(review));
  audit(ctx,current?'KS_MANUAL_REVIEW_CHANGED':'KS_MANUAL_REVIEW_STARTED',id,'',{trigger,title:review.title});
  return {review};
}
async function manualReviewClose(ctx:Ctx, body:any) {
  reviewEditor(ctx);
  const id = ksId(body.id,'Review');
  const snap = await ctx.tx.get(ctx.db.doc(`${C.manualReviews}/${id}`));
  const current = snap.exists ? {...snap.data(),id} as ManualReview : undefined;
  if (!current) throw new KitchenError('Review not found.',404);
  if (current.version!==Number(body.expectedVersion)) throw new KitchenError('Someone else changed this review. Reload it and try again.',409);
  if (current.status==='CLOSED') throw new KitchenError('This review is already closed.',409);
  const closeNote = text(body.closeNote,'Closing note',REVIEW_LIMITS.closeNote);
  if (!current.people) throw new KitchenError('Say who took part before closing the review.');
  if (!current.findings) throw new KitchenError('Write what the review found before closing it.');
  const open = current.actions.filter(a=>!a.done).length;
  if (open && !closeNote) throw new KitchenError(`${open} action${open===1?' is':'s are'} not done. Finish them, or say in the closing note why the review can close.`);
  const review:ManualReview = {...current,status:'CLOSED',closedAt:ctx.now,closedByName:ctx.name,closeNote,version:current.version+1,updatedAt:ctx.now,updatedByName:ctx.name};
  ctx.tx.set(ctx.db.doc(`${C.manualReviews}/${id}`),clean(review));
  audit(ctx,'KS_MANUAL_REVIEW_CLOSED',id,'',{trigger:review.trigger,openActions:open});
  return {review};
}

// ---------- branch sections ----------
async function manualBranchNotes(ctx:Ctx, body:any) {
  const {branchId} = await branchFor(ctx,body.branchId);
  const notes = (await ctx.tx.get(ctx.db.collection(C.manualBranch).where('branchId','==',branchId).limit(300))).docs.map(d=>({...d.data(),id:d.id}) as ManualBranchNote);
  // Staff see only the approved wording; the owner, GMs and branch managers also see drafts.
  const editor = allowed(ctx,'manage_kitchen_safety');
  return {notes:editor?notes:notes.filter(n=>n.approvedText).map(n=>({...n,text:n.approvedText,status:'APPROVED'})),canEdit:editor,canApprove:canEditManual(ctx)};
}
async function manualBranchSave(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety','Only managers with HACCP setup access can write a branch section.');
  const {branchId,branchName} = await branchFor(ctx,body.branchId);
  const pageId = ksId(body.pageId,'Manual page');
  const page = (await ctx.tx.get(ctx.db.doc(`${C.manual}/${pageId}`))).data();
  if (!page) throw new KitchenError('Manual page not found.',404);
  const id = `${pageId}_${branchId}`, snap = await ctx.tx.get(ctx.db.doc(`${C.manualBranch}/${id}`));
  const current = snap.exists ? {...snap.data(),id} as ManualBranchNote : undefined;
  if ((current?.version||0)!==Number(body.expectedVersion)) throw new KitchenError('Someone else changed this branch section. Reload it and try again.',409);
  const note:ManualBranchNote = {id,pageId,branchId,branchName,text:text(body.text,'Branch section',BRANCH_NOTE_LIMIT),status:'DRAFT',version:(current?.version||0)+1,
    updatedAt:ctx.now,updatedByName:ctx.name,updatedById:ctx.uid,approvedText:current?.approvedText||'',approvedAt:current?.approvedAt||'',approvedByName:current?.approvedByName||''};
  ctx.tx.set(ctx.db.doc(`${C.manualBranch}/${id}`),clean(note));
  audit(ctx,'KS_MANUAL_BRANCH_SECTION_CHANGED',pageId,branchId,{version:note.version});
  return {note};
}
async function manualBranchApprove(ctx:Ctx, body:any) {
  manualEditor(ctx);
  const {branchId} = await branchFor(ctx,body.branchId);
  const pageId = ksId(body.pageId,'Manual page'), id = `${pageId}_${branchId}`;
  const snap = await ctx.tx.get(ctx.db.doc(`${C.manualBranch}/${id}`));
  const current = snap.exists ? {...snap.data(),id} as ManualBranchNote : undefined;
  if (!current) throw new KitchenError('Branch section not found.',404);
  if (current.version!==Number(body.expectedVersion)) throw new KitchenError('This branch section changed. Read it again before approving.',409);
  if (current.status==='APPROVED') throw new KitchenError('This branch section is already approved.',409);
  if ((await manualSettings(ctx)).twoPerson && current.updatedById===ctx.uid) throw new KitchenError('You wrote this branch section. Someone else must approve it.',403);
  const note:ManualBranchNote = {...current,status:'APPROVED',approvedText:current.text,approvedAt:ctx.now,approvedByName:ctx.name};
  ctx.tx.set(ctx.db.doc(`${C.manualBranch}/${id}`),clean(note));
  audit(ctx,'KS_MANUAL_BRANCH_SECTION_APPROVED',pageId,branchId,{version:note.version});
  return {note};
}

// ---------- comments ----------
async function manualComments(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const pageId = ksId(body.pageId,'Manual page');
  const docs = (await ctx.tx.get(ctx.db.collection(C.manualComments).where('pageId','==',pageId).limit(200))).docs.map(d=>({...d.data(),id:d.id}) as ManualComment);
  return {comments:docs.sort((a,b)=>a.at.localeCompare(b.at))};
}
async function manualComment(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety','Only managers with HACCP setup access can comment on the manual.');
  const pageId = ksId(body.pageId,'Manual page'), id = `c_${ksId(body.requestId,'Comment')}`;
  if (!(await ctx.tx.get(ctx.db.doc(`${C.manual}/${pageId}`))).exists) throw new KitchenError('Manual page not found.',404);
  const comment:ManualComment = {id,pageId,text:text(body.text,'Comment',COMMENT_LIMIT,true),byName:ctx.name,byId:ctx.uid,at:ctx.now,resolved:false,resolvedAt:'',resolvedByName:''};
  ctx.tx.create(ctx.db.doc(`${C.manualComments}/${id}`),clean(comment));
  audit(ctx,'KS_MANUAL_COMMENT_ADDED',pageId,'',{comment:id});
  return {comment};
}
async function manualCommentResolve(ctx:Ctx, body:any) {
  needs(ctx,'manage_kitchen_safety');
  const id = ksId(body.id,'Comment');
  const current = (await ctx.tx.get(ctx.db.doc(`${C.manualComments}/${id}`))).data() as ManualComment|undefined;
  if (!current) throw new KitchenError('Comment not found.',404);
  if (current.resolved) throw new KitchenError('This comment is already resolved.',409);
  if (current.byId!==ctx.uid && !canEditManual(ctx)) throw new KitchenError('Only the person who wrote it, the owner or a GM can resolve this comment.',403);
  const comment = {...current,resolved:true,resolvedAt:ctx.now,resolvedByName:ctx.name};
  ctx.tx.set(ctx.db.doc(`${C.manualComments}/${id}`),clean(comment));
  return {comment};
}
async function manualVersions(ctx:Ctx, body:any) {
  const id = ksId(body.id,'Manual page');
  const page = await ctx.tx.get(ctx.db.collection(C.manualVersions).where('pageId','==',id).limit(200));
  return {versions:page.docs.map(d=>{const {savedBy:_s,...v} = d.data() as any;return v;}).sort((a:any,b:any)=>b.version-a.version)};
}

async function setupProgress(ctx:Ctx, branchId:string) {
  const page = await ctx.tx.get(ctx.db.collection(C.records).where('branchId','==',branchId).limit(1));
  return {hasRecords:page.size>0};
}

export async function kitchenAction(db:Firestore, uid:string, body:any, now=()=>new Date().toISOString(), formReader:FormReader=defaultFormReader, temperatureReader:TemperatureReader=defaultTemperatureReader) {
  // T1 (12 Dec 2026): handwritten delivery temperatures read from the invoice photo. Outside the HACCP transaction; saves only the day's count.
  if (body?.action==='ks-delivery-read-temperatures') {
    try { return await readDeliveryTemperatures(db,uid,body,temperatureReader,now); }
    catch (e) { if (e instanceof TemperatureReadError) throw new KitchenError(e.message,e.status); throw e; }
  }
  // "Upload a form" (U2): the AI read runs outside the HACCP transaction and saves nothing but the day's read count.
  if (body?.action==='ks-form-read') {
    try { return {draft:await draftChecklistFromForm(db,uid,body,formReader,now)}; }
    catch (e) { if (e instanceof FormReadError) throw new KitchenError(e.message,e.status); throw e; }
  }
  const supported = ['ks-setup','ks-today','ks-missed','ks-records','ks-record-get','ks-record','ks-review','ks-actions','ks-action-note','ks-action-close',
    'ks-equipment-save','ks-checklist-save','ks-plan-save','ks-photo-rules-save','ks-checklist-copy','ks-checklist-versions','ks-limits-save','ks-delivery-get','ks-delivery-record','ks-delivery-storage',
    'ks-cooling-active','ks-cooling-stop','ks-process-limits-save','ks-dashboard','ks-scores','ks-export','ks-eho','ks-doc-list','ks-doc-upload','ks-doc-download','ks-doc-share','ks-allergens','ks-photo','ks-reminders-save','ks-manual-list','ks-manual-start','ks-manual-save','ks-manual-approve','ks-manual-versions',
    'ks-manual-approve-many','ks-manual-settings-save','ks-manual-sign','ks-manual-read-status','ks-manual-reviews','ks-manual-review-save','ks-manual-review-close',
    'ks-manual-branch-notes','ks-manual-branch-save','ks-manual-branch-approve','ks-manual-comments','ks-manual-comment','ks-manual-comment-resolve','ks-push-key','ks-push-subscribe','ks-push-unsubscribe'];
  if (!body || !supported.includes(body.action)) throw new KitchenError('Unknown HACCP action.');
  const action = body.action as string;
  return db.runTransaction(async tx => {
    const profile = (await tx.get(db.doc(`users/${uid}`))).data();
    const roles = (await tx.get(db.doc('settings/role_permissions'))).data()?.map || {};
    // Staff with Orders ticked record delivery temperatures inside Orders without HACCP ticked.
    const raw = {...profile,id:uid} as AuthenticatedUser;
    const user = DELIVERY_TEMPERATURE_ACTIONS.includes(action) ? deliveryTemperatureUser(raw) : raw;
    const ctx:Ctx = {db,tx,uid,user,roles,name:String(profile?.displayName||profile?.username||'HTOS user'),now:now(),audits:[]};
    needs(ctx,'view_kitchen_safety');
    let result:any;
    if (action==='ks-setup') {
      const {branchId,day:hours} = await branchFor(ctx,body.branchId);
      const checklists = await checklistsFor(ctx,branchId);
      result = {photoRules:await photoRules(ctx),plans:await plansFor(ctx,branchId),departments:await departmentsFor(ctx,hours),hours,equipment:await listEquipment(ctx,branchId),checklists,limits:await deliveryLimits(ctx),processLimits:await processLimits(ctx),reminders:await reminders(ctx,branchId),
        // For the setup guide ("take your first record"): one document read, never the whole history.
        ...await setupProgress(ctx,branchId),
        permissions:['view_kitchen_safety','record_kitchen_checks','review_kitchen_records','manage_kitchen_safety'].filter(p=>allowed(ctx,p))};
    }
    else if (action==='ks-today') {
      const {branchId,day:hours} = await branchFor(ctx,body.branchId);
      const day = date(body.date);
      const checklists = await checklistsFor(ctx,branchId);
      const equipment = await listEquipment(ctx,branchId);
      const plans = await plansFor(ctx,branchId);
      const records = await recordsForTasks(ctx,branchId,day,checklists,plans);
      const open = await ctx.tx.get(db.collection(C.actions).where('branchId','==',branchId).where('status','==','OPEN').limit(100));
      result = {date:day,now:ctx.now,tasks:buildTasks(day,ctx.now,checklists,equipment,records,hours,plans),openActions:open.size,
        recordCount:records.filter(r=>r.date===day).length,closed:branchClosed(hours,day),closesAt:closingTime(hours,day)};
    }
    else if (action==='ks-missed') {
      // "Missed records" (Leafe-style): each of the last 7 days with the scheduled checks that were never recorded.
      // Uses today's checklists and equipment, so a check added this week also shows on earlier days.
      const {branchId,day:hours} = await branchFor(ctx,body.branchId);
      const checklists = await checklistsFor(ctx,branchId);
      const equipment = await listEquipment(ctx,branchId);
      const plans = await plansFor(ctx,branchId);
      const end = londonDate(ctx.now);
      const days = [];
      // One read for the week. Weekly and monthly tasks done a day or two late count as done late, not missed.
      const all = await recordsOnDays(ctx,branchId,Array.from({length:7},(_,i)=>addDays(end,i-6)));
      for (let i=6;i>=0;i--) {
        const day = addDays(end,-i);
        if (branchClosed(hours,day)) { days.push({date:day,missed:[],done:0,total:0,closed:true}); continue; }
        const tasks = buildTasks(day,ctx.now,checklists,equipment,all,hours,plans).filter(t=>!t.carriedFrom);
        days.push({date:day,missed:tasks.filter(t=>t.status==='MISSED'||t.status==='OVERDUE').map(t=>({key:t.slot,title:t.title,status:t.status,dueBy:t.dueBy||''})),done:tasks.filter(t=>t.status==='DONE'||t.status==='DONE_LATE').length,total:tasks.length});
      }
      result = {days};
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
    else if (action==='ks-delivery-storage') result = await deliveryStorage(ctx,body);
    else if (action==='ks-review') result = await review(ctx,body);
    else if (action==='ks-action-note') result = await actionUpdate(ctx,body,false);
    else if (action==='ks-action-close') result = await actionUpdate(ctx,body,true);
    else if (action==='ks-equipment-save') result = await saveEquipment(ctx,body);
    else if (action==='ks-checklist-save') result = await saveChecklist(ctx,body);
    else if (action==='ks-plan-save') result = await savePlan(ctx,body);
    else if (action==='ks-photo-rules-save') result = await savePhotoRules(ctx,body);
    else if (action==='ks-checklist-copy') result = await copyChecklist(ctx,body);
    else if (action==='ks-limits-save') result = await saveLimits(ctx,body);
    else if (action==='ks-process-limits-save') result = await saveProcessLimits(ctx,body);
    else if (action==='ks-cooling-stop') result = await coolingStop(ctx,body);
    else if (action==='ks-cooling-active') {
      const {branchId} = await branchFor(ctx,body.branchId);
      const page = await tx.get(db.collection(C.cooling).where('branchId','==',branchId).where('status','==','ACTIVE').limit(50));
      result = {cooling:page.docs.map(d=>({...d.data(),id:d.id})).sort((a:any,b:any)=>a.startedAt.localeCompare(b.startedAt))};
    }
    else if (action==='ks-dashboard') result = await dashboard(ctx,body);
    else if (action==='ks-scores') result = await scores(ctx,body);
    else if (action==='ks-export') result = await exportPack(ctx,body);
    else if (action==='ks-eho') result = await ehoReport(ctx,body);
    else if (action==='ks-doc-list') result = await documentList(ctx,body);
    else if (action==='ks-doc-upload') result = await documentUpload(ctx,body);
    else if (action==='ks-doc-download') result = await documentDownload(ctx,body);
    else if (action==='ks-doc-share') result = await documentShare(ctx,body);
    else if (action==='ks-allergens') result = await allergenMatrix(ctx);
    // Stage 5 phone alerts: anyone who records or manages HACCP can turn them on for branches in their access.
    else if (action==='ks-push-key') {
      if (!allowed(ctx,'record_kitchen_checks') && !allowed(ctx,'manage_kitchen_safety')) throw new KitchenError('Your account does not record HACCP checks, so it gets no alerts.',403);
      const ref = db.doc(`${PUSH.keys}/vapid`), k = (await tx.get(ref)).data();
      if (k?.publicKey) result = {publicKey:String(k.publicKey)};
      else { const made = (await import('web-push')).default.generateVAPIDKeys(); tx.set(ref,{...made,createdAt:ctx.now}); result = {publicKey:made.publicKey}; }
    }
    else if (action==='ks-push-subscribe') {
      if (!allowed(ctx,'record_kitchen_checks') && !allowed(ctx,'manage_kitchen_safety')) throw new KitchenError('Your account does not record HACCP checks, so it gets no alerts.',403);
      const {branchId} = await branchFor(ctx,body.branchId);
      let sub; try { sub = validSubscription(body.subscription); } catch (e:any) { throw new KitchenError(e.message,400); }
      const ref = db.doc(`${PUSH.subs}/${subId(sub.endpoint)}`), cur = (await tx.get(ref)).data() as PushSub|undefined;
      // A phone belongs to whoever turned alerts on last: a shared tablet switches to the person now signed in.
      const branchIds = [...new Set([...(cur?.uid===uid?cur.branchIds:[]),branchId])].slice(0,50);
      tx.set(ref,{uid,endpoint:sub.endpoint,keys:sub.keys,branchIds,createdAt:cur?.createdAt||ctx.now,updatedAt:ctx.now} satisfies PushSub);
      result = {branchIds};
    }
    else if (action==='ks-push-unsubscribe') {
      const endpoint = String(body.endpoint||'');
      if (endpoint) { const ref = db.doc(`${PUSH.subs}/${subId(endpoint)}`), cur = (await tx.get(ref)).data(); if (cur?.uid===uid) tx.delete(ref); }
      result = {ok:true};
    }
    else if (action==='ks-reminders-save') result = await saveReminders(ctx,body);
    else if (action==='ks-manual-list') {
      const pages = await manualPages(ctx), edit = canEditManual(ctx), settings = await manualSettings(ctx);
      // One query for this person's own signatures, so the page can show what they still need to read.
      const mine = (await tx.get(db.collection(C.manualReads).where('uid','==',uid).limit(400))).docs.map(d=>d.data());
      result = {pages:edit?pages:pages.filter(p=>!p.archived),canEdit:edit,canApprove:edit,canComment:allowed(ctx,'manage_kitchen_safety'),settings,role:String(user.role||''),
        signed:Object.fromEntries(mine.map(r=>[r.pageId,r.version]))};
    }
    else if (action==='ks-manual-approve-many') result = await manualApproveMany(ctx,body);
    else if (action==='ks-manual-settings-save') result = await manualSettingsSave(ctx,body);
    else if (action==='ks-manual-sign') result = await manualSign(ctx,body);
    else if (action==='ks-manual-read-status') result = await manualReadStatus(ctx,body);
    else if (action==='ks-manual-reviews') result = await manualReviews(ctx);
    else if (action==='ks-manual-review-save') result = await manualReviewSave(ctx,body);
    else if (action==='ks-manual-review-close') result = await manualReviewClose(ctx,body);
    else if (action==='ks-manual-branch-notes') result = await manualBranchNotes(ctx,body);
    else if (action==='ks-manual-branch-save') result = await manualBranchSave(ctx,body);
    else if (action==='ks-manual-branch-approve') result = await manualBranchApprove(ctx,body);
    else if (action==='ks-manual-comments') result = await manualComments(ctx,body);
    else if (action==='ks-manual-comment') result = await manualComment(ctx,body);
    else if (action==='ks-manual-comment-resolve') result = await manualCommentResolve(ctx,body);
    else if (action==='ks-manual-start') result = await manualStart(ctx);
    else if (action==='ks-manual-save') result = await manualSave(ctx,body);
    else if (action==='ks-manual-approve') result = await manualApprove(ctx,body);
    else if (action==='ks-manual-versions') result = await manualVersions(ctx,body);
    else if (action==='ks-photo') {
      const id = ksId(body.id,'Photo');
      const photo = (await tx.get(db.doc(`${C.photos}/${id}`))).data();
      if (!photo || !hasBranchScope(user,photo.branchId)) throw new KitchenError('Photo not found.',404);
      result = {id,base64:photo.base64};
    }
    for (const entry of ctx.audits) tx.create(db.doc(`_audit_logs/${entry.id}`),clean(entry));
    return result;
  });
}
