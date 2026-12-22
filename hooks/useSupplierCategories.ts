import {useEffect,useState} from 'react';
import {collection,documentId,getDocs,onSnapshot,query,where} from 'firebase/firestore';
import {db} from '../firebase-config';
import {useAppStore} from '../store';
import {countedSnapshot,tally} from '../shared/read-tally';
import {orderScopeKey} from '../shared/order-scope';
import {mergeProductSnapshot} from '../shared/product-snapshot';
import {missingCategoryIds} from '../shared/supplier-categories';
import {shareFirestore} from './sharedFirestore';
import {useDatabaseStatus,reportDatabaseError} from './databaseStatus';
import type {Category} from '../types';

const rows=(snap:any)=>snap.docs.map((d:any)=>({...d.data(),id:d.id}) as Category);
const merge=(received:Category[],supplierId?:string)=>{const store=useAppStore.getState();store.setCategories(mergeProductSnapshot(store.categories as (Category&{supplierId:string})[],received as (Category&{supplierId:string})[],supplierId));};

/**
 * Place order and Order checklist read only the chosen supplier's categories, not every supplier's (22 Dec 2026).
 * A product can also sit in an older category with no supplier, or another supplier's; those few are read by their ID.
 * Returns true once the category names are known (or could not be loaded, so nobody is left waiting).
 */
export function useSupplierCategories(supplierId:string):boolean{
 const user=useAppStore(s=>s.currentUser),quota=useDatabaseStatus(s=>s.quotaMessage);
 const scope=user?.active&&!quota?orderScopeKey(user):'';
 const key=scope&&supplierId?JSON.stringify([scope,supplierId]):'',[loaded,setLoaded]=useState('');
 useEffect(()=>{
  if(!key)return;
  let live=true;
  const stop=shareFirestore<Category[]>(scope,'categories:supplier:'+supplierId,
   (next,error)=>onSnapshot(query(collection(db,'categories'),where('supplierId','==',supplierId)),countedSnapshot('categories',(snap:any)=>{
    // Offline with nothing kept: leave the names already on this device alone.
    if(snap.metadata?.fromCache&&snap.empty)return;
    next(rows(snap));
   }),error),
   value=>{if(live){merge(value,supplierId);setLoaded(key);}},
   error=>{if(live){reportDatabaseError(error);setLoaded(key);}});
  return()=>{live=false;stop();};
 },[key,scope,supplierId]);
 const ready=!!key&&loaded===key;
 const products=useAppStore(s=>s.products),categories=useAppStore(s=>s.categories);
 const missing=ready?JSON.stringify(missingCategoryIds(products,categories,supplierId)):'[]';
 useEffect(()=>{
  const ids:string[]=JSON.parse(missing);if(!ids.length)return;
  let live=true;
  for(let i=0;i<ids.length;i+=30)getDocs(query(collection(db,'categories'),where(documentId(),'in',ids.slice(i,i+30))))
   .then(snap=>{tally('categories',snap.size||1);if(live&&snap.size)merge(rows(snap));}).catch(error=>{if(live)reportDatabaseError(error);});
  return()=>{live=false;};
 },[missing]);
 return !supplierId||!!quota||ready;
}
