import React,{useCallback,useEffect,useState} from 'react';
import {claimPreparedBy,creditRecordedBy,pendingApprovals,type InvoiceCase} from '../../shared/invoice-case';
import {useAppStore} from '../../store';
import {useCheckWorkflow} from './CheckWorkflow';
import {CaseDocuments,InvoiceField as Field} from './InvoiceCaseCommon';
import {Button,Tag,day,money} from './ui';
import './invoice-cases.css';

type Pending={kind:'CLAIM'}|{kind:'CREDIT';creditId:string};

/** Manager sign-off for supplier claims and credit notes that someone else prepared. */
export function ClaimApprovals({hideWhenEmpty=false}:{hideWhenEmpty?:boolean}){
 const request=useCheckWorkflow(),me=useAppStore(s=>s.currentUser),users=useAppStore(s=>s.users);
 const [records,setRecords]=useState<InvoiceCase[]|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[open,setOpen]=useState(''),[refresh,setRefresh]=useState(0);
 useEffect(()=>{let active=true;setError('');request({action:'invoice-case-approvals'}).then(r=>{if(active)setRecords(r.records);}).catch(e=>{if(active){setRecords([]);setError((e as Error).message);}});return()=>{active=false;};},[request,refresh]);
 const name=useCallback((id?:string)=>!id?'Accounts':id===me?.id?'you':users.find(u=>u.id===id)?.displayName||users.find(u=>u.id===id)?.username||'Accounts',[me?.id,users]);
 if(records===null)return hideWhenEmpty?null:<p role="status">Loading approvals…</p>;
 if(!records.length&&hideWhenEmpty&&!notice&&!error)return null;
 return <section className="h-panel ic-approvals" aria-label="Claims and credit notes waiting for approval">
  <div className="h-panel-head"><div><h2>Waiting for your approval</h2><p>Supplier claims and credit notes prepared by Accounts. Check them against the invoice, then approve or send back.</p></div></div>
  {error&&<p role="alert" className="h-notice error">{error}</p>}
  {notice&&<p role="status" className="h-notice success">{notice}</p>}
  {!records.length&&<p className="ic-step-note">Nothing is waiting for approval.</p>}
  <ul className="ic-approval-list">
   {records.map(r=>{const p=pendingApprovals(r);return <li key={r.id}>
    <button type="button" className="ic-approval-row" aria-expanded={open===r.id} onClick={()=>setOpen(o=>o===r.id?'':r.id)}>
     <span><strong>{r.supplierName}</strong> · {r.branchName} · Invoice {r.invoiceReference||r.id}</span>
     <span className="ic-approval-tags">
      {p.claim&&<Tag tone="amber">Claim {money(p.claim.netPence/100)} net</Tag>}
      {p.credits.map(c=><Tag key={c.id} tone="amber">Credit note {c.reference} · {money(c.grossPence/100)}</Tag>)}
     </span>
    </button>
    {open===r.id&&<ApprovalDetail record={r} me={me} name={name} request={request} onDone={message=>{setNotice(message);setOpen('');setRefresh(v=>v+1);}}/>}
   </li>;})}
  </ul>
 </section>;
}

function ApprovalDetail({record,me,name,request,onDone}:{record:InvoiceCase;me:any;name:(id?:string)=>string;request:(body:any)=>Promise<any>;onDone:(message:string)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[sendBack,setSendBack]=useState<Pending|null>(null),[reason,setReason]=useState('');
 const p=pendingApprovals(record),owner=me?.role==='CREATOR';
 const run=async(kind:string,payload:any,message:string)=>{
  setBusy(true);setError('');
  try{await request({action:'invoice-case-command',caseId:record.id,command:{kind,requestId:crypto.randomUUID(),expectedVersion:record.version,...payload}});onDone(message);}
  catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 };
 const ownClaim=!owner&&claimPreparedBy(record)===me?.id;
 const invoiceDocs=record.documents.filter(d=>d.kind==='INVOICE'||d.kind==='DELIVERY').map(d=>d.id);
 return <div className="ic-approval-detail">
  <p className="ic-step-note">{record.invoiceDate?`Invoice dated ${day(record.invoiceDate)}. `:''}Invoice total {record.invoiceGrossPence!=null?money(record.invoiceGrossPence/100):'not entered'}.</p>
  {!!invoiceDocs.length&&<div><strong>Invoice</strong><CaseDocuments record={record} ids={invoiceDocs}/></div>}
  {p.claim&&record.claim&&<article className="ic-approval-item">
   <h3>Supplier claim · {money(p.claim.netPence/100)} net</h3>
   <p className="ic-step-note">Prepared by {name(p.claim.preparedBy)}{record.claim.preparedAt?` on ${day(record.claim.preparedAt)}`:''}.</p>
   <ul>{record.claim.lines.map(l=><li key={l.lineId}><strong>{record.lines.find(i=>i.id===l.lineId)?.name}</strong>: {money(l.netPence/100)}. {l.reason}</li>)}</ul>
   {ownClaim?<p role="status" className="ic-step-note">You prepared this claim, so another manager must approve it.</p>:
    <div className="ic-row"><Button busy={busy} onClick={()=>void run('approve-claim',{},'Claim approved. Accounts can now email the supplier.')}>Approve claim</Button><Button variant="secondary" disabled={busy} onClick={()=>{setSendBack({kind:'CLAIM'});setReason('');}}>Send back</Button></div>}
  </article>}
  {record.credits.filter(c=>c.status==='DRAFT').map(c=>{const own=!owner&&creditRecordedBy(record,c)===me?.id;return <article key={c.id} className="ic-approval-item">
   <h3>Credit note {c.reference} · {money(c.grossPence/100)} gross</h3>
   <p className="ic-step-note">Recorded by {name(creditRecordedBy(record,c))}. Net {money((c.grossPence-c.vatPence)/100)}, VAT {money(c.vatPence/100)}.</p>
   <CaseDocuments record={record} ids={[c.documentId]}/>
   {own?<p role="status" className="ic-step-note">You recorded this credit note, so another manager must approve it.</p>:
    <div className="ic-row"><Button busy={busy} onClick={()=>void run('approve-credit',{creditId:c.id},`Credit note ${c.reference} approved.`)}>Approve credit note</Button><Button variant="secondary" disabled={busy} onClick={()=>{setSendBack({kind:'CREDIT',creditId:c.id});setReason('');}}>Send back</Button></div>}
  </article>;})}
  {sendBack&&<div className="ic-approval-item">
   <Field label="Why are you sending it back?"><textarea rows={2} value={reason} maxLength={2000} placeholder="e.g. Rice price was agreed by phone, remove it from the claim" onChange={e=>setReason(e.target.value)}/></Field>
   <div className="ic-row"><Button variant="secondary" disabled={busy} onClick={()=>setSendBack(null)}>Cancel</Button><Button busy={busy} disabled={!reason.trim()} onClick={()=>void run(sendBack.kind==='CLAIM'?'return-claim':'return-credit',sendBack.kind==='CLAIM'?{reason}:{creditId:sendBack.creditId,reason},'Sent back to Accounts with your note.')}>Send back to Accounts</Button></div>
  </div>}
  {error&&<p role="alert" className="h-notice error">{error}</p>}
 </div>;
}
