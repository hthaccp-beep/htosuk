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
}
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
