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

export type EquipmentKind = 'FRIDGE'|'FREEZER'|'HOT_HOLD'|'DISHWASHER'|'PROBE'|'PH_METER'|'OTHER';
export const equipmentKinds: Record<EquipmentKind,string> = {FRIDGE:'Fridge',FREEZER:'Freezer',HOT_HOLD:'Hot holding',DISHWASHER:'Dishwasher or glasswasher',PROBE:'Probe thermometer',PH_METER:'pH meter',OTHER:'Other'};
/** Measuring tools (probes, pH meters): calibrated, not read on a schedule. */
export const isMeter = (kind:string) => kind==='PROBE'||kind==='PH_METER';
/** One rule for AM and PM everywhere (owner, 9 Dec 2026): a check is AM when it starts, or is due, before 12:00. */
export const periodOfWindow = (from:string, by:string):'AM'|'PM' => (from||by) && (from||by)<'12:00' ? 'AM' : 'PM';
/** Same food name, ignoring case and spaces, so a cooking record made anywhere ticks the planned item. */
export const sameFood = (a:string|undefined, b:string|undefined) => !!a && !!b && a.trim().toLowerCase().replace(/\s+/g,' ')===b.trim().toLowerCase().replace(/\s+/g,' ');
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
  /** Department (Bar, Kitchen, Sushi...) from Settings > Departments. Blank on older units: shown under Kitchen. */
  departmentId?:string;
  version:number;updatedAt:string;updatedBy:string;updatedByName:string;
}
export interface ChecklistItem {
  id:string;section:string;label:string;answer:AnswerType;required:boolean;
  expected:'YES'|'NO';draftMin:number|null;draftMax:number|null;supplement:boolean;
}
/** Sections of the HACCP forms library, in order. */
export const FORM_GROUPS = ['Temperature and receiving','People and equipment','Daily checks and audit','Production and rice','Cleaning schedules'] as const;
export type FormGroup = typeof FORM_GROUPS[number];
export const OTHER_FORMS = 'Your other checklists';
export interface Checklist {
  id:string;name:string;kind:ChecklistKind;branchIds:string[];items:ChecklistItem[];schedule:Schedule;active:boolean;
  /** The H&T workbook form this checklist was started from, so the HACCP forms library can find it. */
  templateKey?:string;
  /** The uploaded original form (a HACCP document) this checklist was read from, if any. */
  sourceDocId?:string;
  /** Department this list belongs to. Blank on older lists: shown under Kitchen. */
  departmentId?:string;
  /** Stage 4: the HACCP forms section it was added from ("+ New" or "Upload a form" in that section). Blank: "Your other checklists". */
  formGroup?:FormGroup;
  version:number;procedureStatus:typeof PROCEDURE_STATUS;changeNote:string;updatedAt:string;updatedBy:string;updatedByName:string;
}
/**
 * Stage 2 (owner, 9 Dec 2026). A process plan is either:
 * - COOKING: a cooking method the manager names (Cooking, Reheat, Hot holding...) with its items. Each item is set
 *   for chosen weekdays; on "free" days staff choose what they cook instead (at least freeMin items).
 *   Every item is due by closing: staff record the time and temperature, or say it was not made today.
 * - ROUTINE: a scheduled process check, such as monthly thermometer or pH meter calibration, or rice pH AM and PM.
 */
export type PlanUse = 'COOKING'|'ROUTINE';
export const COOK_KINDS:ProcessKind[] = ['COOKING','REHEATING','HOT_HOLDING','COLD_HOLDING'];
export const ROUTINE_KINDS:ProcessKind[] = ['PROBE_CALIBRATION','PH_CALIBRATION','RICE_PH'];
export interface PlanItem {id:string;name:string;weekdays:number[]}
export interface ProcessPlan {
  id:string;use:PlanUse;name:string;kind:ProcessKind;branchIds:string[];departmentId?:string;active:boolean;
  /** COOKING only. */
  items:PlanItem[];freeDays:number[];freeMin:number;
  /** ROUTINE only: how often, and the check times on each day it applies (one for weekly or monthly). */
  schedule:Schedule;checks:DueWindow[];
  version:number;updatedAt:string;updatedBy:string;updatedByName:string;
}
export const FREE_MIN_DEFAULT = 3;
export const cookSlot = (planId:string, itemId:string) => `k:${planId}:${itemId}`;
export const freeSlot = (planId:string) => `k:${planId}:free`;
export const routineSlot = (planId:string, check:string) => `p:${planId}:${check}`;
export interface Answer {itemId:string;section:string;label:string;answer:AnswerType;value:string;exception:boolean;
  /** A remark staff add on this line (stage 3, owner 9 Dec 2026). */
  remark?:string}
