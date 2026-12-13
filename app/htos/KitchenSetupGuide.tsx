import React,{useState} from 'react';
import {tr} from './i18n';
import {Button,Modal,useAction} from './ui';
import {ks} from './kitchenApi';
import {WORKBOOK_TEMPLATES} from '../../shared/kitchen-templates';
import {checklistKinds,type Checklist} from '../../shared/kitchen-safety';
import {checklistFromTemplate} from './KitchenSetup';
import type {KitchenSetupData} from './kitchenApi';

/**
 * Setup comes first (owner, 5 Dec 2026, following Leafe's order): a short guide shown when HACCP opens for a branch
 * that is not set up yet. 1 set up your fridges, 2 set up your checklists, 3 take your first record. Staff are added in
 * Orders settings and given HACCP access there, so there is no team step here. It never blocks recording.
 */
const HIDE_KEY=(branchId:string)=>`htos-haccp-guide-hidden:${branchId}`;
const isHidden=(branchId:string)=>{try{return localStorage.getItem(HIDE_KEY(branchId))==='1';}catch{return false;}};

export function setupSteps(setup:KitchenSetupData){
 const cold=setup.equipment.filter(e=>e.active&&(e.kind==='FRIDGE'||e.kind==='FREEZER'));
 const timed=cold.filter(e=>e.checks.length>0);
 const lists=setup.checklists.filter(c=>c.active&&c.schedule.frequency!=='NONE');
 return {cold,timed,lists,fridges:timed.length>0,checklists:lists.length>0,record:!!setup.hasRecords};
}

export function SetupGuide({branchId,branchName,setup,inSetup,page,go,onChanged}:{branchId:string;branchName:string;setup:KitchenSetupData;inSetup?:boolean;
 /** The Getting started page: always shown, with a finished message once every step is done. */
 page?:boolean;go:(next:Record<string,string>)=>void;onChanged:()=>void}){
 const [hidden,setHidden]=useState(()=>isHidden(branchId)),[picking,setPicking]=useState(false);
 const s=setupSteps(setup);
 const done=[s.fridges,s.checklists,s.record].filter(Boolean).length,total=3;
 if(done===total&&page)return <section className="ks-guide" aria-label={tr('Set up HACCP')}><p className="ks-guide-eyebrow">{tr('Getting started')} · {branchName||tr('this branch')}</p><h2 className="ks-guide-title">✓ {tr('This branch is set up')}</h2><p className="h-muted">{tr('Fridges, checklists and the first record are all in place. Change any of them in HACCP setup.')}</p><div className="h-actions"><Button onClick={()=>go({tab:'today'})}>{tr('Open Daily tasks')}</Button></div></section>;
 if(done===total||hidden&&!inSetup&&!page)return null;
 const canManage=setup.permissions.includes('manage_kitchen_safety'),canRecord=setup.permissions.includes('record_kitchen_checks');
 const next=!s.fridges?1:!s.checklists?2:3;
 const plural=(n:number,one:string,many:string)=>`${n} ${n===1?one:many}`;
 const steps=[
  // Each step opens the same screen the routine uses, like Leafe.
  {n:1,title:'Set up your fridges',done:s.fridges,
   detail:s.fridges?`${plural(s.timed.length,'fridge or freezer','fridges and freezers')} with daily check times.`
    :s.cold.length?'Tick AM and PM on each fridge and freezer so it appears on Daily tasks.'
    :'Add each fridge and freezer in the order you walk past them.',
   action:canManage?<Button variant={next===1?'primary':'secondary'} onClick={()=>go({tab:'setup',step:'equipment',add:'fridge'})}>{tr('Add a fridge')}</Button>:null},
  {n:2,title:'Set up your checklists',done:s.checklists,
   detail:s.checklists?`${plural(s.lists.length,'checklist','checklists')} on a schedule, such as ${s.lists.slice(0,2).map(c=>c.name).join(' and ')}.`
    :'Tick the H&T workbook checklists this branch uses, or make your own.',
   action:canManage?<Button variant={next===2?'primary':'secondary'} onClick={()=>setPicking(true)}>{tr('Set up checklists')}</Button>:null},
  {n:3,title:'Take your first record',done:s.record,
   detail:s.record?'The first record for this branch is saved.':'Open Daily tasks and record the first AM check.',
   action:canRecord?<Button variant={next===3?'primary':'secondary'} onClick={()=>go({tab:'today',step:''})}>{tr('Open Daily tasks')}</Button>:null},
 ];
 return <section className="ks-guide" aria-label={tr('Set up HACCP')}>
  <header className="ks-guide-head">
   <div><p className="ks-guide-eyebrow">{tr('Start here')} · {branchName||tr('this branch')}</p><h2>{tr('Set up HACCP in {n} steps',{n:total})}</h2>
    <p>{tr('{n} of {total} done',{n:done,total})}. {!canManage&&(!s.fridges||!s.checklists)?tr('A manager finishes steps 1 and 2 in HACCP setup.'):tr('You can still record any check while you set up.')}</p></div>
   {!inSetup&&!page&&<Button variant="quiet" onClick={()=>{try{localStorage.setItem(HIDE_KEY(branchId),'1');}catch{/* private mode */}setHidden(true);}}>{tr('Hide for now')}</Button>}
  </header>
  <div className="ks-guide-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><span style={{width:`${done/total*100}%`}}/></div>
  <ol className="ks-guide-steps">{steps.map(st=><li key={st.n} className={st.done?'done':st.n===next?'on':''}>
   <span className="ks-guide-num" aria-hidden="true">{st.done?'✓':st.n}</span>
   <div><strong>{tr(st.title)}</strong><small>{typeof st.detail==='string'?tr(st.detail):st.detail}</small></div>
   {!st.done&&st.action}
  </li>)}</ol>
  {picking&&<ChecklistPicker branchId={branchId} existing={setup.checklists} onClose={()=>setPicking(false)} onOwn={()=>{setPicking(false);go({tab:'setup',step:'checklists',add:'new-checklist'});}} onSaved={()=>{setPicking(false);onChanged();}}/>}
 </section>;
}

