import React from 'react';
import type {OrderRecord} from '../../types';
import type {InvoiceCase} from '../../shared/invoice-case';
import {staffInvoiceStatus,type InvoiceReceiptSummary} from '../../shared/invoice-receipt-summary';
import {Button,Tag,day,shortId} from './ui';
import './staff-upload-summary.css';
import {UPLOAD_PAGE,staffUploadOrders} from './staffUploadOrders';
import {isPaperIssue} from './staffQuickReport';

const labels={RECEIVED:'Received',OUT_OF_STOCK:'Out of stock',MISSING:'Missing',DAMAGED:'Damaged',INCORRECT:'Incorrect',OTHER:'Other'};
export function StaffReportSummary({record}:{record:Pick<InvoiceCase,'documents'|'receipt'|'lines'>}){
 const documents=record.documents.filter(d=>!d.removed&&(d.kind==='INVOICE'||d.kind==='DELIVERY')).length;
 return <section className="ic-staff-summary" aria-label="Your upload summary">
  <div className="ic-staff-summary-heading"><strong>Your upload</strong><Tag>{documents?`${documents} document${documents===1?'':'s'} saved`:'No document saved'}</Tag><Tag>{record.receipt.submittedAt?'Report submitted':'Report not submitted'}</Tag></div>
  {record.receipt.checkedByName&&<p className="ic-checked-by-line">Checked by <strong>{record.receipt.checkedByName}</strong></p>}
  {record.receipt.statuses.length>0&&<p>{record.receipt.statuses.map(s=>s==='OTHER'&&record.receipt.issues.some(isPaperIssue)?'Shorts or problems on the paper':labels[s]).join(' · ')}</p>}
  {record.receipt.issues.some(i=>!isPaperIssue(i))&&<ul>{record.receipt.issues.filter(i=>!isPaperIssue(i)).map(i=>{const l=record.lines.find(l=>l.id===i.lineId);return <li key={i.id}><strong>{l?.name||'Delivery note'}</strong> — {labels[i.kind]}{i.quantity!=null?` ${i.quantity} ${l?.unit||''}`:''}{i.notes&&<span> · {i.notes}</span>}</li>;})}</ul>}
  <small>{record.receipt.submittedAt?'Saved for Accounts to check.':'Upload the document, report what arrived, then submit.'}</small>
 </section>;
}

export function StaffUploadList({orders,summaries,busy,error,onOpen,onRetry,filter,onFilter,page,onPage}:{orders:OrderRecord[];summaries:Record<string,InvoiceReceiptSummary>;busy:boolean;error:string;onOpen:(order:OrderRecord)=>void;onRetry:()=>void;filter:string;onFilter:(filter:string)=>void;page:number;onPage:(page:number)=>void}){
 const all=staffUploadOrders(orders,summaries,filter),pages=Math.max(1,Math.ceil(all.length/UPLOAD_PAGE)),current=Math.min(page,pages-1),visible=all.slice(current*UPLOAD_PAGE,(current+1)*UPLOAD_PAGE);
 return <section className="ic-staff-uploads"><div className="ic-staff-upload-heading"><div><h1>Upload & delivery</h1><p>Choose an order, upload the document and tell us what arrived.</p></div><select aria-label="Delivery report filter" value={filter} onChange={e=>{onFilter(e.target.value);onPage(0);}}><option value="all">All orders</option><option value="todo">To upload / report</option><option value="submitted">Submitted</option></select></div>
 {error&&<p role="alert">Upload statuses could not be loaded. <Button variant="secondary" onClick={onRetry}>Retry</Button></p>}
 {busy&&<p role="status">Loading upload statuses…</p>}
 <div className="ic-staff-upload-list">{visible.map(o=>{const s=summaries[o.id],count=s?.documents||0;return <article key={o.id}><div><strong>{o.supplierNameSnapshot}</strong><small>{o.branchNameSnapshot} · {day(o.deliveryDate)} · #{shortId(o.id)}{s?.checkedBy?` · Checked by ${s.checkedBy}`:''}</small><div className="ic-staff-upload-tags"><Tag>{busy?'Loading…':!s?'Status unavailable':count?`${count} document${count===1?'':'s'} saved`:'Not uploaded'}</Tag>{s&&<Tag>{s.receipt==='SUBMITTED'?'Report submitted':s.receipt==='DRAFT'?'Report draft':'Report needed'}</Tag>}{(s?.receipt==='SUBMITTED'||s?.sentBack)&&<Tag tone={staffInvoiceStatus(s).tone}>{staffInvoiceStatus(s).label}</Tag>}</div></div><Button variant="secondary" onClick={()=>onOpen(o)}>{s?.receipt==='SUBMITTED'?'View summary':'Upload / report'}</Button></article>;})}</div>
 {!visible.length&&!busy&&<p>No orders in this view.</p>}{pages>1&&<nav className="h-history-pager" aria-label="Upload pages"><Button variant="secondary" disabled={current===0} onClick={()=>onPage(current-1)}>Newer</Button><span role="status">Page {current+1} of {pages}</span><Button variant="secondary" disabled={current>=pages-1} onClick={()=>onPage(current+1)}>Older</Button></nav>}<a className="h-button quiet" href="#/orders">Older orders in Order history</a>
 </section>;
}
