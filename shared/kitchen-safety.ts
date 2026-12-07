// HTOS Kitchen Safety: shared types, labels and pure rules used by the server and the app.
// Safety boundaries (from the KitchenOS handover, preserved deliberately):
// - Every limit is a DRAFT "Awaiting HACCP approval"; nothing here is an approved operating rule.
// - A saved record is never a pass, a food release, legal compliance or a hygiene rating.
// - Records are immutable. Mistakes are fixed by a new correction record that points to the original.
// - A manager review is separate from approving a procedure and from releasing food.

export const AWAITING_HACCP = 'Awaiting HACCP approval';
export const PROCEDURE_STATUS = 'AWAITING_HACCP_APPROVAL' as const;
export const KITCHEN_PERMISSIONS = ['view_kitchen_safety','record_kitchen_checks','review_kitchen_records','manage_kitchen_safety'] as const;
export type KitchenPermission = typeof KITCHEN_PERMISSIONS[number];

export type EquipmentKind = 'FRIDGE'|'FREEZER'|'HOT_HOLD'|'DISHWASHER'|'PROBE'|'OTHER';
export const equipmentKinds: Record<EquipmentKind,string> = {FRIDGE:'Fridge',FREEZER:'Freezer',HOT_HOLD:'Hot holding',DISHWASHER:'Dishwasher or glasswasher',PROBE:'Probe thermometer',OTHER:'Other'};
export type AnswerType = 'YES_NO'|'TEXT'|'NUMBER'|'TEMPERATURE';
export const answerTypes: Record<AnswerType,string> = {YES_NO:'Yes / No',TEXT:'Text',NUMBER:'Number',TEMPERATURE:'Temperature (°C)'};
export type ChecklistKind = 'OPENING'|'CLOSING'|'CLEANING'|'OTHER';
export const checklistKinds: Record<ChecklistKind,string> = {OPENING:'Opening checks',CLOSING:'Closing checks',CLEANING:'Cleaning',OTHER:'Other checks'};
export type Frequency = 'NONE'|'DAILY'|'WEEKLY'|'MONTHLY';
export const frequencies: Record<Frequency,string> = {NONE:'Not scheduled',DAILY:'Every day',WEEKLY:'Chosen weekdays',MONTHLY:'Once a month'};
export const weekdayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
export type RecordType = 'CHECKLIST'|'TEMPERATURE'|'DELIVERY_TEMPERATURE'|'PROCESS';
export const recordTypes: Record<RecordType,string> = {CHECKLIST:'Checklist',TEMPERATURE:'Temperature',DELIVERY_TEMPERATURE:'Delivery temperature',PROCESS:'Cooking, cooling and probes'};
export type ProcessKind = 'COOKING'|'REHEATING'|'HOT_HOLDING'|'COLD_HOLDING'|'SPOT_CHECK'|'COOLING'|'PROBE_CALIBRATION'|'RICE_PH'|'VACUUM_PACKING'|'SOUS_VIDE'|'FOOD_WASHING'|'PH_CALIBRATION'|'PARASITE_FREEZE';
export const processKinds: Record<ProcessKind,string> = {COOKING:'Cooking',REHEATING:'Reheating',HOT_HOLDING:'Hot holding',COLD_HOLDING:'Cold holding',SPOT_CHECK:'Spot check',COOLING:'Cooling',PROBE_CALIBRATION:'Probe calibration',RICE_PH:'Sushi rice pH and temperature',VACUUM_PACKING:'Vacuum packing',SOUS_VIDE:'Sous vide',FOOD_WASHING:'Food washing',PH_CALIBRATION:'pH meter calibration',PARASITE_FREEZE:'Raw fish parasite freezing'};
/** How raw fish for sushi or sashimi was made safe from parasites (FSA guidance on freezing fishery products). */
export const parasiteMethods: Record<string,string> = {FROZEN_IN_HOUSE:'Frozen here',SUPPLIER_FROZEN:'Frozen by the supplier (evidence kept)',SUPPLIER_EXEMPT:'Exempt, for example farmed salmon (supplier evidence kept)'};
/** FSA parasite treatment: at least 24 hours at -20°C or colder, or at least 15 hours at -35°C or colder. */
export function parasiteFreezeOk(temperature:number, hours:number):boolean {
  return temperature<=-35&&hours>=15 || temperature<=-20&&hours>=24;
}
/** pH meter two-point calibration buffers. */
export const PH_BUFFERS = {neutral:7.01,acid:4.01};
/** Food washing records how produce was washed. It has no temperature. */
export const washMethods: Record<string,string> = {RUNNING_WATER:'Clean running water',PRODUCE_WASH:'Approved produce wash',PRE_WASHED:'Bought ready to eat (not washed)'};
export type Session = 'AM'|'PM';
export const sessions: Record<Session,string> = {AM:'AM',PM:'PM'};
/** What a fridge or freezer reading measured. Air, food and the unit's setpoint are different measurements. */
export type ReadingType = 'AIR'|'FOOD'|'SETPOINT';
export const readingTypes: Record<ReadingType,string> = {AIR:'Air or display',FOOD:'Food or product',SETPOINT:'Setpoint shown on the unit'};
/** What happened to a probe after its check. The app never decides this. */
export type ProbeOutcome = 'IN_USE'|'HELD'|'REMOVED';
export const probeOutcomes: Record<ProbeOutcome,string> = {IN_USE:'Back in use',HELD:'Held for a manager to check',REMOVED:'Removed from use'};
export type Packaging = 'INTACT'|'DAMAGED'|'OTHER';
export const packagingLabels: Record<Packaging,string> = {INTACT:'Intact',DAMAGED:'Damaged',OTHER:'Other concern'};
export type Thawing = 'NONE'|'SUSPECTED'|'UNKNOWN';
export const thawingLabels: Record<Thawing,string> = {NONE:'No signs seen',SUSPECTED:'Suspected',UNKNOWN:'Could not tell'};
export type ReceiptDecision = 'ACCEPTED'|'REJECTED'|'HELD';
export const receiptDecisions: Record<ReceiptDecision,string> = {ACCEPTED:'Accepted',REJECTED:'Rejected',HELD:'Held for review'};
export type CoolingStep = 'START'|'CHECK'|'FINAL';
export const coolingSteps: Record<CoolingStep,string> = {START:'Start',CHECK:'Checkpoint',FINAL:'Final'};
/** The 14 allergens UK food businesses must declare. */
export const ALLERGENS = ['Celery','Cereals containing gluten','Crustaceans','Eggs','Fish','Lupin','Milk','Molluscs','Mustard','Tree nuts','Peanuts','Sesame','Soya','Sulphites'] as const;
export type AllergenValue = 'CONTAINS'|'MAY_CONTAIN'|'FREE'|'';
export const allergenLabels: Record<Exclude<AllergenValue,''>,string> = {CONTAINS:'Contains',MAY_CONTAIN:'May contain',FREE:'Free from'};
/** Blank or missing allergen data always means unknown, never allergen-free. */
export const allergenValue = (allergens:Record<string,unknown>|undefined, name:string):AllergenValue => { const v = allergens?.[name]; return v==='CONTAINS'||v==='MAY_CONTAIN'||v==='FREE'?v:''; };
export type Storage = 'CHILLED'|'FROZEN';
export const storageLabels: Record<Storage,string> = {CHILLED:'Chilled',FROZEN:'Frozen'};

