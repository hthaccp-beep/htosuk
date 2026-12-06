// HACCP manual: the company's written food safety plan, kept as editable pages inside HACCP.
// Pages are company-wide (not per branch). Every save is a new version; only the owner or a GM signs a page off.
// Approving a page does not approve any limit used by the record forms: those stay "Awaiting HACCP approval" until set in Setup.

export type ManualStatus = 'DRAFT'|'APPROVED';

/** Forms in the HACCP app that a manual page can link to. */
export const MANUAL_FORM_LINKS = {
  delivery:{label:'Delivery temperatures'},
  fridge:{label:'Fridge and freezer checks'},
  cooking:{label:'Cooking record'},
  reheating:{label:'Reheating record'},
  'hot-holding':{label:'Hot holding record'},
  cooling:{label:'Live cooling'},
  rice:{label:'Sushi rice pH and temperature'},
  probe:{label:'Probe calibration'},
  'ph-meter':{label:'pH meter calibration'},
  parasite:{label:'Raw fish parasite freezing'},
  opening:{label:'Opening checks'},
  closing:{label:'Closing checks'},
  cleaning:{label:'Cleaning schedules'},
  'self-audit':{label:'Kitchen self-audit'},
  allergens:{label:'Allergen matrix'},
  documents:{label:'Documents and certificates'},
} as const;
export type ManualFormLink = keyof typeof MANUAL_FORM_LINKS;
export const manualFormLinks = Object.keys(MANUAL_FORM_LINKS) as ManualFormLink[];

import type {ManualSuggestion} from './haccp-manual-tools.ts';

export interface ManualStarterPage {id:string;chapter:string;title:string;body:string;links:string[];reviewNotes:string;sourcePages:number[];order:number}

export interface ManualPage {
  id:string;chapter:string;title:string;order:number;body:string;links:ManualFormLink[];
  /** Suggested updates that have not been written into the page yet. */
  reviewNotes:string;
  status:ManualStatus;version:number;archived:boolean;
  updatedAt:string;updatedByName:string;
  approvedVersion:number;approvedAt:string;approvedByName:string;
  /** Next review date, YYYY-MM-DD, or '' when not set. */
  reviewDue:string;
  sourcePages:number[];
  /** Suggested updates, one item each, ticked off as done or skipped with a reason. Older pages only have reviewNotes. */
  suggestions?:ManualSuggestion[];
  /** Why this version was saved. */
  changeReason?:string;
  /** The wording that was approved, so the approved manual can be printed while a newer draft waits. */
  approvedChapter?:string;approvedTitle?:string;approvedBody?:string;
  /** Every approval, with the reasons given for the changes it signed off. Newest last. */
  changeLog?:ManualChange[];
  /** Critical control point table rows (optional). */
  ccps?:CcpRow[];
  /** Who must read and sign this page once it is approved. */
  readBy?:ManualReadBy;
  /** Who saved this version (for the optional "someone else approves" rule). */
  updatedById?:string;
}
export type ManualReadBy = ''|'ALL'|'MANAGERS';
export const READ_BY_LABELS:Record<ManualReadBy,string> = {'':'Nobody has to sign',ALL:'Everyone who uses HACCP',MANAGERS:'Managers only'};
export const MANAGER_ROLES = ['CREATOR','GM','MANAGER'];
export function mustRead(readBy:ManualReadBy|undefined, role:string):boolean {
  return readBy==='ALL' || readBy==='MANAGERS' && MANAGER_ROLES.includes(role);
}

/** One row of a critical control point table. Limits are written by the owner or GM; nothing here sets a form limit. */
export interface CcpRow {id:string;step:string;hazard:string;limit:string;monitoring:string;frequency:string;who:string;action:string;verification:string;record:ManualFormLink|''}
export const CCP_FIELDS:{key:Exclude<keyof CcpRow,'id'|'record'>;label:string}[] = [
  {key:'step',label:'Step'},{key:'hazard',label:'Hazard'},{key:'limit',label:'Critical limit'},{key:'monitoring',label:'How it is checked'},
  {key:'frequency',label:'How often'},{key:'who',label:'Who checks'},{key:'action',label:'If it fails'},{key:'verification',label:'How we know it works'},
];
export const CCP_LIMITS = {rows:20,field:400};
/** The usual sushi-restaurant CCPs, as a starting point. Limits are left blank for the owner or GM to write. */
export const STARTER_CCPS:Omit<CcpRow,'id'>[] = [
  {step:'Cooking',hazard:'Bacteria survive in undercooked food',limit:'',monitoring:'Probe the thickest part',frequency:'Every batch',who:'Chef cooking',action:'Keep cooking and probe again',verification:'Manager checks the cooking records weekly',record:'cooking'},
  {step:'Cooling',hazard:'Bacteria grow while food cools slowly',limit:'',monitoring:'Probe at the start and the end of cooling',frequency:'Every batch',who:'Chef',action:'Throw the food away if it cooled too slowly',verification:'Manager checks cooling records weekly',record:'cooling'},
  {step:'Hot holding',hazard:'Bacteria grow in food kept warm',limit:'',monitoring:'Probe the food',frequency:'Every 2 hours',who:'Chef on the pass',action:'Reheat once or throw away',verification:'Manager checks hot holding records weekly',record:'hot-holding'},
  {step:'Chilled storage',hazard:'Bacteria grow if fridges run warm',limit:'',monitoring:'Read the fridge temperature',frequency:'Twice a day',who:'Opening and closing staff',action:'Move food, check it, call for repair',verification:'Manager checks fridge records weekly',record:'fridge'},
  {step:'Raw fish freezing',hazard:'Parasites in raw fish',limit:'',monitoring:'Record the freezer temperature and time',frequency:'Every batch',who:'Sushi chef',action:'Do not serve raw until frozen long enough',verification:'Supplier evidence kept in Documents',record:'parasite'},
  {step:'Sushi rice acidification',hazard:'Bacteria grow in rice kept at room temperature',limit:'',monitoring:'pH meter reading',frequency:'Every batch',who:'Sushi chef',action:'Add vinegar and test again, or throw away',verification:'pH meter calibrated monthly',record:'rice'},
];

