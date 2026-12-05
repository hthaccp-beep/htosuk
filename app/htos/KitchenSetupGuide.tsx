import React,{useState} from 'react';
import {Button} from './ui';
import type {KitchenSetupData} from './kitchenApi';
import type {Recording} from './KitchenPages';

/**
 * Setup comes first (owner, 5 Dec 2026): a short guide shown when HACCP opens for a branch that is not set up yet.
 * 1 set up your fridges, 2 set up your checklists, 3 take your first record. It never blocks recording.
 */
const HIDE_KEY=(branchId:string)=>`htos-haccp-guide-hidden:${branchId}`;
const isHidden=(branchId:string)=>{try{return localStorage.getItem(HIDE_KEY(branchId))==='1';}catch{return false;}};

export function setupSteps(setup:KitchenSetupData){
 const cold=setup.equipment.filter(e=>e.active&&(e.kind==='FRIDGE'||e.kind==='FREEZER'));
 const timed=cold.filter(e=>e.checks.length>0);
 const lists=setup.checklists.filter(c=>c.active&&c.schedule.frequency!=='NONE');
 return {cold,timed,lists,fridges:timed.length>0,checklists:lists.length>0,record:!!setup.hasRecords};
}

export function SetupGuide({branchId,branchName,setup,inSetup,go,onRecord}:{branchId:string;branchName:string;setup:KitchenSetupData;inSetup?:boolean;
 go:(next:Record<string,string>)=>void;onRecord:(r:Recording)=>void}){
 const [hidden,setHidden]=useState(()=>isHidden(branchId));
 const s=setupSteps(setup);
 const done=[s.fridges,s.checklists,s.record].filter(Boolean).length;
 if(done===3||hidden&&!inSetup)return null;
 const canManage=setup.permissions.includes('manage_kitchen_safety'),canRecord=setup.permissions.includes('record_kitchen_checks');
 const next=!s.fridges?1:!s.checklists?2:3;
 const fridge=s.timed[0]||s.cold[0];
 const plural=(n:number,one:string,many:string)=>`${n} ${n===1?one:many}`;
 const steps=[
  {n:1,title:'Set up your fridges',done:s.fridges,
   detail:s.fridges?`${plural(s.timed.length,'fridge or freezer','fridges and freezers')} with daily check times.`
    :s.cold.length?'Add a daily check time to each fridge and freezer so it appears in Daily HACCP.'
    :'Add each fridge and freezer, where it is, its draft temperature limit and when it is checked.',
   action:canManage?<Button variant={next===1?'primary':'secondary'} onClick={()=>go({tab:'setup',add:s.cold.length?'':'fridge'})}>{s.cold.length?'Add check times':'Add a fridge'}</Button>:null},
  {n:2,title:'Set up your checklists',done:s.checklists,
   detail:s.checklists?`${plural(s.lists.length,'checklist','checklists')} on a schedule, such as ${s.lists.slice(0,2).map(c=>c.name).join(' and ')}.`
    :'Choose your opening, closing and cleaning checks from the H&T workbook, then set when each is due.',
   action:canManage?<Button variant={next===2?'primary':'secondary'} onClick={()=>go({tab:'setup',add:'checklist'})}>Choose checklists</Button>:null},
  {n:3,title:'Take your first record',done:s.record,
   detail:s.record?'The first record for this branch is saved.':fridge?`Take a reading on ${fridge.name} to see how recording works.`:'Record any check from HACCP forms.',
   action:canRecord?<Button variant={next===3?'primary':'secondary'} onClick={()=>fridge?onRecord({kind:'TEMPERATURE',equipment:fridge}):go({tab:'forms'})}>{fridge?'Take a fridge reading':'Open HACCP forms'}</Button>:null},
 ];
 return <section className="ks-guide" aria-label="Set up HACCP">
  <header className="ks-guide-head">
   <div><p className="ks-guide-eyebrow">Start here · {branchName||'this branch'}</p><h2>Set up HACCP in 3 steps</h2>
    <p>{done} of 3 done.{!canManage&&(!s.fridges||!s.checklists)?' A manager finishes steps 1 and 2 in Setup.':' You can still record any check while you set up.'}</p></div>
   {!inSetup&&<Button variant="quiet" onClick={()=>{try{localStorage.setItem(HIDE_KEY(branchId),'1');}catch{/* private mode */}setHidden(true);}}>Hide for now</Button>}
  </header>
  <div className="ks-guide-bar" role="progressbar" aria-valuemin={0} aria-valuemax={3} aria-valuenow={done}><span style={{width:`${done/3*100}%`}}/></div>
  <ol className="ks-guide-steps">{steps.map(st=><li key={st.n} className={st.done?'done':st.n===next?'on':''}>
   <span className="ks-guide-num" aria-hidden="true">{st.done?'✓':st.n}</span>
   <div><strong>{st.title}</strong><small>{st.detail}</small></div>
   {!st.done&&st.action}
  </li>)}</ol>
 </section>;
}
