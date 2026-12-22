import {useCallback,useEffect,useRef,useState} from 'react';
import {collection,doc,getDocs,limit,onSnapshot,orderBy,query,startAfter,where,type QueryConstraint} from 'firebase/firestore';
import {db} from '../../firebase-config';
import {countedSnapshot,tally} from '../../shared/read-tally';
import {changeAffects,changedAction} from '../../shared/change-impact';
import {reportDatabaseError} from '../../hooks/databaseStatus';
import type {OrderRecord} from '../../types';

/**
 * Order history for the owner and whole-group users, read from the database a page at a time (owner, 10 Dec 2026).
 *
 * The newest HEAD_SIZE orders stay live, so new orders, email results and cancellations show straight away.
 * Older orders are read in batches of OLDER_BATCH only when someone pages back, and read again after a change
 * made on this device. Branch and supplier filters are asked of the database; if its index is not ready yet,
 * the filter is applied to the orders already read instead (the page still works, it just reads more).
 */
export const HEAD_SIZE=50,OLDER_BATCH=100;
export type PagedFilters={branchId:string;supplierId:string;status?:string};
/** Statuses the database can filter on directly (the Overview's Drafts tile opens Order history on drafts). */
export const DATABASE_STATUSES=['DRAFT','CANCELLED'];
const toOrder=(d:any)=>({...d.data(),id:d.id,_hasPendingWrites:d.metadata?.hasPendingWrites} as OrderRecord);
const newestFirst=(a:OrderRecord,b:OrderRecord)=>b.createdAt.localeCompare(a.createdAt);

/** Orders that slipped out of the live head because newer orders arrived move to the older list; deleted ones go. */
export function moveFromHead(previous:OrderRecord[],next:OrderRecord[],older:Map<string,OrderRecord>,headFull:boolean){
 const ids=new Set(next.map(o=>o.id)),oldest=next.length?next.reduce((min,o)=>o.createdAt<min?o.createdAt:min,next[0].createdAt):'';
 const result=new Map(older);
 for(const order of previous)if(!ids.has(order.id)&&headFull&&oldest&&order.createdAt<oldest)result.set(order.id,order);
 for(const id of ids)result.delete(id);
 return result;
}
export function mergePagedOrders(head:OrderRecord[],older:Map<string,OrderRecord>){
 const merged=new Map<string,OrderRecord>();for(const order of older.values())merged.set(order.id,order);for(const order of head)merged.set(order.id,order);
 return [...merged.values()].sort(newestFirst);
}
export const isMissingIndex=(error:any)=>error?.code==='failed-precondition'||/requires an index/i.test(String(error?.message||''));

