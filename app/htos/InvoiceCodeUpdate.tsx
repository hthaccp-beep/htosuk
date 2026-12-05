import React,{useState} from 'react';
import {can,useAppStore} from '../../store';
import {productFingerprint} from '../../shared/product-workbench';
import {Button,api} from './ui';

/**
 * When the supplier has changed a product code (e.g. L1045 → L3414), update the catalogue in one step so the
 * next order and invoice match. Past orders keep their saved code. Only people who can edit products see it.
 */
export function InvoiceCodeUpdate({productId,supplierId,oldCode,newCode,disabled,onUpdated}:{productId:string;supplierId:string;oldCode:string;newCode:string;disabled?:boolean;onUpdated:(message:string)=>void}){
 const me=useAppStore(s=>s.currentUser),product=useAppStore(s=>s.products.find(p=>p.id===productId));
 const [asking,setAsking]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const code=newCode.trim();
 if(!me||!can(me,'manage_products')||!product||product.supplierId!==supplierId||!code||code==='—'||(product.itemCode||'').trim().toUpperCase()===code.toUpperCase())return null;
 const save=async()=>{
  setBusy(true);setError('');
  try{
   const requestId='code_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8);
   await api('/api/admin/workspace',{action:'product-bulk',requestId,supplierId,rows:[{id:product.id,expected:productFingerprint(product),values:{itemCode:code}}]});
   setAsking(false);
   onUpdated(`Catalogue code for ${product.name} is now ${code}. Future orders will match. This order keeps the old code, so mark this row Done.`);
  }catch(e){setError(e instanceof Error?e.message:'Could not update the catalogue code.');}
  finally{setBusy(false);}
 };
 if(!asking)return <Button variant="quiet" className="ic-code-update" disabled={disabled} onClick={()=>setAsking(true)}>Supplier changed code? Use {code}</Button>;
 return <div className="ic-code-update-confirm" role="group" aria-label="Update catalogue code">
  <span>Change the catalogue code from <b>{oldCode||'none'}</b> to <b>{code}</b>?</span>
  <Button busy={busy} disabled={disabled} onClick={()=>void save()}>Yes, update</Button>
  <Button variant="quiet" disabled={busy} onClick={()=>{setAsking(false);setError('');}}>Cancel</Button>
  {error&&<small role="alert">{error}</small>}
 </div>;
}
