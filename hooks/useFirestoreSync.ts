import {countedSnapshot} from '../shared/read-tally';
import {assignedSuppliers} from '../shared/order-scope.ts';
import {subscribeProtectedRecords} from '../utils/secureRead';
import {useEffect,useMemo} from 'react';
import {collection,onSnapshot,query,where,doc,limit} from 'firebase/firestore';
import {db} from '../firebase-config';
import {can,useAppStore} from '../store';
import {useDatabaseStatus,reportDatabaseError} from './databaseStatus';
import {shareFirestore} from './sharedFirestore';
import {useSyncRequests} from './syncRequests';
import {syncDemand} from '../shared/sync-demand';
import {moduleOpen} from '../shared/workspace-access';
import {mergeProductSnapshot} from '../shared/product-snapshot';
import {incomingOrderSupplierIds,outgoingOrderPartitions,orderScopeKey,pagesOrderHistory} from '../shared/order-scope.ts';
import {subscribeOrderPartitions} from '../utils/orderQueries.ts';
import {shouldRetainInLiveSync} from '../utils/orderLifecycle';
import {LIVE_SYNC_DAYS} from '../constants';
import {addLog} from '../logger';
import type {User,OrderRecord} from '../types';

/** Price approvals show the last 90 days of price history, not every change ever made. */
export const PRICE_HISTORY_DAYS=90;
const handleError=(context:string)=>(error:any)=>{
 reportDatabaseError(error);
 if(error.code!=='unavailable')addLog('error',`Data sync: ${context}: ${error.message}`);
};
const rows=(snap:any)=>snap.docs.map((d:any)=>({...d.data(),id:d.id}));
const orders=(snap:any)=>snap.docs.map((d:any)=>({...d.data(),id:d.id,_hasPendingWrites:d.metadata.hasPendingWrites})) as OrderRecord[];
// Offline with nothing cached: keep the lists already on screen (or from the order pack) instead of emptying them.
// Read log name: "orders-recent" and "orders-open" apart, so the usage panel shows which order list costs most.
const logName=(key:string)=>key.startsWith('orders:')?key.split(':').slice(0,2).join('-'):key.split(':')[0].replace('/','-');
const offlineEmpty=(snap:any)=>snap?.metadata?.fromCache===true&&snap.empty===true&&typeof navigator!=='undefined'&&navigator.onLine===false;
function listen(scope:string,key:string,ref:any,select:(snap:any)=>any,apply:(value:any)=>void,request?:Record<string,unknown>){
 if(request&&!can(useAppStore.getState().currentUser,'view_prices'))return shareFirestore(scope,key,(next,error)=>subscribeProtectedRecords(request,next,error),apply,handleError(key));
 return shareFirestore(scope,key,(next,error)=>onSnapshot(ref,countedSnapshot(logName(key),(snap:any)=>{if(offlineEmpty(snap))return;next(select(snap));}),error),apply,handleError(key));
}
function useCollection(scope:string,name:string,needed:boolean,apply:(value:any[])=>void){
 useEffect(()=>{if(!scope||!needed)return;return listen(scope,name,collection(db,name),rows,apply);},[scope,name,needed,apply]);
}
// pendingOnly: the Overview only counts pending notices, so it must not read every notice ever made.
// since: only records with effectiveDate on or after that day (price history, 10 Dec 2026: it grows forever).
function usePriceCollection(scope:string,name:string,needed:boolean,apply:(value:any[])=>void,pendingOnly=false,since=''){
 useEffect(()=>{
  const user=useAppStore.getState().currentUser;
  if(!scope||!needed||!user||!can(user,'view_prices')){apply([]);return;}
  const base=pendingOnly?query(collection(db,name),where('status','==','PENDING')):since?query(collection(db,name),where('effectiveDate','>=',since)):collection(db,name),suffix=pendingOnly?':pending':since?':since:'+since:'';
  const ids=assignedSuppliers(user);if(ids===null)return listen(scope,name+suffix,base,rows,apply);
  const buckets=new Map<string,any[]>();apply([]);
  const stops=ids.map(id=>listen(scope,name+suffix+':'+id,query(base as any,where('supplierId','==',id)),rows,value=>{buckets.set(id,value);apply([...buckets.values()].flat());}));
  return()=>stops.forEach(stop=>stop());
 },[scope,name,needed,apply,pendingOnly,since]);
}
function useSetting(scope:string,name:string,needed:boolean,apply:(value:any)=>void){
 useEffect(()=>{if(!scope||!needed)return;return listen(scope,'settings/'+name,doc(db,'settings',name),snap=>snap.exists()?snap.data():null,value=>{if(value)apply(value);});},[scope,name,needed,apply]);
}
const applyPermissions=(value:any)=>{if(value.map)useAppStore.getState().setRolePermissions(value.map);};
const applyEmail=(value:any)=>{const sanitized={...value};delete sanitized.smtpPass;useAppStore.getState().setEmailConfig(sanitized);};

