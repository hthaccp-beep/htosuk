import React from 'react';
import {createRoot} from 'react-dom/client';
import {MenuShell} from '../apps/standard-menu/App';
import '../app/htos/htos.css';
import '../app/htos/brand.css';
import {MenuApiProvider} from '../apps/standard-menu/menuApi';

// Local preview only. Every call goes to scripts/menu-preview-server.ts, which runs the real Menu & Recipes
// server rules against an in-memory store of synthetic records. Nothing connects to Firebase or live HTOS data.
const params=new URLSearchParams(location.search);
const people:Record<string,{displayName:string;permissions:string[]}>={
  chef:{displayName:'Preview chef',permissions:['view_menu_recipes','edit_menu_recipes','approve_menu_recipes','manage_product_specs','approve_menu_allergens']},
  manager:{displayName:'Preview manager',permissions:['view_menu_recipes','edit_menu_recipes','approve_menu_recipes','manage_product_specs','approve_menu_allergens']},
  owner:{displayName:'Preview owner',permissions:['view_menu_recipes','edit_menu_recipes','approve_menu_recipes','manage_product_specs','approve_menu_allergens','view_prices']},
  viewer:{displayName:'Preview viewer',permissions:['view_menu_recipes']}
};
const asked=params.get('as')||'';const uid=asked in people?asked:'chef';
const previewApi=async(body:Record<string,unknown>)=>{
  const response=await fetch('/api/menu-preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({uid,body})});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'Preview request failed.');return result;
};
const boot=await previewApi({action:'menu-bootstrap'});
const session={account:{id:uid,...people[uid]},suppliers:boot.suppliers,supplierCursor:null,loadMoreSuppliers:async()=>{}};
createRoot(document.getElementById('root')!).render(<MenuApiProvider value={previewApi}><MenuShell session={session} preview onSignOut={()=>location.reload()}/></MenuApiProvider>);
