import React,{useEffect,useState} from 'react';
import {ArrowRight} from 'lucide-react';
import {useAppStore,can} from '../../store';
import {isSupplierEligibleForOrder,isUserAuthorizedForBranch} from '../../utils/accessControl';
import {cutoffCountdown,deliveryDateBounds,friendlyDay,deliverySlotNames,describeSlotCutoff,getLondonDateTime,openDeliverySlots,resolveDeliverySlots,validateDeliveryDate} from '../../utils/deliveryScheduler';
import type {OrderItem,ManualOrderItem,Supplier,DeliverySlot} from '../../types';
import {basketAfterDetailsChange,type OrderDetails} from './orderDetails';
import {Button,Field,Modal} from './ui';
import {usePhoneLayout} from './usePhoneLayout';
import {mobileDeliveryDates} from './mobileDeliveryDates';

export function OrderDetailsDialog({current,items,manual,editing,started,onClose,onConfirm}:{current:OrderDetails;items:OrderItem[];manual:ManualOrderItem[];editing:boolean;started:boolean;onClose:()=>void;onConfirm:(details:OrderDetails)=>void}){
  const store=useAppStore(),user=store.currentUser!;
  const phone=usePhoneLayout();
  const [details,setDetails]=useState(current),[error,setError]=useState('');
  const branches=store.branches.filter(b=>b.active&&isUserAuthorizedForBranch(user,b.id));
  const suppliers=store.suppliers.filter(s=>isSupplierEligibleForOrder(user,s,details.branchId,undefined,can(user,'create_orders')));
  const branch=branches.find(b=>b.id===details.branchId),supplier=suppliers.find(s=>s.id===details.supplierId);
  // Re-check every 30 seconds so the countdown and closed times stay true while the dialog is open.
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{const timer=window.setInterval(()=>setNow(new Date()),30000);return()=>window.clearInterval(timer);},[]);
  const slots=supplier?resolveDeliverySlots(supplier,details.branchId):[];
  const open=supplier&&details.date?openDeliverySlots(details.date,supplier,details.branchId,now).map(s=>s.slot):[];
  const delivery=supplier&&details.date?validateDeliveryDate(details.date,supplier,details.branchId,now,details.slot):null;
  const needsSlot=slots.length>0&&!details.slot;
  const countdown=supplier?cutoffCountdown(supplier,details.branchId,details.date&&(!slots.length||details.slot)?details.date:undefined,details.slot,now):null;
  const availableDates=supplier?mobileDeliveryDates(supplier,details.branchId,now):[];
  // Picking a date chooses its first open time (or keeps the chosen one if still open).
  const pickDate=(date:string)=>{const times=supplier?openDeliverySlots(date,supplier,details.branchId,now).map(s=>s.slot):[];change({date,slot:details.slot&&times.includes(details.slot)?details.slot:times[0]});};
  const removed=basketAfterDetailsChange(current,details,items,manual,store.products).removed;
  const change=(patch:Partial<OrderDetails>)=>{setDetails(value=>({...value,...patch}));setError('');};
  return <Modal title={started?'Change order details':'Start your order'} onClose={onClose} className="h-order-details-dialog">
    <p className="h-details-intro">Check these three details before choosing products.</p>
    <form onSubmit={event=>{event.preventDefault();const missing=[!branch&&'the ordering branch',!supplier&&'the supplier',!details.date&&'the delivery date'].filter(Boolean) as string[];if(missing.length){setError(`Choose ${missing.length>1?missing.slice(0,-1).join(', ')+' and '+missing[missing.length-1]:missing[0]}.`);return;}if(needsSlot){setError('Choose a delivery time: Morning (AM) or Afternoon (PM).');return;}const check=validateDeliveryDate(details.date,supplier,details.branchId,new Date(),details.slot);if(!check.valid){setError(check.error||'Choose an available delivery date.');return;}onConfirm(details);}}>
      <Field label="1 · Ordering branch"><select autoFocus required disabled={editing} value={details.branchId} onChange={event=>{const branchId=event.target.value;change({branchId,supplierId:'',date:'',slot:undefined});}}><option value="">Select branch</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      <Field label="2 · Supplier"><select required disabled={editing||!branch} value={details.supplierId} onChange={event=>change({supplierId:event.target.value,date:'',slot:undefined})}><option value="">Select supplier</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      {branches.length===0&&<p className="h-notice" role="status">You are not set up for any branch yet. Ask your manager to tick your branch in Settings › Team.</p>}
      {branch&&suppliers.length===0&&<p className="h-notice" role="status">No suppliers are set up for you at {branch.name}. Ask your manager to tick them for you in Settings › Team.</p>}
      <Field label="3 · Delivery date">{phone?<select required disabled={!supplier} value={details.date} onChange={event=>pickDate(event.target.value)}>
        <option value="">Select delivery date</option>
        {details.date&&!availableDates.some(d=>d.value===details.date)&&<option value={details.date} disabled>{friendlyDay(details.date)}: closed</option>}
        {availableDates.map(date=><option key={date.value} value={date.value}>{date.label}</option>)}
      </select>:<input type="date" required disabled={!supplier} min={getLondonDateTime().dateStr} max={deliveryDateBounds().max} value={details.date} onChange={event=>pickDate(event.target.value)}/>}</Field>
      {!phone&&availableDates.length>0&&<div className="h-date-quick" role="group" aria-label="Next open delivery dates"><small>Next open dates:</small>{availableDates.map(date=><button type="button" key={date.value} className={details.date===date.value?'on':''} aria-pressed={details.date===date.value} onClick={()=>pickDate(date.value)}>{date.label}</button>)}</div>}
      {slots.length>0&&<fieldset className="h-delivery-slots" disabled={!details.date}><legend>Delivery time</legend>{slots.map(rule=>{const isOpen=open.includes(rule.slot);return <label key={rule.slot} className={isOpen?'':'closed'}><input type="radio" name="delivery-slot" value={rule.slot} checked={details.slot===rule.slot} disabled={!isOpen} onChange={()=>change({slot:rule.slot})}/><span><strong>{deliverySlotNames[rule.slot]}</strong><small>{details.date&&!isOpen?'Closed for this date':'Order by '+describeSlotCutoff(rule)}</small></span></label>;})}</fieldset>}
      {countdown&&<p className={`h-cutoff-countdown ${countdown.urgency.toLowerCase()}`} role="status">{countdown.text}</p>}
      {phone&&supplier&&<p className="h-details-help">{availableDates.length?'Available dates in the next 7 days.':'No delivery dates are available in the next 7 days. Check the supplier schedule.'}</p>}
      {supplier?.deliverySchedules&&(supplier.deliverySchedules[details.branchId]||supplier.deliverySchedules.default)&&<p className="h-details-help">{supplier.deliverySchedules[details.branchId]||supplier.deliverySchedules.default}</p>}
      {delivery&&!delivery.valid&&<div className="h-notice error" role="alert">{delivery.error}</div>}
      {error&&error!==delivery?.error&&<div className="h-notice error" role="alert">{error}</div>}
      {removed.length>0&&<div className="h-details-removals" role="status"><strong>{removed.length} {removed.length===1?'item will':'items will'} leave this basket</strong><p>These items are not available for the selected branch or supplier. Cancel to keep your current order.</p><ul>{removed.map((name,i)=><li key={i}>{name}</li>)}</ul></div>}
      <p className="h-details-help">{editing?'The branch and supplier are fixed for a saved draft.':'You can change these details later.'} Add your supplier note at review.</p>
      <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit">{started?'Apply changes':'Choose products'}<ArrowRight size={16}/></Button></div>
    </form>
  </Modal>;
}

/** Small live countdown under the chosen delivery on the order screen; quiet until the last two hours. */
export function CutoffCountdownNote({supplier,branchId,date,slot}:{supplier?:Supplier;branchId:string;date:string;slot?:DeliverySlot}){
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{const timer=window.setInterval(()=>setNow(new Date()),30000);return()=>window.clearInterval(timer);},[]);
  const countdown=supplier&&date?cutoffCountdown(supplier,branchId,date,slot,now):null;
  if(!countdown)return null;
  return <small className={`h-cutoff-inline ${countdown.urgency.toLowerCase()}`} role={countdown.urgency==='NORMAL'?undefined:'status'}>{countdown.text}</small>;
}