export function useFirestoreSync(currentUser:User|null,location='*',invoiceCases=false){
 const permissions=useAppStore(s=>s.rolePermissions);
 const demand=syncDemand(location),userScope=orderScopeKey(currentUser)+JSON.stringify(permissions),incomingPage=location.split('?')[0]==='/deliveries';
 const quota=useDatabaseStatus(s=>s.quotaMessage);
 const scope=currentUser?.active&&!quota?userScope:'',baseScope=currentUser?.active&&!quota?orderScopeKey(currentUser):'';
 const suppliers=useAppStore(s=>s.suppliers),branches=useAppStore(s=>s.branches),rolePermissions=useAppStore(s=>s.rolePermissions),requests=useSyncRequests(s=>s.requests);
 const incomingKey=useMemo(()=>JSON.stringify(currentUser&&can(currentUser,'view_received_orders')?incomingOrderSupplierIds(currentUser,suppliers,branches):[]),[userScope,suppliers,branches,rolePermissions]);
 if(incomingPage&&incomingKey==='[]'){demand.orders=false;demand.products=false;}
 // People without the Orders tick never load orders (the database refuses them too).
 if(currentUser&&!moduleOpen(currentUser,'orders')){demand.orders=false;demand.priceNotices=false;}
 // 10 Dec 2026, to cut database reads: Order history pages its own orders for whole-group users, Accounts invoice checks
 // read invoices rather than orders, and Insights loads the dates it reports on. None of them needs the 45-day live list.
 const path=location.split('?')[0];
 if(currentUser&&path==='/orders'&&pagesOrderHistory(currentUser,can(currentUser,'view_prices')))demand.orders=false;
 if(currentUser&&path==='/checks'&&invoiceCases&&can(currentUser,'review_invoices')&&can(currentUser,'view_prices'))demand.orders=false;
 if(path==='/reports')demand.orders=false;
 const actions=useAppStore.getState();
 useCollection(baseScope,'branches',true,actions.setBranches);
 useCollection(baseScope,'suppliers',true,actions.setSuppliers);
 useSetting(baseScope,'role_permissions',true,applyPermissions);
 useCollection(baseScope,'users',demand.users,actions.setUsers);
 useCollection(baseScope,'roles',demand.roles,actions.setRoles);
 useCollection(baseScope,'departments',demand.departments,actions.setDepartments);
 useCollection(baseScope,'categories',demand.categories,actions.setCategories);
 const historySince=useMemo(()=>new Date(Date.now()-PRICE_HISTORY_DAYS*86400000).toISOString().slice(0,10),[scope]);
 usePriceCollection(scope,'price_history',demand.priceHistory,actions.setPriceHistory,false,historySince);
 usePriceCollection(scope,'new_item_notices',demand.newItems,actions.setNewItemNotices);
 usePriceCollection(scope,'price_change_notices',demand.priceNotices,actions.setPriceChangeNotices,demand.priceNoticesPendingOnly);
 useSetting(baseScope,'email_config',demand.email,applyEmail);
 useSetting(baseScope,'price_monitoring',demand.priceSettings,actions.setPriceMonitoringSettings);

 const assignedSupplierIds=currentUser?assignedSuppliers(currentUser):[];
 const requestedSupplierIds=[...new Set(Object.values(requests).map(r=>r.supplierId).filter((id):id is string=>Boolean(id)))].filter(id=>assignedSupplierIds===null||assignedSupplierIds.includes(id)).sort();
 const supplierKey=JSON.stringify(requestedSupplierIds);
 const productKey=demand.products?'all':supplierKey!=='[]'?'suppliers:'+supplierKey:demand.productExists?'exists':'none';
 useEffect(()=>{
  if(!scope||productKey==='none')return;
  const assigned=currentUser?assignedSuppliers(currentUser):[];
  if(productKey==='all'&&assigned===null)return listen(scope,'products',collection(db,'products'),rows,actions.setProducts,{resource:'products'});
  if(productKey==='exists'&&assigned===null)return listen(scope,'products:exists',query(collection(db,'products'),limit(1)),rows,value=>actions.setProducts(mergeProductSnapshot(useAppStore.getState().products,value)),{resource:'products',existsOnly:true});
  let disposed=false;
  if(productKey==='exists'&&assigned!==null){
   const stops=assigned.map(id=>listen(scope,'products:exists:'+id,query(collection(db,'products'),where('supplierId','==',id),limit(1)),rows,value=>{
    if(disposed)return;actions.setProducts(mergeProductSnapshot(useAppStore.getState().products,value));
   },{resource:'products',supplierId:id,existsOnly:true}));
   return()=>{disposed=true;stops.forEach(stop=>stop());};
  }
  const targetIds=(productKey==='all'?(assigned||[]):(JSON.parse(supplierKey) as string[]).filter(id=>assigned===null||assigned.includes(id)));
  const stops=targetIds.map(id=>listen(scope,'products:supplier:'+id,query(collection(db,'products'),where('supplierId','==',id)),rows,value=>{
   if(disposed)return;actions.setProducts(mergeProductSnapshot(useAppStore.getState().products,value,id));
  },{resource:'products',supplierId:id}));
  return()=>{disposed=true;stops.forEach(stop=>stop());};
 },[scope,productKey]);

 // Identical tabs use the same day-boundary query, rather than different millisecond cutoffs.
 const cutoff=useMemo(()=>{const date=new Date(Date.now()-LIVE_SYNC_DAYS*86400000);date.setUTCHours(0,0,0,0);return date.toISOString();},[scope]);
 useEffect(()=>{
  if(incomingPage){actions.syncLiveOrders([]);return;}
  if(!scope||!currentUser||!demand.orders)return;
  const partitions=outgoingOrderPartitions(currentUser),global=partitions.some(p=>!p.branchId&&!p.supplierId);
  if(!global)return subscribeOrderPartitions(db,partitions,value=>actions.syncLiveOrders(value.filter(o=>shouldRetainInLiveSync(o,cutoff))),handleError('Outgoing Orders'),scope,!can(currentUser,'view_prices'),cutoff);
  let recent:OrderRecord[]=[],open:OrderRecord[]=[];
  const publish=()=>{const merged=new Map<string,OrderRecord>();for(const order of [...open,...recent])merged.set(order.id,order);actions.syncLiveOrders([...merged.values()].filter(o=>shouldRetainInLiveSync(o,cutoff)));};
  const stopRecent=listen(scope,'orders:recent:'+cutoff,query(collection(db,'orders'),where('createdAt','>=',cutoff)),orders,value=>{recent=value;publish();},{resource:'orders',start:cutoff});
  const stopOpen=listen(scope,'orders:open',query(collection(db,'orders'),where('receivedStatus','==','NEW')),orders,value=>{open=value;publish();},{resource:'orders',openOnly:true});
  return()=>{stopRecent();stopOpen();};
 },[scope,demand.orders,cutoff,incomingPage]);
 useEffect(()=>{
  if(!scope||!currentUser||!demand.orders){actions.syncIncomingOrders([]);return;}
  const outgoing=outgoingOrderPartitions(currentUser);
  // If outgoing already covers a supplier, no second listener is necessary.
  const global=outgoing.some(p=>!p.branchId&&!p.supplierId);
  const partitions=!incomingPage&&global?[]:(JSON.parse(incomingKey) as string[]).filter(id=>incomingPage||!outgoing.some(p=>!p.branchId&&p.supplierId===id)).map(supplierId=>({supplierId}));
  return subscribeOrderPartitions(db,partitions,value=>actions.syncIncomingOrders(value.filter(o=>shouldRetainInLiveSync(o,cutoff))),handleError('Incoming Orders'),scope,!can(currentUser,'view_prices'),cutoff);
 },[scope,demand.orders,incomingKey,cutoff,incomingPage]);
 const sourceKey=JSON.stringify([...new Set(Object.values(requests).map(r=>r.sourceOrderId).filter(Boolean))].sort());
 useEffect(()=>{
  if(!scope||demand.orders||sourceKey==='[]')return;
  let disposed=false;
  const stops=(JSON.parse(sourceKey) as string[]).map(id=>listen(scope,'order:'+id,doc(db,'orders',id),snap=>snap.exists()?{...snap.data(),id:snap.id}:null,value=>{
   if(!disposed&&value)actions.appendArchivedOrders(Array.isArray(value)?value:[value]);
  },{resource:'orders',id}));
  return()=>{disposed=true;stops.forEach(stop=>stop());};
 },[scope,demand.orders,sourceKey]);
}