/** How a delivered item looked (stage 3): quick choices staff tap, any but Good needs follow-up. */
export type DeliveryCondition = 'GOOD'|'THAWED'|'MELTED'|'DAMAGED'|'TOO_WARM';
export const deliveryConditions: Record<DeliveryCondition,string> = {GOOD:'Good',THAWED:'Thawed',MELTED:'Melted',DAMAGED:'Damaged',TOO_WARM:'Too warm'};
/** Photo rule per role (stage 3): OFF hides photos, ON_FAIL needs one only when something needs follow-up. Not set = optional. */
export type PhotoRule = 'OFF'|'OPTIONAL'|'ON_FAIL'|'REQUIRED';
export const photoRuleLabels: Record<PhotoRule,string> = {OFF:'No photos',OPTIONAL:'Optional',ON_FAIL:'Required when something fails',REQUIRED:'Always required'};
export function photoNeed(rules:Record<string,string>|undefined, role:string|undefined, exception:boolean):'OFF'|'OPTIONAL'|'REQUIRED' {
  const rule = rules?.[role||''];
  if (rule==='OFF') return 'OFF';
  if (rule==='REQUIRED' || rule==='ON_FAIL'&&exception) return 'REQUIRED';
  return 'OPTIONAL';
}
export interface DeliveryLine {lineId:string;name:string;storage:Storage;reading:number;exception:boolean;
  /** Receipt details from the workbook's receipt forms. Optional: older records have none. */
  batch?:string;useBy?:string;packaging?:Packaging|'';thawing?:Thawing|'';decision?:ReceiptDecision|'';reasons?:string[];
  /** Stage 3: how it looked when it arrived, and a remark on the line. */
  condition?:DeliveryCondition[];remark?:string;
  /** T1 (12 Dec 2026): read by the AI from the handwriting on the invoice photo, then checked by staff before saving. */
  fromPhoto?:boolean}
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
  /** A planned cooking item that was not made today, with the reason. It has no reading. */
  notMade?:string;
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
 * Branch opening days and hours for HACCP (owner, 9 Dec 2026). Kept on the branch in Settings > Branches,
 * so Orders, HACCP and Menu share them. Weekday index 0 = Sunday, as Date.getUTCDay().
 */
export interface DayHours {closed:boolean;open:string;close:string}
export interface BranchDay {
  /** Departments this branch has. Missing or empty = every active department. */
  haccpDepartmentIds?:string[];
  openingHours?:DayHours[];
  /** One-off closures, YYYY-MM-DD (for example Christmas Day). */
  closedDates?:string[];
}
/** Opening days, closing times and departments kept on the branch (Settings > Branches). */
export function branchDay(branch:Record<string,any>|undefined):BranchDay {
  const hours = Array.isArray(branch?.openingHours)&&branch!.openingHours.length===7 ? branch!.openingHours.map((h:any)=>({closed:h?.closed===true,open:validTime(h?.open)?h.open:'',close:validTime(h?.close)?h.close:''})) : undefined;
  const ids = Array.isArray(branch?.haccpDepartmentIds) ? branch!.haccpDepartmentIds.filter((x:unknown)=>typeof x==='string'&&x) : undefined;
  const closed = Array.isArray(branch?.closedDates) ? branch!.closedDates.filter((x:unknown)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x as string)) : undefined;
  return {...(ids?{haccpDepartmentIds:ids}:{}),...(hours?{openingHours:hours}:{}),...(closed?{closedDates:closed}:{})};
}
/** No checks are due on a day the branch is closed. */
export function branchClosed(b:BranchDay|undefined, date:string):boolean {
  if (!b) return false;
  if (b.closedDates?.includes(date)) return true;
  return b.openingHours?.[weekdayOfDate(date)]?.closed===true;
}
/** The branch's closing time that day (HH:MM), or '' when not set. Unrecorded checks are missed after it. */
export function closingTime(b:BranchDay|undefined, date:string):string {
  const h = b?.openingHours?.[weekdayOfDate(date)];
  return h && !h.closed && validTime(h.close) ? h.close : '';
}
/** A missed weekly or monthly task can still be done on the next few days (owner, 9 Dec 2026). */
export const CARRY_DAYS = 3;
/** Morning checks are those due to start (or be done) before this time. */
export const AM_UNTIL = '12:00';

