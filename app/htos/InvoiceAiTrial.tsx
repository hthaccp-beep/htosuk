import React,{useEffect,useState} from 'react';
import {useCheckWorkflow} from './CheckWorkflow';
import {Button} from './ui';

type Invoice={caseId:string;supplier:string;branch:string;date:string;reference:string;checked:boolean;openaiRead:boolean};
type Check={label:string;expected:string;found:string;ok:boolean};
type Score={checked:number;correct:number;percent:number|null;checks:Check[]};
type Result={caseId:string;model:string;supplier:string;branch:string;reference:string;costPence:number;seconds:number;failed:boolean;reason?:string;code?:string;truth?:'CHECKED'|'OPENAI'|'NONE';gemini?:Score;openai?:Score|null};
type Summary={model:string;label:string;tested:number;failed:number;againstChecked:number;geminiPercent:number|null;openaiPercent:number|null;agreePercent?:number|null;avgCostPence:number;avgSeconds:number};
type State={invoices:Invoice[];results:Result[];summary:Summary[];models:{id:string;label:string;ready?:boolean}[];spentPence:number;capPence:number;keyReady:boolean};
const pounds=(p:number)=>'£'+(p/100).toFixed(2);
const pct=(v:number|null|undefined)=>v==null?'—':v+'%';

/**
 * 18 Dec 2026: owner-only test of Gemini against OpenAI on real invoices, before Gemini becomes the main AI.
 * 22 Dec 2026: GPT-6 Luna (cheapest) can be tested the same way. "Live reader" = the OpenAI model reading invoices today.
 * Lives in Settings > Accounts under the AI allowance (no separate page). Nothing on the invoices changes.
 */