/** A due window inside one day. Times are UK local "HH:MM". */
export interface DueWindow {name:string;dueFrom:string;dueBy:string}
export interface Schedule {frequency:Frequency;weekdays:number[];monthDay:number|null;dueFrom:string;dueBy:string;responsibleRole:string}
export interface Equipment {
  id:string;branchId:string;name:string;kind:EquipmentKind;location:string;active:boolean;
  draftMin:number|null;draftMax:number|null;checks:DueWindow[];responsibleRole:string;
  version:number;updatedAt:string;updatedBy:string;updatedByName:string;
}
export interface ChecklistItem {
  id:string;section:string;label:string;answer:AnswerType;required:boolean;
  expected:'YES'|'NO';draftMin:number|null;draftMax:number|null;supplement:boolean;
}
export interface Checklist {
  id:string;name:string;kind:ChecklistKind;branchIds:string[];items:ChecklistItem[];schedule:Schedule;active:boolean;
  /** The H&T workbook form this checklist was started from, so the HACCP forms library can find it. */
  templateKey?:string;
  /** The uploaded original form (a HACCP document) this checklist was read from, if any. */
  sourceDocId?:string;
  version:number;procedureStatus:typeof PROCEDURE_STATUS;changeNote:string;updatedAt:string;updatedBy:string;updatedByName:string;
}
export interface Answer {itemId:string;section:string;label:string;answer:AnswerType;value:string;exception:boolean}
export interface DeliveryLine {lineId:string;name:string;storage:Storage;reading:number;exception:boolean;
  /** Receipt details from the workbook's receipt forms. Optional: older records have none. */
  batch?:string;useBy?:string;packaging?:Packaging|'';thawing?:Thawing|'';decision?:ReceiptDecision|'';reasons?:string[]}