/**
 * Task status rules (explicit so managers can rely on them):
 * - DONE: a record for this slot exists on this date (DONE_LATE when it was observed after the due-by time).
 * - UPCOMING: today, before the due-from time.
 * - DUE: today, between due-from and due-by.
 * - OVERDUE: today, after the due-by time, no record yet.
 * - MISSED: the day has ended (UK time), or the branch has closed for the day, and no record exists.
 *   A later record cannot change a missed task. Weekly and monthly tasks are the exception: see buildTasks.
 * - FUTURE: a date after today.
 */
export type TaskStatus = 'DONE'|'DONE_LATE'|'UPCOMING'|'DUE'|'OVERDUE'|'MISSED'|'FUTURE';
export const taskStatusLabels: Record<TaskStatus,string> = {DONE:'Done',DONE_LATE:'Done late',UPCOMING:'Upcoming',DUE:'Due now',OVERDUE:'Overdue',MISSED:'Missed',FUTURE:'Scheduled'};
export function taskStatus(date:string, window:{dueFrom:string;dueBy:string}, nowIso:string, doneAt?:string, closeAt=''):TaskStatus {
  if (doneAt) return window.dueBy && londonDate(doneAt)===date && londonTime(doneAt)>window.dueBy ? 'DONE_LATE' : 'DONE';
  const today = londonDate(nowIso);
  if (date>today) return 'FUTURE';
  if (date<today) return 'MISSED';
  const now = londonTime(nowIso);
  // Missed at closing (owner, 9 Dec 2026). A check due after closing (late closing checks) keeps its own due-by time.
  if (closeAt && now>closeAt && (!window.dueBy || now>window.dueBy)) return 'MISSED';
  if (window.dueFrom && now<window.dueFrom) return 'UPCOMING';
  if (window.dueBy && now>window.dueBy) return 'OVERDUE';
  return 'DUE';
}
export type TaskPeriod = 'AM'|'PM'|'COOKING'|'WEEKLY'|'MONTHLY';
export const taskPeriodLabels: Record<TaskPeriod,string> = {AM:'AM',PM:'PM',COOKING:'Today’s cooking',WEEKLY:'Weekly task',MONTHLY:'Monthly task'};
export interface Task {
  slot:string;kind:'CHECKLIST'|'TEMPERATURE'|'PROCESS';title:string;window:string;dueFrom:string;dueBy:string;responsibleRole:string;
  status:TaskStatus;recordId:string;exception:boolean;checklistId?:string;equipmentId?:string;
  /** Blank = not set (older items): the app shows these under Kitchen. */
  departmentId:string;
  period:TaskPeriod;
  /** A weekly or monthly task missed on its day and carried onto this day (day 1 to CARRY_DAYS). Not counted again in scores. */
  carriedFrom?:string;carryDay?:number;
  /** Process plans (stage 2): the plan, its process kind, the food for a cooking item, and the AM/PM session for rice pH. */
  planId?:string;processKind?:ProcessKind;product?:string;session?:Session;
  /** A cooking item recorded as not made today, with the reason. */
  notMade?:string;
  /** A free-choice cooking day: items recorded so far, and the minimum. */
  progress?:{done:number;need:number};
}
export const checklistSlot = (id:string) => `c:${id}`;
export const equipmentSlot = (id:string, check:string) => `e:${id}:${check}`;
const windowText = (from:string, by:string) => from&&by?`${from}–${by}`:by?`by ${by}`:from?`from ${from}`:'Any time';
const periodOf = (from:string, by:string):TaskPeriod => periodOfWindow(from,by);
const isLongSchedule = (s:Schedule) => s.frequency==='WEEKLY'||s.frequency==='MONTHLY';
/** The last day a weekly or monthly task set for `from` can still be done: up to CARRY_DAYS later, and never on or after its next set day. */
export function carryEnd(c:{schedule:Schedule}, from:string):string {
  let end = from;
  for (let k=1;k<=CARRY_DAYS;k++) { const d = addDays(from,k); if (scheduleApplies(c.schedule,d)) break; end = d; }
  return end;
}
export const weekdayOfDate = (date:string) => new Date(date+'T12:00:00Z').getUTCDay();

