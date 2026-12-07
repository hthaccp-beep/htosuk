import React,{lazy,Suspense,useCallback,useEffect,useRef,useState} from 'react';
import {FileCheck2,FileWarning,FilePlus2} from 'lucide-react';
import type {Product} from '../../types';
import {can,useAppStore} from '../../store';
import {hasEarlyAccess} from './workspaces';
import {day,Modal} from './ui';
import {useMenuApi} from '../../apps/standard-menu/menuApi';

// Spec sheets in the Orders bulk editor. Files live in the shared spec library used by Menu allergens,
// so the same upload is seen in Menu & Recipes and later in HACCP.
export type SpecStatus={count:number;latestId:string;latestFileName:string;latestDate:string;latestUploadedAt:string;reviewedAt:string;reviewedLatest:boolean};
const OrdersSpecPanel=lazy(()=>import('./ProductSpecPanel'));

export function useSpecAccess(){
 const user=useAppStore(s=>s.currentUser);
 return !!user&&hasEarlyAccess(user.role)&&can(user,'view_menu_recipes');
}

/** Spec status for one supplier: one query per supplier, refreshed after an upload. */
// Each status check reads every spec sheet record for the supplier, so picking the same
// supplier again within 10 minutes reuses the last answer. Uploads and reviews call reload().
export const SPEC_STATUS_REUSE_MS=10*60*1000;
const specStatusMemory=new Map<string,{at:number;products:Record<string,SpecStatus>}>();
export function forgetSpecStatus(){specStatusMemory.clear();}
export function useSpecStatus(supplierId:string,enabled:boolean){
 const [status,setStatus]=useState<Record<string,SpecStatus>>({}),[error,setError]=useState(''),[ready,setReady]=useState(false);
 const generation=useRef(0),menuApi=useMenuApi();
 const load=useCallback(async(fresh:boolean)=>{
  const current=++generation.current;
  if(!enabled||!supplierId){setStatus({});setReady(false);setError('');return;}
  setError('');
  const kept=specStatusMemory.get(supplierId);
  if(!fresh&&kept&&Date.now()-kept.at<SPEC_STATUS_REUSE_MS){setStatus(kept.products);setReady(true);return;}
  try{const result=await menuApi({action:'menu-spec-status',supplierId});const products=result.products||{};specStatusMemory.set(supplierId,{at:Date.now(),products});if(current===generation.current){setStatus(products);setReady(true);}}
  catch(e){if(current===generation.current){setError((e as Error).message||'Spec sheets could not be loaded.');setReady(false);}}
 },[supplierId,enabled,menuApi]);
 const reload=useCallback(()=>load(true),[load]);
 useEffect(()=>{setStatus({});setReady(false);void load(false);return()=>{generation.current++;};},[load]);
 return {status,error,ready,reload};
}

export function specLabel(s?:SpecStatus){
 if(!s?.count)return {tone:'is-missing',text:'Missing',title:'No spec sheet yet. Click to upload one.'};
 const when=s.latestDate?day(s.latestDate):day(s.latestUploadedAt);
 return s.reviewedLatest?{tone:'is-ok',text:when,title:`${s.latestFileName}${s.count>1?` (${s.count} versions)`:''}: allergens reviewed. Click to open.`}
  :{tone:'is-review',text:when,title:`${s.latestFileName}${s.count>1?` (${s.count} versions)`:''}: allergens not reviewed for this version yet. Click to open.`};
}

export function SpecCell({product,status,ready,onOpen}:{product:Product;status?:SpecStatus;ready:boolean;onOpen:()=>void}){
 if(!ready)return <span className="h-muted">…</span>;
 const label=specLabel(status),Icon=!status?.count?FilePlus2:status.reviewedLatest?FileCheck2:FileWarning;
 return <button type="button" className={`h-spec-cell ${label.tone}`} title={label.title} aria-label={`Spec sheet for ${product.name}: ${label.text}${status?.count&&!status.reviewedLatest?', allergens not reviewed':''}`} onClick={onOpen}><Icon size={16} aria-hidden="true"/><span>{label.text}</span></button>;
}

export function SpecPanelHost({product,supplierName,onClose,onChanged}:{product:Product;supplierName:string;onClose:()=>void;onChanged:()=>void}){
 return <Suspense fallback={<Modal title="Spec sheet" onClose={onClose}><p role="status">Opening spec sheet…</p></Modal>}><OrdersSpecPanel product={product} supplierName={supplierName} onClose={onClose} onChanged={onChanged}/></Suspense>;
}
