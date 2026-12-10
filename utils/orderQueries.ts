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
 * With `since`, each branch or supplier reads only orders made since that day plus orders still waiting to be received,
 * the same two lists the whole-group view uses (10 Dec 2026: branch lists read every order the branch ever made,
 * and the app then kept only the last 45 days). Without it, the partition's whole history is read.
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
  const parts = partitions.flatMap(partition => since ? [{partition, part: 'recent:' + since}, {partition, part: 'open'}] : [{partition, part: ''}]);
  const toOrders = (snap: any) => snap.docs.map((d: any) => ({...d.data(), id: d.id, _hasPendingWrites: d.metadata.hasPendingWrites} as OrderRecord));
  const unsubscribers = parts.map(({partition, part}, index) => shareFirestore<OrderRecord[]>(scope,'orders:partition:'+JSON.stringify([partition.branchId||'',partition.supplierId||''])+(part?':'+part:''),
   (next,error)=>{
    const narrow = part === 'open' ? {openOnly: true} : part ? {start: since} : {};
    if (redacted) return subscribeProtectedRecords({resource:'orders',...partition,...narrow},next,error);
    const extra = part === 'open' ? [where('receivedStatus', '==', 'NEW')] : part ? [where('createdAt', '>=', since)] : [];
    return onSnapshot(scopedOrderQuery(db, partition, ...extra),countedSnapshot(part==='open'?'orders-branch-open':part?'orders-branch-recent':'orders-branch',(snap:any)=>next(toOrders(snap))),error);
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
