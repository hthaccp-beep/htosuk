import React,{useEffect,useState} from 'react';
import {useCheckWorkflow} from './CheckWorkflow';
import {Button} from './ui';
import {usePhoneLayout} from './usePhoneLayout';
import {InvoiceAiTrial} from './InvoiceAiTrial';

type Allowance={configured:false;canEdit?:boolean}|{configured:true;month:string;limitPence:number;usedPence:number;leftPence:number;canEdit:boolean};
const pounds=(p:number)=>'£'+(p/100).toFixed(2);
/** First day of the next London month, in words: "1 January". */
export function nextAllowanceStart(month:string){
 const [y,m]=month.split('-').map(Number);
 return new Date(Date.UTC(m===12?y+1:y,m%12,1)).toLocaleDateString('en-GB',{day:'numeric',month:'long',timeZone:'UTC'});
}

/**
 * 18 Dec 2026: the monthly AI reading allowance, shown next to the invoice check rules (the same box in
 * Check invoices and in Settings > Accounts). Accounts see used / left; only the owner changes the limit.
 */
export function InvoiceAiAllowance({settingsPage=false}:{settingsPage?:boolean}){
 const request=useCheckWorkflow(),phone=usePhoneLayout();
 const [state,setState]=useState<Allowance|null>(null),[open,setOpen]=useState(false),[input,setInput]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 useEffect(()=>{let active=true;request({action:'invoice-case-ai-allowance'}).then(r=>{if(active)setState(r);}).catch(()=>{if(active)setState(null);});return()=>{active=false;};},[request]);
 if(!state)return null;
 // 18 Dec 2026: the owner's Gemini vs OpenAI reading test sits here, in Settings > Accounts only.
 if(!state.configured)return state.canEdit&&settingsPage?<InvoiceAiTrial/>:null;
 const low=state.leftPence<state.limitPence*0.1;
 return <div className={`ic-ai-allowance${low?' is-low':''}`}>
  <p className="ic-step-note">
   AI reading this month: <strong>{pounds(state.usedPence)}</strong> used of {pounds(state.limitPence)} (<strong>{pounds(state.leftPence)} left</strong>). It starts again on {nextAllowanceStart(state.month)}.
   {low&&<> {state.leftPence<=0?'Used up: the AI stops reading new invoices until then.':'Nearly used up.'}{!state.canEdit&&' Ask the owner to raise it.'}</>}
   {state.canEdit&&settingsPage&&<> <button type="button" className="ic-simple-inline-action" aria-expanded={open} onClick={()=>{setOpen(v=>!v);setInput((state.limitPence/100).toFixed(2));}}>{open?'Close':'Change monthly limit'}</button></>}
   {state.canEdit&&!settingsPage&&!phone&&<> <a className="ic-simple-inline-action" href="#/settings?tab=accounts">Change in Settings</a></>}
  </p>
  {open&&state.canEdit&&settingsPage&&<form className="ic-check-rules-form" onSubmit={e=>{e.preventDefault();const pence=Math.round(Number(input)*100);setBusy(true);setError('');setMessage('');
   request({action:'invoice-case-ai-allowance-save',monthlyLimitPence:pence}).then(r=>{setState(r);setOpen(false);setMessage('Monthly AI allowance saved. It applies straight away.');}).catch(err=>setError((err as Error).message)).finally(()=>setBusy(false));}}>
   <label className="h-field"><span>Monthly limit for AI invoice reading (£)</span><input type="number" min={0} max={100} step={0.5} value={input} onChange={e=>setInput(e.target.value)}/><small>One invoice usually costs about 5p to 15p to read. What is already used this month is kept.</small></label>
   <div className="ic-row"><Button busy={busy} type="submit">Save limit</Button></div>
  </form>}
  {message&&<p role="status" className="h-notice success">{message}</p>}
  {error&&<p role="alert" className="h-notice error">{error}</p>}
  {state.canEdit&&settingsPage&&<InvoiceAiTrial/>}
 </div>;
}
