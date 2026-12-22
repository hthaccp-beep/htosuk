import {useOrderLeaveGuard} from './useOrderLeaveGuard';
import React, {useCallback,useDeferredValue,useEffect,useMemo,useRef,useState} from 'react';
import {Link,useNavigate,useLocation} from 'react-router-dom';
import {ArrowRight,Check} from 'lucide-react';
import {can,useAppStore} from '../../store';
import type {OrderRecord,OrderItem,ManualOrderItem,Product,DeliverySlot} from '../../types';
import {getCaseUnitLabel,getPackUnitLabel} from '../../types';
import {isSupplierEligibleForOrder,isUserAuthorizedForBranch} from '../../utils/accessControl';
import {calculateOrderTotals} from '../../utils/orderPricing';
import {resolveDeliverySlots,validateBranchDelivery,withDeliverySlot} from '../../utils/deliveryScheduler';
import {computeFulfillmentStatus,canUserProcessFulfillment,STANDARD_SHORTAGE_REASONS} from '../../utils/fulfillmentEngine';
import {Button,Field,Heading,Panel,Modal,money,day,clean,useAction,StillToDo} from './ui';
import {captureCurrentPrices,canEditOutgoing,deliveryUpdate} from './orderModel';
import {orderMinimum} from '../../shared/order-minimum';
import {BasketTotal} from './OrderMinimum';
import {ProductPicker,BasketContents} from './OrderBuilderParts';
import {orderQuantity,MAX_ORDER_QUANTITY} from './orderingHelpers';
import {OrderDetailsDialog,CutoffCountdownNote} from './OrderDetailsDialog';
import {basketAfterDetailsChange,type OrderDetails} from './orderDetails';
import './order-composer.css';
import {useOrderDataRequest} from '../../hooks/syncRequests';
import {useSupplierCategories} from '../../hooks/useSupplierCategories';
import {validateOrderLines} from '../../shared/order-entry';
import {EmailRouting,useOrderSend} from './OrderSendWorkflow';
import type {OrderEmailRoute} from '../../shared/order-email-route';
import {addPending,type PendingOrder} from '../../shared/offline-orders';
import {useOfflineState} from './offlineMode';
import {SendAnotherWay} from './OfflineOrders';
import {useT,tr} from './i18n';

function useOnline(){
  const [online,setOnline]=useState(()=>typeof navigator==='undefined'||navigator.onLine);
  useEffect(()=>{const changed=()=>setOnline(navigator.onLine);window.addEventListener('online',changed);window.addEventListener('offline',changed);return()=>{window.removeEventListener('online',changed);window.removeEventListener('offline',changed);};},[]);
  return online;
}

