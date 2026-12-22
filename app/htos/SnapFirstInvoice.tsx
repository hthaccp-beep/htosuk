import React,{useRef,useState} from 'react';
import {Camera,Check} from 'lucide-react';
import {tr} from './i18n';
import {Button,day,shortId} from './ui';
import {useCheckWorkflow} from './CheckWorkflow';
import {needsPhotoShrink,shrinkPhotoForUpload} from './photoShrink';
import {rankOrdersForInvoice,confidentMatch,type RankedOrder} from '../../shared/invoice-order-match';
import type {OrderRecord} from '../../types';

type Ranked=RankedOrder<OrderRecord&{supplierName:string;branchName:string}>;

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

/**
 * Snap first, HTOS finds the order (owner, 22 Dec 2026, Dext-style option 3).
 * Staff press "Take invoice photo" before choosing an order. HTOS reads the top of the invoice and suggests
 * the matching open order ("T&S Enterprise, delivery 18 Dec. Is this the order?"). Staff tap Yes, or pick
 * another, and the usual delivery report opens with the photo already in step 1.
 * If the AI is off or unsure, staff simply pick the order from the short list. Nothing is saved until then.
 */
export function SnapFirstInvoice({orders,onChoose}:{orders:OrderRecord[];onChoose:(order:OrderRecord,photo:File)=>void}){
 const request=useCheckWorkflow(),camera=useRef<HTMLInputElement>(null);
 const [photo,setPhoto]=useState<File|null>(null),[preview,setPreview]=useState(''),[finding,setFinding]=useState(false),[note,setNote]=useState(''),[ranked,setRanked]=useState<Ranked[]>([]),[suggested,setSuggested]=useState<Ranked|null>(null),[showAll,setShowAll]=useState(false);
 const candidates=orders.map(o=>({...o,supplierName:o.supplierNameSnapshot,branchName:o.branchNameSnapshot}));
 const reset=()=>{if(preview)URL.revokeObjectURL(preview);setPhoto(null);setPreview('');setRanked([]);setSuggested(null);setNote('');setShowAll(false);};
 const take=async(picked:File)=>{
  reset();let file=picked;
  try{if(needsPhotoShrink(picked))file=await shrinkPhotoForUpload(picked);}catch{/* the full photo still works */}
  setPhoto(file);setPreview(URL.createObjectURL(file));
  const fallback=rankOrdersForInvoice(null,candidates);setRanked(fallback);
  if(!candidates.length){setNote(tr('There are no open orders to match. Ask your manager to check the order was placed in HTOS.'));return;}
  setFinding(true);
  try{
   const {identity}=await request({action:'invoice-case-identify',base64:await photoForIdentify(file)});
   const list=rankOrdersForInvoice(identity,candidates);setRanked(list);
   const best=confidentMatch(list);setSuggested(best);
   if(!best)setNote(identity?.supplier?tr('Read "{supplier}" on the invoice but could not be sure which order. Choose it below.',{supplier:identity.supplier}):tr('Could not read the supplier. Choose the order below.'));
  }catch(e){setNote((e as Error).message||tr('Choose the order below.'));}
  finally{setFinding(false);}
 };
 const choose=(order:OrderRecord)=>{if(!photo)return;const file=photo;setPhoto(null);if(preview)URL.revokeObjectURL(preview);setPreview('');setRanked([]);setSuggested(null);onChoose(order,file);};
 const listed=(showAll?ranked:ranked.slice(0,5)).filter(r=>r.order.id!==suggested?.order.id);
 const orderLine=(o:OrderRecord)=><><strong>{o.supplierNameSnapshot}</strong><small>{o.branchNameSnapshot} · {tr('delivery')} {day(o.deliveryDate)} · #{shortId(o.id)}</small></>;
 return <section className="ic-snap-first" aria-label={tr('Take invoice photo')}>
  {!photo?<div className="ic-snap-start">
   <Button onClick={()=>camera.current?.click()}><Camera size={18} aria-hidden="true"/> {tr('Take invoice photo')}</Button>
   <small>{tr('Photo first: HTOS finds the order for you. Or choose an order below.')}</small>
  </div>:<div className="ic-snap-panel">
   <img src={preview} alt={tr('Your invoice photo')} className="ic-snap-thumb"/>
   <div className="ic-snap-choice">
    {finding&&<p role="status">⏳ {tr('Finding the order…')}</p>}
    {!finding&&suggested&&<div className="ic-snap-suggest" role="group" aria-label={tr('Suggested order')}>
     <p>{tr('Is this the order?')}</p>
     <div className="ic-snap-order">{orderLine(suggested.order)}</div>
     <div className="ic-row"><Button onClick={()=>choose(suggested.order)}><Check size={17} aria-hidden="true"/> {tr('Yes, this order')}</Button><Button variant="secondary" onClick={()=>{setSuggested(null);setNote(tr('Choose the order below.'));}}>{tr('No, choose another')}</Button></div>
    </div>}
    {!finding&&!suggested&&<>
     {note&&<p role="status" className="ic-step-note">{note}</p>}
     <ul className="ic-snap-list">{listed.map(r=><li key={r.order.id}><button type="button" onClick={()=>choose(r.order)}>{orderLine(r.order)}</button></li>)}</ul>
     {ranked.length>5&&!showAll&&<Button variant="quiet" onClick={()=>setShowAll(true)}>{tr('Show all {n} open orders',{n:ranked.length})}</Button>}
    </>}
    <div className="ic-row"><Button variant="quiet" onClick={reset}>{tr('Cancel')}</Button><Button variant="quiet" onClick={()=>camera.current?.click()}>{tr('Take the photo again')}</Button></div>
   </div>
  </div>}
  <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-hidden="true" tabIndex={-1} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void take(f);}}/>
 </section>;
}
