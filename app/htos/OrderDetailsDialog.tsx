import React,{useEffect,useState} from 'react';
import {ArrowRight} from 'lucide-react';
import {useAppStore,can} from '../../store';
import {isSupplierEligibleForOrder,isUserAuthorizedForBranch} from '../../utils/accessControl';
import {cutoffCountdown,deliveryDateBounds,friendlyDay,deliverySlotNames,describeSlotCutoff,getLondonDateTime,openDeliverySlots,resolveDeliverySlots,validateBranchDelivery} from '../../utils/deliveryScheduler';
import type {OrderItem,ManualOrderItem,Supplier,DeliverySlot} from '../../types';
import {basketAfterDetailsChange,type OrderDetails} from './orderDetails';
import {Button,Field,Modal} from './ui';
import {usePhoneLayout} from './usePhoneLayout';
import {mobileDeliveryDates} from './mobileDeliveryDates';
import {useT,type Translate} from './i18n';
import type {CutoffCountdown} from '../../utils/deliveryScheduler';

/** The cut-off countdown in the person's language. Anything not in pieces stays as written. */
export function countdownText(countdown:CutoffCountdown,t:Translate){
  const p=countdown.parts;
  if(!p?.thisDelivery)return t(countdown.text);
  return t(p.when==='today'?'Order within {left} for this delivery (cut-off {time} today).':p.when==='tomorrow'?'Order within {left} for this delivery (cut-off {time} tomorrow).':'Order within {left} for this delivery (cut-off {time} on {day}).',{left:p.left,time:p.time,day:p.day});
}
export function OrderDetailsDialog({current,items,manual,editing,started,onClose,onConfirm}:{current:OrderDetails;items:OrderItem[];manual:ManualOrderItem[];editing:boolean;started:boolean;onClose:()=>void;onConfirm:(details:OrderDetails)=>void}){
  const store=useAppStore(),user=store.currentUser!;
  const phone=usePhoneLayout(),t=useT();
  const [details,setDetails]=useState(current),[error,setError]=useState('');
  const branches=store.branches.filter(b=>b.active&&isUserAuthorizedForBranch(user,b.id));
  const suppliers=store.suppliers.filter(s=>isSupplierEligibleForOrder(user,s,details.branchId,undefined,can(user,'create_orders')));
  const branch=branches.find(b=>b.id===details.branchId),supplier=suppliers.find(s=>s.id===details.supplierId);
  // Re-check every 30 seconds so the countdown and closed times stay true while the dialog is open.
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{const timer=window.setInterval(()=>setNow(new Date()),30000);return()=>window.clearInterval(timer);},[]);
  const slots=supplier?resolveDeliverySlots(supplier,details.branchId):[];
  const open=supplier&&details.date?openDeliverySlots(details.date,supplier,details.branchId,now).map(s=>s.slot):[];
  const delivery=supplier&&details.date?validateBranchDelivery(details.date,supplier,branch||{id:details.branchId},now,details.slot):null;
  const needsSlot=slots.length>0&&!details.slot;
  const countdown=supplier?cutoffCountdown(supplier,details.branchId,details.date&&(!slots.length||details.slot)?details.date:undefined,details.slot,now):null;
  const availableDates=supplier?mobileDeliveryDates(supplier,details.branchId,now,branch):[];
  // Picking a date chooses its first open time (or keeps the chosen one if still open).
  const pickDate=(date:string)=>{const times=supplier?openDeliverySlots(date,supplier,details.branchId,now).map(s=>s.slot):[];change({date,slot:details.slot&&times.includes(details.slot)?details.slot:times[0]});};
  const removed=basketAfterDetailsChange(current,details,items,manual,store.products).removed;
  const change=(patch:Partial<OrderDetails>)=>{setDetails(value=>({...value,...patch}));setError('');};
  return <Modal title={t(started?'Change order details':'Start your order')} onClose={onClose} className="h-order-details-dialog">
    <p className="h-details-intro">{t('Check these three details before choosing products.')}</p>
    <form onSubmit={event=>{event.preventDefault();const missing=[!branch&&t('Ordering branch'),!supplier&&t('Supplier'),!details.date&&t('Delivery date')].filter(Boolean) as string[];if(missing.length){setError(t('Still to choose: {list}.',{list:missing.join(' · ')}));return;}if(needsSlot){setError(t('Choose a delivery time: Morning (AM) or Afternoon (PM).'));return;}const check=validateBranchDelivery(details.date,supplier,branch||{id:details.branchId},new Date(),details.slot);if(!check.valid){setError(check.error||'Choose an available delivery date.');return;}onConfirm(details);}}>
      <Field label={'1 · '+t('Ordering branch')}><select autoFocus required disabled={editing} value={details.branchId} onChange={event=>{const branchId=event.target.value;change({branchId,supplierId:'',date:'',slot:undefined});}}><option value="">{t('Select branch')}</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      <Field label={'2 · '+t('Supplier')}><select required disabled={editing||!branch} value={details.supplierId} onChange={event=>change({supplierId:event.target.value,date:'',slot:undefined})}><option value="">{t('Select supplier')}</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      {branches.length===0&&<p className="h-notice" role="status">{t('You are not set up for any branch yet. Ask your manager to tick your branch in Settings › Team.')}</p>}
      {branch&&suppliers.length===0&&<p className="h-notice" role="status">{t('No suppliers are set up for you at {branch}. Ask your manager to tick them for you in Settings › Team.',{branch:branch.name})}</p>}
      <Field label={'3 · '+t('Delivery date')}>{phone?<select required disabled={!supplier} value={details.date} onChange={event=>pickDate(event.target.value)}>
        <option value="">{t('Select delivery date')}</option>
        {details.date&&!availableDates.some(d=>d.value===details.date)&&<option value={details.date} disabled>{friendlyDay(details.date)}: {t('closed')}</option>}
        {availableDates.map(date=><option key={date.value} value={date.value}>{date.label}</option>)}
      </select>:<input type="date" required disabled={!supplier} min={getLondonDateTime().dateStr} max={deliveryDateBounds().max} value={details.date} onChange={event=>pickDate(event.target.value)}/>}</Field>
      {slots.length>0&&<fieldset className="h-delivery-slots" disabled={!details.date}><legend>{t('Delivery time')}</legend>{slots.map(rule=>{const isOpen=open.includes(rule.slot);return <label key={rule.slot} className={isOpen?'':'closed'}><input type="radio" name="delivery-slot" value={rule.slot} checked={details.slot===rule.slot} disabled={!isOpen} onChange={()=>change({slot:rule.slot})}/><span><strong>{t(deliverySlotNames[rule.slot])}</strong><small>{details.date&&!isOpen?t('Closed for this date'):t('Order by {time}',{time:describeSlotCutoff(rule)})}</small></span></label>;})}</fieldset>}
      {countdown&&<p className={`h-cutoff-countdown ${countdown.urgency.toLowerCase()}`} role="status">{countdownText(countdown,t)}</p>}
      {phone&&supplier&&<p className="h-details-help">{t(availableDates.length?'Available dates in the next 7 days.':'No delivery dates are available in the next 7 days. Check the supplier schedule.')}</p>}
      {supplier?.deliverySchedules&&(supplier.deliverySchedules[details.branchId]||supplier.deliverySchedules.default)&&<p className="h-details-help">{supplier.deliverySchedules[details.branchId]||supplier.deliverySchedules.default}</p>}
      {delivery&&!delivery.valid&&<div className="h-notice error" role="alert">{t(delivery.error||'')}</div>}
      {error&&error!==delivery?.error&&<div className="h-notice error" role="alert">{error}</div>}
      {removed.length>0&&<div className="h-details-removals" role="status"><strong>{t('{n} item(s) will leave this basket',{n:removed.length})}</strong><p>{t('These items are not available for the selected branch or supplier. Cancel to keep your current order.')}</p><ul>{removed.map((name,i)=><li key={i}>{name}</li>)}</ul></div>}
      <p className="h-details-help">{t(editing?'The branch and supplier are fixed for a saved draft.':'You can change these details later.')} {t('Add your supplier note at review.')}</p>
      <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>{t('Cancel')}</Button><Button type="submit">{t(started?'Apply changes':'Choose products')}<ArrowRight size={16}/></Button></div>
    </form>
  </Modal>;
}

/** Small live countdown under the chosen delivery on the order screen; quiet until the last two hours. */
export function CutoffCountdownNote({supplier,branchId,date,slot}:{supplier?:Supplier;branchId:string;date:string;slot?:DeliverySlot}){
  const [now,setNow]=useState(()=>new Date()),t=useT();
  useEffect(()=>{const timer=window.setInterval(()=>setNow(new Date()),30000);return()=>window.clearInterval(timer);},[]);
  const countdown=supplier&&date?cutoffCountdown(supplier,branchId,date,slot,now):null;
  if(!countdown)return null;
  return <small className={`h-cutoff-inline ${countdown.urgency.toLowerCase()}`} role={countdown.urgency==='NORMAL'?undefined:'status'}>{countdownText(countdown,t)}</small>;
}
