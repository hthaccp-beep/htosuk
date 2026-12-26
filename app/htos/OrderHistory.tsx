import React,{useEffect,useState} from 'react';
import {tr} from './i18n';
import {InvoiceUploadStatus,useInvoiceUploadSummaries} from './InvoiceUploadStatus';
import './order-list.css';
import {MinimumFollowUp} from './OrderMinimum';
import {Link,useSearchParams} from 'react-router-dom';
import {Eye,Printer,FileSpreadsheet,Trash2,Truck,Copy,Download,XCircle,Archive,RotateCcw,Calendar,CheckCircle} from 'lucide-react';
import {can,useAppStore} from '../../store';
import {useOrderDataRequest} from '../../hooks/syncRequests';
import type {OrderRecord} from '../../types';
import {getCaseUnitLabel,getPackUnitLabel} from '../../types';
import {canUserProcessFulfillment} from '../../utils/fulfillmentEngine';
import {incomingSupplierIds} from './orderingHelpers';
import {followsUpMinimum,historySuppliers,matchesHistoryFilters,showsEmailLabel} from './historyFilters';
import {invoiceHistoryFilters,matchesInvoiceHistoryStatus} from './historyInvoiceStatus';
import {historyDayGroups} from './historyDayGroups';
import {hasBranchScope,incomingSupplierBranches,pagesOrderHistory} from '../../shared/order-scope';
import {usePagedOrders,useLiveOrder} from './usePagedOrders';
import {canEditOutgoing} from './orderModel';
import {ReceiveOrder} from './Orders';
import {OrderCheck as InvoiceReview} from './DeliveryChecks';
import {invoiceUploadLabel} from '../../shared/invoice-case';
import {EmailStatus,OrderEmail,OrderDocument} from './OrderCommunication';
import {RefundRequest} from './RefundRequest';
import {generateCreditClaimPdf} from '../../utils/creditClaimPdf';
import {dispatchDeliveryNoteNotification} from '../../utils/deliveryCommunication';
import {generateWhatsAppLink} from '../../utils/whatsapp';
import {orderOwner,orderPeople,orderedByText} from '../../shared/order-people';
import {sendEmail} from '../../utils/sendEmail';
import {Button,Field,Empty,Tag,Modal,BranchName,day,ukDateKey,shortId,useAction,api} from './ui';
import {withDeliverySlot} from '../../utils/deliveryScheduler';
import {LIVE_SYNC_DAYS} from '../../constants';
import {usePhoneLayout} from './usePhoneLayout';

