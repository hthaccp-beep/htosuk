import React,{useEffect,useState} from 'react';
import {Button,Empty,Field,Modal,Panel,Tag,today,useAction} from './ui';
import {ks,type KitchenSetupData} from './kitchenApi';
import type {Checklist,Frequency,KitchenRecord} from '../../shared/kitchen-safety';
import {TaskListEditor} from './KitchenRoutineEdit';
import {blankChecklist,scheduleText} from './KitchenSetup';
import type {Recording} from './KitchenPages';

/**
 * Checklists, the Leafe way (owner, 5 Dec 2026): Daily, Weekly and Monthly tabs, tap a checklist to tick it off,
 * ⚙ to edit its tasks, and "New checklist" asks for a name and how often, then the tasks.
 * Opening and closing checklists live in the routines, so they are not listed here.
 */
type Tab='DAILY'|'WEEKLY'|'MONTHLY'|'NONE';
const TAB_LABEL:Record<Tab,string>={DAILY:'Daily',WEEKLY:'Weekly',MONTHLY:'Monthly',NONE:'Not scheduled'};
const ICON:Record<string,string>={CLEANING:'🧽',OTHER:'📋',OPENING:'🌅',CLOSING:'🌙'};
/** Due-by defaults for a new checklist; a manager can change them in Branch settings. */
const defaultSchedule=(f:Exclude<Frequency,'NONE'>)=>({frequency:f,weekdays:f==='WEEKLY'?[1]:[],monthDay:f==='MONTHLY'?1:null,dueFrom:'',dueBy:'23:00',responsibleRole:''});

export function ChecklistsPage({branchId,setup,onRecord,onChanged}:{branchId:string;setup:KitchenSetupData;onRecord:(r:Recording)=>void;onChanged:()=>void}){
 const [tab,setTab]=useState<Tab>('DAILY'),[editing,setEditing]=useState<{value:Checklist;title:string}|null>(null),[naming,setNaming]=useState(false);
 const [records,setRecords]=useState<KitchenRecord[]|null>(null),load=useAction();
 useEffect(()=>{if(setup.offline)return;void load.run(async()=>setRecords((await ks({action:'ks-records',branchId,date:today()})).records),'');},[branchId,setup.offline]);
 const canRecord=setup.permissions.includes('record_kitchen_checks'),canManage=setup.permissions.includes('manage_kitchen_safety');
 const lists=setup.checklists.filter(c=>c.active&&c.kind!=='OPENING'&&c.kind!=='CLOSING');
 const tabs=(['DAILY','WEEKLY','MONTHLY','NONE'] as Tab[]).filter(t=>t!=='NONE'||lists.some(c=>c.schedule.frequency==='NONE'));
 const shown=lists.filter(c=>c.schedule.frequency===tab);
 const doneToday=(c:Checklist)=>(records||[]).some(r=>r.checklist?.id===c.id);
 const saved=()=>{setEditing(null);onChanged();};
 return <div className="ks-page">
  <Panel title="Checklists" subtitle="Tap a checklist to tick it off today. Opening and closing checks are in the routines. Every form, H&T and your own, is listed once in HACCP forms.">
   <div className="lf-tabs ks-pad-x rt-freq" role="tablist" aria-label="How often">{tabs.map(t=><button key={t} type="button" role="tab" aria-selected={tab===t} className={tab===t?'on':''} onClick={()=>setTab(t)}>{TAB_LABEL[t]} <small>{lists.filter(c=>c.schedule.frequency===t).length}</small></button>)}</div>
   {!shown.length?<Empty title={`No ${TAB_LABEL[tab].toLowerCase()} checklists yet`}>{canManage?'Press New checklist to add one, or tick the H&T workbook ones in Getting started.':'Ask a manager to add the checklists this branch uses.'}</Empty>
    :<div className="lf-tiles rt-tiles rt-lists ks-pad-x">{shown.map(c=><div key={c.id} className={`lf-tile big ${doneToday(c)?'done':''}`}>
     <button type="button" className="lf-tile-main" disabled={!canRecord} onClick={()=>onRecord({kind:'CHECKLIST',checklist:c})}>
      <span className="lf-icon" aria-hidden="true">{ICON[c.kind]||'📋'}</span>
      <span>{c.name}<small>{c.items.length} task{c.items.length===1?'':'s'} · {scheduleText(c.schedule)}{c.templateKey&&' · H&T form'}</small>{doneToday(c)&&<Tag tone="green">Done today</Tag>}</span>
     </button>
     {canManage&&<button type="button" className="rt-cog" aria-label={`Edit ${c.name}`} title={`Edit ${c.name}`} onClick={()=>setEditing({value:c,title:`Edit ${c.name}`})}>⚙</button>}
    </div>)}</div>}
   {canManage&&!setup.offline&&<div className="h-actions ks-pad rt-new"><Button onClick={()=>setNaming(true)}>+ New checklist</Button></div>}
  </Panel>
  {naming&&<NewChecklist branchId={branchId} initial={tab==='NONE'?'DAILY':tab} onClose={()=>setNaming(false)} onNext={(c,title)=>{setNaming(false);setEditing({value:c,title});}}/>}
  {editing&&<TaskListEditor value={editing.value} title={editing.title} onClose={()=>setEditing(null)} onSaved={saved}/>}
 </div>;
}

function NewChecklist({branchId,initial,onClose,onNext}:{branchId:string;initial:Exclude<Tab,'NONE'>;onClose:()=>void;onNext:(c:Checklist,title:string)=>void}){
 const [name,setName]=useState(''),[freq,setFreq]=useState<Exclude<Tab,'NONE'>>(initial);
 return <Modal title="New checklist" className="ks-form-page lf-form" onClose={onClose}><form onSubmit={e=>{e.preventDefault();
   onNext({...blankChecklist(branchId),name:name.trim(),kind:'OTHER',schedule:defaultSchedule(freq),items:[]},`Add your ${TAB_LABEL[freq].toLowerCase()} checklist tasks`);}}>
  <p className="rt-big-icon" aria-hidden="true">📋</p>
  <Field label="Checklist name" hint={`${name.length}/50`}><input required autoFocus maxLength={50} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Toilet cleaning"/></Field>
  <Field label="How often"><select value={freq} onChange={e=>setFreq(e.target.value as Exclude<Tab,'NONE'>)}><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option></select></Field>
  <p className="h-muted">Weekly checklists are due on Mondays and monthly ones on the 1st, by 23:00. Change the day and time in Branch settings.</p>
  <div className="h-dialog-foot lf-foot"><Button className="rt-save" type="submit" disabled={!name.trim()}>Next</Button></div>
 </form></Modal>;
}