export function NewOrder(){
  const location=useLocation(),navigate=useNavigate();
  const userId=useAppStore(s=>s.currentUser?.id);
  const [request,setRequest]=useState(()=>({key:location.key,search:location.search}));
  useEffect(()=>{
    // Consume explicit draft/repeat links once. A refresh or a new session then opens a blank form.
    if(location.state?.consumedOrderSource)return;
    setRequest({key:location.key,search:location.search});
    if(location.search)navigate('/new-order',{replace:true,state:{consumedOrderSource:true}});
  },[location.key,location.search,location.state,navigate]);
  return <OrderComposer key={`${userId}:${request.key}`} sourceSearch={request.search}/>;
}
function OrderComposer({sourceSearch}:{sourceSearch:string}){
  const store=useAppStore(),user=store.currentUser!,email=useOrderSend(),t=useT();
  const params=new URLSearchParams(sourceSearch),navigate=useNavigate();
  const sourceId=params.get('draft')||params.get('repeat'),source=store.orders.find(o=>o.id===sourceId),editing=!!params.get('draft');
  const storageKey=`htos-composer:${user.id}:${sourceId||'new'}`;
  const [loaded,setLoaded]=useState(false),[step,setStep]=useState(0),[branchId,setBranch]=useState(''),[supplierId,setSupplier]=useState('');
  const [date,setDate]=useState(''),[slot,setSlot]=useState<DeliverySlot|undefined>(),[notes,setNotes]=useState(''),[search,setSearch]=useState(''),[category,setCategory]=useState('');
  useOrderDataRequest(supplierId,sourceId||'');
  useSupplierCategories(supplierId);
  const [items,setItems]=useState<OrderItem[]>([]),[manual,setManual]=useState<ManualOrderItem[]>([]);
  const [staffName,setStaffName]=useState('');
  // Review order says what is still missing instead of greying out the button (flow study 9.75).
  const nameRef=useRef<HTMLInputElement>(null),tickRef=useRef<HTMLInputElement>(null),[untickNote,setUntickNote]=useState(false),[tried,setTried]=useState(false);
  const [checked,setChecked]=useState(false),[route,setRoute]=useState<OrderEmailRoute|null>(null),[saved,setSaved]=useState<OrderRecord|null>(null);
  const identity=useRef({id:crypto.randomUUID(),createdAt:new Date().toISOString()});
  const action=useAction(),online=useOnline();
  const [pending,setPending]=useState<PendingOrder|null>(null);
  const leave=useOrderLeaveGuard(!saved&&(!!branchId||!!supplierId||!!date||items.length>0||manual.length>0||!!notes),action.busy);
  const [detailsOpen,setDetailsOpen]=useState(true);
  const currentDetails={branchId,supplierId,date,slot};
  useEffect(()=>{if(source&&!loaded){setBranch(source.branchId);setSupplier(source.supplierId);setDate(editing?source.deliveryDate||'':'');setSlot(editing?source.deliverySlot:undefined);setNotes(source.comments||'');setItems(editing?source.items:source.items.map(({sentCaseQty:_sc,sentPackQty:_sp,shortageReason:_sr,...item})=>item));setManual(editing?(source.manualItems||[]):(source.manualItems||[]).map(({sentCaseQty:_sc,sentPackQty:_sp,shortageReason:_sr,...item})=>item));setLoaded(true);setStep(0);setDetailsOpen(true);}},[source,loaded,editing]);
  useEffect(()=>{try{sessionStorage.removeItem(storageKey);}catch{}},[storageKey]);
  const branches=store.branches.filter(b=>b.active&&isUserAuthorizedForBranch(user,b.id));
  const suppliers=store.suppliers.filter(s=>isSupplierEligibleForOrder(user,s,branchId,undefined,can(user,'create_orders')));
  const branch=branches.find(b=>b.id===branchId),supplier=suppliers.find(s=>s.id===supplierId);
  const minimumCheck=orderMinimum(supplier,branchId,items,manual),showPrices=can(user,'view_prices');
  const eligibleProducts=useMemo(()=>store.products.filter(p=>p.active&&p.supplierId===supplierId&&(!p.allowedBranchIds?.length||p.allowedBranchIds.includes(branchId))),[store.products,supplierId,branchId]);
  const categories=useMemo(()=>store.categories.filter(c=>c.active&&(!c.supplierId||c.supplierId===supplierId)),[store.categories,supplierId]);
  const searchTerm=useDeferredValue(search.trim().toLowerCase());
  const visible=useMemo(()=>eligibleProducts.filter(p=>[p.name,p.itemCode,p.chineseName,p.id].some(value=>value?.toLowerCase().includes(searchTerm))),[eligibleProducts,searchTerm]);
  const qty=useCallback((product:Product,unit:'caseQty'|'packQty',value:string)=>{const number=orderQuantity(value);action.setError(Number(value)>MAX_ORDER_QUANTITY?t('Maximum {n} per quantity field. The quantity has been set to {n}.',{n:MAX_ORDER_QUANTITY}):'');setItems(current=>{
    const found=current.find(i=>i.productId===product.id);
    const item:OrderItem={productId:product.id,productNameSnapshot:product.name,chineseNameSnapshot:product.chineseName,itemCodeSnapshot:product.itemCode,caseQty:0,packQty:0,casePriceSnapshot:product.casePrice,packPriceSnapshot:product.packPrice,caseUnitSnapshot:getCaseUnitLabel(product),packUnitSnapshot:getPackUnitLabel(product),vatRate:product.vatRate||0,...found,[unit]:number};
    return [...current.filter(i=>i.productId!==product.id),item].filter(i=>i.caseQty>0||i.packQty>0);
  });},[action.setError,t]);
  const needName=()=>{const name=staffName.trim();if(!name)throw new Error(t('Type your name in "Your name" so everyone can see whose order this is.'));if(name.length>80)throw new Error(t('Your name must be at most 80 characters.'));};
  const stillToDo=()=>[!staffName.trim()&&t('Enter your name'),!checked&&t('Confirm you have checked the order')].filter(Boolean) as string[];
  // Bring the box to the middle of the screen, clear of the fixed bottom area, then put the cursor in it.
  const goToBox=(box:HTMLInputElement|null)=>{box?.scrollIntoView({block:'center'});box?.focus({preventScroll:true});};
  const showMissing=()=>{const missing=stillToDo();if(!missing.length)return false;setTried(true);goToBox((staffName.trim()?tickRef:nameRef).current);return true;};
  const needReady=()=>{if(stillToDo().length)throw new Error(t('To continue: {list}.',{list:stillToDo().join(' · ')}));needName();};
  const validate=()=>{
    validateOrderLines(items,manual);
    if(!branch||!supplier)throw new Error(t('Choose an available branch and supplier.'));
    if(resolveDeliverySlots(supplier,branchId).length&&!slot)throw new Error(t('Choose AM or PM delivery under Change details.'));const delivery=validateBranchDelivery(date,supplier,branch||{id:branchId},new Date(),slot);if(!delivery.valid)throw new Error(delivery.error);
    if(items.some(i=>!eligibleProducts.some(p=>p.id===i.productId)))throw new Error(t('An item is no longer available. Remove it before continuing.'));
  };
  const beginReview=()=>{try{validate();action.setError('');setChecked(false);setUntickNote(false);setTried(false);setRoute(null);setStep(2);}catch(e){action.setError((e as Error).message);}};
  const previewEmail=()=>{if(showMissing())return;void action.run(async()=>{validate();needReady();setRoute(null);setStep(3);setRoute(await email.preview(branchId,supplierId));},'');};
  const makeOrder=(status:'DRAFT'|'PLACED',captured:OrderItem[]):OrderRecord=>clean({id:editing?source!.id:identity.current.id,branchId,branchNameSnapshot:branch!.name,supplierId,supplierNameSnapshot:supplier!.name,orderedByUserId:editing?source!.orderedByUserId:user.id,orderedByNameSnapshot:editing?source!.orderedByNameSnapshot:user.displayName,createdAt:editing?source!.createdAt:identity.current.createdAt,deliveryDate:date,deliverySlot:slot,items:captured,manualItems:manual,comments:notes,minimumOrderCheck:orderMinimum(supplier,branchId,captured,manual),emailTo:supplier!.email,status,...(status==='PLACED'?{orderedByEnteredName:staffName.trim()}:{}),emailStatus:'SKIPPED',receivedStatus:'NEW'});
  // No internet: the order is kept on this device as Pending (offline) and sent another way. HTOS never sends it by itself.
  const confirmOffline=()=>{if(showMissing())return;void action.run(async()=>{
    if(saved||pending)throw new Error(t('This order is already kept on this device.'));
    if(editing)throw new Error(t('Drafts from the order book need the internet. Start a new order instead.'));
    if(!can(user,'submit_orders'))throw new Error(t('Your role cannot perform this action.'));
    validate();needReady();
    const entry=addPending(localStorage,user.id,makeOrder('PLACED',captureCurrentPrices(items,store.products)));
    useOfflineState.getState().refresh();
    leave.saved();setPending(entry);
    setBranch('');setSupplier('');setDate('');setSlot(undefined);setNotes('');setItems([]);setManual([]);setSearch('');setCategory('');setChecked(false);setRoute(null);setStaffName('');
    setStep(5);
  },t('Order kept on this device as Pending (offline).'));};
  const save=(status:'DRAFT'|'PLACED')=>action.run(async()=>{
    if(saved)throw new Error(t('This order is already saved. Open it from the order book.'));
    if(!navigator.onLine)throw new Error(t('Reconnect before saving. Your selections are still here.'));
    if(!can(user,status==='PLACED'?'submit_orders':editing?'edit_drafts':'create_orders'))throw new Error(t('Your role cannot perform this action.'));
    validate();
    if(status==='PLACED')needName();
    if(status==='PLACED'&&(!checked||!route?.ready))throw new Error(t('Review the order details and email recipients before sending.'));
    if(editing&&(!source||source.status!=='DRAFT'))throw new Error(t('This draft is no longer available for editing.'));
    const captured=captureCurrentPrices(items,store.products);
    if(status==='PLACED'&&captured.some((item,i)=>item.casePriceSnapshot!==items[i].casePriceSnapshot||item.packPriceSnapshot!==items[i].packPriceSnapshot||(item.vatRate??0)!==(items[i].vatRate??0))){setItems(captured);setChecked(false);setStep(2);throw new Error(t('Catalogue prices changed. The order record has been refreshed. Please check the details again.'));}
    const order:OrderRecord=makeOrder(status,captured);
    if(editing)await store.updateOrder(order.id,order);else await store.addOrder(order);
    const persisted=useAppStore.getState().orders.find(o=>o.id===order.id)||order;
    leave.saved();
    setSaved(persisted);
    setBranch('');setSupplier('');setDate('');setSlot(undefined);setNotes('');setItems([]);setManual([]);setSearch('');setCategory('');setChecked(false);setRoute(null);setStaffName('');
    if(status==='PLACED'){
      // The record already exists: failure must never create a second order or silently resend.
      setStep(4);
      await email.send(persisted,route!,branch,supplier,store.products,patch=>store.updateOrder(order.id,patch));
    }else navigate('/orders?order='+order.id);
  },status==='PLACED'?t('Order saved. The mail server accepted your order email and PDF.'):t('Draft saved.'));
  const closeReview=()=>{if(action.busy)return;if(pending){navigate('/new-order',{replace:true});return;}if(saved)navigate('/orders?order='+saved.id);else{setStep(1);setChecked(false);action.setError('');}};
  const meta=<div className="h-review-meta"><div><small>{t('Ordering branch').toUpperCase()}</small><strong>{branch?.name}</strong></div><div><small>{t('Supplier').toUpperCase()}</small><strong>{supplier?.name}</strong></div><div><small>{t('Delivery date').toUpperCase()}</small><strong>{withDeliverySlot(day(date),slot,true)}</strong></div></div>;
  const confirmDetails=(next:OrderDetails)=>{
    const basket=basketAfterDetailsChange(currentDetails,next,items,manual,store.products);
    setItems(basket.items);setManual(basket.manual);setBranch(next.branchId);setSupplier(next.supplierId);setDate(next.date);setSlot(next.slot);
    setSearch('');setCategory('');setChecked(false);setRoute(null);setStaffName('');action.setError('');setStep(1);setDetailsOpen(false);
  };
  return <div className={`h-composer h-composer-compact ${step>0?'is-building':''}`}>
    {leave.dialog}
    <Heading eyebrow={t('Ordering').toUpperCase()} title={t('Place order')}/>
    {!saved&&step<2&&<OrderSteps at={step===0?0:1} items={items.length}/>}
    {step<2&&action.feedback}
    {sourceId&&!source&&<div className="h-notice">{t('The source order is loading or outside the current history range. Open it from Order history after loading its date range.')}</div>}
    {step===0&&!saved&&<section className="h-start-placeholder"><h2>{t('Start with your order details')}</h2><p>{t('Choose the branch, supplier and delivery date, then add products.')}</p><Button disabled={!!sourceId&&!loaded} onClick={()=>setDetailsOpen(true)}>{t('Start your order')} <ArrowRight size={16}/></Button></section>}
    {step>0&&!saved&&<>
      <section className="h-order-details-bar" aria-label={t('Confirmed order details')}>
        <div><small>{t('Ordering branch')}</small><strong>{branch?.name||t('Branch unavailable')}</strong></div>
        <div><small>{t('Supplier')}</small><strong>{supplier?.name||t('Supplier unavailable')}</strong></div>
        <div><small>{t('Delivery date')}</small><strong>{withDeliverySlot(day(date),slot,true)}</strong><CutoffCountdownNote supplier={supplier} branchId={branchId} date={date} slot={slot}/></div>
        <div className="h-order-details-actions">
        <Button variant="secondary" onClick={()=>{setStep(1);setDetailsOpen(true);}}><span className="h-desktop-edit-label">{t('Change details')}</span><span className="h-phone-edit-label">{t('Change details')}</span></Button>
        </div>
      </section>
      <div className="h-order-catalogue"><section className="h-panel" aria-label={t('Choose products')}><ProductPicker products={visible} checklistProducts={eligibleProducts} categories={categories} search={search} setSearch={setSearch} category={category} setCategory={setCategory} items={items} manual={manual} setManual={setManual} qty={qty}/></section>
        <div className="h-basket-dock"><BasketTotal check={minimumCheck} showPrices={showPrices} compact/><small className="h-basket-note">{t('Add a supplier note at review')}</small><Button variant="secondary" busy={action.busy} onClick={()=>save('DRAFT')}>{t('Save draft')}</Button><Button busy={action.busy} onClick={beginReview}>{t('Review order')} · {items.length+manual.length} <ArrowRight size={16}/></Button></div>
      </div>
    </>}
    {detailsOpen&&!saved&&(!sourceId||loaded)&&<OrderDetailsDialog current={currentDetails} items={items} manual={manual} editing={editing} started={step>0} onClose={()=>setDetailsOpen(false)} onConfirm={confirmDetails}/>}
      {step>=2&&<Modal title={t(step===5?'Pending (offline) · not sent yet':step===2?'Review order':step===3?'Review email':action.busy?'Sending your order…':action.error?'Order saved · email needs attention':'Order placed')} onClose={closeReview} wide className="h-order-review">
        {(step===2||step===3)&&<OrderSteps at={step}/>}
        {step===5&&pending&&<><p className="h-notice">{t('No internet, so HTOS has kept this order on this device. It has NOT gone to {supplier}. Send it another way now. When the internet is back, HTOS records it in the order book and never sends it twice.',{supplier:pending.order.supplierNameSnapshot})}</p><SendAnotherWay pending={pending} onMarked={()=>navigate('/new-order',{replace:true})}/></>}
        {step===2&&!online&&<p className="h-notice error">{t('You’re offline. Confirming keeps this order on this device as Pending (offline), then you send it by text, phone, print, WhatsApp or email.')}</p>}
        {step<4&&<>{meta}<BasketTotal check={minimumCheck} showPrices={showPrices}/>{step===2?<><p className="h-notice">{t('Please check every item and quantity, and confirm the correct branch, supplier and delivery date.')}</p><BasketContents showPrices={showPrices} items={items} manual={manual} products={store.products} removeItem={id=>{setItems(rows=>rows.filter(i=>i.productId!==id));if(checked)setUntickNote(true);setChecked(false);}} removeManual={id=>{setManual(rows=>rows.filter(i=>i.id!==id));if(checked)setUntickNote(true);setChecked(false);}}/><Field required label={t('Your name')} hint={t('Managers see it as Ordered by in Order history. It is not sent to the supplier.')}><input ref={nameRef} value={staffName} required maxLength={80} autoComplete="name" onChange={e=>{setStaffName(e.target.value);if(action.error)action.setError('');}} placeholder={t('Type your name')}/></Field><Field label={t('Note to supplier')} hint={t('Optional. Included in the order email and purchase order. Write it in English.')}><textarea value={notes} maxLength={3000} onChange={e=>setNotes(e.target.value)} rows={2} placeholder={t('Add delivery instructions or a message for the supplier')}/></Field><label className="h-order-confirm-check"><input ref={tickRef} type="checkbox" checked={checked} onChange={e=>{setChecked(e.target.checked);setUntickNote(false);if(action.error)action.setError('');}}/><span>{t('I have checked the items, quantities, ordering branch, supplier and delivery date.')}</span></label>{untickNote&&<p className="h-order-ready todo" role="status">{t('An item was removed, so tick the box again.')}</p>}</>:<><p className="h-notice">{t('{n} items checked. Send order will save this order and email the purchase order PDF to these recipients.',{n:items.length+manual.length})}</p><p className="h-notice"><strong>{t('Ordered by')}:</strong> {staffName.trim()} <span className="h-muted">· {t('for Order history only, not shown to the supplier')}</span></p>{notes&&<div className="h-notice"><strong>{t('Note to supplier')}</strong><p className="h-supplier-note-preview">{notes}</p></div>}{route?<EmailRouting route={route}/>:action.busy?<p role="status">{t('Checking saved email recipients…')}</p>:<p>{t('Email routing could not be loaded. Go back and try again, or save a draft.')}</p>}</>}</>}
        {step===4&&action.busy&&<p role="status">{t('Your order has been saved. Waiting for the mail server…')}</p>}
        {step===4&&action.error&&<p className="h-notice">{t('Your order is saved once in the order book. Check its email status and the branch inbox before using Resend email.')}</p>}
        {action.feedback}
        <div className="h-dialog-foot">{step===2&&<ReadyLine missing={stillToDo()} tried={tried} onPick={item=>goToBox((item===t('Enter your name')?nameRef:tickRef).current)} next={t(online?'check the email, then send':'keep the order on this device, then send it another way')}/>}{step===5?<><Button variant="secondary" onClick={()=>navigate('/new-order',{replace:true})}>{t('Send later · start new order')}</Button></>:step===4?<><Button variant="secondary" disabled={action.busy} onClick={closeReview}>{t('View saved order')}</Button><Button disabled={action.busy} onClick={()=>navigate('/new-order',{replace:true})}>{t('Start new order')}</Button></>:<><Button variant="secondary" disabled={action.busy} onClick={()=>{action.setError('');if(step===3)setStep(2);else closeReview();}}>{t(step===3?'Back to details':'Keep editing')}</Button><Button variant="secondary" busy={action.busy} onClick={()=>save('DRAFT')}>{t('Save draft')}</Button>{step===2&&!online?<Button busy={action.busy} onClick={confirmOffline}>{t('Confirm (offline)')} <ArrowRight size={16}/></Button>:step===2?<Button busy={action.busy} onClick={previewEmail}>{t('Review email')} <ArrowRight size={16}/></Button>:<Button busy={action.busy} disabled={!route?.ready} onClick={()=>save('PLACED')}>{t('Send order')} <Check size={16}/></Button>}</>}</div>
      </Modal>}
  </div>;
}
export function OrderLines({items,manual=[],showPrices=true}:{items:OrderItem[];manual?:ManualOrderItem[];showPrices?:boolean}){const products=useAppStore(state=>state.products);return <div className="h-table-wrap"><table className="h-table"><thead><tr><th>{tr('Item')}</th><th>{tr('Cases')}</th><th>{tr('Units')}</th>{showPrices&&<th className="number">{tr('Line total')}</th>}</tr></thead><tbody>{items.map(item=><tr key={item.productId}><td><strong>{item.productNameSnapshot}</strong><small lang="zh">{item.chineseNameSnapshot||products.find(product=>product.id===item.productId)?.chineseName}</small><small>{item.itemCodeSnapshot}</small></td><td>{item.caseQty}</td><td>{item.packQty}</td>{showPrices&&<td className="number">{money(calculateOrderTotals([item]).grandTotal)}</td>}</tr>)}{manual.map(m=><tr key={m.id}><td><strong>{m.description}</strong><small>{tr('Custom item')}</small></td><td>{m.caseQty}</td><td>{m.packQty}</td>{showPrices&&<td className="number">{m.pricingStatus==='UNPRICED'?'Unpriced':money(calculateOrderTotals([], [m]).grandTotal)}</td>}</tr>)}</tbody></table></div>;}

