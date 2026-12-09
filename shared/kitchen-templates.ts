// Starter checklists taken from the H&T workbook "HACCP Form2016.xlsx" (sheet Table 1, printed revision September 2014),
// as captured in the KitchenOS validation site. They are only a starting point: a manager reviews and edits each one
// before it is saved, and every saved checklist stays "Awaiting HACCP approval".
// Wording is kept close to the workbook; legacy chemical directions and limits are deliberately left out.
import {emptySchedule, type ChecklistItem, type ChecklistKind, type Schedule} from './kitchen-safety.ts';

export interface WorkbookTemplate {
  key:string;name:string;kind:ChecklistKind;source:string;frequency:string;note:string;
  items:Array<Pick<ChecklistItem,'section'|'label'|'answer'|'required'|'expected'|'supplement'>>;
}

const yes = (section:string, label:string, supplement=false) => ({section,label,answer:'YES_NO' as const,required:true,expected:'YES' as const,supplement});
/** Cleaning items are optional: leave blank when the item was not due or does not apply that day. */
const clean = (section:string, label:string) => ({section,label,answer:'YES_NO' as const,required:false,expected:'YES' as const,supplement:false});
const cleaningDetails = [
  {section:'Details',label:'Tools and materials used',answer:'TEXT' as const,required:false,expected:'YES' as const,supplement:false},
  {section:'Details',label:'Method followed or procedure reference',answer:'TEXT' as const,required:false,expected:'YES' as const,supplement:false},
  {section:'Details',label:'Cleaned by',answer:'TEXT' as const,required:true,expected:'YES' as const,supplement:false},
];
const CLEANING_NOTE = 'Cleaning methods, chemicals, dilution, contact time and protective equipment need current COSHH and HACCP approval. Leave an item blank if it was not due.';