/** One scheduled thing (a checklist, or a routine plan's check time) that becomes a task on the days it applies. */
interface Unit {
  title:string;schedule:Schedule;slot:string;carrySlot:(from:string)=>string;departmentId:string;
  base:Partial<Task>&{kind:Task['kind']};
  /** Records that belong to this unit on any day. */
  owns:(r:KitchenRecord)=>boolean;
  /** An older record saved without this unit's slot that still counts for it on its own day. */
  legacy:(r:KitchenRecord)=>boolean;
}

/**
 * The day's scheduled tasks for one branch, matched against that day's records.
 * `records` may also hold other days' records: weekly and monthly tasks use the days around this one
 * (the 3 days before for carried-over tasks, the 3 days after to see whether a missed one was done late).
 * `branch` gives closed days and the closing time; without it, the day ends at midnight as before.
 * `plans` adds today's cooking items and scheduled routines such as calibration and rice pH (stage 2).
 */
export function buildTasks(date:string, nowIso:string, checklists:Checklist[], equipment:Equipment[], records:KitchenRecord[], branch?:BranchDay, plans:ProcessPlan[]=[]):Task[] {
  if (branchClosed(branch,date)) return [];
  const today = londonDate(nowIso), closeAt = closingTime(branch,date);
  const live = records.filter(r=>!r.correctsRecordId);
  const current = live.filter(r=>r.date===date);
  const tasks:Task[] = [];
  const used = new Set<string>();
  const units:Unit[] = [];
  for (const c of checklists.filter(c=>c.active)) {
    const slot = checklistSlot(c.id);
    units.push({title:c.name,schedule:c.schedule,slot,carrySlot:from=>`${slot}:${from}`,departmentId:c.departmentId||'',base:{kind:'CHECKLIST',checklistId:c.id},
      owns:r=>r.type==='CHECKLIST'&&r.checklist?.id===c.id,legacy:r=>!r.slot});
  }
  for (const p of plans.filter(p=>p.active && p.use==='ROUTINE' && p.checks.length)) {
    const long = isLongSchedule(p.schedule);
    const prefix = `p:${p.id}`;
    const owns = (r:KitchenRecord) => r.type==='PROCESS' && r.process?.kind===p.kind && ((r.slot||'').startsWith(prefix+':')||(r.slot||'').startsWith(prefix+'@')||!(r.slot||'').startsWith('p:'));
    for (const check of long?p.checks.slice(0,1):p.checks) {
      const session = p.kind==='RICE_PH' && (check.name==='AM'||check.name==='PM') ? check.name as Session : undefined;
      const inWindow = (r:KitchenRecord) => { const t=londonTime(r.observedAt); return (!check.dueFrom||t>=check.dueFrom)&&(!check.dueBy||t<=check.dueBy); };
      units.push({title:long?p.name:`${p.name} · ${check.name}`,schedule:{...p.schedule,dueFrom:check.dueFrom,dueBy:check.dueBy},slot:routineSlot(p.id,check.name),
        carrySlot:from=>`${prefix}@${from}`,departmentId:p.departmentId||'',base:{kind:'PROCESS',planId:p.id,processKind:p.kind,...(session?{session}:{})},
        // Recorded from More routines without opening the task: counts if it is the same kind (and session or time window for daily checks).
        owns,legacy:r=>!(r.slot||'').startsWith('p:') && (long || (session?r.process?.session===session:inWindow(r)))});
    }
  }
  for (const u of units.filter(u=>scheduleApplies(u.schedule,date))) {
    const long = isLongSchedule(u.schedule);
    const done = current.filter(r=>!used.has(r.id) && u.owns(r) && (r.slot===u.slot || u.legacy(r))).sort((a,b)=>a.observedAt.localeCompare(b.observedAt))[0];
    let status = taskStatus(date,u.schedule,nowIso,done?.observedAt,closeAt), recordId = done?.id||'', exception = !!done?.exception;
    if (done) used.add(done.id);
    if (!done && long) {
      // Weekly and monthly (owner, 9 Dec 2026): done on one of the next days counts as done late; not missed until those days pass.
      const end = carryEnd(u,date);
      const later = live.filter(u.owns).sort((a,b)=>a.observedAt.localeCompare(b.observedAt)).find(r=>r.date>date && r.date<=end);
      if (later) { status = 'DONE_LATE'; recordId = later.id; exception = !!later.exception; }
      else if (status==='MISSED' && today<=end) status = 'OVERDUE';
    }
    tasks.push({responsibleRole:u.schedule.responsibleRole,...u.base,slot:u.slot,title:u.title,window:windowText(u.schedule.dueFrom,u.schedule.dueBy),dueFrom:u.schedule.dueFrom,dueBy:u.schedule.dueBy,
      status,recordId,exception,departmentId:u.departmentId,period:long?u.schedule.frequency as TaskPeriod:periodOf(u.schedule.dueFrom,u.schedule.dueBy)});
  }
  // Weekly and monthly tasks not done on their day come onto the next days' lists, up to CARRY_DAYS.
  for (let k=1;k<=CARRY_DAYS;k++) {
    const from = addDays(date,-k);
    if (branchClosed(branch,from)) continue;
    for (const u of units.filter(u=>isLongSchedule(u.schedule) && scheduleApplies(u.schedule,from) && carryEnd(u,from)>=date)) {
      const mine = live.filter(u.owns).sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
      if (mine.some(r=>r.date>=from && r.date<date)) continue;
      const slot = u.carrySlot(from);
      const done = mine.find(r=>r.date===date && r.slot===slot) || mine.find(r=>r.date===date && !used.has(r.id));
      if (done) used.add(done.id);
      const status:TaskStatus = done?'DONE_LATE':date<today?'MISSED':date>today?'FUTURE':'OVERDUE';
      tasks.push({responsibleRole:u.schedule.responsibleRole,...u.base,slot,title:u.title,window:`Set for ${from}`,dueFrom:'',dueBy:'',
        status,recordId:done?.id||'',exception:!!done?.exception,departmentId:u.departmentId,period:u.schedule.frequency as TaskPeriod,carriedFrom:from,carryDay:k});
    }
  }
  for (const e of equipment.filter(e=>e.active && !isMeter(e.kind))) {
    const taken = new Set<string>();
    const slots = new Set(e.checks.map(c=>equipmentSlot(e.id,c.name)));
    // A reading saved without one of this unit's current check slots (from "Record something not on the list", or under an old check name).
    const loose = (r:KitchenRecord) => !r.slot || !slots.has(r.slot);
    const mine = () => current.filter(r=>r.type==='TEMPERATURE' && r.equipment?.id===e.id && !taken.has(r.id)).sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
    const found = new Map<string,KitchenRecord>();
    // 1 the check's own slot, 2 a loose reading inside its window, 3 (owner, 9 Dec 2026) a loose reading any time in the same AM or PM part of the day.
    const passes:((check:DueWindow,r:KitchenRecord)=>boolean)[] = [
      (check,r)=>r.slot===equipmentSlot(e.id,check.name),
      (check,r)=>{ const t=londonTime(r.observedAt); return loose(r)&&(!check.dueFrom||t>=check.dueFrom)&&(!check.dueBy||t<=check.dueBy); },
      (check,r)=>loose(r)&&periodOfWindow(londonTime(r.observedAt),'')===periodOfWindow(check.dueFrom,check.dueBy)];
    for (const pass of passes) for (const check of e.checks) {
      if (found.has(check.name)) continue;
      const r = mine().find(r=>pass(check,r));
      if (r) { found.set(check.name,r); taken.add(r.id); }
    }
    for (const check of e.checks) {
      const slot = equipmentSlot(e.id,check.name), done = found.get(check.name);
      tasks.push({slot,kind:'TEMPERATURE',title:`${e.name} · ${check.name}`,window:windowText(check.dueFrom,check.dueBy),dueFrom:check.dueFrom,dueBy:check.dueBy,responsibleRole:e.responsibleRole,
        status:taskStatus(date,check,nowIso,done?.observedAt,closeAt),recordId:done?.id||'',exception:!!done?.exception,equipmentId:e.id,departmentId:e.departmentId||'',period:periodOf(check.dueFrom,check.dueBy)});
    }
  }
  // Today's cooking (owner, 9 Dec 2026): every planned item is due by closing; not recorded by then = missed.
  const wd = weekdayOfDate(date), byClose = {dueFrom:'',dueBy:''}, cookUsed = new Set<string>();
  for (const p of plans.filter(p=>p.active && p.use==='COOKING')) {
    // Records saved from this plan's rows, plus (owner, 9 Dec 2026) the same kind of record saved anywhere else that day without a plan row.
    const mine = current.filter(r=>r.type==='PROCESS' && ((r.slot||'').startsWith(`k:${p.id}:`) || r.process?.kind===p.kind && !(r.slot||'').startsWith('k:') && !cookUsed.has(r.id))).sort((a,b)=>a.observedAt.localeCompare(b.observedAt));
    const base = {kind:'PROCESS' as const,planId:p.id,processKind:p.kind,window:closeAt?`By closing (${closeAt})`:'By the end of the day',dueFrom:'',dueBy:'',responsibleRole:'',departmentId:p.departmentId||'',period:'COOKING' as TaskPeriod};
    if (p.freeDays.includes(wd)) {
      const slot = freeSlot(p.id), recs = mine.filter(r=>(r.slot===slot||!(r.slot||'').startsWith('k:'))&&!r.process?.notMade), need = Math.max(1,p.freeMin||FREE_MIN_DEFAULT);
      recs.forEach(r=>cookUsed.add(r.id));
      const enough = recs.length>=need ? recs[need-1] : undefined;
      tasks.push({...base,slot,title:`${p.name}: staff choose (at least ${need})`,status:taskStatus(date,byClose,nowIso,enough?.observedAt,closeAt),
        recordId:enough?.id||'',exception:recs.some(r=>r.exception),progress:{done:recs.length,need}});
      continue;
    }
    for (const item of p.items.filter(i=>i.weekdays.includes(wd))) {
      const slot = cookSlot(p.id,item.id), done = mine.find(r=>r.slot===slot) || mine.find(r=>!(r.slot||'').startsWith('k:') && !cookUsed.has(r.id) && sameFood(r.process?.product,item.name));
      if (done) cookUsed.add(done.id);
      tasks.push({...base,slot,title:item.name,window:`${p.name} · ${base.window}`,product:item.name,status:taskStatus(date,byClose,nowIso,done?.observedAt,closeAt),
        recordId:done?.id||'',exception:!!done?.exception,...(done?.process?.notMade?{notMade:done.process.notMade}:{})});
    }
  }
  const order:TaskStatus[] = ['OVERDUE','DUE','UPCOMING','FUTURE','MISSED','DONE_LATE','DONE'];
  return tasks.sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status) || (a.dueBy||'99').localeCompare(b.dueBy||'99') || a.title.localeCompare(b.title));
}

