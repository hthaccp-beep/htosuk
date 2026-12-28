import React,{useState} from 'react';
import {useCheckWorkflow} from './CheckWorkflow';
import {Button,day,useAction} from './ui';

type LastReset={startedAt:string;done:boolean;reset:number;undoable:number;undoneAt:string|null;problems:number}|null;
type ResetStatus={toReset:number;unread:number;skipped:number;last:LastReset};
const invoices=(n:number)=>`${n} ${n===1?'invoice':'invoices'}`;

/** 28 Dec 2026: the owner clears every check still open and starts again. Nothing runs until the second button. */
export function InvoiceCheckReset(){
 const request=useCheckWorkflow(),action=useAction(),[status,setStatus]=useState<ResetStatus|null>(null),[result,setResult]=useState('');
 const load=async()=>setStatus(await request({action:'invoice-case-reset-status'}));
 const run=()=>action.run(async()=>{
  setResult('');let cursor='',last:LastReset=null;
  for(let i=0;i<500;i++){const r=await request({action:'invoice-case-reset-run',cursor});last=r.last;if(r.done||!r.cursor)break;cursor=r.cursor;setResult(`${invoices(r.last.reset)} reset so far. Keep this page open.`);}
  setResult(last?.problems?`${invoices(last.problems)} could not be reset and stayed as before. Press Reset again to retry.`:'');
  await load();
 },'Checks reset. Open Check invoices to start again from the oldest.');
 const undo=()=>action.run(async()=>{
  setResult('');let offset=0,restored=0,kept=0;
  for(let i=0;i<500;i++){const r=await request({action:'invoice-case-reset-undo',offset});restored+=r.restored;kept+=r.kept;offset=r.offset;if(r.done)break;}
  setResult(`${invoices(restored)} put back.${kept?` ${invoices(kept)} opened or changed since the reset kept the newer check.`:''}`);
  await load();
 },'Reset undone.');
 const last=status?.last,waiting=status?status.toReset:0;
 return <div className="ic-check-reset">
  <div className="ic-row"><p className="ic-step-note">Start the invoice checks again: clear every check that is not approved yet.</p>
   {!status?<button type="button" className="ic-simple-inline-action" disabled={action.busy} onClick={()=>void action.run(load,'')}>{action.busy?'Counting invoices…':'Reset invoice checks'}</button>:<button type="button" className="ic-simple-inline-action" disabled={action.busy} onClick={()=>{setStatus(null);setResult('');}}>Close</button>}</div>
  {status&&<div className="ic-check-rules-form">
   <p><strong>{waiting?`${invoices(waiting)} will be reset.`:'No invoice has a check to clear.'}</strong>{status.skipped>0&&` ${invoices(status.skipped)} with a claim, credit note or later delivery will not be touched.`}</p>
   <ul>
    <li><strong>Cleared:</strong> invoice number, date and totals, billed figures, item decisions, ticks and holds.</li>
    <li><strong>Kept:</strong> orders, delivery reports, stock, photos, Accounts notes, remembered supplier names and finished AI readings.</li>
    {status.unread>0&&<li><strong>Not read yet:</strong> {invoices(status.unread)}. The AI reads each one when you open it, if its scan is ready.</li>}
   </ul>
   <div className="ic-row"><Button busy={action.busy} disabled={!waiting} onClick={()=>void run()}>{waiting?`Reset ${invoices(waiting)}`:'Nothing to reset'}</Button>
    {!!last?.undoable&&<Button variant="secondary" disabled={action.busy} onClick={()=>void undo()}>Undo last reset</Button>}</div>
   {!!last?.undoable&&<p className="ic-step-note">Last reset {day(last.startedAt)}: {invoices(last.reset)}. Undo puts back the earlier check for invoices nobody has opened or changed since.</p>}
  </div>}
  {result&&<p role="status" className="h-notice">{result}</p>}
  {action.feedback}
 </div>;
}