export interface ProcessDetail {
  kind:ProcessKind;product:string;batch:string;method:string;probeId:string;probeName:string;
  /** Null only for food washing, which has no temperature. */
  reading:number|null;reading2:number|null;
  step?:CoolingStep;coolingId?:string;elapsedMinutes?:number;draftMin:number|null;draftMax:number|null;draftMaxMinutes:number|null;draftTolerance:number|null;
  /** Sushi rice: reading is the pH, reading2 the temperature. */
  session?:Session;acidifiedAt?:string;calibrationRef?:string;
  outcome?:ProbeOutcome;
  /** Parasite freezing: when the fish went into the freezer, and the supplier evidence when not frozen here. */
  startedAt?:string;evidence?:string;
}
export interface CoolingBatch {
  id:string;branchId:string;branchName:string;product:string;batch:string;method:string;status:'ACTIVE'|'FINISHED'|'STOPPED';
  startedAt:string;startReading:number;steps:{recordId:string;step:CoolingStep;at:string;reading:number;byName:string;exception:boolean}[];
  finishedAt:string;stopReason:string;version:number;
}
export interface ProcessLimits {cookingMin:number|null;reheatingMin:number|null;hotHoldMin:number|null;coldHoldMax:number|null;coolingTargetMax:number|null;coolingMaxMinutes:number|null;probeTolerance:number|null;riceMaxPh:number|null;phTolerance:number|null;version:number;updatedAt:string;updatedByName:string}
export interface KitchenDocument {id:string;docKey:string;title:string;category:string;branchIds:string[];fileName:string;mime:string;bytes:number;version:number;uploadedAt:string;uploadedByName:string;supersededBy:string;
  /** Supplier certificates and specifications. Optional on older documents. */
  supplierName?:string;expiresOn?:string}
// Standard folders. Leafe-style (owner, 5 Dec 2026): managers can also make their own folder by typing a new name.
export const documentCategories = ['HACCP plan','Food safety policy','Risk assessment','Cleaning schedule','Training','Allergen information','Delivery notes','Supplier certificate','Supplier specification','Supplier approval','Pest control','Other'];
/** Certificates need an expiry date. Warn this many days ahead. */
export const CERTIFICATE_CATEGORY = 'Supplier certificate';
export const EXPIRY_WARNING_DAYS = 30;
export type ExpiryState = 'EXPIRED'|'DUE'|'VALID'|'';
/** today and expiresOn are YYYY-MM-DD (UK dates). */
export function expiryState(expiresOn:string|undefined, today:string):ExpiryState {
  if (!expiresOn) return '';
  if (expiresOn < today) return 'EXPIRED';
  return expiresOn <= addDays(today,EXPIRY_WARNING_DAYS) ? 'DUE' : 'VALID';
}
export interface KitchenRecord {
  id:string;type:RecordType;branchId:string;branchName:string;date:string;month:string;observedAt:string;savedAt:string;
  recordedBy:string;recordedByName:string;notes:string;exception:boolean;exceptionReasons:string[];immediateAction:string;actionId:string;
  slot:string;procedureStatus:typeof PROCEDURE_STATUS;correctsRecordId:string;correctionReason:string;
  checklist?:{id:string;version:number;name:string;kind:ChecklistKind};answers?:Answer[];
  equipment?:{id:string;name:string;kind:EquipmentKind;draftMin:number|null;draftMax:number|null};reading?:number;readingType?:ReadingType;
  delivery?:{orderId:string;supplierName:string;
    /** Set for a delivery that was not ordered in HTOS (phoned in, bought in, or a standing order). */
    supplierId?:string;unplanned?:boolean;probeId:string;probeName:string;lines:DeliveryLine[];draftChilledMax:number|null;draftFrozenMax:number|null};
  process?:ProcessDetail;
  photos?:{id:string;mime:string;bytes:number}[];
}
/** Follow-up stages. `status` stays OPEN until the action is closed, so existing open-action counts keep working. */
export type ActionStage = 'OPEN'|'IN_PROGRESS'|'ON_HOLD'|'AWAITING_REVIEW'|'CLOSED';
export const actionStages: Record<ActionStage,string> = {OPEN:'Open',IN_PROGRESS:'In progress',ON_HOLD:'On hold',AWAITING_REVIEW:'Awaiting review',CLOSED:'Closed'};
export const actionStage = (a:{status:string;stage?:ActionStage}):ActionStage => a.status==='CLOSED'?'CLOSED':a.stage||'OPEN';
export interface ActionEvent {at:string;by:string;byName:string;kind:'OPENED'|'NOTE'|'CLOSED'|'STAGE'|'RETURNED';text:string;stage?:ActionStage}
export interface CorrectiveAction {
  id:string;branchId:string;branchName:string;recordId:string;title:string;status:'OPEN'|'CLOSED';stage?:ActionStage;
  month:string;openedAt:string;openedBy:string;openedByName:string;closedAt:string;events:ActionEvent[];version:number;
}
export interface Review {id:string;recordId:string;recordMonth:string;branchId:string;reviewedAt:string;reviewedBy:string;reviewedByName:string;notes:string}
export interface DeliveryLimits {chilledMax:number|null;frozenMax:number|null;version:number;updatedAt:string;updatedByName:string}