export const HISTORY_PAGE=25;
/** The older-orders dates start on the days just before the list, so the boxes are never blank. */
const daysAgo=(days:number)=>ukDateKey(new Date(Date.now()-days*86400000).toISOString());
export function OrderBook({incoming=false}:{incoming?:boolean}) {
  const store=useAppStore(),user=store.currentUser!,[params,setParams]=useSearchParams(),action=useAction(),removeAction=useAction();
  const [search,setSearch]=useState(''),[status,setStatus]=useState(params.get('status')||'ALL'),[branchId,setBranch]=useState(''),[internalBranch,setInternalBranch]=useState(''),[tab,setTab]=useState('new'),[from,setFrom]=useState(()=>daysAgo(LIVE_SYNC_DAYS*2)),[to,setTo]=useState(()=>daysAgo(LIVE_SYNC_DAYS));
  const [supplierId,setSupplier]=useState('');
  const [document,setDocument]=useState<{order:OrderRecord;mode:'ORDER'|'DELIVERY'|'CHECKLIST'}|null>(null),[invoice,setInvoice]=useState<OrderRecord|null>(null),[process,setProcess]=useState<OrderRecord|null>(null),[remove,setRemove]=useState<OrderRecord|null>(null);
  const internal=incomingSupplierBranches(user,store.branches);
  const linked=incomingSupplierIds(user,store.suppliers,store.branches,internalBranch);
  // Owner and whole-group users read history a page at a time from the database (10 Dec 2026); others keep their live list.
  const paged=!incoming&&pagesOrderHistory(user,can(user,'view_prices')),pagedData=usePagedOrders(paged,{branchId,supplierId,status});
  const scoped=paged?pagedData.orders:store.orders.filter(o=>!incoming||o.status==='PLACED'&&linked.has(o.supplierId));
  const supplierOptions=paged?store.suppliers.map(s=>({id:s.id,name:s.name})).sort((a,b)=>a.name.localeCompare(b.name,'en-GB')):historySuppliers(incoming?[]:scoped);
  const candidates=scoped.filter(o=>incoming
    ? (!branchId||o.branchId===branchId)&&(tab==='history'?o.receivedStatus==='PROCESSED':o.receivedStatus!=='PROCESSED')&&`${o.supplierNameSnapshot} ${o.branchNameSnapshot} ${o.id}`.toLowerCase().includes(search.toLowerCase())
    : matchesHistoryFilters(o,{branchId,supplierId,status:['DRAFT','CANCELLED','ARCHIVED','PLACED','OPEN','PROCESSED'].includes(status)?status:'ALL',search:''})
  ).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const invoiceStatusesEnabled=!incoming&&import.meta.env.VITE_ENABLE_INVOICE_CASES==='true'&&can(user,'scan_invoices');
  // One page of 25 at a time (owner, 10 Dec 2026). Invoice statuses are checked for the page on screen only,
  // unless an invoice status filter is chosen, which needs them for every order in the list.
  const [page,setPage]=useState(0);
  const invoiceFilter=!['ALL','DRAFT','PLACED','OPEN','PROCESSED','CANCELLED','ARCHIVED'].includes(status);
  useEffect(()=>setPage(0),[branchId,supplierId,status,search,internalBranch,tab,incoming]);
  const pageOf=<T,>(list:T[])=>list.slice(page*HISTORY_PAGE,(page+1)*HISTORY_PAGE);
  const uploadIds=invoiceStatusesEnabled?(invoiceFilter?candidates:pageOf(candidates)).filter(o=>o.status==='PLACED'&&!o.invoiceVerification&&!o.deliveryCheck&&!o.supplierCase&&canEditOutgoing(user,o)).map(o=>o.id):[];
  const {summaries:uploadSummaries,loading:statusLoading,failed:statusFailed,completed:statusCompleted,total:statusTotal,retry:retryStatuses}=useInvoiceUploadSummaries(uploadIds,!!invoice||!!params.get('order'));
  const orders=incoming?candidates:candidates.filter(o=>matchesInvoiceHistoryStatus(o,uploadSummaries[o.id],status));
  const loadedPages=Math.max(1,Math.ceil(orders.length/HISTORY_PAGE)),more=paged&&!pagedData.exhausted;
  const pages=more?Math.max(loadedPages,page+2):loadedPages,shown=incoming?orders:pageOf(orders);
  useEffect(()=>{if(!more&&page>=pages)setPage(pages-1);},[page,pages,more]);
  // Read older orders only as far as the page asked for. A filter that matches few orders stops after about 300 orders
  // read, and offers "Look further back" instead of reading the whole history by itself.
  const [scanFrom,setScanFrom]=useState(0),needed=(page+1)*HISTORY_PAGE+1;
  useEffect(()=>setScanFrom(pagedData.scanned),[branchId,supplierId,status,search,page]);
  const scanPaused=more&&orders.length<needed&&pagedData.scanned-scanFrom>=300;
  useEffect(()=>{if(more&&pagedData.ready&&!pagedData.loading&&!invoiceFilter&&orders.length<needed&&!scanPaused)void pagedData.loadOlder();},[more,pagedData.ready,pagedData.loading,orders.length,needed,scanPaused,invoiceFilter]);
  const invoiceStatus=(o:OrderRecord)=><InvoiceUploadStatus order={o} summary={uploadSummaries[o.id]} enabled={invoiceStatusesEnabled&&canEditOutgoing(user,o)} loading={statusLoading} accounts={can(user,'review_invoices')&&can(user,'view_prices')}/>;
  const hasFilters=Boolean(branchId||supplierId||search||status!=='ALL'||internalBranch);
  const clearFilters=()=>{setBranch('');setSupplier('');setSearch('');setStatus('ALL');setParams(previous=>{const next=new URLSearchParams(previous);next.delete('status');return next;});};
  const days=incoming?[]:historyDayGroups(shown);
  const [collapsedDays,setCollapsedDays]=useState<Record<string,boolean>>({});
  const [filtersOpen,setFiltersOpen]=useState(false);
  const liveSelected=useLiveOrder(params.get('order'),paged),selected=paged?liveSelected:store.orders.find(o=>o.id===params.get('order'));
  const phone=usePhoneLayout(),managesMinimum=followsUpMinimum(user.role);
  const canInvoice=(o:OrderRecord)=>o.status==='PLACED'&&can(user,'scan_invoices')&&canEditOutgoing(user,o);
  const canEditDraft=(o:OrderRecord)=>o.status==='DRAFT'&&can(user,'edit_drafts')&&canEditOutgoing(user,o)&&(['CREATOR','GM','MANAGER'].includes(user.role)||o.orderedByUserId===user.id);
  const canRemove=(o:OrderRecord)=>canEditOutgoing(user,o)&&can(user,o.status==='DRAFT'?'delete_drafts':'cancel_orders');
  const openRemove=(o:OrderRecord)=>{removeAction.setError('');setRemove(o);};
  const closeRemove=()=>{if(!removeAction.busy){removeAction.setError('');setRemove(null);}};
  const actions=(o:OrderRecord)=><div className="h-history-actions">
    <Button variant="quiet" title={tr('View order')} aria-label={`View order ${shortId(o.id)}`} onClick={()=>setParams(previous=>{const next=new URLSearchParams(previous);next.set('order',o.id);return next;})}><Eye size={17}/><span className="h-history-action-label">{tr(phone?'View order':'View')}</span></Button>
    {canInvoice(o)&&<Button variant="quiet" title={invoiceUploadLabel} aria-label={invoiceUploadLabel+' · '+shortId(o.id)} onClick={()=>setInvoice(o)}><FileSpreadsheet size={17}/><span className="h-history-action-label">{tr(phone?invoiceUploadLabel:'Upload invoice')}</span></Button>}
    <Button variant="quiet" className="h-row-icon" title={incoming?tr('Packing checklist'):'Print / PDF'} aria-label={`Print order ${shortId(o.id)}`} onClick={()=>setDocument({order:o,mode:incoming?'CHECKLIST':'ORDER'})}><Printer size={17}/><span className="h-history-action-label">{incoming?'Checklist':'Print / PDF'}</span></Button>
    {canEditDraft(o)&&<Link className="h-button quiet" to={`/new-order?draft=${o.id}`}>{tr('Edit')}</Link>}
    {canRemove(o)&&<Button variant="quiet" className="h-row-icon" title={o.status==='DRAFT'?tr('Delete draft'):o.status==='CANCELLED'?(o.archived?tr('Restore order'):tr('Remove from list')):tr('Cancel order')} aria-label={`${o.status==='DRAFT'?tr('Delete draft'):o.status==='CANCELLED'?(o.archived?tr('Restore order'):tr('Remove from list')):tr('Cancel order')} ${shortId(o.id)}`} onClick={()=>openRemove(o)}>{o.status==='DRAFT'?<Trash2 size={17}/>:o.status==='CANCELLED'?(o.archived?<RotateCcw size={17}/>:<Archive size={17}/>):<XCircle size={17}/>}<span className="h-history-action-label">{o.status==='DRAFT'?tr('Delete draft'):o.status==='CANCELLED'?(o.archived?tr('Restore order'):tr('Remove from list')):tr('Cancel order')}</span></Button>}
  </div>;
  // Branch always comes first, on the same line as Supplier (owner, 26 Dec 2026).
  const branchFilter=<select aria-label={tr('Ordering branch filter')} value={branchId} onChange={e=>setBranch(e.target.value)}><option value="">{tr('All ordering branches')}</option>{store.branches.filter(b=>incoming||hasBranchScope(user,b.id)).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>;
  return <div className={`h-order-list ${filtersOpen?'h-filters-open':'h-filters-closed'}`}>
    <header className="h-order-list-heading"><h1>{tr(incoming?'Incoming orders':'Order history')}</h1><Button className="h-phone-filter-toggle" variant="secondary" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(value=>!value)}>{tr('Filters')}{hasFilters?` · ${tr('Active')}`:''}</Button></header>
    {incoming&&<div className="h-tabs"><button className={tab==='new'?'active':''} onClick={()=>setTab('new')}>{tr('New orders')} <Tag>{scoped.filter(o=>o.receivedStatus!=='PROCESSED').length}</Tag></button><button className={tab==='history'?'active':''} onClick={()=>setTab('history')}>{tr('Order history')} <Tag>{scoped.filter(o=>o.receivedStatus==='PROCESSED').length}</Tag></button></div>}
    <section className="h-panel" aria-label={tr(incoming?'Incoming orders':tr('Saved orders'))}>
      {incoming?<div className="h-toolbar" data-update-safe>{branchFilter}<input aria-label={tr('Search orders')} placeholder={tr('Search branch, supplier or order')} value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label={tr('Internal supplier branch')} value={internalBranch} onChange={e=>setInternalBranch(e.target.value)}><option value="">{tr('All supplier branches')}</option>{internal.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select><span className="h-order-count">{orders.length} {orders.length===1?'order':'orders'}</span></div>:<>
        <div className="h-toolbar h-history-filters">
          <label className="h-field h-history-filter"><span>{tr('Branch')}</span>{branchFilter}</label>
          <label className="h-field h-history-filter"><span>{tr('Supplier')}</span><select aria-label={tr('Supplier')} value={supplierId} onChange={e=>setSupplier(e.target.value)}><option value="">{tr('All suppliers')}</option>{supplierOptions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="h-field h-history-filter"><span>{tr('Invoice / order status')}</span><select aria-label={tr('Invoice / order status')} value={status} onChange={e=>setStatus(e.target.value)}>{invoiceHistoryFilters.filter(([value])=>invoiceStatusesEnabled||['ALL','DRAFT','CANCELLED','ARCHIVED'].includes(value)).map(([value,label])=><option key={value} value={value}>{tr(label)}</option>)}{['PLACED','OPEN','PROCESSED'].includes(status)&&<option value={status}>{tr('Orders from overview')}</option>}</select></label>
        </div>
        <div className="h-history-filter-summary"><span className="h-order-count" role="status">{statusLoading?tr('Checking invoice statuses: {done} of {total}',{done:statusCompleted,total:statusTotal}):paged&&!pagedData.ready?tr('Loading orders…'):tr(orders.length===1?(more?'1 order so far (newest first)':'1 order'):(more?'{n} orders so far (newest first)':'{n} orders'),{n:orders.length})}</span>{hasFilters&&<Button variant="quiet" onClick={clearFilters}>{tr('Clear filters')}</Button>}{statusFailed&&<span role="status">{tr('Some invoice statuses could not be loaded.')} <Button variant="quiet" onClick={retryStatuses}>{tr('Retry statuses')}</Button></span>}</div>
      </>}
      {(incoming||!paged)&&<details className="h-history-range" data-update-safe><summary>{tr('Show older orders')}</summary><p className="h-muted">{tr('The list shows about the last {n} days. Choose older dates to add those orders.',{n:LIVE_SYNC_DAYS})}</p><div className="h-form-grid"><Field label={tr('From')}><input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></Field><Field label={tr('To')}><input type="date" value={to} onChange={e=>setTo(e.target.value)}/></Field><Button busy={action.busy} onClick={()=>action.run(async()=>{if(!from||!to)throw new Error(tr('Choose both a From and a To date.'));if(from>to)throw new Error(tr('The From date must be on or before the To date.'));await store.fetchArchivedOrders(from,to,incoming);},'History loaded.')}>{tr('Load orders')}</Button></div></details>}{action.feedback}
    {!orders.length?<Empty title={incoming?(tab==='new'?tr('No new orders'):tr('No processed orders yet')):paged&&(!pagedData.ready||pagedData.loading)?tr('Loading orders…'):statusLoading?tr('Loading invoice statuses…'):statusFailed?tr('Invoice statuses unavailable'):tr('No matching orders')}>{statusFailed?tr('Clear the status filter to see your orders.'):paged?(more?tr('No matches in the orders read so far. Try another filter or look further back.'):tr('Try another filter.')):tr('Try another filter or load an older date range.')}</Empty>:incoming?<div className="h-incoming-cards">{orders.map(o=>{
      const access=canUserProcessFulfillment(user,o,store.suppliers,store.branches);
      const allowed=can(user,'view_received_orders')&&access.allowed;
      const reason=access.reason||tr('Your role does not have incoming-order access.');
      return <article className="h-incoming-card" key={o.id} aria-label={`Incoming order ${shortId(o.id)}`}>
        <div className="h-incoming-card-head"><div><h2>{o.branchNameSnapshot}</h2><p>{orderedByText(o)} · #{shortId(o.id)}</p></div><Tag>{o.items.length+(o.manualItems||[]).length} items</Tag></div>
        <div className="h-incoming-meta"><span><Calendar size={14}/>{day(o.createdAt)}</span><span><Truck size={14}/>{tr('Due {date}',{date:withDeliverySlot(day(o.deliveryDate),o.deliverySlot)})}</span><span>{o.supplierNameSnapshot}</span><EmailStatus order={o}/></div>
        {o.status==='PLACED'&&<MinimumFollowUp compact check={o.minimumOrderCheck} showPrices={can(user,'view_prices')}/>} {o.receivedStatus==='PROCESSED'&&<FulfillmentSummary order={o}/>}
        <div className="h-incoming-card-actions"><Button variant="quiet" onClick={()=>setDocument({order:o,mode:'CHECKLIST'})}><Printer size={16}/>{tr('Print checklist')}</Button><div className="h-incoming-primary">{o.receivedStatus==='PROCESSED'&&<DeliveryEmail order={o}/>}<Button disabled={!allowed} title={!allowed?reason:undefined} onClick={()=>setProcess(o)}><CheckCircle size={16}/>{o.receivedStatus==='PROCESSED'?tr('Review dispatch'):tr('Process order')}</Button>{canRemove(o)&&<Button variant="quiet" title={tr('Delete incoming order')} aria-label={`Delete incoming order ${shortId(o.id)}`} onClick={()=>openRemove(o)}><Trash2 size={17}/></Button>}</div></div>
        {!allowed&&<p className="h-incoming-access">{reason}</p>}
      </article>;
    })}</div>:<>
     <div className="h-mobile-history" aria-label={tr('Orders grouped by order date')}>
      <p className="h-history-group-note">{tr('By order date · Tap an order for actions')}</p>
      {days.map((group,index)=><section className="h-history-day" key={group.key}>
       <h2><button type="button" className="h-history-day-toggle" aria-expanded={!(collapsedDays[group.key]??index>0)} aria-controls={`history-day-${group.key}`} onClick={()=>setCollapsedDays(previous=>({...previous,[group.key]:!(previous[group.key]??index>0)}))}><span>{tr(group.label)}</span><span>{tr(group.orders.length===1?'1 order':'{n} orders',{n:group.orders.length})} <span aria-hidden="true">{(collapsedDays[group.key]??index>0)?'＋':'−'}</span></span></button></h2>
       <div id={`history-day-${group.key}`} hidden={collapsedDays[group.key]??index>0}>
        {group.orders.map(o=><details className="h-mobile-history-order" key={o.id}>
         <summary><strong>{o.branchNameSnapshot.replace(/^Hare\s*&\s*Tortoise\s*[–-]\s*/i,'')} · {o.supplierNameSnapshot}</strong><span className="h-mobile-history-meta"><span className="h-mobile-status-pills">{invoiceStatus(o)}{showsEmailLabel(o)&&<EmailStatus order={o}/>}{managesMinimum&&o.status==='PLACED'&&!o.archived&&<MinimumFollowUp compact check={o.minimumOrderCheck} showPrices={can(user,'view_prices')}/>}</span><span>{tr('Delivery {date}',{date:withDeliverySlot(day(o.deliveryDate),o.deliverySlot)})}</span></span></summary>
         <div className="h-mobile-history-expanded"><p>#{shortId(o.id)} · Ordered {new Date(o.createdAt).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})}{orderedByText(o)&&<> by {orderedByText(o)}</>}<br/>{o.branchNameSnapshot}</p>
          {o.status==='PLACED'&&!o.archived&&o.emailStatus!=='SENT'&&o.emailError&&<p className="h-muted">{o.emailError}</p>}
          {o.status==='PLACED'&&!o.archived&&o.emailStatus!=='SENT'&&<OrderEmail order={o}/>}
          <div className="h-order-list-actions">{actions(o)}</div>
         </div>
        </details>)}
       </div>
      </section>)}
     </div>
     <div className="h-table-wrap h-order-list-scroll h-desktop-history" tabIndex={0} role="region" aria-label={tr(incoming?tr('Incoming orders table'):tr('Order book table'))}>
      <table role="table" className={`h-table h-order-list-table ${incoming?'incoming':'outgoing'}`}>
       <thead role="rowgroup"><tr role="row">{incoming?<><th scope="col">{tr('Ordered by')}</th><th scope="col">{tr('Ordered')}</th><th scope="col">{tr('Delivery')}</th><th scope="col">{tr('Supplier')}</th><th scope="col">{tr('Items')}</th><th scope="col">{tr('Status')}</th><th scope="col">{tr('Actions')}</th></>:<><th scope="col">{tr('Ordered')}</th><th scope="col">{tr('Delivery')}</th><th scope="col">{tr('Branch')}</th><th scope="col">{tr('Supplier')}</th><th scope="col">{tr('Invoice / order status')}</th><th scope="col">{tr('Actions')}</th></>}</tr></thead>
       <tbody role="rowgroup">{shown.map(o=><tr role="row" key={o.id}>
        <td role="cell" data-label={incoming?'Ordered by':'Ordered'}>{incoming?<><strong>{o.branchNameSnapshot}</strong><small>#{shortId(o.id)} · {orderedByText(o)}</small></>:<><strong>{day(o.createdAt)}</strong><small>{new Date(o.createdAt).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})} · #{shortId(o.id)}{orderedByText(o)&&<><br/>{tr('By {name}',{name:orderedByText(o)})}</>}</small></>}</td>
        {incoming&&<td>{day(o.createdAt)}<small>{new Date(o.createdAt).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})}</small></td>}
        <td role="cell" data-label={tr('Delivery')}>{withDeliverySlot(day(o.deliveryDate),o.deliverySlot)}</td>{!incoming&&<td role="cell" data-label={tr('Branch')}><BranchName name={o.branchNameSnapshot}/></td>}<td role="cell" data-label={tr('Supplier')}>{o.supplierNameSnapshot}</td>
        {incoming&&<td className="number">{o.items.length+(o.manualItems||[]).length}</td>}
        <td role="cell" data-label={tr('Status')}><div className="h-order-list-status">{invoiceStatus(o)}{incoming?(<>{o.status==='PLACED'&&<MinimumFollowUp compact check={o.minimumOrderCheck} showPrices={can(user,'view_prices')}/>}{o.receivedStatus==='PROCESSED'?<FulfillmentSummary order={o}/>:<><EmailStatus order={o}/><small>{tr('Awaiting processing')}</small></>}</>):(o.status==='PLACED'&&!o.archived&&<>{showsEmailLabel(o)&&<div className="h-status-email-row"><EmailStatus order={o}/><OrderEmail order={o}/></div>}{managesMinimum&&<MinimumFollowUp compact check={o.minimumOrderCheck} showPrices={can(user,'view_prices')}/>}</>)}</div></td>
        <td role="cell" data-label={tr('Actions')}><div className="h-order-list-actions">{actions(o)}{incoming&&o.receivedStatus==='PROCESSED'&&<DeliveryEmail order={o}/>} {incoming&&tab==='new'&&can(user,'view_received_orders')&&canUserProcessFulfillment(user,o,store.suppliers,store.branches).allowed&&<Button onClick={()=>setProcess(o)}><Truck size={15}/> {tr('Process')}</Button>}</div></td>
       </tr>)}</tbody>
      </table>
     </div>
     {!incoming&&pages>1&&<nav className="h-history-pager" aria-label={tr('Order pages')}><Button variant="secondary" disabled={page===0} onClick={()=>setPage(page-1)}>{tr('Newer')}</Button><span role="status">{more?<>{tr('Page {page} · orders {from} to {to}',{page:page+1,from:page*HISTORY_PAGE+1,to:Math.min(orders.length,(page+1)*HISTORY_PAGE)})}</>:<>{tr('Page {page} of {pages} · orders {from} to {to} of {total}',{page:page+1,pages,from:page*HISTORY_PAGE+1,to:Math.min(orders.length,(page+1)*HISTORY_PAGE),total:orders.length})}</>}</span><Button variant="secondary" disabled={page>=pages-1||more&&orders.length<=(page+1)*HISTORY_PAGE&&(scanPaused||invoiceFilter)} onClick={()=>setPage(page+1)}>{tr('Older')}</Button></nav>}
    </>}
    {paged&&pagedData.error&&<p role="alert" className="h-notice error">{pagedData.error}</p>}
    {paged&&more&&(scanPaused||invoiceFilter)&&<div className="h-history-more"><Button variant="secondary" busy={pagedData.loading} onClick={()=>{setScanFrom(pagedData.scanned);void pagedData.loadOlder();}}>{tr('Look further back')}</Button><small className="h-muted">{tr('Reads the next 100 older orders.')}</small></div>}
    </section>
    {selected&&<OrderDetails order={selected} onClose={()=>setParams(previous=>{const next=new URLSearchParams(previous);next.delete('order');return next;})}/>} {document&&<OrderDocument {...document} onClose={()=>setDocument(null)}/>} {invoice&&<InvoiceReview order={invoice} onClose={()=>setInvoice(null)}/>} {process&&<ReceiveOrder order={process} onClose={()=>setProcess(null)}/>} {remove&&<Modal title={remove.status==='DRAFT'?tr('Delete draft?'):remove.status==='CANCELLED'?(remove.archived?tr('Restore to order list?'):tr('Remove from order list?')):tr('Cancel placed order?')} onClose={closeRemove}><p>{remove.status==='DRAFT'?tr('This permanently deletes the draft.'):remove.status==='CANCELLED'?(remove.archived?tr('This returns the order to the list. It stays cancelled and no email is sent.'):tr('This hides the cancelled order from the order list and latest activity. You can find and restore it using the Archived filter. No order details are deleted.')):tr('The order stays in history as cancelled. Contact the supplier separately if it was already sent.')}</p><p>#{shortId(remove.id)} · {remove.supplierNameSnapshot}</p>{removeAction.feedback}<div className="h-dialog-foot"><Button variant="secondary" disabled={removeAction.busy} onClick={closeRemove}>{tr('Keep order')}</Button><Button variant="danger" busy={removeAction.busy} onClick={()=>removeAction.run(async()=>{if(remove.status==='DRAFT')await store.deleteOrder(remove.id);else await api('/api/admin/order-action',{action:remove.status==='CANCELLED'?(remove.archived?'restore':'archive'):'cancel',orderId:remove.id});setRemove(null);},tr('Order updated.'))}>{tr(remove.status==='DRAFT'?'Confirm delete':remove.status==='CANCELLED'?(remove.archived?'Confirm restore':'Confirm removal'):'Confirm cancellation')}</Button></div></Modal>}
  </div>;
}
export function FulfillmentSummary({order}:{order:OrderRecord}){return <div className="h-fulfillment-summary"><span>{tr('Fulfillment:')} <Tag tone={order.fulfillmentStatus==='FULFILLED'?'green':'amber'}>{order.fulfillmentStatus==='FULFILLED'?'Fulfilled':order.fulfillmentStatus==='PARTIAL'?tr('Partial / shortages'):order.fulfillmentStatus==='UNFULFILLED'?'Unfulfilled':'Processed'}</Tag></span><span>{tr('Delivery note:')} <Tag tone={order.deliveryEmailStatus==='SENT'?'green':order.deliveryEmailStatus==='FAILED'?'red':''}>{order.deliveryEmailStatus==='SENT'?'Sent':order.deliveryEmailStatus==='FAILED'?'Failed':order.deliveryEmailStatus==='PENDING'?'Pending':tr('Not sent')}</Tag></span></div>;}
function OrderDetails({order,onClose}:{order:OrderRecord;onClose:()=>void}){
  // Products for this order's supplier only, loaded while it is open (pages no longer load every product).
  useOrderDataRequest(order.supplierId);
  const store=useAppStore(),user=store.currentUser!,action=useAction(),[document,setDocument]=useState<'ORDER'|'DELIVERY'|'CHECKLIST'|null>(null),[invoice,setInvoice]=useState(false),[process,setProcess]=useState(false),[refund,setRefund]=useState(false);
  const branch=store.branches.find(b=>b.id===order.branchId),supplier=store.suppliers.find(s=>s.id===order.supplierId);
  const canEditDraft=order.status==='DRAFT'&&can(user,'edit_drafts')&&canEditOutgoing(user,order)&&(['CREATOR','GM','MANAGER'].includes(user.role)||order.orderedByUserId===user.id);
  return <Modal title={`Order details · #${shortId(order.id)}`} onClose={onClose} className="h-order-details"><div className="h-order-details-body"><div className="h-review-meta"><div><small>{tr('BRANCH')}</small><strong>{order.branchNameSnapshot}</strong></div><div><small>{tr('SUPPLIER')}</small><strong>{order.supplierNameSnapshot}</strong></div><div><small>{tr('CREATED')}</small><strong>{new Date(order.createdAt).toLocaleString('en-GB',{timeZone:'Europe/London'})}</strong></div><div><small>{tr('DELIVERY')}</small><strong>{withDeliverySlot(day(order.deliveryDate),order.deliverySlot,true)}</strong></div><OrderPeople order={order}/></div><div className="h-communication-card"><div><small>{tr('COMMUNICATION STATUS')}</small><p><EmailStatus order={order}/></p>{order.emailSentAt&&<small>{tr('Accepted {time}',{time:new Date(order.emailSentAt).toLocaleString('en-GB',{timeZone:'Europe/London'})})}</small>}{order.emailError&&order.emailStatus!=='SENT'&&<p className="h-muted">{order.emailError}</p>}{order.whatsAppStatus==='OPENED'&&<Tag>{tr('WhatsApp link opened')}</Tag>}</div><OrderEmail order={order}/></div>{order.status==='PLACED'&&branch&&supplier?.mobileNumber&&can(user,'submit_orders')&&canEditOutgoing(user,order)&&<a className="h-button quiet" href={generateWhatsAppLink({...order,manualItems:order.manualItems||[]},branch,supplier.mobileNumber,store.products)} target="_blank" rel="noreferrer">{tr('Open WhatsApp order')}</a>}<MinimumFollowUp check={order.status==='PLACED'?order.minimumOrderCheck:undefined} showPrices={can(user,'view_prices')}/><h3 className="h-details-label">{tr('Items ordered')}</h3><CompactOrderLines order={order}/>{order.comments&&<div className="h-notice">{order.comments}</div>}{order.receivedStatus==='PROCESSED'&&<><FulfillmentSummary order={order}/><div className="h-dispatch-lines">{[...order.items.map(i=>({name:i.productNameSnapshot,...i})),...(order.manualItems||[]).map(i=>({name:i.description,...i}))].map((i,index)=><div key={index}><strong>{i.name}</strong><span>{tr('Sent')} {i.sentCaseQty??i.caseQty} {i.caseUnitSnapshot||'Box'} · {i.sentPackQty??i.packQty} {i.packUnitSnapshot||'Unit'}</span>{i.shortageReason&&<small>{i.shortageReason}</small>}</div>)}</div>{order.fulfillmentNotes&&<p className="h-notice">{order.fulfillmentNotes}</p>}<DeliveryEmail order={order}/></>}{action.feedback}</div><div className="h-detail-actions"><Button variant="secondary" onClick={onClose}>{tr('Close')}</Button><Button variant="secondary" onClick={()=>setDocument('ORDER')}><Printer size={16}/> {tr('Print / PDF')}</Button>{canEditDraft&&<Link className="h-button" to={`/new-order?draft=${order.id}`}>{tr('Edit draft')}</Link>}{order.status==='PLACED'&&<>{can(user,'place_orders')&&canEditOutgoing(user,order)&&<Link className="h-button secondary" to={`/new-order?repeat=${order.id}`}><Copy size={16}/> {tr('Repeat order')}</Link>}{can(user,'scan_invoices')&&canEditOutgoing(user,order)&&<Button variant="secondary" onClick={()=>setInvoice(true)}><FileSpreadsheet size={16}/> {tr('Check delivery / invoice')}</Button>}{can(user,'view_received_orders')&&canUserProcessFulfillment(user,order,store.suppliers,store.branches).allowed&&<Button variant="secondary" onClick={()=>setProcess(true)}><Truck size={16}/>{order.receivedStatus==='PROCESSED'?tr('Review dispatch'):tr('Process order')}</Button>}{order.receivedStatus==='PROCESSED'&&<Button variant="secondary" onClick={()=>setDocument('DELIVERY')}>{tr('Delivery note PDF')}</Button>}</>}{order.creditNoteClaim&&can(user,'view_prices')&&<Button variant="secondary" onClick={()=>action.run(async()=>{const result=generateCreditClaimPdf(order.creditNoteClaim!,branch,supplier);result.doc.save(result.fileName);},tr('Credit claim downloaded.'))}><Download size={16}/> {tr('Credit claim PDF')}</Button>}{(order.creditNoteClaim||order.supplierCase)&&can(user,'scan_invoices')&&canEditOutgoing(user,order)&&<Button onClick={()=>setRefund(true)}>{tr('Supplier request / credits')}</Button>}</div>{refund&&<RefundRequest order={order} onClose={()=>setRefund(false)}/>}{document&&<OrderDocument order={order} mode={document} onClose={()=>setDocument(null)}/>} {invoice&&<InvoiceReview order={order} onClose={()=>setInvoice(false)}/>} {process&&<ReceiveOrder order={order} onClose={()=>setProcess(false)}/>}</Modal>;
}

/** Who started the order and who pressed Send, saved from each person's own login. */
function OrderPeople({order}:{order:OrderRecord}){
  const owner=orderOwner(order);
  if(!owner.name)return null;
  const sentAt=order.sentAt?new Date(order.sentAt).toLocaleString('en-GB',{timeZone:'Europe/London',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'';
  if(owner.typed)return <div><small>{tr('ORDERED BY')}</small><strong>{owner.name}</strong>{owner.signedInAs&&<small>{tr('Signed in as {name}',{name:owner.signedInAs})}</small>}{owner.startedBy&&<small>{tr('Draft started by {name}',{name:owner.startedBy})}</small>}{sentAt&&<small>{tr('Sent {time}',{time:sentAt})}</small>}</div>;
  const {createdBy,sentBy}=orderPeople(order);
  return <><div><small>{order.status==='DRAFT'?'STARTED BY':sentBy?'CREATED BY':'ORDERED BY'}</small><strong>{createdBy}</strong></div>{sentBy&&<div><small>{tr('SENT BY')}</small><strong>{sentBy}</strong>{sentAt&&<small>{sentAt}</small>}</div>}</>;
}

function CompactOrderLines({order}:{order:OrderRecord}) {
  const lines=[...order.items.map(i=>({...i,name:i.productNameSnapshot,chinese:i.chineseNameSnapshot,code:i.itemCodeSnapshot})),...(order.manualItems||[]).map(i=>({...i,name:i.description,chinese:'',code:'Custom item'}))];
  return <ul className="h-compact-order-lines">{lines.map((line,index)=><li key={index}><div><strong>{line.name}</strong>{line.chinese&&<small lang="zh">{line.chinese}</small>}{line.code&&<small>{line.code}</small>}</div><span>{[line.caseQty>0?`${line.caseQty} ${getCaseUnitLabel({caseUnitName:line.caseUnitSnapshot})}`:'',line.packQty>0?`${line.packQty} ${getPackUnitLabel({packUnitName:line.packUnitSnapshot})}`:''].filter(Boolean).join(' · ')||'0'}</span></li>)}</ul>;
}

function DeliveryEmail({order}:{order:OrderRecord}){
  const store=useAppStore(),action=useAction(),[open,setOpen]=useState(false),branch=store.branches.find(b=>b.id===order.branchId),supplier=store.suppliers.find(s=>s.id===order.supplierId);
  useOrderDataRequest(open?order.supplierId:'');
  const close=()=>{if(!action.busy){action.setError('');setOpen(false);}};
  if(!branch||order.deliveryEmailStatus==='SENT'||!can(store.currentUser,'view_received_orders')||!canUserProcessFulfillment(store.currentUser,order,store.suppliers,store.branches).allowed)return null;
  return <><Button variant="quiet" onClick={()=>{action.setError('');setOpen(true);}}>{tr('Send delivery note')}</Button>{open&&<Modal title={tr('Send delivery note')} onClose={close}><p>{tr('To:')} {branch.email||tr('No email configured')}</p><p className="h-muted">{tr('The delivery note includes quantities dispatched and any shortages. Check the branch inbox before sending again after a previous attempt.')}</p>{action.feedback}<div className="h-dialog-foot"><Button variant="secondary" disabled={action.busy} onClick={close}>{tr('Cancel')}</Button><Button busy={action.busy} onClick={()=>action.run(async()=>{const result=await dispatchDeliveryNoteNotification({order,branch,supplier,products:store.products,recipientEmail:branch.email||'',sendEmailFn:sendEmail});await store.updateOrder(order.id,{deliveryEmailStatus:result.status,deliveryEmailError:result.error||'',...(result.sentAt?{deliveryEmailSentAt:result.sentAt}:{}),deliveryEmailRetryCount:(order.deliveryEmailRetryCount||0)+1});if(!result.success)throw new Error(result.error);setOpen(false);},'Delivery note accepted by mail server.')}>{tr('Confirm & send')}</Button></div></Modal>}</>;
}