export function InvoiceAiTrial(){
 const request=useCheckWorkflow();
 const [state,setState]=useState<State|null>(null),[open,setOpen]=useState(false),[model,setModel]=useState('gemini-3.5-flash-lite'),[picked,setPicked]=useState<string[]>([]),[progress,setProgress]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[hint,setHint]=useState('');
 const load=()=>request({action:'invoice-case-ai-trial-list'}).then((r:State)=>{setState(r);setPicked(p=>p.length?p:r.invoices.filter(i=>i.checked&&i.openaiRead).slice(0,25).map(i=>i.caseId));}).catch(()=>setState(null));
 useEffect(()=>{if(open&&!state)load();},[open]); // eslint-disable-line react-hooks/exhaustive-deps
 const run=async()=>{
  setBusy(true);setError('');setHint('');
  for(let i=0;i<picked.length;i++){
   setProgress(`Testing ${i+1} of ${picked.length}. Keep this page open.`);
   try{const r=await request({action:'invoice-case-ai-trial-run',caseId:picked[i],model});if(r.hint)setHint(r.hint);}
   catch(e){setError((e as Error).message);break;}
  }
  setProgress('');await load();setBusy(false);
 };
 return <div className="ic-ai-trial">
  <p className="ic-step-note"><strong>AI reading test (owner only).</strong> The AI you pick (Gemini or GPT-6 Luna) reads the same cleaned invoice scans that the live reader (OpenAI 5.4 mini) read, and both are marked against the figures Accounts checked. Nothing on the invoices changes. <button type="button" className="ic-simple-inline-action" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Close':'Open the test'}</button></p>
  {open&&!state&&<p className="h-muted">Loading invoices…</p>}
  {open&&state&&<>
   {!state.keyReady&&<p role="alert" className="h-notice error">No AI key is set on the server, so the test can't run. Add GEMINI_API_KEY or HTOS_INVOICE_OPENAI_API_KEY in Vercel.</p>}
   <p className="ic-step-note">Test spending so far: <strong>{pounds(state.spentPence)}</strong> of the {pounds(state.capPence)} test limit. Gemini needs its key on a Google project with billing switched on; GPT-6 Luna uses the same OpenAI key as the live reader.</p>
   {state.summary.length>0&&<table className="ic-ai-trial-summary"><thead><tr><th>AI tested</th><th>Invoices tested</th><th>Correct: AI tested</th><th>Correct: live reader (same invoices)</th><th>Same as live reader (not checked yet)</th><th>Cost per invoice</th><th>Time per invoice</th><th>Failed</th></tr></thead>
    <tbody>{state.summary.map(s=><tr key={s.model}><td>{s.label}</td><td>{s.tested} ({s.againstChecked} checked by Accounts)</td><td><strong>{pct(s.geminiPercent)}</strong></td><td>{pct(s.openaiPercent)}</td><td>{pct(s.agreePercent)}</td><td>{s.avgCostPence}p</td><td>{s.avgSeconds}s</td><td>{s.failed}</td></tr>)}</tbody></table>}
   <label className="h-field"><span>AI to test</span><select value={model} onChange={e=>setModel(e.target.value)}>{state.models.map(m=><option key={m.id} value={m.id}>{m.label}{m.ready===false?' (key not set)':''}</option>)}</select></label>
   {state.invoices.length===0?<p className="h-muted">No invoices with a cleaned scan yet. Invoices uploaded before version 9.85 can't be tested.</p>:<>
    <p className="ic-step-note">Tick the invoices to test. Invoices already checked by Accounts give a fair mark for both AIs, so they are ticked first. Add a few handwritten ones (for example Tazaki or T&amp;S). {picked.length} ticked.</p>
    <ul className="ic-ai-trial-list">{state.invoices.map(i=>{const done=state.results.filter(r=>r.caseId===i.caseId);return <li key={i.caseId}><label className="h-check">
     <input type="checkbox" checked={picked.includes(i.caseId)} disabled={busy} onChange={e=>setPicked(p=>e.target.checked?[...p,i.caseId]:p.filter(x=>x!==i.caseId))}/>
     <span><strong>{i.supplier}</strong> · {i.branch} · {i.date}{i.reference?` · ${i.reference}`:''} · {i.checked?'checked by Accounts':'not checked yet (compared with OpenAI)'}{!i.openaiRead&&' · OpenAI did not finish'}</span></label>
     {done.map(r=><details key={r.model} className="ic-ai-trial-result"><summary>{state.models.find(m=>m.id===r.model)?.label||r.model}: {r.failed?`failed (${r.reason}${r.code?', '+r.code:''})`:r.truth==='NONE'?'read it, but nothing to mark it against yet (not checked by Accounts and the live reader did not finish)':`${r.gemini?.correct}/${r.gemini?.checked}${r.openai?` · live reader ${r.openai.correct}/${r.openai.checked}`:''}${r.truth==='OPENAI'?' (agreement with the live reader)':''}`} · {r.costPence}p · {r.seconds}s</summary>
      {r.gemini&&<ul>{r.gemini.checks.map((c,n)=><li key={n} className={c.ok?'is-ok':'is-wrong'}>{c.ok?'✓':'✗'} {c.label}: expected {c.expected}, it read {c.found}{r.openai?.checks[n]&&`, live reader read ${r.openai.checks[n].found}`}</li>)}</ul>}
     </details>)}
    </li>;})}</ul>
    {state.models.find(m=>m.id===model)?.ready===false&&<p className="h-notice error">The key for this AI is not set on the server, so it can't be tested yet. Pick another AI.</p>}
    <div className="ic-row"><Button busy={busy} disabled={!state.keyReady||!picked.length||state.models.find(m=>m.id===model)?.ready===false} onClick={run}>{picked.length?`Test ${picked.length} invoice${picked.length===1?'':'s'}`:'Tick invoices to test'}</Button></div>
   </>}
   {progress&&<p role="status" className="h-notice">{progress}</p>}
   {hint&&<p role="alert" className="h-notice error">{hint}</p>}
   {error&&<p role="alert" className="h-notice error">{error}</p>}
  </>}
 </div>;
}