/** Daily summary email settings for one branch. */
export interface ReminderSettings {enabled:boolean;recipients:string[];version:number;updatedAt:string;updatedByName:string}
export const emptyReminders = ():ReminderSettings => ({enabled:false,recipients:[],version:0,updatedAt:'',updatedByName:''});
export const emptySchedule = (): Schedule => ({frequency:'NONE',weekdays:[],monthDay:null,dueFrom:'',dueBy:'',responsibleRole:''});

const london = (iso:string, options:Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',...options}).formatToParts(new Date(iso));
/** UK calendar date (YYYY-MM-DD) of an instant. */
export function londonDate(iso:string):string {
  const p = Object.fromEntries(london(iso,{year:'numeric',month:'2-digit',day:'2-digit'}).map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
/** UK wall-clock time (HH:MM) of an instant. */
export function londonTime(iso:string):string {
  const p = Object.fromEntries(london(iso,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).map(x=>[x.type,x.value]));
  return `${p.hour}:${p.minute}`;
}
export const validTime = (value:unknown):value is string => typeof value==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Outside a draft limit. Blank limits never flag: no generic rule is applied. */
export function outsideDraft(reading:number, min:number|null, max:number|null):boolean {
  return (min!=null && reading<min) || (max!=null && reading>max);
}
export function answerException(item:ChecklistItem, value:string):boolean {
  if (!value) return false;
  if (item.answer==='YES_NO') return value!==item.expected;
  if (item.answer==='NUMBER'||item.answer==='TEMPERATURE') { const n=Number(value); return Number.isFinite(n)&&outsideDraft(n,item.draftMin,item.draftMax); }
  return false;
}
export function limitLabel(min:number|null, max:number|null, unit='°C'):string {
  if (min==null && max==null) return 'No draft limit set';
  const range = min!=null&&max!=null?`${min} to ${max}${unit}`:min!=null?`at least ${min}${unit}`:`at most ${max}${unit}`;
  return `Draft limit ${range} · ${AWAITING_HACCP}`;
}

/** Does a schedule apply on a UK calendar date? */
export function scheduleApplies(schedule:Schedule, date:string):boolean {
  const d = new Date(date+'T12:00:00Z');
  if (schedule.frequency==='DAILY') return true;
  if (schedule.frequency==='WEEKLY') return schedule.weekdays.includes(d.getUTCDay());
  if (schedule.frequency==='MONTHLY') {
    if (schedule.monthDay==null) return false;
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)).getUTCDate();
    return d.getUTCDate()===Math.min(schedule.monthDay,last);
  }
  return false;
}

/**
 * Task status rules (explicit so managers can rely on them):
 * - DONE: a record for this slot exists on this date (DONE_LATE when it was observed after the due-by time).
 * - UPCOMING: today, before the due-from time.
 * - DUE: today, between due-from and due-by.
 * - OVERDUE: today, after the due-by time, no record yet.
 * - MISSED: the day has ended (UK time) and no record exists. A later record cannot change a missed task.
 * - FUTURE: a date after today.
 */
export type TaskStatus = 'DONE'|'DONE_LATE'|'UPCOMING'|'DUE'|'OVERDUE'|'MISSED'|'FUTURE';
export const taskStatusLabels: Record<TaskStatus,string> = {DONE:'Done',DONE_LATE:'Done late',UPCOMING:'Upcoming',DUE:'Due now',OVERDUE:'Overdue',MISSED:'Missed',FUTURE:'Scheduled'};
export function taskStatus(date:string, window:{dueFrom:string;dueBy:string}, nowIso:string, doneAt?:string):TaskStatus {
  if (doneAt) return window.dueBy && londonDate(doneAt)===date && londonTime(doneAt)>window.dueBy ? 'DONE_LATE' : 'DONE';
  const today = londonDate(nowIso);
  if (date>today) return 'FUTURE';
  if (date<today) return 'MISSED';
  const now = londonTime(nowIso);
  if (window.dueFrom && now<window.dueFrom) return 'UPCOMING';
  if (window.dueBy && now>window.dueBy) return 'OVERDUE';
  return 'DUE';
}
export interface Task {
  slot:string;kind:'CHECKLIST'|'TEMPERATURE';title:string;window:string;dueFrom:string;dueBy:string;responsibleRole:string;
  status:TaskStatus;recordId:string;exception:boolean;checklistId?:string;equipmentId?:string;
}
export const checklistSlot = (id:string) => `c:${id}`;
export const equipmentSlot = (id:string, check:string) => `e:${id}:${check}`;
const windowText = (from:string, by:string) => from&&by?`${from}–${by}`:by?`by ${by}`:from?`from ${from}`:'Any time';

/** The day's scheduled tasks for one branch, matched against that day's records. */
export function buildTasks(date:string, nowIso:string, checklists:Checklist[], equipment:Equipment[], records:KitchenRecord[]):Task[] {
  const current = records.filter(r=>r.date===date && !r.correctsRecordId);
  const tasks:Task[] = [];
  for (const c of checklists.filter(c=>c.active && scheduleApplies(c.schedule,date))) {
    const slot = checklistSlot(c.id);
    const done = current.filter(r=>r.type==='CHECKLIST' && (r.slot===slot || !r.slot && r.checklist?.id===c.id)).sort((a,b)=>a.observedAt.localeCompare(b.observedAt))[0];
    tasks.push({slot,kind:'CHECKLIST',title:c.name,window:windowText(c.schedule.dueFrom,c.schedule.dueBy),dueFrom:c.schedule.dueFrom,dueBy:c.schedule.dueBy,responsibleRole:c.schedule.responsibleRole,
      status:taskStatus(date,c.schedule,nowIso,done?.observedAt),recordId:done?.id||'',exception:!!done?.exception,checklistId:c.id});
  }
  for (const e of equipment.filter(e=>e.active && e.kind!=='PROBE')) {
    const used = new Set<string>();
    for (const check of e.checks) {
      const slot = equipmentSlot(e.id,check.name);
      const inWindow = (r:KitchenRecord) => { const t=londonTime(r.observedAt); return (!check.dueFrom||t>=check.dueFrom)&&(!check.dueBy||t<=check.dueBy); };
      const mine = current.filter(r=>r.type==='TEMPERATURE' && r.equipment?.id===e.id && !used.has(r.id));
      const done = mine.find(r=>r.slot===slot) || mine.find(r=>!r.slot && inWindow(r));
      if (done) used.add(done.id);
      tasks.push({slot,kind:'TEMPERATURE',title:`${e.name} · ${check.name}`,window:windowText(check.dueFrom,check.dueBy),dueFrom:check.dueFrom,dueBy:check.dueBy,responsibleRole:e.responsibleRole,
        status:taskStatus(date,check,nowIso,done?.observedAt),recordId:done?.id||'',exception:!!done?.exception,equipmentId:e.id});
    }
  }
  const order:TaskStatus[] = ['OVERDUE','DUE','UPCOMING','FUTURE','MISSED','DONE_LATE','DONE'];
  return tasks.sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status) || (a.dueBy||'99').localeCompare(b.dueBy||'99') || a.title.localeCompare(b.title));
}

/** Completion of scheduled checks for one day. This is a measure of record-keeping, not of food safety or compliance. */
/** open = not yet due or still inside its window. Overdue checks can no longer be on time, so they count against the score. */
export interface DayScore {date:string;scheduled:number;onTime:number;late:number;missed:number;overdue:number;open:number}
export function dayScore(date:string, tasks:Task[]):DayScore {
  const c = (s:TaskStatus[]) => tasks.filter(t=>s.includes(t.status)).length;
  return {date,scheduled:tasks.length,onTime:c(['DONE']),late:c(['DONE_LATE']),missed:c(['MISSED']),overdue:c(['OVERDUE']),open:c(['UPCOMING','DUE','FUTURE'])};
}
export const scorePercent = (scores:DayScore[]) => { const due = scores.reduce((n,s)=>n+s.scheduled-s.open,0); return due?Math.round(100*scores.reduce((n,s)=>n+s.onTime,0)/due):null; };
export function addDays(date:string, days:number):string { const d = new Date(date+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); }
