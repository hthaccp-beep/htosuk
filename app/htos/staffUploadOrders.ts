import type {OrderRecord} from '../../types';
import type {InvoiceReceiptSummary} from '../../shared/invoice-receipt-summary';

export const UPLOAD_PAGE=25;
/** Newest first. "All orders" shows 25 at a time, so upload statuses are read only for the orders on screen (10 Dec 2026). */
export function staffUploadOrders(orders:OrderRecord[],summaries:Record<string,InvoiceReceiptSummary>,filter:string){
 return orders.filter(o=>{const s=summaries[o.id];return filter==='all'||!!s&&(filter==='submitted'?s.receipt==='SUBMITTED':s.receipt!=='SUBMITTED');}).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
