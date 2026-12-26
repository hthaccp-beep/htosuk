import type {OrderRecord} from '../../types';
import {isOrderInList} from '../../shared/order-list';

type HistoryOrder = Pick<OrderRecord,'id'|'branchId'|'supplierId'|'branchNameSnapshot'|'supplierNameSnapshot'|'status'|'receivedStatus'|'archived'>;

// Only use the orders already loaded within the user's existing access scope.
export function historySuppliers(orders: readonly HistoryOrder[]) {
  const suppliers = new Map<string,string>();
  for (const order of orders) {
    if (!suppliers.has(order.supplierId)) suppliers.set(order.supplierId,order.supplierNameSnapshot || 'Unnamed supplier');
  }
  return [...suppliers].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name,'en-GB'));
}

export function matchesHistoryFilters(order: OrderRecord, filters:{branchId:string;supplierId:string;status:string;search:string}) {
  const query=filters.search.trim().toLowerCase();
  const text=`${order.supplierNameSnapshot} ${order.branchNameSnapshot} ${order.id}`.toLowerCase();
  const matchesSearch=query.startsWith('#')
    ? order.id.toLowerCase().includes(query.slice(1))
    : text.includes(query);
  return (!filters.branchId||order.branchId===filters.branchId)
    &&(!filters.supplierId||order.supplierId===filters.supplierId)
    &&isOrderInList(order,filters.status)&&matchesSearch;
}

/** Rows show only what needs attention: a sent email is not a label, and a low minimum is for managers to follow up (owner, 26 Dec 2026). */
export const showsEmailLabel=(o:Pick<OrderRecord,'status'|'archived'|'emailStatus'>)=>o.status==='PLACED'&&!o.archived&&o.emailStatus!=='SENT';
export const followsUpMinimum=(role:string)=>['CREATOR','GM','MANAGER'].includes(role);
