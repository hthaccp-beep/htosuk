import type {InvoiceReceiptSummary} from '../../shared/invoice-receipt-summary';

type Request = (body: {action: string; orderIds: string[]}, options?: {signal?: AbortSignal}) => Promise<{summaries: InvoiceReceiptSummary[]}>;
export type SummaryProgress = {summaries: Record<string, InvoiceReceiptSummary>; completed: number};

/**
 * Invoice statuses already read on this device (owner, 10 Dec 2026: Order history read 7,856 documents in a day).
 * Each status costs two database reads (the order and its invoice case), and Order history used to ask again for
 * every order whenever the list changed or an order was closed. A status is reused for SUMMARY_FRESH_MS, and is
 * dropped as soon as anything is done to an invoice on this device. Retry asks again for all of them.
 */
export const SUMMARY_FRESH_MS = 10 * 60 * 1000;
export function createSummaryCache(now = () => Date.now()) {
 const saved = new Map<string, {summary: InvoiceReceiptSummary | null; at: number}>();
 return {
  get(id: string) { const hit = saved.get(id); return hit && now() - hit.at < SUMMARY_FRESH_MS ? hit : undefined; },
  set(id: string, summary: InvoiceReceiptSummary | null) { saved.set(id, {summary, at: now()}); },
  forget(ids?: string[]) { if (ids) ids.forEach(id => saved.delete(id)); else saved.clear(); },
 };
}
export type SummaryCache = ReturnType<typeof createSummaryCache>;
export const invoiceSummaryCache = createSummaryCache();
const INVOICE_ACTION = /^(invoice-|case-)/;
const ONE_CASE_ACTION = /^invoice-case-(upload|command|reading-(retry|recover))$/;
if (typeof window !== 'undefined') window.addEventListener('htos-data-changed', event => {
 const {action, caseId} = (event as CustomEvent<{action?: string; caseId?: unknown}>).detail || {};
 // An invoice save names its order: forget that status only (22 Dec 2026: every status was read again after each one).
 if (ONE_CASE_ACTION.test(action || '') && typeof caseId === 'string' && caseId) { invoiceSummaryCache.forget([caseId]); return; }
 // A save we cannot name could have touched an invoice, so forget everything; HACCP and menu saves keep the statuses.
 if (!action || INVOICE_ACTION.test(action)) invoiceSummaryCache.forget();
});

/** Read only the supplied orders. Publish each batch; never retry automatically. With a cache, only unknown orders are read. */
export async function loadInvoiceSummaries(request: Request, orderIds: string[], signal: AbortSignal, onProgress: (progress: SummaryProgress) => void, timeoutMs = 15000, cache?: SummaryCache) {
 const all = [...new Set(orderIds)];
 const summaries: Record<string, InvoiceReceiptSummary> = {};
 const known = cache ? all.filter(id => cache.get(id)) : [];
 for (const id of known) { const hit = cache!.get(id)!; if (hit.summary) summaries[id] = hit.summary; }
 const ids = all.filter(id => !known.includes(id));
 if (known.length) onProgress({summaries: {...summaries}, completed: known.length});
 for (let start = 0; start < ids.length; start += 20) {
  signal.throwIfAborted();
  const batch = ids.slice(start, start + 20), controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal.addEventListener('abort', abort, {once: true});
  let rejectAbort: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
   rejectAbort = () => reject(controller.signal.reason);
   controller.signal.addEventListener('abort', rejectAbort, {once: true});
  });
  const timer = setTimeout(() => controller.abort(new Error('Invoice status request timed out.')), timeoutMs);
  try {
   const result = await Promise.race([request({action: 'invoice-case-receipt-summaries', orderIds: batch}, {signal: controller.signal}), cancelled]);
   controller.signal.throwIfAborted();
   if (!Array.isArray(result?.summaries) || result.summaries.some(s => !s || !batch.includes(s.id))) throw new Error('Invoice statuses could not be read.');
   for (const summary of result.summaries) summaries[summary.id] = summary;
   if (cache) for (const id of batch) cache.set(id, summaries[id] || null);
   onProgress({summaries: {...summaries}, completed: known.length + start + batch.length});
  } finally {
   clearTimeout(timer);
   signal.removeEventListener('abort', abort);
   if (rejectAbort) controller.signal.removeEventListener('abort', rejectAbort);
  }
 }
}
