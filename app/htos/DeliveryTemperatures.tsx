import React,{useEffect,useImperativeHandle,useState} from 'react';
import {tr} from './i18n';
import {can,useAppStore} from '../../store';
import {Button,Field,Tag,useAction} from './ui';
import {ks,ksSave,localNow,newRequestId,toIso,ukDateTime} from './kitchenApi';
import {photoNeed,deliveryConditions,type DeliveryCondition,AWAITING_HACCP,outsideDraft,storageLabels,packagingLabels,thawingLabels,receiptDecisions,londonDate,type DeliveryLimits,type KitchenRecord,type Storage,type Packaging,type Thawing,type ReceiptDecision} from '../../shared/kitchen-safety';
import {OfflineQueueBanner,PhotoPicker,RecordBody,photoBody,type NewPhoto} from './KitchenForms';
import {deliveryTemperatureUser} from '../../shared/workspace-access';
import {deliveryProbeGroups,needsProbe,type ProductStorage} from '../../shared/product-storage';
import './kitchen-safety.css';

interface DeliveryData {photoRules?:Record<string,string>;orderId:string;supplierName:string;unplanned?:boolean;lines:{lineId:string;name:string;product?:boolean}[];records:KitchenRecord[];probes:{id:string;name:string}[];storage:Record<string,ProductStorage>;limits:DeliveryLimits}
type Row = {include:boolean;storage:Storage;reading:string;batch:string;useBy:string;packaging:Packaging|'';thawing:Thawing|'';decision:ReceiptDecision|'';condition:DeliveryCondition[];remark:string};
const emptyReceipt = {batch:'',useBy:'',packaging:'' as const,thawing:'' as const,decision:'' as const,condition:[] as DeliveryCondition[],remark:''};

/** Lets the staff delivery report save the readings with its own Send button (owner, 12 Dec 2026: one button, nothing lost). */
export interface DeliveryChecksHandle {
 /** True when readings (or a concern or note) are typed but not saved yet. */
 hasEntries:()=>boolean;
 /** Saves the typed readings. Returns false (with the reason shown in the step) if they could not be saved. */
 save:()=>Promise<boolean>;
}

/** Delivery temperatures are captured once, here at Receiving, and shown in Kitchen Safety's records. */
export function DeliveryTemperatures({orderId,step=3,handle}:{orderId:string;step?:number;handle?:React.Ref<DeliveryChecksHandle>}){
 const user=useAppStore(s=>s.currentUser);
 // Staff with Orders ticked record delivery temperatures here even without HACCP ticked.
 const deliveryUser=user&&deliveryTemperatureUser(user);
 const allowed=can(deliveryUser,'view_kitchen_safety')&&can(deliveryUser,'record_kitchen_checks');
 // Stage 3 (owner, 9 Dec 2026): the check is open as soon as staff report the delivery, so it is not missed.
 const [open,setOpen]=useState(true);
 // 9.84 (owner, 11 Dec 2026): never hide the probe step without saying why, so staff know who can switch it on.
 if(!allowed)return <section className="ic-section ks-delivery"><h3>{step}. {tr('Delivery check (HACCP)')}</h3><p className="h-notice">{tr('The temperature probe check is not switched on for this login, so it is not shown here.')} {tr('Ask a manager to tick HACCP for this person in Settings > Team, or give the role "Record kitchen checks".')} {tr('The rest of the report works without it.')}</p></section>;
 return <section className="ic-section ks-delivery">
  <h3>{step}. {tr('Delivery check (HACCP)')}</h3>
  <p className="ic-step-note">{tr('Probe chilled, frozen and fish items as they arrive, and note the batch, use-by, packaging and your decision. Saved once here; managers see them in HACCP.')}</p>
  {open?<DeliveryTemperatureForm orderId={orderId} handle={handle}/>:<Button variant="secondary" onClick={()=>setOpen(true)}>{tr('Record or view temperatures')}</Button>}
 </section>;
}