/** Completion of scheduled checks for one day. This is a measure of record-keeping, not of food safety or compliance. */
/** open = not yet due or still inside its window. Overdue checks can no longer be on time, so they count against the score. */
export interface DayScore {date:string;scheduled:number;onTime:number;late:number;missed:number;overdue:number;open:number}
export function dayScore(date:string, all:Task[]):DayScore {
  // A carried-over weekly or monthly task is counted on its own day, not again on the days it was carried to.
  const tasks = all.filter(t=>!t.carriedFrom);
  const c = (s:TaskStatus[]) => tasks.filter(t=>s.includes(t.status)).length;
  return {date,scheduled:tasks.length,onTime:c(['DONE']),late:c(['DONE_LATE']),missed:c(['MISSED']),overdue:c(['OVERDUE']),open:c(['UPCOMING','DUE','FUTURE'])};
}
export const scorePercent = (scores:DayScore[]) => { const due = scores.reduce((n,s)=>n+s.scheduled-s.open,0); return due?Math.round(100*scores.reduce((n,s)=>n+s.onTime,0)/due):null; };
export function addDays(date:string, days:number):string { const d = new Date(date+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); }

/**
 * Stage 4 cooling timer (owner, 9 Dec 2026). A reading is due every COOLING_CHECK_MINUTES after the last one,
 * and never later than the time limit (limits.coolingMaxMinutes, or COOLING_DEFAULT_MINUTES when not set),
 * when the final reading is due. Times are ISO strings; minutes are whole minutes, negative once late.
 */
