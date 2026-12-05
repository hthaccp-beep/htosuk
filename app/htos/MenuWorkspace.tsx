import React,{useCallback,useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {MenuRecipes} from '../../apps/standard-menu/MenuRecipes';
import {MenuCosting} from '../../apps/standard-menu/MenuCosting';
import {MenuSessionProvider,type MenuSessionState} from '../../apps/standard-menu/session';
import {useMenuApi} from '../../apps/standard-menu/menuApi';
import type {RecipeKind} from '../../shared/menu-recipes';
import {Button,Heading,useAction} from './ui';
import {MENU_SECTIONS} from './workspaces';
import '../../apps/standard-menu/app.css';

// HTOS Menu & Recipes inside the main app: same login as HTOS, same server actions as the standalone page.
export default function MenuWorkspace(){
  const [params,setParams]=useSearchParams();
  const costing=params.get('kind')==='costing';
  const kind:RecipeKind=params.get('kind')==='preparation'?'preparation':'dish';
  const [session,setSession]=useState<MenuSessionState|null>(null);
  const menuApi=useMenuApi(),load=useAction();const loadingMore=useRef(false),cursor=useRef<string|null>(null);
  cursor.current=session?.supplierCursor||null;
  const loadMoreSuppliers=useCallback(async()=>{
    if(loadingMore.current||!cursor.current)return;
    loadingMore.current=true;
    try{
      const result=await menuApi({action:'menu-bootstrap',cursor:cursor.current});
      setSession(s=>s?{...s,suppliers:[...new Map([...s.suppliers,...result.suppliers].map((x:any)=>[x.id,x])).values()],supplierCursor:result.cursor}:s);
    }finally{loadingMore.current=false;}
  },[]);
  const start=useCallback(()=>{void load.run(async()=>{
    const result=await menuApi({action:'menu-bootstrap',cursor:null});
    setSession({account:result.account,suppliers:result.suppliers,supplierCursor:result.cursor,loadMoreSuppliers:async()=>{}});
  },'');},[]);
  useEffect(start,[start]);
  const label=MENU_SECTIONS.find(s=>s.id===(costing?'costing':kind))?.label||'Menu & Recipes';
  return <>
    <Heading eyebrow="HTOS MENU & RECIPES" title={label}>Standard recipes linked to your HTOS suppliers and products.</Heading>
    {!session?<>{load.feedback}{!load.error&&<p role="status">Opening your recipes…</p>}{load.error&&<Button onClick={start}>Try again</Button>}</>
     :<MenuSessionProvider value={{...session,loadMoreSuppliers}}><div className="h-menu-workspace">{costing?<MenuCosting/>:<MenuRecipes kind={kind} onKindChange={next=>setParams(old=>{const p=new URLSearchParams(old);p.set('kind',next);return p;})}/>}</div></MenuSessionProvider>}
  </>;
}
