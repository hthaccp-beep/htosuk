import React,{useState,useEffect} from 'react';
import {tr} from './i18n';
import {useOrderDataRequest} from '../../hooks/syncRequests';
import { Mail, Download, Printer } from 'lucide-react';
import { can,useAppStore } from '../../store';
import type { OrderRecord } from '../../types';

import {EmailRouting,useOrderSend} from './OrderSendWorkflow';
import type {OrderEmailRoute} from '../../shared/order-email-route';
import { canEditOutgoing } from './orderModel';
import { emailActionPresentation, emailState } from './communicationState';
import { Button,Modal,Tag,useAction,shortId } from './ui';

export function EmailStatus({order}:{order:OrderRecord}){const status=emailState(order);return <span title={status.detail}><Tag tone={status.tone}>{tr(status.label)}</Tag></span>;}
export function OrderEmail({order,review=false,resendSent=false}:{order:OrderRecord;review?:boolean;resendSent?:boolean}) {
  const store=useAppStore(),action=useAction(),[open,setOpen]=useState(review),email=useOrderSend(),[route,setRoute]=useState<OrderEmailRoute|null>(null),[loading,setLoading]=useState(false);
  const allowed=order.status==='PLACED'&&(resendSent||order.emailStatus!=='SENT')&&can(store.currentUser,'submit_orders')&&canEditOutgoing(store.currentUser!,order);
  useOrderDataRequest(open&&allowed?order.supplierId:'');
  useEffect(()=>{if(!open||!allowed)return;let cancelled=false;setRoute(null);setLoading(true);action.setError('');email.preview(order.branchId,order.supplierId).then(next=>{if(!cancelled)setRoute(next);}).catch(e=>{if(!cancelled)action.setError(e.message);}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;};},[open,allowed,order.branchId,order.supplierId,email]);
  const supplier=store.suppliers.find(s=>s.id===order.supplierId),branch=store.branches.find(b=>b.id===order.branchId);
  const state=emailState(order),copy=emailActionPresentation(order);
  const send=()=>action.run(async()=>{
    if(!allowed)throw new Error(tr('You cannot send email for this order.'));
    if(!navigator.onLine)throw new Error(tr('Reconnect before sending.'));
    if(!route?.ready)throw new Error(tr('Review the email recipients first.'));
    await email.send(order,route,branch,supplier,store.products,patch=>store.updateOrder(order.id,patch),'resend');
    setOpen(false);
  },tr('Mail server accepted the email and PDF.'));
  if(!allowed)return null;
  return <><Button variant="quiet" className="h-email-retry-btn" onClick={()=>setOpen(true)}><Mail size={14}/>{tr(copy.buttonLabel)}</Button>{!open&&action.feedback}{open&&<Modal title={copy.modalTitle} onClose={()=>{if(!action.busy)setOpen(false);}}><div className="h-notice"><EmailStatus order={order}/><p>{tr(state.detail)}</p>{order.emailStatus==='SENT'&&<p><strong>{tr('This order was already emailed. Resending sends the supplier a second copy, marked as a copy. Do not use it to change the order.')}</strong></p>}{order.emailError&&order.emailError!==state.detail&&<p className="h-muted">{tr('Last error:')} {order.emailError}</p>}{(order.emailRetryCount||0)>0&&<small>{tr('Previous attempts: {n}',{n:order.emailRetryCount||0})}</small>}</div>{route?<EmailRouting route={route}/>:loading?<p role="status">{tr('Checking saved recipients…')}</p>:<p>{tr('Check the branch email settings before trying again.')}</p>}{action.feedback}<div className="h-dialog-foot"><Button variant="secondary" disabled={action.busy} onClick={()=>setOpen(false)}>{tr('Cancel')}</Button><Button busy={action.busy} disabled={!route?.ready} onClick={send}>{tr(copy.confirmLabel)}</Button></div></Modal>}</>;
}
export function OrderDocument({order,mode='ORDER',onClose}:{order:OrderRecord;mode?:'ORDER'|'DELIVERY'|'CHECKLIST';onClose:()=>void}){
  const store=useAppStore(),[url,setUrl]=useState(''),[error,setError]=useState('');
  useEffect(()=>{let cancelled=false,objectUrl='';import('../../utils/orderEmail').then(({generateOrderPDF})=>generateOrderPDF(order,store.branches.find(b=>b.id===order.branchId),store.suppliers.find(s=>s.id===order.supplierId),store.products,mode)).then(base64=>{if(cancelled)return;const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));objectUrl=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));setUrl(objectUrl);}).catch(e=>setError(e.message));return()=>{cancelled=true;if(objectUrl)URL.revokeObjectURL(objectUrl);};},[order,store.branches,store.suppliers,store.products,mode]);
  return <Modal title={mode==='ORDER'?tr('Purchase order PDF'):mode==='DELIVERY'?'Delivery note PDF':tr('Packing slip PDF')} onClose={onClose} wide>{error?<div role="alert" className="h-notice error">{error}</div>:url?<iframe title={tr('Order PDF preview')} className="h-pdf-preview" src={url}/>:<p>{tr('Preparing document…')}</p>}<div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>{tr('Close')}</Button>{url&&<><a className="h-button secondary" href={url} download={`HTOS-${shortId(order.id)}-${mode.toLowerCase()}.pdf`}><Download size={15}/> {tr('Download PDF')}</a><a className="h-button" href={url} target="_blank" rel="noreferrer"><Printer size={15}/> {tr('Open to print')}</a></>}</div></Modal>;
}
