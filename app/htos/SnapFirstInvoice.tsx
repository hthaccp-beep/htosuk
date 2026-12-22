import React,{useRef,useState} from 'react';
import {Camera,Check,Plus} from 'lucide-react';
import {tr} from './i18n';
import {Button,day,shortId} from './ui';
import {useCheckWorkflow} from './CheckWorkflow';
import {needsPhotoShrink,shrinkPhotoForUpload} from './photoShrink';
import {rankOrdersForInvoice,confidentMatch,type RankedOrder} from '../../shared/invoice-order-match';
import type {OrderRecord} from '../../types';

type Ranked=RankedOrder<OrderRecord&{supplierName:string;branchName:string}>;
interface Snap {key:string;file:File;preview:string;finding:boolean;ranked:Ranked[];suggested:Ranked|null;chosen:string;note:string}
/** Most invoices photographed in one go (Dext-style option 5). */
export const MAX_SNAPS=10;

/** A small copy of the photo for finding the order: longest side 1600 px, JPEG under about 500 KB. */
async function photoForIdentify(file:File):Promise<string>{
 const bitmap=await createImageBitmap(file,{imageOrientation:'from-image'} as any);
 try{
  const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
  canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('This browser cannot read the photo.');
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  for(const q of [.8,.7,.6,.5]){const url=canvas.toDataURL('image/jpeg',q),b64=url.slice(url.indexOf(',')+1);if(b64.length*3/4<=500*1024){canvas.width=canvas.height=0;return b64;}}
  throw new Error('The photo is too large.');
 }finally{bitmap.close?.();}
}

/** Two photos for the same order are probably two pages of one invoice: they go in one report. */
export function duplicateChoices(chosen:string[]){const seen=new Set<string>(),twice=new Set<string>();for(const id of chosen.filter(Boolean)){if(seen.has(id))twice.add(id);seen.add(id);}return twice;}

/**
 * Snap first, HTOS finds the order (owner, 22 Dec 2026, Dext-style options 3 and 5).
 * Staff press "Take invoice photo" before choosing an order. HTOS reads the top of each invoice and suggests the
 * matching open order. One photo: "Is this the order?" and Yes. Several invoices in one go: each photo shows its
 * order, staff check them, and the delivery reports open one after another with each photo already in step 1.
 * If the AI is off or unsure, staff pick the order themselves. Nothing is saved until a report saves it.
 */
