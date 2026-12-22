/**
 * Which lists a save can change (owner, 22 Dec 2026, to cut database reads). Lists that are not live (staff without price
 * access) used to be read again in full after every save, even an invoice upload, which never changes an order.
 * Only actions checked on the server are named here. Anything unknown still refreshes every list.
 */
export type ListResource = 'orders' | 'products';
const NEITHER = /^(invoice-case-|stock-|ks-|help-|square-|group-week|backup-|set-language$|read-log$|office-copy-save$|branch-email-test$)/;
const NOT_ORDERS = /^(menu-|product-(bulk|remove)$|catalog-commit$|price-record-delete$)/;
const NOT_PRODUCTS = /^(order-save$|fulfillment$|delivery-check$|invoice-review$|case-(send|credit|resolve|reconcile)$)/;

export function changeAffects(resource: string, action?: string): boolean {
  if (!action) return true;
  if (NEITHER.test(action)) return false;
  if (resource === 'orders') return !NOT_ORDERS.test(action);
  if (resource === 'products') return !NOT_PRODUCTS.test(action);
  return true;
}
/** The save named in an htos-data-changed event. */
export const changedAction = (event?: Event) => (event as CustomEvent<{action?: string; caseId?: string}> | undefined)?.detail?.action;
/** Tell the lists on this device that something was saved. */
export function announceChange(action: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('htos-data-changed', {detail: {action}}));
}