export { OrderBook } from './OrderHistory';
function DispatchQuantity({value,max,label,disabled,onChange}:{value:number;max:number;label:string;disabled:boolean;onChange:(value:number)=>void}){
  const [text,setText]=useState(String(value));
  useEffect(()=>{setText(previous=>Number(previous||0)===value?previous:String(value));},[value]);
  return <input aria-label={label} type="text" inputMode="decimal" disabled={disabled||max===0} value={text} onBlur={()=>setText(String(value))} onChange={e=>{const raw=e.target.value;if(!/^\d*(\.\d{0,2})?$/.test(raw))return;const next=Number(raw||0);if(!Number.isFinite(next))return;setText(next>max?String(max):raw);onChange(Math.min(max,next));}}/>;
}
export function ReceiveOrder({order,onClose}:{order:OrderRecord;onClose:()=>void}){
  const store=useAppStore(),action=useAction();const [items,setItems]=useState(order.items.map(i=>({...i,sentCaseQty:i.sentCaseQty??i.caseQty,sentPackQty:i.sentPackQty??i.packQty}))),[manual,setManual]=useState((order.manualItems||[]).map(i=>({...i,sentCaseQty:i.sentCaseQty??i.caseQty,sentPackQty:i.sentPackQty??i.packQty}))),[notes,setNotes]=useState(order.fulfillmentNotes||'');
  const status=computeFulfillmentStatus(items,manual);
  const access=canUserProcessFulfillment(store.currentUser,order,store.suppliers,store.branches);
  if(!can(store.currentUser,'view_received_orders')||!access.allowed)return <Modal title={tr('Supplier access required')} onClose={onClose}><p>{access.reason||'Your role does not have incoming-order access.'}</p><Button onClick={onClose}>{tr('Close')}</Button></Modal>;
  const missingReason=[...items,...manual].some(i=>(i.sentCaseQty<i.caseQty||i.sentPackQty<i.packQty)&&(!i.shortageReason?.trim()||/^Other:\s*$/.test(i.shortageReason)));
  const close=()=>{if(!action.busy)onClose();};
  return <Modal title={order.receivedStatus==='PROCESSED'?'Review dispatch':'Process order'} onClose={close} className="h-process-order" wide>
    <div className="h-process-body">
      <div className="h-process-meta"><div><small>{tr('ORDERING BRANCH')}</small><strong>{order.branchNameSnapshot}</strong></div><div><small>{tr('SUPPLIER')}</small><strong>{order.supplierNameSnapshot}</strong></div><div><small>{tr('DELIVERY')}</small><strong>{withDeliverySlot(day(order.deliveryDate),order.deliverySlot,true)}</strong></div></div>
      <p className="h-muted">{tr('Check each item and confirm the quantities you are sending. Reduce the quantity and add a reason for anything short.')}</p>
      <div className={`h-notice ${status.hasShortages?'h-shortage-summary':''}`} role="status">{status.hasShortages?`${status.shortItemCount} item${status.shortItemCount===1?'':'s'} short — check the highlighted rows.`:'All items ready to send in full.'}</div>
      <div className="h-table-wrap" tabIndex={0} role="region" aria-label={tr('Dispatch quantities')}><table className="h-table h-process-lines"><thead><tr><th>{tr('Item')}</th><th>{tr('Ordered')}<br/>boxes / cases</th><th>{tr('Send')}<br/>boxes / cases</th><th>{tr('Ordered')}<br/>units / packs</th><th>{tr('Send')}<br/>units / packs</th><th>{tr('Status / shortage reason')}</th></tr></thead><tbody>
      {[...items.map((i,index)=>({i,index,kind:'catalogue'})),...manual.map((i,index)=>({i,index,kind:'manual'}))].map(({i,index,kind})=>{
        const applyChange=<T extends {caseQty:number;packQty:number;sentCaseQty:number;sentPackQty:number;shortageReason?:string}>(item:T,field:string,value:string|number):T=>{
          const next={...item,[field]:value};
          if(next.sentCaseQty>=next.caseQty&&next.sentPackQty>=next.packQty){
            const {shortageReason:_removed,...rest}=next;
            return rest as T;
          }
          return next;
        };
        const change=(field:string,value:string|number)=>kind==='catalogue'?setItems(items.map((item,j)=>j===index?applyChange(item,field,value):item)):setManual(manual.map((item,j)=>j===index?applyChange(item,field,value):item));
        const short=i.sentCaseQty<i.caseQty||i.sentPackQty<i.packQty;
        const name='productNameSnapshot' in i?i.productNameSnapshot:i.description;
        const caseUnit=getCaseUnitLabel({caseUnitName:i.caseUnitSnapshot}),packUnit=getPackUnitLabel({packUnitName:i.packUnitSnapshot});
        return <tr key={kind+index} className={short?'h-short-line':''}>
          <td><strong>{name}</strong>{'chineseNameSnapshot' in i&&<small lang="zh">{i.chineseNameSnapshot}</small>}{kind==='manual'&&<small>{tr('Custom item')}</small>}</td>
          <td data-label={tr('Ordered')}>{i.caseQty}<small>{caseUnit}</small></td><td data-label={tr('Send')}><DispatchQuantity label={`${name}: ${caseUnit} to send`} disabled={action.busy} max={i.caseQty} value={i.sentCaseQty} onChange={value=>change('sentCaseQty',value)}/></td>
          <td data-label={tr('Ordered')}>{i.packQty}<small>{packUnit}</small></td><td data-label={tr('Send')}><DispatchQuantity label={`${name}: ${packUnit} to send`} disabled={action.busy} max={i.packQty} value={i.sentPackQty} onChange={value=>change('sentPackQty',value)}/></td>
          <td>{short?<><select aria-label={`${name}: shortage reason`} disabled={action.busy} value={STANDARD_SHORTAGE_REASONS.includes(i.shortageReason as any)?i.shortageReason:i.shortageReason?'Other (See Notes)':''} onChange={e=>change('shortageReason',e.target.value==='Other (See Notes)'?'Other: ':e.target.value)}><option value="">{tr('Select reason')}</option>{STANDARD_SHORTAGE_REASONS.map(r=><option key={r} value={r}>{r}</option>)}</select>{i.shortageReason&&!STANDARD_SHORTAGE_REASONS.includes(i.shortageReason as any)&&<input aria-label={`${name}: shortage note`} disabled={action.busy} value={i.shortageReason} onChange={e=>change('shortageReason',e.target.value)}/>}</>:<span className="h-line-full"><Check size={14}/>{tr('Full')}</span>}</td>
        </tr>;
      })}</tbody></table></div>
      {canEditOutgoing(store.currentUser!,order)&&<Field label={tr('Dispatch notes')}><textarea disabled={action.busy} value={notes} onChange={e=>setNotes(e.target.value)} placeholder={tr('Optional notes for the receiving branch')}/></Field>}
      <p className="h-muted">{tr('Saving moves this order to Incoming Orders → Order history. The delivery note can be sent from there.')}</p>{action.feedback}
    </div>
    <div className="h-dialog-foot"><Button variant="secondary" disabled={action.busy} onClick={close}>{tr('Cancel')}</Button><Button busy={action.busy} disabled={missingReason} onClick={()=>action.run(async()=>{if(missingReason)throw new Error(tr('Add a reason for each shortage.'));await store.markOrderAsProcessed(order.id,clean(deliveryUpdate(order,store.currentUser!,items,manual,status.status,notes)));onClose();})}><Check size={16}/>{tr('Confirm dispatch')}</Button></div>
  </Modal>;
}

