import {countedSnapshot} from '../shared/read-tally';
import {subscribeProtectedRecords} from './secureRead';
import {isDatabaseQuotaError} from '../shared/database-errors.ts';
import { collection, query, where, onSnapshot, type Firestore, type QueryConstraint } from 'firebase/firestore';
import type { OrderPartition } from '../shared/order-scope.ts';
import type { OrderRecord } from '../types.ts';
import {shareFirestore} from '../hooks/sharedFirestore';

export function scopedOrderQuery(db: Firestore, partition: OrderPartition, ...extra: QueryConstraint[]) {
  const constraints: QueryConstraint[] = [];
  if (partition.branchId) constraints.push(where('branchId', '==', partition.branchId));
  if (partition.supplierId) constraints.push(where('supplierId', '==', partition.supplierId));
  return query(collection(db, 'orders'), ...constraints, ...extra);
}

/**
 * With `since`, each branch or supplier reads the orders made since that day, once each (22 Dec 2026: a "recent" list and
 * a "waiting to be received" list used to be read side by side, and most orders were in both). Without it, the
 * partition's whole history is read.
 */
export function subscribeOrderPartitions(db: Firestore, partitions: OrderPartition[], onOrders: (orders: OrderRecord[]) => void, onError: (error: unknown) => void, scope='',redacted=false,since='') {
  const buckets = new Map<number, OrderRecord[]>();
  let disposed = false;
  const publish = () => {
    if (disposed) return;
    const merged = new Map<string, OrderRecord>();
    for (const orders of buckets.values()) for (const order of orders) merged.set(order.id, order);
    onOrders([...merged.values()]);
  };
  onOrders([]);
  const parts = partitions.map(partition => ({partition, part: since ? 'recent:' + since : ''}));
  const toOrders = (snap: any) => snap.docs.map((d: any) => ({...d.data(), id: d.id, _hasPendingWrites: d.metadata.hasPendingWrites} as OrderRecord));
  const unsubscribers = parts.map(({partition, part}, index) => shareFirestore<OrderRecord[]>(scope,'orders:partition:'+JSON.stringify([partition.branchId||'',partition.supplierId||''])+(part?':'+part:''),
   (next,error,control)=>{
    if (redacted) return subscribeProtectedRecords({resource:'orders',...partition,...(part ? {start: since} : {})},next,error,control);
    const extra = part ? [where('createdAt', '>=', since)] : [];
    return onSnapshot(scopedOrderQuery(db, partition, ...extra),countedSnapshot(part?'orders-branch-recent':'orders-branch',(snap:any)=>next(toOrders(snap))),error);
   }, value => {
    if (disposed) return;
    buckets.set(index, value);
    publish();
  }, error => {
    if (disposed) return;
    if(!isDatabaseQuotaError(error)){buckets.delete(index);publish();}
    onError(error);
  }));
  return () => { disposed = true; unsubscribers.forEach(unsubscribe => unsubscribe()); };
}
