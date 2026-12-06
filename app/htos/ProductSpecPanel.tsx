import React,{useEffect,useState} from 'react';
import type {Product} from '../../types';
import {SpecSidePanel} from '../../apps/standard-menu/SpecSidePanel';
import {MenuSessionProvider,type MenuSessionState} from '../../apps/standard-menu/session';
import {Button,Modal} from './ui';
import {useMenuApi,type MenuApi} from '../../apps/standard-menu/menuApi';

// Loaded only when a spec sheet is opened from Orders, so the Menu code and styles stay out of the main bundle.
let account:Promise<MenuSessionState['account']>|null=null;
const loadAccount=(menuApi:MenuApi)=>account||=menuApi({action:'menu-bootstrap',cursor:null}).then((r:any)=>r.account).catch((e:unknown)=>{account=null;throw e;});

export default function ProductSpecPanel({product,supplierName,onClose,onChanged}:{product:Product;supplierName:string;onClose:()=>void;onChanged:()=>void}){
 const menuApi=useMenuApi();
 const [session,setSession]=useState<MenuSessionState|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let live=true;setError('');loadAccount(menuApi).then(a=>{if(live)setSession({account:a,suppliers:[],supplierCursor:null,loadMoreSuppliers:async()=>{}});},(e:Error)=>{if(live)setError(e.message||'Spec sheets could not be opened.');});return()=>{live=false;};},[attempt]);
 if(!session)return <Modal title="Spec sheet" onClose={onClose}>{error?<><div className="h-notice error" role="alert">{error}</div><Button onClick={()=>setAttempt(n=>n+1)}>Try again</Button></>:<p role="status">Opening spec sheet…</p>}</Modal>;
 return <MenuSessionProvider value={session}><SpecSidePanel product={{productId:product.id,supplierId:product.supplierId,productName:product.name,itemCode:product.itemCode||'',packSize:product.packSize||'',supplierName,note:''}} onClose={onClose} onChanged={onChanged}/></MenuSessionProvider>;
}