/** Under the Review order tick: what is still missing, or that the order is ready (flow study 9.75). */
const ORDER_STEPS=['Details','Products','Review','Send'];
/** Shows where the person is in placing an order and what comes next. */
function OrderSteps({at,items}:{at:number;items?:number}){
  const t=useT();
  const next=at===0?'Next: choose branch, supplier and delivery date.':at===1?(items?'Next: tap Review order at the bottom.':'Next: add products with + or type a quantity.'):at===2?'Next: type your name, tick the box, then Review email.':at===3?'Next: check the email, then Send order.':'';
  return <div className="h-order-steps" aria-label={t('Step {n} of 4',{n:Math.min(at,3)+1})}><ol>{ORDER_STEPS.map((l,i)=><li key={l} className={i<at?'done':i===at?'now':''} aria-current={i===at?'step':undefined}><span>{i<at?<Check size={13} aria-hidden/>:i+1}</span>{t(l)}</li>)}</ol>{next&&<p>{t(next)}</p>}</div>;}
function ReadyLine({missing,next,tried,onPick}:{missing:string[];next:string;tried:boolean;onPick:(item:string)=>void}){
  const t=useT();
  return missing.length
    ?<StillToDo items={missing} required tried={tried} onPick={onPick}/>
    :<p className="h-order-ready done" role="status"><Check size={15} aria-hidden/> {t('Ready. Next: {next}.',{next})}</p>;
}