/** Either an HTOS order, or (Leafe-style) a supplier and branch for a delivery that was not ordered in HTOS. */
export function DeliveryTemperatureForm({orderId='',supplierId='',branchId='',handle}:{orderId?:string;supplierId?:string;branchId?:string;handle?:React.Ref<DeliveryChecksHandle>}){
 const load=useAction(),save=useAction(),keep=useAction(),role=useAppStore(s=>s.currentUser?.role);
 const [showOther,setShowOther]=useState(false),[kept,setKept]=useState('');
 const [data,setData]=useState<DeliveryData|null>(null),[rows,setRows]=useState<Record<string,Row>>({}),[probeId,setProbe]=useState(''),[observed,setObserved]=useState(localNow);
 const [notes,setNotes]=useState(''),[immediate,setImmediate]=useState(''),[concern,setConcern]=useState(false),[requestId,setRequestId]=useState(newRequestId),[correcting,setCorrecting]=useState<KitchenRecord|null>(null),[reason,setReason]=useState(''),[queued,setQueued]=useState<''|'saved'|'queued'>(''),[photos,setPhotos]=useState<NewPhoto[]>([]);
 const refresh=()=>void load.run(async()=>{
  const next:DeliveryData=await ks(orderId?{action:'ks-delivery-get',orderId}:{action:'ks-delivery-get',supplierId,branchId});
  if(next.unplanned){setData({...next,lines:[{lineId:'u1',name:''}]});setRows({u1:{include:true,storage:'CHILLED',reading:'',...emptyReceipt}});return;}
  setData(next);
  // Chilled and frozen products are listed ticked; ambient ones (no probe) wait under "Show other items".
  setRows(Object.fromEntries(next.lines.map(l=>{const s=next.storage[l.lineId];return [l.lineId,{include:needsProbe(s),storage:needsProbe(s)?s as Storage:'CHILLED',reading:'',...emptyReceipt}];})));
 },'');
 useEffect(refresh,[orderId,supplierId,branchId]);
 // Inside the staff delivery report the readings are saved by the report's Send button, so there is one button to press.
 const embedded=!!handle;
 useImperativeHandle(handle,()=>({
  hasEntries:()=>!!data&&(data.records.filter(r=>!r.correctsRecordId).length===0||!!correcting)&&(Object.entries(rows).some(([,r])=>r.include&&r.reading.trim()!=='')||concern||!!notes.trim()),
  save:()=>data?saveChecks(true):Promise.resolve(true),
 }));
 if(!data)return <>{load.feedback}{!load.error&&<p role="status">{tr('Loading delivery temperatures…')}</p>}</>;
 const set=(id:string,patch:Partial<Row>)=>setRows(r=>({...r,[id]:{...r[id],...patch}}));
 const chosenAll=data.lines.filter(l=>rows[l.lineId]?.include&&(!data.unplanned||l.name.trim())),chosen=chosenAll;
 // A delivery not ordered in HTOS: staff type each item, like Leafe.
 const rename=(id:string,name:string)=>setData(d=>d&&{...d,lines:d.lines.map(l=>l.lineId===id?{...l,name}:l)});
 const addItem=()=>{const id='u'+(Math.max(0,...data.lines.map(l=>Number(l.lineId.slice(1))||0))+1);setData(d=>d&&{...d,lines:[...d.lines,{lineId:id,name:''}]});setRows(r=>({...r,[id]:{include:true,storage:'CHILLED',reading:'',...emptyReceipt}}));};
 const removeItem=(id:string)=>setData(d=>d&&{...d,lines:d.lines.filter(l=>l.lineId!==id)});
 const limit=(s:Storage)=>s==='CHILLED'?data.limits.chilledMax:data.limits.frozenMax;
 const day=londonDate(Number.isFinite(Date.parse(observed))?toIso(observed):new Date().toISOString());
 const flagged=chosen.filter(l=>{const r=rows[l.lineId];const v=Number(r.reading);return r.reading!==''&&Number.isFinite(v)&&outsideDraft(v,null,limit(r.storage))
  ||r.condition.some(c=>c!=='GOOD')||r.packaging==='DAMAGED'||r.packaging==='OTHER'||r.thawing==='SUSPECTED'||r.decision==='REJECTED'||r.decision==='HELD'||(!!r.useBy&&r.useBy<day);});
 const need=photoNeed(data.photoRules,role,flagged.length>0||concern);
 /** typedOnly: from the report's Send, only items with a reading typed are saved (ticked items left blank are skipped). */
 const saveChecks=(typedOnly=false)=>save.run(async()=>{setQueued('');
  const chosen=typedOnly?chosenAll.filter(l=>rows[l.lineId].reading.trim()!==''):chosenAll;
  if(!chosen.length)throw new Error(typedOnly?tr('Delivery check: type the temperature of at least one item, or clear the note and the "not right" tick.'):data.unplanned?tr('Type the name of at least one item you probed.'):tr('Tick at least one item you probed, then save.'));
  if(need==='REQUIRED'&&!photos.length&&!correcting)throw new Error(tr('Add a photo before saving. A photo is required for your role.'));
  const result=await ksSave({action:'ks-delivery-record',requestId,...(orderId?{orderId}:{supplierId,branchId}),probeId,observedAt:toIso(observed),notes,concern,immediateAction:immediate,correctsRecordId:correcting?.id,correctionReason:reason,photos:photoBody(photos),
   lines:chosen.map(l=>({lineId:l.lineId,name:data.unplanned?l.name.trim():undefined,storage:rows[l.lineId].storage,reading:rows[l.lineId].reading===''?null:Number(rows[l.lineId].reading),
   batch:rows[l.lineId].batch,useBy:rows[l.lineId].useBy,packaging:rows[l.lineId].packaging,thawing:rows[l.lineId].thawing,decision:rows[l.lineId].decision,condition:rows[l.lineId].condition,remark:rows[l.lineId].remark}))},`Delivery temperatures · ${data.supplierName}`);
  setRequestId(newRequestId());setCorrecting(null);setReason('');setNotes('');setImmediate('');setConcern(false);setPhotos([]);
  if(result?.queued){setRows(rs=>Object.fromEntries(Object.entries(rs).map(([k,v])=>[k,{...v,reading:''}])));setQueued('queued');return;}
  setQueued('saved');refresh();
 },embedded?'Delivery check saved.':'');
 const submit=()=>void saveChecks(false);
 const latest=data.records.filter(r=>!r.correctsRecordId);
 const groups=data.unplanned?{probe:data.lines,notSet:[],other:[]}:deliveryProbeGroups(data.lines,data.storage);
 const listed=[...groups.probe,...groups.notSet,...(showOther?groups.other:[])];
 const nothingToProbe=!data.unplanned&&!groups.probe.length&&!groups.notSet.length;
 // Staff correct how a product is stored; it is saved straight away and used for every later delivery.
 const keepStorage=(l:{lineId:string;name:string},value:ProductStorage)=>void keep.run(async()=>{setKept('');
  await ks({action:'ks-delivery-storage',orderId,lineId:l.lineId,storage:value});
  setData(d=>d&&{...d,storage:{...d.storage,[l.lineId]:value}});
  set(l.lineId,value==='AMBIENT'?{include:false,reading:''}:{include:true,storage:value});
  setKept(value==='AMBIENT'?`Saved: ${l.name} needs no probe and will not be listed next time.`:`Saved: ${l.name} is ${value==='FROZEN'?'frozen':'chilled'} from now on.`);
 },'');
 return <div className="ks-delivery-body">
  {data.records.map(r=><details key={r.id} className="ks-card" open={data.records.length===1}><summary><strong>{r.correctsRecordId?tr('Correction'):tr('Saved reading')}</strong> · {ukDateTime(r.observedAt)} · {r.recordedByName} {r.exception&&<Tag tone="red">{tr('Follow-up')}</Tag>}</summary><RecordBody record={r}/>
   {!r.correctsRecordId&&!correcting&&<Button variant="quiet" onClick={()=>{setCorrecting(r);if(data.unplanned)setData(d=>d&&{...d,lines:(r.delivery?.lines||[]).map(l=>({lineId:l.lineId,name:l.name}))});setRows(rs=>{const next={...rs};for(const l of r.delivery?.lines||[])next[l.lineId]={include:true,storage:l.storage,reading:String(l.reading),batch:l.batch||'',useBy:l.useBy||'',packaging:l.packaging||'',thawing:l.thawing||'',decision:l.decision||'',condition:l.condition||[],remark:l.remark||''};return next;});}}>{tr('Add a correction')}</Button>}</details>)}
  {(latest.length===0||correcting||data.unplanned)&&(nothingToProbe&&!showOther&&!correcting?<div className="h-notice" role="status"><p>{tr('No temperature check needed for this delivery: every item is stored ambient (no probe). Products › Bulk edit › Storage sets this.')}</p><Button variant="quiet" onClick={()=>setShowOther(true)}>{tr('Probe an item anyway')}</Button></div>:<>
   {correcting&&<div className="h-notice"><p>{tr('Correcting the reading saved {time}. The original stays as it is.',{time:ukDateTime(correcting.savedAt)})}</p><Field label={tr('Why is a correction needed?')}><input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></Field><Button variant="quiet" onClick={()=>setCorrecting(null)}>{tr('Cancel correction')}</Button></div>}
   <div className="h-form-grid">
    <Field label={tr('Time probed')}><input type="datetime-local" value={observed} onChange={e=>setObserved(e.target.value)}/></Field>
    <Field label={tr('Probe used')}>{data.probes.length?<select value={probeId} onChange={e=>setProbe(e.target.value)}><option value="">{tr('Not recorded')}</option>{data.probes.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>:<small className="h-muted">{tr('No probes registered at this branch yet.')}</small>}</Field>
   </div>
   {!data.unplanned&&<p className="h-muted">{tr('Chilled and frozen items are listed and ticked: probe each one and type the reading. For an item marked "Storage not set yet", choose Chilled, Frozen or No probe needed. Your choice is kept for the next delivery.')}</p>}
   <div className="h-table-wrap"><table className="h-table ks-receipt"><thead><tr><th>{data.unplanned?'Item':tr('Probe this item')}</th><th>{tr('Storage')}</th><th>{tr('Reading (°C)')}</th></tr></thead><tbody>{listed.map(l=>{const r=rows[l.lineId];const stored=data.storage[l.lineId];const ownStorage=!data.unplanned&&!!l.product;return <React.Fragment key={l.lineId}><tr>
    <td>{data.unplanned?<span className="ks-item-name"><input aria-label={tr('Item name')} maxLength={80} placeholder={tr('e.g. Salmon fillets')} value={l.name} onChange={e=>rename(l.lineId,e.target.value)}/>{data.lines.length>1&&<Button variant="quiet" onClick={()=>removeItem(l.lineId)}>{tr('Remove')}</Button>}</span>
     :<label className="h-check"><input type="checkbox" checked={r.include} onChange={e=>set(l.lineId,{include:e.target.checked})}/><span>{l.name}{ownStorage&&!stored&&<small className="h-muted"> {tr('· Storage not set yet')}</small>}{stored==='AMBIENT'&&<small className="h-muted"> {tr('· No probe needed')}</small>}</span></label>}</td>
    <td>{ownStorage?<select aria-label={`${l.name} storage`} disabled={keep.busy} value={r.include?r.storage:stored==='AMBIENT'?'AMBIENT':''} onChange={e=>{if(e.target.value)keepStorage(l,e.target.value as ProductStorage);}}>{!r.include&&stored!=='AMBIENT'&&<option value="">{tr('Not set yet')}</option>}{Object.entries(storageLabels).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}<option value="AMBIENT">{tr('No probe needed')}</option></select>
     :<select aria-label={`${l.name} storage`} value={r.storage} onChange={e=>set(l.lineId,{include:true,storage:e.target.value as Storage})}>{Object.entries(storageLabels).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}</select>}</td>
    <td><input aria-label={`${l.name} reading`} type="number" step="0.1" inputMode="decimal" value={r.reading} onChange={e=>set(l.lineId,{include:true,reading:e.target.value})}/>{flagged.includes(l)&&<Tag tone="red">{tr('Follow-up')}</Tag>}</td>
   </tr>
   {r.include&&<tr className="ks-receipt-detail"><td colSpan={3}>
    <div className="lf-chips ks-condition" role="group" aria-label={`${l.name||'Item'} condition`}>{(Object.keys(deliveryConditions) as DeliveryCondition[]).map(c=>{const on=r.condition.includes(c);
     return <label key={c} className={on?(c==='GOOD'?'on':'on bad'):''}><input type="checkbox" checked={on} onChange={()=>set(l.lineId,{condition:on?r.condition.filter(x=>x!==c):c==='GOOD'?['GOOD']:[...r.condition.filter(x=>x!=='GOOD'),c]})}/>{tr(deliveryConditions[c])}</label>;})}</div>
    <div className="ks-receipt-grid">
    <Field label={tr('Remark')}><input aria-label={`${l.name} remark`} maxLength={300} value={r.remark} placeholder={tr('e.g. Box wet on one side')} onChange={e=>set(l.lineId,{remark:e.target.value})}/></Field>
    <Field label={tr('Batch or lot')}><input aria-label={`${l.name} batch`} maxLength={60} value={r.batch} onChange={e=>set(l.lineId,{batch:e.target.value})}/></Field>
    <Field label={tr('Use-by')}><input aria-label={`${l.name} use-by`} type="date" value={r.useBy} onChange={e=>set(l.lineId,{useBy:e.target.value})}/></Field>
    <Field label={tr('Packaging')}><select aria-label={`${l.name} packaging`} value={r.packaging} onChange={e=>set(l.lineId,{packaging:e.target.value as Packaging})}><option value="">{tr('Not checked')}</option>{Object.entries(packagingLabels).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}</select></Field>
    <Field label={tr('Thawing or refreezing')}><select aria-label={`${l.name} thawing`} value={r.thawing} onChange={e=>set(l.lineId,{thawing:e.target.value as Thawing})}><option value="">{tr('Not checked')}</option>{Object.entries(thawingLabels).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}</select></Field>
    <Field label={tr('Your decision')}><select aria-label={`${l.name} decision`} value={r.decision} onChange={e=>set(l.lineId,{decision:e.target.value as ReceiptDecision})}><option value="">{tr('Not recorded')}</option>{Object.entries(receiptDecisions).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}</select></Field>
   </div></td></tr>}
   </React.Fragment>;})}</tbody></table></div>
   {groups.other.length>0&&<Button variant="quiet" onClick={()=>setShowOther(v=>!v)}>{showOther?tr('Hide other items'):tr('Show other items ({n}): stored ambient, no probe needed',{n:groups.other.length})}</Button>}
   {keep.feedback}{kept&&<div className="h-notice success" role="status">{kept}</div>}
   {data.unplanned&&<Button variant="secondary" onClick={addItem}>{tr('+ Add another item')}</Button>}
   <p className="h-muted">{tr('Draft limits: chilled {chilled}, frozen {frozen}',{chilled:data.limits.chilledMax==null?tr('not set'):tr('at most {n}°C',{n:data.limits.chilledMax}),frozen:data.limits.frozenMax==null?tr('not set'):tr('at most {n}°C',{n:data.limits.frozenMax})})} · {tr(AWAITING_HACCP)}. {tr('The app never accepts or rejects goods for you, and a decision here does not change stock.')}</p>
   <Field label={tr('Notes (optional)')}><input maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
   <label className="h-check"><input type="checkbox" checked={concern} onChange={e=>setConcern(e.target.checked)}/>{tr('Something is not right and needs follow-up')}</label>
   {(flagged.length>0||concern)&&<div className="ks-exception" role="alert"><strong>{tr('This will open a corrective action for a manager.')}</strong><Field label={tr('What did you do straight away?')}><textarea rows={2} maxLength={1000} value={immediate} onChange={e=>setImmediate(e.target.value)} placeholder={tr('e.g. Refused the chicken and told the driver')}/></Field></div>}
   {need!=='OFF'&&<PhotoPicker photos={photos} setPhotos={setPhotos} required={need==='REQUIRED'}/>}
   {embedded&&!correcting?<p className="ic-step-note ks-saved-with-send">{tr('The readings are saved when you press')} <strong>{tr('Send')}</strong> below.</p>:<Button busy={save.busy} onClick={submit}>{correcting?tr('Save correction'):tr('Save delivery checks')}</Button>}
  </>)}
  {save.feedback}
  {queued==='saved'&&<div className="h-notice success" role="status">{tr('Delivery checks saved.')}</div>}
  {queued==='queued'&&<><div className="h-notice" role="status">{tr('No connection. The readings are kept on this device and will upload automatically.')}</div><OfflineQueueBanner/></>}
 </div>;
}
