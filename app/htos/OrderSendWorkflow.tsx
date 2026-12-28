import React, {createContext,useContext} from 'react';
import type {OrderRecord,Branch,Supplier,Product} from '../../types';
import type {OrderEmailRoute} from '../../shared/order-email-route';
import {sendEmail} from '../../utils/sendEmail';
import {sendAndRecordOrderEmail} from './communicationState';
import {api,shortId} from './ui';
import {useT} from './i18n';
export interface OrderSendServices {
  preview(branchId:string,supplierId:string):Promise<OrderEmailRoute>;
  send(order:OrderRecord,route:OrderEmailRoute,branch:Branch|undefined,supplier:Supplier|undefined,products:Product[],save:(patch:Partial<OrderRecord>)=>Promise<unknown>,purpose?:'order'|'resend'):Promise<void>;
}
const services:OrderSendServices={
  preview:(branchId,supplierId)=>api('/api/admin/workspace',{action:'order-email-preview',branchId,supplierId}),
  async send(order,route,branch,supplier,products,save,purpose='order'){
    if(!route.ready)throw new Error(route.error||'Email is not ready.');
    const {generateOrderPDF,generateOrderEmailContent}=await import('../../utils/orderEmail');
    const content=generateOrderEmailContent(order,branch,supplier,products);
    // The supplier already has this order: say so in the subject, so it is not delivered twice.
    const subject=order.emailStatus==='SENT'?'COPY - '+content.subject:content.subject;
    const pdf=await generateOrderPDF(order,branch,supplier,products);
    await sendAndRecordOrderEmail(order,()=>sendEmail({purpose,orderId:order.id,branchId:order.branchId,supplierId:order.supplierId,routeKey:route.routeKey,to:route.to.join(','),subject,html:content.htmlBody,attachments:[{filename:'HTOS-'+shortId(order.id)+'.pdf',content:pdf,encoding:'base64'}]}),save);
  }
};
export const OrderSendContext=createContext<OrderSendServices>(services);
export const useOrderSend=()=>useContext(OrderSendContext);
export function EmailRouting({route}:{route:OrderEmailRoute}) {
  const t=useT();
  return <><dl className="h-email-routing" aria-label={t('Email recipients')}><div><dt>{t('From')}</dt><dd>{route.fromName} &lt;{route.from}&gt;</dd></div><div><dt>{t('To')}</dt><dd>{route.to.join(', ')}</dd></div><div><dt>{t('Reply-to')}</dt><dd>{route.replyTo}</dd></div><div><dt>{t('Copy (CC)')}</dt><dd>{route.cc.join(', ')||t('None')}</dd></div></dl><p className="h-notice">{t('Purchase order PDF attached · Items and quantities only')}</p>{route.error&&<div className="h-notice error" role="alert">{route.error}</div>}</>;
}
