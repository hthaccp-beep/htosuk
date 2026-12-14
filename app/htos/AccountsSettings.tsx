import React,{useEffect,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import type {AccountsBranchRow} from '../../shared/office-copy';
import {Panel,Button,Field,Tag,api,useAction} from './ui';
import {InvoiceCheckRules} from './InvoiceCheckRules';
import './invoice-cases.css';

type Setup={accountsEmail:string[];canEdit:boolean;emailOn:boolean;branches:AccountsBranchRow[]};
const EMAIL=/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const badAddress=(text:string)=>text.split(',').map(v=>v.trim()).filter(Boolean).find(v=>!EMAIL.test(v));

/**
 * Settings › Accounts (owner, 14 Dec 2026): everything Accounts must set, in one place.
 * Replaces the Price monitoring page (its switches were never used) and the "Accounts CC" box that no screen showed.
 */
export function AccountsSettings(){
 const [,setParams]=useSearchParams();
 const [setup,setSetup]=useState<Setup|null>(null),[error,setError]=useState('');
 useEffect(()=>{let active=true;api('/api/admin/workspace',{action:'accounts-setup'}).then(r=>{if(active)setSetup(r);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
 const waiting=setup?.branches.filter(b=>!b.ready)||[];
 return <div className="h-system-workspace h-accounts-settings">
  <Panel title="Accounts email for claims" subtitle="Copied on every credit request and delivery issue email to a supplier">
   <div className="h-settings-body">{error?<p className="h-notice error" role="alert">{error}</p>:!setup?<p role="status">Loading Accounts settings…</p>:<>
    <GroupEmail setup={setup} onSaved={setSetup}/>
    <h3 className="h-accounts-sub">Ready check for each branch</h3>
    <p className="h-muted">{waiting.length?`${waiting.length} of ${setup.branches.length} branches cannot send a claim email yet. The last column says what to do.`:setup.branches.length?'Every branch can send claim emails.':'No active branches yet.'}{!setup.emailOn&&' Email sending is switched off for the whole app (see Settings › System › Service status).'}</p>
    <div className="h-table-wrap"><table className="h-table h-accounts-table"><thead><tr><th>Branch</th><th>Sends from</th><th>Accounts email used</th><th>Claim emails</th></tr></thead><tbody>
     {setup.branches.map(b=><BranchRow key={b.id} row={b} canEdit={setup.canEdit} onSaved={setSetup} openBranches={()=>setParams({tab:'branches'})}/>)}
    </tbody></table></div>
   </>}</div>
  </Panel>
  <Panel title="Invoice check rules" subtitle="How strict the price check is when Accounts checks an invoice">
   <div className="h-settings-body"><InvoiceCheckRules settingsPage/><p className="h-muted">These rules apply to every branch from the next invoice opened. A price difference inside the allowance is not flagged.</p></div>
  </Panel>
  <Panel title="Who does what" subtitle="The invoice flow from delivery to credit note">
   <div className="h-settings-body"><ol className="h-accounts-steps">
    <li><strong>Branch staff</strong> check the delivery and upload the invoice photo (Orders › Deliveries).</li>
    <li><strong>Accounts</strong> open Check invoices, compare the invoice with the order and raise a claim if something is wrong. Needs the “Review invoices” tick.</li>
    <li><strong>An approver</strong> approves the claim before it is emailed to the supplier. Needs the “Approve invoice credits” tick.</li>
    <li><strong>The claim email</strong> goes from the branch mailbox to the supplier, with a copy to the branch and to the Accounts email above.</li>
    <li><strong>Accounts</strong> record the credit note when the supplier sends it.</li>
   </ol><div className="h-settings-action"><p className="h-muted">Give or remove these ticks in Roles &amp; access.</p><Button variant="secondary" onClick={()=>setParams({tab:'roles'})}>Open Roles &amp; access</Button></div></div>
  </Panel>
 </div>;
}

function GroupEmail({setup,onSaved}:{setup:Setup;onSaved:(s:Setup)=>void}){
 const saved=setup.accountsEmail.join(', '),action=useAction(),[draft,setDraft]=useState(saved);
 const typed=draft.split(',').map(v=>v.trim().toLowerCase()).filter(Boolean).join(', '),bad=badAddress(draft),unchanged=typed===saved;
 return <form className="h-office-copy" onSubmit={e=>{e.preventDefault();void action.run(async()=>{const r=await api('/api/admin/workspace',{action:'accounts-email-save',accountsEmail:draft});setDraft(r.accountsEmail.join(', '));onSaved(r);},typed?'Accounts email saved. It is used from the next claim email.':'Accounts email removed.');}}>
  <Field label="Accounts email for all branches" hint={setup.canEdit?'Used by every branch unless a branch has its own address below. For more than one address, put a comma between them.':'Only the owner or GM can change this address.'}><input type="text" inputMode="email" maxLength={1400} disabled={!setup.canEdit||action.busy} value={draft} placeholder="accounts@example.com" onChange={e=>setDraft(e.target.value)}/></Field>
  {setup.canEdit&&<><Button type="submit" busy={action.busy} disabled={unchanged||!!bad}>Save Accounts email</Button>
   <p className="h-muted" role="status">{bad?`“${bad}” is not a complete email address.`:unchanged?(saved?'Change the address above to save.':'Type the Accounts address above to save. Without it, branches cannot send claim emails.'):typed?'Claim emails will copy this address from the next email.':'Saving will remove the group Accounts email.'}</p></>}
  {action.feedback}
 </form>;
}

function BranchRow({row,canEdit,onSaved,openBranches}:{row:AccountsBranchRow;canEdit:boolean;onSaved:(s:Setup)=>void;openBranches:()=>void}){
 const action=useAction(),[editing,setEditing]=useState(false),[draft,setDraft]=useState(row.ownAccounts.join(', '));
 const bad=badAddress(draft);
 const save=(value:string)=>action.run(async()=>{onSaved(await api('/api/admin/workspace',{action:'accounts-branch-save',branchId:row.id,accountsCc:value}));setEditing(false);},value.trim()?`${row.name} now uses its own Accounts email.`:`${row.name} now uses the group Accounts email.`);
 return <tr>
  <td data-label="Branch"><strong>{row.name}</strong></td>
  <td data-label="Sends from">{row.email||<span className="h-muted">No Branch Email</span>}{row.email&&!row.mailboxReady&&<small className="h-accounts-warn">Mailbox not set up</small>}</td>
  <td data-label="Accounts email used">{editing?<form className="h-accounts-own" onSubmit={e=>{e.preventDefault();if(!bad)void save(draft);}}>
    <input type="text" inputMode="email" aria-label={`Own Accounts email for ${row.name}`} value={draft} placeholder="Leave empty to use the group address" disabled={action.busy} onChange={e=>setDraft(e.target.value)}/>
    <Button type="submit" busy={action.busy} disabled={!!bad}>Save</Button><Button type="button" variant="secondary" disabled={action.busy} onClick={()=>{setDraft(row.ownAccounts.join(', '));setEditing(false);}}>Cancel</Button>
    {bad&&<small className="h-accounts-warn">“{bad}” is not a complete email address.</small>}
   </form>:<>{row.accounts.length?row.accounts.join(', '):<span className="h-muted">None saved</span>}<small>{row.ownAccounts.length?'This branch’s own address':row.accounts.length?'Group address':''}</small>
    {canEdit&&(row.mailboxReady||row.ownAccounts.length>0)&&<button type="button" className="ic-simple-inline-action" onClick={()=>setEditing(true)}>{row.ownAccounts.length?'Change or remove own address':'Use a different address for this branch'}</button>}</>}
   {action.feedback}</td>
  <td data-label="Claim emails">{row.ready?<Tag tone="green">Ready</Tag>:<><Tag tone="amber">Not ready</Tag><small>To do: {row.todo.join('; ')}.</small>{row.todo.some(t=>!t.includes('Accounts'))&&<button type="button" className="ic-simple-inline-action" onClick={openBranches}>Open Branches</button>}</>}</td>
 </tr>;
}