/** Manual reviews: the yearly review and reviews started when something changes. */
export type ReviewTrigger = 'YEARLY'|'NEW_SUPPLIER'|'NEW_DISH'|'NEW_EQUIPMENT'|'REPEATED_FAILURE'|'COMPLAINT'|'LAW_CHANGE'|'OTHER';
export const REVIEW_TRIGGERS:Record<ReviewTrigger,{label:string;links:ManualFormLink[]|'all'}> = {
  YEARLY:{label:'Yearly review of the whole manual',links:'all'},
  NEW_SUPPLIER:{label:'New or changed supplier',links:['delivery','documents','parasite','allergens']},
  NEW_DISH:{label:'New dish, recipe or menu',links:['allergens','cooking','cooling','rice','reheating']},
  NEW_EQUIPMENT:{label:'New or changed equipment',links:['fridge','cooking','hot-holding','probe','ph-meter','cleaning']},
  REPEATED_FAILURE:{label:'A problem that keeps happening',links:['fridge','cooking','cooling','hot-holding','rice','delivery']},
  COMPLAINT:{label:'Customer complaint or illness report',links:['allergens','cooking','cooling','self-audit']},
  LAW_CHANGE:{label:'Change in the law or FSA guidance',links:'all'},
  OTHER:{label:'Something else',links:[]},
};
export const REVIEW_QUESTIONS:{id:string;text:string}[] = [
  {id:'methods',text:'Does the manual still describe what the kitchen actually does?'},
  {id:'menu',text:'Has the menu or any recipe changed, and is the allergen information up to date?'},
  {id:'equipment',text:'Has any equipment or way of working changed?'},
  {id:'suppliers',text:'Are there new suppliers, and are their certificates in Documents?'},
  {id:'cleaning',text:'Do the cleaning schedules need changing?'},
  {id:'staff',text:'Have new staff read the pages for their role?'},
  {id:'checks',text:'Were probes and the pH meter checked on time?'},
  {id:'problems',text:'Were complaints, and problems seen three or more times, looked into?'},
  {id:'law',text:'Has the law or FSA guidance changed since the last review?'},
];
export type ReviewAnswer = 'YES'|'NO'|'NA';
export interface ReviewActionItem {id:string;text:string;owner:string;due:string;done:boolean;doneAt:string;doneByName:string}
export interface ManualReview {id:string;trigger:ReviewTrigger;title:string;details:string;pageIds:string[];answers:Record<string,ReviewAnswer>;people:string;findings:string;
  actions:ReviewActionItem[];status:'OPEN'|'CLOSED';createdAt:string;createdByName:string;closedAt:string;closedByName:string;closeNote:string;version:number;updatedAt:string;updatedByName:string}
export const REVIEW_LIMITS = {title:120,details:2000,people:300,findings:4000,actions:30,action:300,owner:80,closeNote:1000};

/** A branch's own section under a company page (team names, equipment, local contacts). */
export interface ManualBranchNote {id:string;pageId:string;branchId:string;branchName:string;text:string;status:'DRAFT'|'APPROVED';version:number;
  updatedAt:string;updatedByName:string;updatedById:string;approvedText:string;approvedAt:string;approvedByName:string}
export const BRANCH_NOTE_LIMIT = 4000;

export interface ManualComment {id:string;pageId:string;text:string;byName:string;byId:string;at:string;resolved:boolean;resolvedAt:string;resolvedByName:string}
export const COMMENT_LIMIT = 1000;
export interface ManualSettings {twoPerson:boolean;version:number;updatedAt:string;updatedByName:string}
export interface ManualRead {pageId:string;uid:string;name:string;role:string;version:number;at:string}
export interface ManualChange {version:number;approvedAt:string;approvedByName:string;reasons:string[]}
export interface ManualVersion extends ManualPage {pageId:string}

export const MANUAL_LIMITS = {chapter:80,title:120,body:60000,notes:4000,reason:300,changeLog:100};
/** Only the owner and GMs edit or sign off the company manual. */
export const MANUAL_EDITOR_ROLES = ['CREATOR','GM'];

export function reviewOverdue(page:Pick<ManualPage,'reviewDue'>, today:string):boolean {
  return !!page.reviewDue && page.reviewDue < today;
}
export function manualStatusLabel(page:Pick<ManualPage,'status'|'version'|'approvedVersion'>):string {
  if (page.status==='APPROVED') return `Approved · version ${page.version}`;
  return page.approvedVersion ? `Draft changes · version ${page.version} (version ${page.approvedVersion} was approved)` : `Draft · awaiting approval`;
}
