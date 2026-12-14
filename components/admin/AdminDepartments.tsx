import React,{useState} from 'react';
import {useAppStore} from '../../store';
import type {Department} from '../../types';
import {Panel,Button,Field,Tag,useAction} from '../../app/htos/ui';

/**
 * Settings › Locations › Departments (owner, 14 Dec 2026). The app could always store departments but had no
 * screen to add one, so every branch was stuck with the starting list. Uses the store's existing add, rename and
 * archive actions; a department is never deleted, so old HACCP records keep their department.
 */
const idFor=(name:string)=>'dept_'+name.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,40);
export function AdminDepartments(){
 const departments=useAppStore(s=>s.departments),branches=useAppStore(s=>s.branches),user=useAppStore(s=>s.currentUser);
 const addDepartment=useAppStore(s=>s.addDepartment),updateDepartment=useAppStore(s=>s.updateDepartment),archiveDepartment=useAppStore(s=>s.archiveDepartment);
 const action=useAction(),[name,setName]=useState(''),[renaming,setRenaming]=useState<{id:string;name:string}|null>(null);
 const canEdit=user?.role==='CREATOR'||user?.role==='GM';
 const sorted=[...departments].sort((a,b)=>Number(!!a.archived)-Number(!!b.archived)||(a.displayOrder||0)-(b.displayOrder||0));
 const live=sorted.filter(d=>!d.archived);
 const taken=(value:string,exceptId?:string)=>departments.some(d=>d.id!==exceptId&&d.name.trim().toLowerCase()===value.trim().toLowerCase());
 const clean=name.trim();
 const addReason=!clean?'Type the department name to add it.':clean.length>40?'Use 40 characters or fewer.':!idFor(clean).slice(5)?'Use letters or numbers in the name.':taken(clean)||departments.some(d=>d.id===idFor(clean))?`“${clean}” is already in the list${departments.find(d=>d.name.trim().toLowerCase()===clean.toLowerCase())?.archived?' (hidden). Press Show again on it instead.':'.'}`:'';
 const usedBy=(d:Department)=>branches.filter(b=>b.active!==false&&(!b.haccpDepartmentIds?.length||b.haccpDepartmentIds.includes(d.id))).length;
 const renameReason=renaming?(!renaming.name.trim()?'Type a name.':renaming.name.trim().length>40?'Use 40 characters or fewer.':taken(renaming.name,renaming.id)?'Another department already has this name.':''):'';
 return <div className="h-system-workspace"><Panel title="Departments" subtitle="The parts of a branch, for example Kitchen, Front of house or Bar">
  <div className="h-settings-body">
   <p className="h-muted">Kitchen Safety (HACCP) uses departments to group each branch’s checks. After adding one here, tick it for the branches that have it under Settings › Branches › Edit branch.</p>
   {canEdit?<form className="h-department-add" onSubmit={e=>{e.preventDefault();if(addReason)return;void action.run(async()=>{await addDepartment({id:idFor(clean),name:clean,code:idFor(clean).slice(5).toUpperCase(),archived:false,createdAt:new Date().toISOString()});setName('');},`${clean} added. Every branch shows it until you untick it for a branch.`);}}>
    <Field label="New department"><input value={name} maxLength={60} placeholder="For example Bar" disabled={action.busy} onChange={e=>setName(e.target.value)}/></Field>
    <Button type="submit" busy={action.busy} disabled={!!addReason}>Add department</Button>
    {addReason&&<p className="h-muted" role="status">{addReason}</p>}
   </form>:<p className="h-notice">Only the owner or GM can add or change departments.</p>}
   {action.feedback}
   <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Department</th><th>Status</th><th>Branches using it</th>{canEdit&&<th/>}</tr></thead><tbody>
    {sorted.map(d=><tr key={d.id}>
     <td data-label="Department">{renaming?.id===d.id?<form className="h-accounts-own" onSubmit={e=>{e.preventDefault();if(renameReason)return;const next=renaming.name.trim();void action.run(async()=>{await updateDepartment({...d,name:next});setRenaming(null);},`Renamed to ${next}.`);}}>
       <input aria-label={`New name for ${d.name}`} value={renaming.name} maxLength={60} autoFocus onChange={e=>setRenaming({id:d.id,name:e.target.value})}/>
       <Button type="submit" busy={action.busy} disabled={!!renameReason||renaming.name.trim()===d.name}>Save</Button><Button type="button" variant="secondary" onClick={()=>setRenaming(null)}>Cancel</Button>
       {renameReason&&<small className="h-accounts-warn">{renameReason}</small>}
      </form>:<strong>{d.name}</strong>}</td>
     <td data-label="Status">{d.archived?<Tag>Hidden</Tag>:<Tag tone="green">In use</Tag>}</td>
     <td data-label="Branches using it">{d.archived?'—':`${usedBy(d)} of ${branches.filter(b=>b.active!==false).length}`}</td>
     {canEdit&&<td><div className="h-detail-actions">
      {!d.archived&&renaming?.id!==d.id&&<Button variant="secondary" disabled={action.busy} onClick={()=>setRenaming({id:d.id,name:d.name})}>Rename</Button>}
      {d.archived?<Button variant="secondary" disabled={action.busy} onClick={()=>void action.run(()=>archiveDepartment(d.id,false),`${d.name} is shown again.`)}>Show again</Button>
       :<Button variant="secondary" disabled={action.busy||live.length<=1} title={live.length<=1?'At least one department must stay in use.':undefined} onClick={()=>{if(window.confirm(`Hide ${d.name}? It will no longer be offered for branches or new HACCP checks. Past records keep it, and you can show it again at any time.`))void action.run(()=>archiveDepartment(d.id,true),`${d.name} is hidden.`);}}>Hide</Button>}
     </div></td>}
    </tr>)}
   </tbody></table></div>
   {live.length<=1&&canEdit&&<p className="h-muted">The last department cannot be hidden: at least one must stay in use.</p>}
  </div>
 </Panel></div>;
}
