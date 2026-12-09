import {newItemId} from './kitchenApi';
import type {Checklist,ChecklistItem} from '../../shared/kitchen-safety';
import {WORKBOOK_TEMPLATES} from '../../shared/kitchen-templates';
import {checklistFromTemplate} from './KitchenSetup';

/**
 * Opening and closing checklists. Since the one-flow change (9 Dec 2026) they are set up only in HACCP setup ›
 * Checklists, with the one checklist editor; the routine tiles and their quick editors were removed.
 */
export type RoutineId='opening'|'closing';
const DEFAULT_TIMES:Record<RoutineId,{dueFrom:string;dueBy:string}>={opening:{dueFrom:'07:00',dueBy:'11:00'},closing:{dueFrom:'21:00',dueBy:'23:59'}};

/** A new opening or closing checklist, started from the H&T workbook and due every day. Saved only when the manager presses Save. */
export function newRoutineChecklist(id:RoutineId,branchId:string):Checklist{
 const t=WORKBOOK_TEMPLATES.find(x=>x.key===id);
 const base=t?checklistFromTemplate(t,branchId):{...checklistFromTemplate({key:id,name:'',kind:id==='opening'?'OPENING':'CLOSING',source:'',frequency:'',note:'',items:[]},branchId)};
 return {...base,name:id==='opening'?'Opening checklist':'Closing checklist',kind:id==='opening'?'OPENING':'CLOSING',
  schedule:{frequency:'DAILY',weekdays:[],monthDay:null,...DEFAULT_TIMES[id],responsibleRole:''}};
}

const blankTask=(section:string):ChecklistItem=>({id:newItemId(),section,label:'',answer:'YES_NO',required:true,expected:'YES',draftMin:null,draftMax:null,supplement:false});

/** An uploaded original form, kept in Documents › Original forms when the checklist made from it is saved. */
export type SourceFile={fileName:string;mime:string;base64:string};
export const ORIGINAL_FORMS_FOLDER='Original forms';
