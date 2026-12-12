import React from 'react';
import {tr} from './i18n';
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
 return <section className="ic-staff-summary" aria-label={tr('Your upload summary')}>
  <div className="ic-staff-summary-heading"><strong>{tr('Your upload')}</strong><Tag>{documents?tr(documents===1?'1 document saved':'{n} documents saved',{n:documents}):tr('No document saved')}</Tag><Tag>{record.receipt.submittedAt?tr('Report submitted'):tr('Report not submitted')}</Tag></div>
  {record.receipt.checkedByName&&<p className="ic-checked-by-line">{tr('Checked by')} <strong>{record.receipt.checkedByName}</strong></p>}
  {record.receipt.statuses.length>0&&<p>{record.receipt.statuses.map(s=>s==='OTHER'&&record.receipt.issues.some(isPaperIssue)?tr('Shorts or problems on the paper'):tr(labels[s])).join(' · ')}</p>}
  {record.receipt.issues.some(i=>!isPaperIssue(i))&&<ul>{record.receipt.issues.filter(i=>!isPaperIssue(i)).map(i=>{const l=record.lines.find(l=>l.id===i.lineId);return <li key={i.id}><strong>{l?.name||tr('Delivery note')}</strong> — {tr(labels[i.kind])}{i.quantity!=null?` ${i.quantity} ${l?.unit||''}`:''}{i.notes&&<span> · {i.notes}</span>}</li>;})}</ul>}
  <small>{record.receipt.submittedAt?tr('Saved for Accounts to check.'):tr('Upload the document, report what arrived, then submit.')}</small>
 </section>;
}

export function StaffUploadList({orders,summaries,busy,error,onOpen,onRetry,filter,onFilter,page,onPage}:{orders:OrderRecord[];summaries:Record<string,InvoiceReceiptSummary>;busy:boolean;error:string;onOpen:(order:OrderRecord)=>void;onRetry:()=>void;filter:string;onFilter:(filter:string)=>void;page:number;onPage:(page:number)=>void}){
 const all=staffUploadOrders(orders,summaries,filter),pages=Math.max(1,Math.ceil(all.length/UPLOAD_PAGE)),current=Math.min(page,pages-1),visible=all.slice(current*UPLOAD_PAGE,(current+1)*UPLOAD_PAGE);
 return <section className="ic-staff-uploads"><div className="ic-staff-upload-heading"><div><h1>{tr('Upload & delivery')}</h1><p>{tr('Choose an order, upload the document and tell us what arrived.')}</p></div><select aria-label={tr('Delivery report filter')} value={filter} onChange={e=>{onFilter(e.target.value);onPage(0);}}><option value="all">{tr('All orders')}</option><option value="todo">{tr('To upload / report')}</option><option value="submitted">{tr('Submitted')}</option></select></div>
 {error&&<p role="alert">{tr('Upload statuses could not be loaded.')} <Button variant="secondary" onClick={onRetry}>{tr('Retry')}</Button></p>}
 {busy&&<p role="status">{tr('Loading upload statuses…')}</p>}
 <div className="ic-staff-upload-list">{visible.map(o=>{const s=summaries[o.id],count=s?.documents||0;return <article key={o.id}><div><strong>{o.supplierNameSnapshot}</strong><small>{o.branchNameSnapshot} · {day(o.deliveryDate)} · #{shortId(o.id)}{s?.checkedBy?` · Checked by ${s.checkedBy}`:''}</small><div className="ic-staff-upload-tags"><Tag>{tr(busy?'Loading…':!s?'Status unavailable':count===1?'1 document saved':count?'{n} documents saved':'Not uploaded',{n:count})}</Tag>{s&&<Tag>{s.receipt==='SUBMITTED'?tr('Report submitted'):s.receipt==='DRAFT'?tr('Report draft'):tr('Report needed')}</Tag>}{(s?.receipt==='SUBMITTED'||s?.sentBack)&&<Tag tone={staffInvoiceStatus(s).tone}>{staffInvoiceStatus(s).label}</Tag>}</div></div><Button variant="secondary" onClick={()=>onOpen(o)}>{s?.receipt==='SUBMITTED'?tr('View summary'):tr('Upload / report')}</Button></article>;})}</div>
 {!visible.length&&!busy&&<p>{tr('No orders in this view.')}</p>}{pages>1&&<nav className="h-history-pager" aria-label={tr('Upload pages')}><Button variant="secondary" disabled={current===0} onClick={()=>onPage(current-1)}>{tr('Newer')}</Button><span role="status">{tr('Page {page} of {pages}',{page:current+1,pages})}</span><Button variant="secondary" disabled={current>=pages-1} onClick={()=>onPage(current+1)}>{tr('Older')}</Button></nav>}<a className="h-button quiet" href="#/orders">{tr('Older orders in Order history')}</a>
 </section>;
}
