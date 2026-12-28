import React,{useEffect,useState} from 'react';
import {defaultInvoiceCheckSettings,sanitiseInvoiceCheckSettings,type InvoiceCheckSettings} from '../../shared/invoice-check-settings';
import {useCheckWorkflow} from './CheckWorkflow';
import {Button} from './ui';
import {usePhoneLayout} from './usePhoneLayout';
import {InvoiceAiAllowance} from './InvoiceAiAllowance';
import {InvoiceCheckReset} from './InvoiceCheckReset';
import {useAppStore} from '../../store';

/** The owner's rules for the invoice check: price rounding allowed and automatic approval of perfect invoices. */
export function InvoiceCheckRules({settingsPage=false}:{settingsPage?:boolean}={}){
 const request=useCheckWorkflow(),phone=usePhoneLayout(),owner=useAppStore(s=>s.currentUser?.role==='CREATOR');
 const [saved,setSaved]=useState<InvoiceCheckSettings|null>(null),[draft,setDraft]=useState<InvoiceCheckSettings>(defaultInvoiceCheckSettings),[canEdit,setCanEdit]=useState(false),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let active=true;request({action:'invoice-case-check-settings'}).then(r=>{if(!active)return;const s=sanitiseInvoiceCheckSettings(r?.settings);setSaved(s);setDraft(s);setCanEdit(!!r?.canEdit);}).catch(()=>{if(active)setSaved(null);});return()=>{active=false;};},[request]);
 if(!saved)return settingsPage?<p className="h-muted">The invoice check rules are shown to Accounts, approvers, the owner and the GM.</p>:null;
 const summary=`Price rounding allowed: up to ${saved.priceTolerancePence}p${saved.priceTolerancePercent?` or ${saved.priceTolerancePercent}%`:''} per item. Automatic approval of perfect invoices: ${saved.autoApprove?'on':'off'}.`;
 return <section className="ic-check-rules" aria-label="Invoice check rules">
  <div className="ic-row"><p className="ic-step-note">{summary}</p>{canEdit&&(settingsPage?<button type="button" className="ic-simple-inline-action" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Close':'Change rules'}</button>:phone?<span className="h-muted">To change these, open Settings on a computer or iPad.</span>:<a className="ic-simple-inline-action" href="#/settings?tab=accounts">Change rules in Settings</a>)}{settingsPage&&!canEdit&&<span className="h-muted">Only the owner or GM can change these rules.</span>}</div>
  {open&&canEdit&&settingsPage&&<form className="ic-check-rules-form" onSubmit={e=>{e.preventDefault();setBusy(true);setError('');setMessage('');request({action:'invoice-case-check-settings-save',settings:draft}).then(r=>{const s=sanitiseInvoiceCheckSettings(r.settings);setSaved(s);setDraft(s);setMessage('Rules saved.');setOpen(false);}).catch(err=>setError((err as Error).message)).finally(()=>setBusy(false));}}>
   <label className="h-field"><span>Allow price differences up to (pence per item)</span><input type="number" min={0} max={100} step={1} value={draft.priceTolerancePence} onChange={e=>setDraft(d=>({...d,priceTolerancePence:Number(e.target.value)}))}/></label>
   <label className="h-field"><span>Or up to (% of the agreed price)</span><input type="number" min={0} max={10} step={0.1} value={draft.priceTolerancePercent} onChange={e=>setDraft(d=>({...d,priceTolerancePercent:Number(e.target.value)}))}/></label>
   <label className="h-check"><input type="checkbox" checked={draft.autoApprove} onChange={e=>setDraft(d=>({...d,autoApprove:e.target.checked}))}/>Approve an invoice automatically when Accounts opens it and every item, price, quantity and total matches the order</label>
   <div className="ic-row"><Button busy={busy} type="submit">Save rules</Button></div>
  </form>}
  {message&&<p role="status" className="h-notice success">{message}</p>}
  {error&&<p role="alert" className="h-notice error">{error}</p>}
  <InvoiceAiAllowance settingsPage={settingsPage}/>
  {settingsPage&&owner&&<InvoiceCheckReset/>}
 </section>;
}