/**
 * "Set up checklists" from the guide: tick the H&T workbook checklists this branch uses and save them in one go,
 * or make your own. Opening and closing are due every day; the others are listed in HACCP forms until a manager
 * gives them a schedule. Everything stays "Awaiting HACCP approval".
 */
function ChecklistPicker({branchId,existing,onClose,onOwn,onSaved}:{branchId:string;existing:Checklist[];onClose:()=>void;onOwn:()=>void;onSaved:()=>void}){
 const action=useAction();
 const have=new Set(existing.map(c=>c.templateKey||'').filter(Boolean));
 const options=WORKBOOK_TEMPLATES.filter(t=>!have.has(t.key));
 const [ticked,setTicked]=useState<Set<string>>(()=>new Set(options.map(t=>t.key)));
 const toggle=(key:string)=>setTicked(old=>{const next=new Set(old);next.has(key)?next.delete(key):next.add(key);return next;});
 const save=()=>void action.run(async()=>{
  const chosen=options.filter(t=>ticked.has(t.key));
  if(!chosen.length)throw new Error(tr('Tick at least one checklist, or make your own.'));
  for(const t of chosen){
   const routine=t.key==='opening'||t.key==='closing'?t.key:null;
   const c=checklistFromTemplate(t,branchId);void routine;
   await ks({action:'ks-checklist-save',expectedVersion:0,checklist:c});
  }
  onSaved();
 },'Checklists saved.');
 const icon:Record<string,string>={OPENING:'🌅',CLOSING:'🌙',CLEANING:'🧽',OTHER:'📋'};
 return <Modal title={tr('Set up checklists')} wide className="ks-form-page lf-form" onClose={onClose}>
  <p className="h-muted">Untick any this branch does not use. Each one is due as the H&amp;T workbook says (daily, weekly on Mondays or monthly on the 1st); change days, times and tasks in HACCP setup › Checklists.</p>
  {options.length?<ul className="rt-tasks">{options.map(t=><li key={t.key}>
   <span className="lf-icon" aria-hidden="true">{icon[t.kind]||'📋'}</span>
   <label className="rt-label rt-pick"><span>{t.name}<small>{checklistKinds[t.kind]} · {t.frequency} · {t.items.length} checks</small></span>
    <input type="checkbox" checked={ticked.has(t.key)} onChange={()=>toggle(t.key)}/></label>
  </li>)}</ul>:<p className="h-muted">Every H&amp;T workbook checklist is already set up for this branch.</p>}
  <p className="rt-or">or</p>
  <Button variant="secondary" onClick={onOwn}>{tr('Make your own checklist')}</Button>
  {action.feedback}
  <div className="h-dialog-foot lf-foot"><Button className="rt-save" onClick={save} busy={action.busy} disabled={!options.length}>{tr('Save')}</Button></div>
 </Modal>;
}
