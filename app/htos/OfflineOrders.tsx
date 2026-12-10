import React, {useEffect, useRef, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {MessageSquare,Phone,Printer,Send,Mail,Copy} from 'lucide-react';
import {useAppStore} from '../../store';
import {Button,Modal,Tag,useAction,day} from './ui';
import {withDeliverySlot} from '../../utils/deliveryScheduler';
import {useOfflineState} from './offlineMode';
import {DISPATCH_LABEL,dispatchLinks,orderSheetHtml,markDispatched,removePending,setPendingError,possibleDuplicates,type DispatchMethod,type PendingOrder} from '../../shared/offline-orders';
import {orderReference} from '../../shared/order-reference';

const time=(iso:string)=>new Date(iso).toLocaleString('en-GB',{weekday:'short',hour:'2-digit',minute:'2-digit'});
export function dispatchSummary(p:PendingOrder){return p.dispatch?`Sent manually by ${DISPATCH_LABEL[p.dispatch.method]}, ${time(p.dispatch.at)}, by ${p.dispatch.byName}`:'Pending (offline), not sent yet';}

/** Five ways to get an order to the supplier without HTOS's own email. Text messages need only phone signal. */
export function SendAnotherWay({pending,onMarked}:{pending:PendingOrder;onMarked?:()=>void}){
 const user=useAppStore(s=>s.currentUser)!,supplier=useAppStore(s=>s.suppliers.find(x=>x.id===pending.order.supplierId));
 const [chosen,setChosen]=useState<DispatchMethod|null>(null),[copied,setCopied]=useState(false);
 const links=dispatchLinks(pending.order,supplier);
 const open=(method:DispatchMethod,href?:string)=>{setChosen(method);if(href)window.location.href=href;};
 const print=()=>{
  setChosen('PRINT');
  const w=window.open('','_blank');
  if(!w)return;
  w.document.write(orderSheetHtml(pending.order,`Confirmed offline ${time(pending.queuedAt)}. Not yet in the HTOS order book.`));w.document.close();w.focus();setTimeout(()=>w.print(),300);
 };
 const copy=async()=>{try{await navigator.clipboard.writeText(links.text);setCopied(true);}catch{setCopied(false);}};
 const mark=()=>{if(!chosen)return;markDispatched(localStorage,user.id,pending.order.id,chosen,user.displayName);useOfflineState.getState().refresh();onMarked?.();};
 return <div className="h-offline-send">
  <p className="h-muted">Send this order another way, then tap <strong>Sent this way</strong> so it is never sent twice.</p>
  <div className="h-offline-send-buttons">
   <Button variant="secondary" onClick={()=>open('SMS',links.sms)}><MessageSquare size={16}/>Text{links.mobileLabel?'':' (choose number)'}</Button>
   <Button variant="secondary" disabled={!links.call} onClick={()=>open('PHONE',links.call)}><Phone size={16}/>{links.call?`Call ${links.phoneLabel}`:'No phone number saved'}</Button>
   <Button variant="secondary" onClick={print}><Printer size={16}/>Print</Button>
   <Button variant="secondary" onClick={()=>open('WHATSAPP',links.whatsapp)}><Send size={16}/>WhatsApp</Button>
   <Button variant="secondary" onClick={()=>open('EMAIL_APP',links.email)}><Mail size={16}/>Email</Button>
   <Button variant="secondary" onClick={copy}><Copy size={16}/>{copied?'Copied':'Copy order text'}</Button>
  </div>
  <p className="h-muted">Text messages work with no internet. WhatsApp and email go as soon as the phone finds a signal. Calling? Read out the order below.</p>
  <pre className="h-offline-order-text">{links.text}</pre>
  {chosen&&<div className="h-notice"><p>Did the order go by <strong>{DISPATCH_LABEL[chosen]}</strong>?</p><Button onClick={mark}>Yes, sent this way</Button> <Button variant="secondary" onClick={()=>setChosen(null)}>Not yet</Button></div>}
 </div>;
}

/** Pending offline orders on this device, and what happens to them once the internet is back. */
export function OfflineOrdersPanel({online}:{online:boolean}){
 const pending=useOfflineState(s=>s.pending),refresh=useOfflineState(s=>s.refresh),user=useAppStore(s=>s.currentUser);
 const [open,setOpen]=useState<string|null>(null);
 useEffect(()=>{refresh();},[refresh,user?.id,online]);
 // Orders already sent another way are recorded in the order book by themselves once the internet is back.
 const recording=useRef(false);
 useEffect(()=>{
  if(!online||!user||recording.current)return;
  const ready=pending.filter(p=>p.dispatch&&!p.error);
  if(!ready.length)return;
  recording.current=true;
  void (async()=>{
   for(const p of ready){
    try{await useAppStore.getState().addOrder(p.order,{queuedAt:p.queuedAt,method:p.dispatch!.method,at:p.dispatch!.at,byName:p.dispatch!.byName});removePending(localStorage,user.id,p.order.id);}
    catch(e){if(navigator.onLine)setPendingError(localStorage,user.id,p.order.id,e instanceof Error?e.message:'Could not be recorded.');break;}
   }
   recording.current=false;refresh();
  })();
 },[online,pending,user,refresh]);
 if(!user||!pending.length)return null;
 const current=pending.find(p=>p.order.id===open);
 return <section className="h-notice h-offline-orders" aria-label="Offline orders on this phone">
  <strong>{pending.length} order{pending.length===1?'':'s'} confirmed offline on this phone</strong>
  <ul>{pending.map(p=><li key={p.order.id}><span>{p.order.supplierNameSnapshot} · {p.order.branchNameSnapshot} · ref {orderReference(p.order.id)}</span> <Tag tone={p.dispatch?'green':'amber'}>{dispatchSummary(p)}</Tag>{p.error&&<small className="h-error-text"> {p.error}</small>} <Button variant="secondary" onClick={()=>setOpen(p.order.id)}>{online&&!p.dispatch?'Choose how to send':'Open'}</Button></li>)}</ul>
  {current&&<PendingOrderDialog pending={current} online={online} onClose={()=>setOpen(null)}/>}
 </section>;
}

function PendingOrderDialog({pending,online,onClose}:{pending:PendingOrder;online:boolean;onClose:()=>void}){
 const user=useAppStore(s=>s.currentUser)!,orders=useAppStore(s=>s.orders),navigate=useNavigate(),action=useAction();
 const duplicates=possibleDuplicates(pending,orders),[confirmRemove,setConfirmRemove]=useState(false);
 const done=()=>{useOfflineState.getState().refresh();onClose();};
 // Send now: save it as a draft in the order book, then use the normal review-and-email step.
 const sendNow=()=>action.run(async()=>{
  await useAppStore.getState().addOrder({...pending.order,status:'DRAFT'},{queuedAt:pending.queuedAt});
  removePending(localStorage,user.id,pending.order.id);done();
  navigate('/new-order?draft='+pending.order.id);
 },'Saved as a draft. Review and send it now.');
 const discard=()=>action.run(async()=>{removePending(localStorage,user.id,pending.order.id);done();},'Removed from this phone.');
 return <Modal title={`Offline order · ${pending.order.supplierNameSnapshot}`} onClose={onClose} wide>
  <p><strong>{dispatchSummary(pending)}</strong>. Confirmed {time(pending.queuedAt)} for delivery {withDeliverySlot(day(pending.order.deliveryDate||''),pending.order.deliverySlot)}.</p>
  {duplicates.length>0&&<div className="h-notice error">Possible duplicate: the order book already has {duplicates.length} placed order{duplicates.length===1?'':'s'} for this supplier, branch and delivery day. Check before sending.</div>}
  {online&&!pending.dispatch&&<div className="h-notice"><p>The internet is back. This order has <strong>not</strong> been sent by HTOS. Did it already go another way?</p>
   <div className="h-offline-send-buttons"><Button busy={action.busy} onClick={sendNow}>Not sent: send it now</Button></div>
   <p className="h-muted">If it already went by text, phone or another way, choose how below and tap “Yes, sent this way”. It is then recorded without sending again.</p></div>}
  {!pending.dispatch&&<SendAnotherWay pending={pending} onMarked={done}/>}
  {pending.dispatch&&!online&&<p className="h-muted">This will be saved to the order book by itself when the internet is back.</p>}
  {action.feedback}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Close</Button>{confirmRemove?<Button busy={action.busy} onClick={discard}>Yes, remove it (it will not be recorded)</Button>:<Button variant="secondary" onClick={()=>setConfirmRemove(true)}>Remove from this phone</Button>}</div>
 </Modal>;
}