export function SnapFirstInvoice({orders,onStart}:{orders:OrderRecord[];onStart:(queue:{order:OrderRecord;file:File}[])=>void}){
 const request=useCheckWorkflow(),camera=useRef<HTMLInputElement>(null),picker=useRef<HTMLInputElement>(null);
 const [snaps,setSnaps]=useState<Snap[]>([]),[showAll,setShowAll]=useState(false),[problem,setProblem]=useState('');
 const candidates=orders.map(o=>({...o,supplierName:o.supplierNameSnapshot,branchName:o.branchNameSnapshot}));
 const update=(key:string,change:Partial<Snap>)=>setSnaps(list=>list.map(s=>s.key===key?{...s,...change}:s));
 const reset=()=>{snaps.forEach(s=>URL.revokeObjectURL(s.preview));setSnaps([]);setShowAll(false);setProblem('');};
 const add=async(picked:File)=>{
  setProblem('');
  if(snaps.length>=MAX_SNAPS){setProblem(tr('Up to {n} invoices at a time. Start these reports first.',{n:MAX_SNAPS}));return;}
  let file=picked;
  try{if(needsPhotoShrink(picked))file=await shrinkPhotoForUpload(picked);}catch{/* the full photo still works */}
  const key=crypto.randomUUID(),fallback=rankOrdersForInvoice(null,candidates);
  setSnaps(list=>[...list,{key,file,preview:URL.createObjectURL(file),finding:candidates.length>0,ranked:fallback,suggested:null,chosen:'',note:candidates.length?'':tr('There are no open orders to match. Ask your manager to check the order was placed in HTOS.')}]);
  if(!candidates.length)return;
  try{
   const {identity}=await request({action:'invoice-case-identify',base64:await photoForIdentify(file)});
   const ranked=rankOrdersForInvoice(identity,candidates),best=confidentMatch(ranked);
   update(key,{finding:false,ranked,suggested:best,chosen:best?.order.id||'',note:best?'':identity?.supplier?tr('Read "{supplier}" on the invoice but could not be sure which order. Choose it below.',{supplier:identity.supplier}):tr('Could not read the supplier. Choose the order below.')});
  }catch(e){update(key,{finding:false,note:(e as Error).message||tr('Choose the order below.')});}
 };
 const addMany=(files:FileList|null)=>{for(const f of [...(files||[])].slice(0,MAX_SNAPS))void add(f);};
 const start=(list:Snap[])=>{
  const twice=duplicateChoices(list.map(s=>s.chosen));
  if(list.some(s=>!s.chosen)){setProblem(tr('Choose the order for every photo, or remove the photo.'));return;}
  if(twice.size){setProblem(tr('Two photos are matched to the same order. If they are pages of one invoice, remove one here and add it with "Add page" in the report.'));return;}
  const queue=list.map(s=>({order:orders.find(o=>o.id===s.chosen)!,file:s.file})).filter(x=>x.order);
  list.forEach(s=>URL.revokeObjectURL(s.preview));setSnaps([]);setShowAll(false);setProblem('');onStart(queue);
 };
 const orderLine=(o:OrderRecord)=><><strong>{o.supplierNameSnapshot}</strong><small>{o.branchNameSnapshot} · {tr('delivery')} {day(o.deliveryDate)} · #{shortId(o.id)}</small></>;
 const inputs=<>
  <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-hidden="true" tabIndex={-1} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void add(f);}}/>
  <input ref={picker} type="file" accept="image/*" multiple hidden aria-hidden="true" tabIndex={-1} onChange={e=>{addMany(e.target.files);e.target.value='';}}/>
 </>;
 if(!snaps.length)return <section className="ic-snap-first" aria-label={tr('Take invoice photo')}>
  <div className="ic-snap-start">
   <Button onClick={()=>camera.current?.click()}><Camera size={18} aria-hidden="true"/> {tr('Take invoice photo')}</Button>
   <small>{tr('Photo first: HTOS finds the order for you. Several deliveries? Take one photo of each invoice.')}</small>
   <Button variant="quiet" onClick={()=>picker.current?.click()}>{tr('Choose photos')}</Button>
  </div>{problem&&<p role="alert" className="h-notice error">{problem}</p>}{inputs}
 </section>;

 // One photo: the simple "Is this the order?" question.
 if(snaps.length===1){
  const s=snaps[0],listed=(showAll?s.ranked:s.ranked.slice(0,5)).filter(r=>r.order.id!==s.suggested?.order.id);
  return <section className="ic-snap-first" aria-label={tr('Take invoice photo')}>
   <div className="ic-snap-panel">
    <img src={s.preview} alt={tr('Your invoice photo')} className="ic-snap-thumb"/>
    <div className="ic-snap-choice">
     {s.finding&&<p role="status">⏳ {tr('Finding the order…')}</p>}
     {!s.finding&&s.suggested&&<div className="ic-snap-suggest" role="group" aria-label={tr('Suggested order')}>
      <p>{tr('Is this the order?')}</p>
      <div className="ic-snap-order">{orderLine(s.suggested.order)}</div>
      <div className="ic-row"><Button onClick={()=>start([{...s,chosen:s.suggested!.order.id}])}><Check size={17} aria-hidden="true"/> {tr('Yes, this order')}</Button><Button variant="secondary" onClick={()=>update(s.key,{suggested:null,chosen:'',note:tr('Choose the order below.')})}>{tr('No, choose another')}</Button></div>
     </div>}
     {!s.finding&&!s.suggested&&<>
      {s.note&&<p role="status" className="ic-step-note">{s.note}</p>}
      <ul className="ic-snap-list">{listed.map(r=><li key={r.order.id}><button type="button" onClick={()=>start([{...s,chosen:r.order.id}])}>{orderLine(r.order)}</button></li>)}</ul>
      {s.ranked.length>5&&!showAll&&<Button variant="quiet" onClick={()=>setShowAll(true)}>{tr('Show all {n} open orders',{n:s.ranked.length})}</Button>}
     </>}
     <div className="ic-row"><Button variant="quiet" onClick={reset}>{tr('Cancel')}</Button><Button variant="quiet" onClick={()=>{reset();camera.current?.click();}}>{tr('Take the photo again')}</Button><Button variant="quiet" onClick={()=>camera.current?.click()}><Plus size={16} aria-hidden="true"/> {tr('Another invoice')}</Button></div>
    </div>
   </div>{problem&&<p role="alert" className="h-notice error">{problem}</p>}{inputs}
  </section>;
 }

 // Several invoices in one go (option 5): one row per photo, each with its order.
 const twice=duplicateChoices(snaps.map(s=>s.chosen)),busy=snaps.some(s=>s.finding);
 return <section className="ic-snap-first" aria-label={tr('Take invoice photo')}>
  <h2 className="ic-snap-heading">{tr('{n} invoices',{n:snaps.length})}</h2>
  <p className="ic-step-note">{tr('Check the order for each photo. The reports then open one after another, each with its photo already added.')}</p>
  <ol className="ic-snap-many">{snaps.map((s,i)=><li key={s.key}>
   <img src={s.preview} alt={tr('Invoice photo {n}',{n:i+1})} className="ic-snap-thumb small"/>
   <div className="ic-snap-choice">
    {s.finding?<p role="status">⏳ {tr('Finding the order…')}</p>:<>
     <label className="ic-snap-select"><span>{s.suggested&&s.chosen===s.suggested.order.id?tr('Suggested order'):tr('Order')}</span>
      <select value={s.chosen} aria-invalid={!s.chosen||twice.has(s.chosen)} onChange={e=>update(s.key,{chosen:e.target.value})}>
       <option value="">{tr('Choose the order')}</option>
       {s.ranked.map(r=><option key={r.order.id} value={r.order.id}>{r.order.supplierNameSnapshot} · {day(r.order.deliveryDate)} · #{shortId(r.order.id)}</option>)}
      </select></label>
     {!s.chosen&&s.note&&<small>{s.note}</small>}
     {twice.has(s.chosen)&&<small role="alert">{tr('Same order as another photo.')}</small>}
    </>}
    <Button variant="quiet" onClick={()=>{URL.revokeObjectURL(s.preview);setSnaps(list=>list.filter(x=>x.key!==s.key));}}>{tr('Remove')}</Button>
   </div>
  </li>)}</ol>
  {problem&&<p role="alert" className="h-notice error">{problem}</p>}
  <div className="ic-row ic-snap-many-actions">
   <Button disabled={busy} onClick={()=>start(snaps)}>{tr('Start {n} reports',{n:snaps.length})}</Button>
   <Button variant="secondary" disabled={snaps.length>=MAX_SNAPS} onClick={()=>camera.current?.click()}><Plus size={16} aria-hidden="true"/> {tr('Another invoice')}</Button>
   <Button variant="quiet" onClick={reset}>{tr('Cancel')}</Button>
  </div>
  {busy&&<small role="status">{tr('Finding the orders…')}</small>}{inputs}
 </section>;
}