export function usePagedOrders(enabled:boolean,filters:PagedFilters){
 const [head,setHead]=useState<OrderRecord[]>([]),[older,setOlder]=useState<Map<string,OrderRecord>>(new Map());
 const [headReady,setHeadReady]=useState(false),[exhausted,setExhausted]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState('');
 const [noIndex,setNoIndex]=useState(false),[scanned,setScanned]=useState(0);
 const headRef=useRef<OrderRecord[]>([]),olderRef=useRef(older),generation=useRef(0);
 olderRef.current=older;
 const branchId=noIndex?'':filters.branchId,supplierId=noIndex?'':filters.supplierId,status=!noIndex&&DATABASE_STATUSES.includes(filters.status||'')?filters.status!:'';
 const constraints=useCallback(():QueryConstraint[]=>[...(branchId?[where('branchId','==',branchId)]:[]),...(supplierId?[where('supplierId','==',supplierId)]:[]),...(status?[where('status','==',status)]:[])],[branchId,supplierId,status]);
 const fail=useCallback((e:any)=>{if(isMissingIndex(e)&&(branchId||supplierId||status)){setNoIndex(true);return;}reportDatabaseError(e);setError(e?.message||'Orders could not be loaded.');},[branchId,supplierId,status]);

 useEffect(()=>{
  generation.current++;headRef.current=[];setHead([]);setOlder(new Map());setHeadReady(false);setExhausted(false);setError('');setScanned(0);
  if(!enabled)return;
  return onSnapshot(query(collection(db,'orders'),...constraints(),orderBy('createdAt','desc'),limit(HEAD_SIZE)),countedSnapshot('orders-history-page',(snap:any)=>{
   const next=snap.docs.map(toOrder),full=next.length>=HEAD_SIZE;
   setOlder(previous=>moveFromHead(headRef.current,next,previous,full));
   headRef.current=next;setHead(next);setHeadReady(true);if(!full)setExhausted(true);
  }),fail);
 },[enabled,constraints,fail]);

 /** Read the next OLDER_BATCH orders after the oldest one already on this device. */
 const loadOlder=useCallback(async()=>{
  if(!enabled||loading||exhausted||!headReady)return 0;
  const all=mergePagedOrders(headRef.current,olderRef.current),oldest=all[all.length-1]?.createdAt;
  if(!oldest){setExhausted(true);return 0;}
  const run=generation.current;setLoading(true);
  try{
   const snap=await getDocs(query(collection(db,'orders'),...constraints(),orderBy('createdAt','desc'),startAfter(oldest),limit(OLDER_BATCH)));
   tally('orders-history-older',snap.size||1);
   if(run!==generation.current)return 0;
   const rows=snap.docs.map(toOrder);
   setOlder(previous=>{const next=new Map(previous);for(const order of rows)next.set(order.id,order);return next;});
   setScanned(value=>value+rows.length);if(rows.length<OLDER_BATCH)setExhausted(true);
   return rows.length;
  }catch(e){if(run===generation.current)fail(e);return 0;}
  finally{if(run===generation.current)setLoading(false);}
 },[enabled,loading,exhausted,headReady,constraints,fail]);

 // Older orders are not live. After a change made on this device (cancel, archive, invoice upload), read the
 // older orders already on screen once more, in one query, so they show the change.
 useEffect(()=>{
  if(!enabled)return;
  const refresh=(event?:Event)=>{
   if(!changeAffects('orders',changedAction(event)))return;
   const list=[...olderRef.current.values()];if(!list.length)return;
   const newest=list.reduce((max,o)=>o.createdAt>max?o.createdAt:max,list[0].createdAt),oldest=list.reduce((min,o)=>o.createdAt<min?o.createdAt:min,list[0].createdAt),run=generation.current;
   getDocs(query(collection(db,'orders'),...constraints(),where('createdAt','>=',oldest),where('createdAt','<=',newest),orderBy('createdAt','desc'))).then(snap=>{
    tally('orders-history-older',snap.size||1);if(run!==generation.current)return;
    const rows=snap.docs.map(toOrder),ids=new Set(headRef.current.map(o=>o.id));setOlder(new Map(rows.filter(o=>!ids.has(o.id)).map(o=>[o.id,o])));
   }).catch(e=>{if(run===generation.current)fail(e);});
  };
  window.addEventListener('htos-data-changed',refresh);
  return()=>window.removeEventListener('htos-data-changed',refresh);
 },[enabled,constraints,fail]);

 return {orders:mergePagedOrders(head,older),ready:headReady,exhausted,loading,error,loadOlder,scanned,noIndex};
}

/** One order, live, for the order details window (1 read, then changes only). */
export function useLiveOrder(id:string|null,enabled:boolean){
 const [order,setOrder]=useState<OrderRecord|null>(null);
 useEffect(()=>{
  setOrder(null);if(!enabled||!id)return;
  return onSnapshot(doc(db,'orders',id),countedSnapshot('orders-history-open',(snap:any)=>setOrder(snap.exists()?{...snap.data(),id:snap.id} as OrderRecord:null)),e=>reportDatabaseError(e));
 },[id,enabled]);
 return order;
}