export const COOLING_CHECK_MINUTES = 30;
export const COOLING_DEFAULT_MINUTES = 90;
export interface CoolingTimer {nextAt:string;deadlineAt:string;final:boolean;minsToNext:number;minsToDeadline:number;late:boolean;overTime:boolean}
export function coolingTimer(batch:Pick<CoolingBatch,'startedAt'|'steps'>, now:Date|string, maxMinutes:number|null|undefined):CoolingTimer {
  const start = Date.parse(batch.startedAt), at = typeof now==='string'?Date.parse(now):now.getTime();
  const last = Math.max(start, ...batch.steps.map(s=>Date.parse(s.at)).filter(Number.isFinite));
  const deadline = start + (maxMinutes && maxMinutes>0 ? maxMinutes : COOLING_DEFAULT_MINUTES)*60000;
  const next = Math.min(last + COOLING_CHECK_MINUTES*60000, deadline);
  const mins = (t:number)=>Math.floor((t-at)/60000);
  return {nextAt:new Date(next).toISOString(),deadlineAt:new Date(deadline).toISOString(),final:next===deadline,
    minsToNext:mins(next),minsToDeadline:mins(deadline),late:at>next,overTime:at>deadline};
}

/**
 * Daily tasks in groups (owner, 10 Dec 2026): one row per department and category, opening one page where every item
 * is filled in and saved together. Fridges and freezers, each checklist kind, and each cooking method are groups.
 * Rice pH (each AM or PM check) and staff-choose cooking days are groups too (owner, 12 Dec 2026): their lines are filled on the same page.
 * Calibration keeps its own row and form.
 */