export const WORKBOOK_TEMPLATES:WorkbookTemplate[] = [
  {key:'opening',name:'Opening and pest checks',kind:'OPENING',source:'A155:AO176',frequency:'Every opening',
    note:'Temperature limits, the staff fitness process and pest-control methods need current approval. Never record medical details.',
    items:[
      yes('Staff','Handwashing on arrival checked'),
      yes('Staff','Staff hygiene and clean uniform checked'),
      yes('Staff','Staff fitness process followed (no medical details recorded)'),
      yes('Kitchen','Utensils and preparation surfaces clean'),
      // Fridge readings are their own AM and PM rows on Daily tasks, so they are not ticked again here (HACCP flow study, option J).
      yes('Kitchen','Refrigeration working'),
      yes('Kitchen','Water supply and hot water working'),
      yes('Kitchen','Drainage system running freely',true),
      yes('Kitchen','Floors clean and safe'),
      yes('Kitchen','Toilets clean and stocked'),
      yes('Kitchen','Handwash basins have soap and drying materials'),
      yes('Kitchen','Bins clean and lined'),
      yes('Kitchen','Cleaning and handwashing materials available'),
      yes('Pests','No signs of pests'),
      yes('Pests','No new pest activity to report'),
      yes('Pests','Pest monitoring points checked'),
      yes('Pests','Any pest-damaged packaging isolated and recorded'),
    ]},
  {key:'closing',name:'Closing and pest checks',kind:'CLOSING',source:'A177:AO194',frequency:'Every closing',
    note:'Defrosting, pest-control and equipment shutdown procedures need current site approval.',
    items:[
      yes('Food','Food put away in the right storage'),
      yes('Food','Expired or unsuitable food thrown away and recorded'),
      yes('Food','Food for defrosting placed in the right place'),
      yes('Food','Food covered and stored off the floor'),
      yes('Food','No food left out'),
      yes('Cleaning','Surfaces, equipment and utensils cleaned'),
      yes('Cleaning','Floors and walls checked'),
      yes('Cleaning','Food residues removed from kitchen and preparation areas'),
      yes('Waste','Waste removed and bins ready'),
      yes('Waste','Food-waste lids secure'),
      yes('Shutdown','Cookers and equipment switched off'),
      yes('Pests','Pest devices checked by the agreed method'),
      yes('Pests','Doors and window screens closed and intact'),
    ]},
  {key:'self-audit',name:'Kitchen self-audit',kind:'OTHER',source:'A223:AO261',frequency:'As assigned',
    note:'An internal check only. It is not an inspection rating or HACCP approval.',
    items:[
      {section:'Area',label:'Area audited (sushi, kitchen, fryer, washing, cold room or other)',answer:'TEXT',required:true,expected:'YES',supplement:false},
      yes('Checks','Handwash basin has soap, hot water and towels'),
      yes('Checks','Cleaning tasks completed and recorded'),
      yes('Checks','Food covered, on the right shelf and stock rotated'),
      yes('Checks','Date labels checked and out-of-date food removed'),
      yes('Checks','Required HACCP records filled in'),
    ]},
  {key:'clean-kitchen-daily',name:'Daily cleaning: kitchen',kind:'CLEANING',source:'A262:AY277',frequency:'Daily',note:CLEANING_NOTE,
    items:[...['Fridge and freezer handles and frames','Chopping boards, utensils, surfaces and moveable equipment','Sink units','Wok range','Noodle cooker','Deep fat fryer','Sushi display counter','Microwave','Rice warmer and soup kettle','Dishwasher','Floor, accessible walls, windows and doors','Fridges and freezers'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
  {key:'clean-basement1-daily',name:'Daily cleaning: basement 1',kind:'CLEANING',source:'A278:AY288',frequency:'Daily',note:CLEANING_NOTE,
    items:[...['Fridge and freezer handles and frames','Chopping boards, utensils, surfaces and equipment','Sink units','Rice cooker','Shelf rack','Floor, accessible walls, windows and doors','Walk-in fridge, fridges and freezers'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
  {key:'clean-basement2-daily',name:'Daily cleaning: basement 2',kind:'CLEANING',source:'A289:AY296',frequency:'Daily',note:CLEANING_NOTE,
    items:[...['Store room','Loading bay, bin and used-oil area','Floor, accessible walls, windows and doors','Walk-in freezer'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
  {key:'clean-changing-daily',name:'Daily cleaning: changing room and lift',kind:'CLEANING',source:'A306:AL320',frequency:'Daily',note:CLEANING_NOTE,
    items:[...['Changing room','Lift'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
  {key:'clean-bar-daily',name:'Daily cleaning: bar',kind:'CLEANING',source:'A321:AY331',frequency:'Daily',note:CLEANING_NOTE,
    items:[...['Fridge and freezer handles and frames','Chopping boards, utensils, surfaces and equipment','Sink units','Microwave','Glasswasher','Floor, accessible walls, windows and doors','Fridges and freezers'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
  {key:'clean-kitchens-weekly',name:'Weekly cleaning: kitchens',kind:'CLEANING',source:'A297:AY305',frequency:'Weekly',note:CLEANING_NOTE,
    items:[...['Ceiling, high walls, air diffusers and fly killer','Walk-in fridge, fridges and freezers','Floor edges and behind equipment','Oil filters and grease traps','Courtyard, loading bay and bin area'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
  {key:'clean-bar-weekly',name:'Weekly cleaning: bar',kind:'CLEANING',source:'A332:AY343',frequency:'Weekly',note:CLEANING_NOTE,
    items:[...['Ceiling, high walls, air diffusers and fly killer','Fridges and freezers','Kirin machine','Sake machine','Air-conditioning filter'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
  {key:'clean-bar-monthly',name:'Monthly cleaning: bar',kind:'CLEANING',source:'A344:AL362',frequency:'Monthly',note:CLEANING_NOTE,
    items:[...['Floor edges and corners behind counter refrigeration','Ice machine'].map(l=>clean('Items cleaned',l)),...cleaningDetails]},
];

/**
 * One list of forms (owner, 7 Dec 2026, option A): the checklist that stands in for an H&T form at a branch.
 * A checklist linked to the form (templateKey) wins; then one with exactly the same name; then, for opening and
 * closing only, the branch's single own checklist of that kind. Undefined means the form is not added yet.
 */
export function checklistForTemplate<C extends {active:boolean;templateKey?:string;name:string;kind:ChecklistKind}>(t:WorkbookTemplate, checklists:C[]):C|undefined {
  const active = checklists.filter(c=>c.active);
  const linked = active.find(c=>c.templateKey===t.key) || active.find(c=>!c.templateKey&&c.name.trim().toLowerCase()===t.name.toLowerCase());
  if (linked) return linked;
  const sameKind = (t.kind==='OPENING'||t.kind==='CLOSING') ? active.filter(c=>c.kind===t.kind&&!c.templateKey) : [];
  return sameKind.length===1 ? sameKind[0] : undefined;
}

/** H&T forms that nothing at this branch stands in for yet: the ones a manager's own checklist can be linked to. */
export function templatesNotAdded<C extends {active:boolean;templateKey?:string;name:string;kind:ChecklistKind}>(checklists:C[]):WorkbookTemplate[] {
  return WORKBOOK_TEMPLATES.filter(t=>!checklistForTemplate(t,checklists));
}

/** Opening and closing forms link only to an opening or closing checklist of the same kind (they drive the routines); the rest link freely. */
export const templateFitsChecklist = (t:{kind:ChecklistKind}, c:{kind:ChecklistKind}) =>
  (t.kind==='OPENING'||t.kind==='CLOSING'||c.kind==='OPENING'||c.kind==='CLOSING') ? t.kind===c.kind : true;

/** The workbook's own "how often" as a schedule (option J), so an added H&T form is due on Daily tasks straight away. Change the day and time in the editor. */
export function templateSchedule(t:WorkbookTemplate):Schedule {
 const f=t.frequency.toLowerCase(),base={...emptySchedule(),responsibleRole:''};
 if(t.kind==='OPENING')return {...base,frequency:'DAILY',dueFrom:'07:00',dueBy:'11:00'};
 if(t.kind==='CLOSING')return {...base,frequency:'DAILY',dueFrom:'21:00',dueBy:'23:59'};
 if(/daily|every/.test(f))return {...base,frequency:'DAILY',dueBy:'23:00'};
 if(/weekly/.test(f))return {...base,frequency:'WEEKLY',weekdays:[1],dueBy:'23:00'};
 if(/monthly/.test(f))return {...base,frequency:'MONTHLY',monthDay:1,dueBy:'23:00'};
 return base;
}
