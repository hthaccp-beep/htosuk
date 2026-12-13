import React,{useState} from 'react';
import {tr} from './i18n';
import {useAppStore} from '../../store';
import {hasBranchScope} from '../../shared/order-scope';
import type {Branch} from '../../types';
import type {Checklist} from '../../shared/kitchen-safety';
import {Button,Modal,StillToDo,useAction} from './ui';
import {ks,newItemId} from './kitchenApi';

/**
 * Branches in HACCP (owner, 7 Dec 2026): the same list, in the same order, as Settings > Branches and Orders,
 * not A to Z. The store already keeps branches in their saved order.
 */
export function useKitchenBranches():Branch[]{
 const store=useAppStore(),user=store.currentUser;
 return user?store.branches.filter(b=>b.active&&hasBranchScope(user as any,b.id)):[];
}

/** The last branch picked in HACCP on this device, so nobody has to choose it every time. */
const LAST_BRANCH_KEY='htos-haccp-branch';
export const lastBranch={
 get:(branches:Branch[])=>{try{const id=localStorage.getItem(LAST_BRANCH_KEY)||'';return branches.some(b=>b.id===id)?id:'';}catch{return '';}},
 set:(branchId:string)=>{try{if(branchId)localStorage.setItem(LAST_BRANCH_KEY,branchId);}catch{/* private mode */}},
};

/** Owner, GM or a manager for every branch: can share a checklist with all branches. */
export function useAllBranchAccess(){
 const user=useAppStore(s=>s.currentUser);
 return user?.role==='CREATOR'||user?.role==='GM'||user?.allBranches===true;
}

/**
 * Which branches use a checklist. Ticking more than one shares one list: a change made once applies to all of them.
 * To give a branch its own list it can change, use "Copy to other branches" instead.
 */
export function ChecklistBranches({value,onChange}:{value:string[];onChange:(next:string[])=>void}){
 const branches=useKitchenBranches(),global=useAllBranchAccess();
 if(branches.length<2&&!global)return null;
 const toggle=(id:string,on:boolean)=>onChange(on?[...value,id]:value.filter(b=>b!==id));
 const allOn=!value.length;
 return <fieldset className="ks-section ks-branch-share"><legend>{tr('Used at')}</legend>
  {global&&<label className="h-check"><input type="checkbox" checked={allOn} onChange={e=>onChange(e.target.checked?[]:[branches[0]?.id].filter(Boolean))}/>{tr('All branches')}</label>}
  {!allOn&&<div className="h-checkbox-options">{branches.map(b=><label key={b.id}><input type="checkbox" checked={value.includes(b.id)} onChange={e=>toggle(b.id,e.target.checked)}/>{b.name}</label>)}</div>}
  {(allOn||value.length>1)&&<p className="h-muted">{allOn?tr('One shared list: a change you save here applies at every branch.'):tr('One shared list: a change you save here applies at all {n} branches.',{n:value.length})}</p>}
 </fieldset>;
}

/**
 * Copy a checklist to other branches (owner, 7 Dec 2026). Each branch gets its own copy it can change later.
 * A branch that already has its own list with the same name gets the copied tasks as a new version.
 */
export function CopyChecklist({checklist,onClose,onCopied}:{checklist:Checklist;onClose:()=>void;onCopied:()=>void}){
 const branches=useKitchenBranches(),action=useAction();
 const shared=!checklist.branchIds.length;
 const others=branches.filter(b=>!checklist.branchIds.includes(b.id));
 const [picked,setPicked]=useState<string[]>([]);
 const [requestId]=useState(newItemId);
 const [done,setDone]=useState<{branchName:string;updated:boolean}[]|null>(null);
 const copy=()=>void action.run(async()=>{
  if(!picked.length)throw new Error(tr('Tick at least one branch.'));
  const r=await ks({action:'ks-checklist-copy',checklistId:checklist.id,branchIds:picked,requestId});
  setDone(r.copies);
 },'');
 // Refresh the page only once the result has been read, so the confirmation stays on screen.
 const close=()=>{if(done)onCopied();onClose();};
 return <Modal title={`Copy “${checklist.name}”`} onClose={close}>
  {done?<>
   <p>{tr('Copied. Each branch now has its own list it can change.')}</p>
   <ul className="ks-list">{done.map(d=><li key={d.branchName}><strong>{d.branchName}</strong> <small>{d.updated?'its own list was updated to these tasks (new version)':'new checklist added'}</small></li>)}</ul>
   <div className="h-dialog-foot"><Button onClick={close}>{tr('Done')}</Button></div>
  </>:shared?<>
   <p>{tr('This checklist is already shared with every branch, so there is nothing to copy.')}</p>
   <div className="h-dialog-foot"><Button onClick={onClose}>{tr('Close')}</Button></div>
  </>:!others.length?<>
   <p>{tr('There are no other branches in your access to copy to.')}</p>
   <div className="h-dialog-foot"><Button onClick={onClose}>{tr('Close')}</Button></div>
  </>:<>
   <p className="h-muted">{tr('Each branch gets its own copy of the {n} tasks and the schedule, and can change them later without affecting the others. If a branch already has its own “{name}”, its tasks are replaced as a new version and its old records are kept.',{n:checklist.items.length,name:checklist.name})}</p>
   <fieldset className="ks-section"><legend>{tr('Copy to')}</legend>
    {others.length>1&&<label className="h-check"><input type="checkbox" checked={picked.length===others.length} onChange={e=>setPicked(e.target.checked?others.map(b=>b.id):[])}/>{tr('All of them')}</label>}
    <div className="h-checkbox-options">{others.map(b=><label key={b.id}><input type="checkbox" checked={picked.includes(b.id)} onChange={e=>setPicked(p=>e.target.checked?[...p,b.id]:p.filter(x=>x!==b.id))}/>{b.name}</label>)}</div>
   </fieldset>
   {action.feedback}
   <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>{tr('Cancel')}</Button><Button onClick={copy} busy={action.busy} disabled={!picked.length}>{picked.length===1?tr('Copy to 1 branch'):picked.length?tr('Copy to {n} branches',{n:picked.length}):tr('Copy to branches')}</Button></div>
   <StillToDo items={[!picked.length&&'tick at least one branch to copy to']}/>
  </>}
 </Modal>;
}