export type TaskGroupKind = 'EQUIPMENT'|'CHECKLISTS'|'COOKING'|'FREE_COOKING'|'RICE'|'SINGLE';
export interface TaskGroup {key:string;kind:TaskGroupKind;departmentId:string;label:string;tasks:Task[]}
const groupOrder = ['EQUIPMENT','RICE','OPENING','CLEANING','OTHER','CLOSING','COOKING','FREE_COOKING','SINGLE'];
export function groupTasks(tasks:Task[], kindOf:(checklistId:string)=>ChecklistKind|undefined, deptOrder:string[]=[]):TaskGroup[] {
  const groups = new Map<string,TaskGroup&{rank:number}>();
  for (const t of tasks) {
    let kind:TaskGroupKind, sub:string, label:string;
    if (t.kind==='TEMPERATURE') { kind='EQUIPMENT'; sub='EQUIPMENT'; label='Fridges, freezers and equipment'; }
    else if (t.kind==='CHECKLIST') { const k = (t.checklistId&&kindOf(t.checklistId))||'OTHER'; kind='CHECKLISTS'; sub=k; label=checklistKinds[k]; }
    else if (t.product && t.planId && t.processKind) { kind='COOKING'; sub='COOKING'; label=processKinds[t.processKind]; }
    else if (t.progress && t.planId && t.processKind) { kind='FREE_COOKING'; sub='FREE_COOKING'; label=t.title; }
    else if (t.processKind==='RICE_PH' && t.session) { kind='RICE'; sub='RICE'; label='Rice pH'; }
    else { kind='SINGLE'; sub='SINGLE'; label=t.title; }
    const key = kind==='SINGLE'||kind==='FREE_COOKING' ? `${kind}:${t.slot}` : `${t.departmentId}|${sub}|${kind==='COOKING'?t.planId:''}`;
    const d = deptOrder.indexOf(t.departmentId);
    const rank = (d<0?deptOrder.length:d)*100 + groupOrder.indexOf(sub);
    const g = groups.get(key) || {key,kind,departmentId:t.departmentId,label,tasks:[],rank};
    g.tasks.push(t); groups.set(key,g);
  }
  return [...groups.values()].sort((a,b)=>a.rank-b.rank).map(({rank:_r,...g})=>g);
}
/** One status for a group: the worst open status first, then done. */
export function groupStatus(tasks:Task[]):TaskStatus {
  for (const s of ['OVERDUE','MISSED','DUE','UPCOMING','FUTURE','DONE_LATE'] as TaskStatus[]) if (tasks.some(t=>t.status===s)) return s;
  return 'DONE';
}
