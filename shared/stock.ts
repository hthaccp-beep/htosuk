// Stock & Waste (Stage 1): deliveries into stock, stock takes and the waste log.
// Shared by the server service, the screens and the offline tests. No browser or database code here.
import type {InvoiceCase} from './invoice-case.ts';

export const STOCK_PERMISSIONS = ['view_stock','count_stock','approve_stock_counts','record_waste'] as const;
export type StockPermission = typeof STOCK_PERMISSIONS[number];

/** Quantities are kept in the product's own case and pack units, exactly as ordered and delivered. */
export interface StockQty {cases:number;packs:number}
export interface StockCountLine {productId:string;cases:number|null;packs:number|null}
export interface DeliveryLine {productId:string;name:string;cases:number;packs:number}
export interface DeliveryMovement {id:string;kind:'DELIVERY';branchId:string;caseId:string;supplierId:string;supplierName:string;at:string;by:string;lines:DeliveryLine[]}

export const DEFAULT_AREAS = ['Walk-in fridge','Freezer','Dry store','Bar'];
export interface BranchStock {version:number;areas:string[];productAreas:Record<string,string>;openCountId?:string;lastApprovedCountId?:string;lastApprovedAt?:string}
export const emptyBranchStock = ():BranchStock => ({version:0,areas:[...DEFAULT_AREAS],productAreas:{}});

export type CountStatus = 'DRAFT'|'SUBMITTED'|'APPROVED';
export const countStatusLabels:Record<CountStatus,string> = {DRAFT:'Counting',SUBMITTED:'Waiting for manager approval',APPROVED:'Approved'};
export interface CountedValueLine {productId:string;name:string;cases:number;packs:number;casePrice:number|null;packPrice:number|null;valuePence:number|null}
export interface StockCount {
  id:string;branchId:string;version:number;status:CountStatus;
  startedAt:string;startedBy:string;startedByName:string;
  lines:StockCountLine[];
  submittedAt?:string;submittedBy?:string;submittedByName?:string;
  /** What HTOS expected at the moment the count was submitted, from the last approved count plus deliveries minus waste. */
  expected?:{baselineCountId:string|null;lines:Record<string,StockQty>};
  returnedNote?:string;returnedAt?:string;returnedBy?:string;
  approvedAt?:string;approvedBy?:string;approvedByName?:string;
  valued?:CountedValueLine[];valuePence?:number|null;
  history:{at:string;by:string;action:string;note?:string}[];
}

export const wasteReasons = {
  OUT_OF_DATE:'Out of date',OVER_PREPPED:'Over-prepped',PLATE:'Left on plate / returned',DROPPED:'Dropped or spilt',
  QUALITY:'Poor quality',STAFF_MEAL:'Staff meal',GIVEAWAY:'Given away',OTHER:'Other',
} as const;
export type WasteReason = keyof typeof wasteReasons;
export interface WasteEntry {
  id:string;branchId:string;kind:'ENTRY'|'CANCEL';
  /** When the waste happened (London time entered by staff) and when it was saved. */
  at:string;recordedAt:string;by:string;byName:string;
  item:'PRODUCT'|'DISH';productId?:string;name:string;
  cases:number;packs:number;portions:number;weightKg:number|null;
  reason:WasteReason;notes:string;
  /** Cost frozen when recorded: approved product prices, or the entered estimate for a prepared dish. */
  valuePence:number|null;costBasis:'APPROVED_PRICE'|'ESTIMATE'|'NO_PRICE';
  cancelsId?:string;
}

export const round3 = (n:number) => Math.round(n*1000)/1000;
export const addQty = (a:StockQty|undefined, b:Partial<StockQty>, sign=1):StockQty => ({cases:round3((a?.cases||0)+sign*(b.cases||0)),packs:round3((a?.packs||0)+sign*(b.packs||0))});
export const pence = (cases:number, packs:number, casePrice:number|null|undefined, packPrice:number|null|undefined):number|null => {
  if ((cases && casePrice==null) || (packs && packPrice==null)) return null;
  return Math.round(cases*(casePrice||0)*100 + packs*(packPrice||0)*100);
};

/**
 * Turns a submitted Receiving check into a stock delivery. Only what staff confirmed arrived is added:
 * missing and out-of-stock items were already taken off at submission, and damaged or incorrect items are left out.
 */
export function deliveryFromCase(record:InvoiceCase):DeliveryMovement|null {
  if (!record.receipt.submittedAt) return null;
  const totals = new Map<string,DeliveryLine>();
  for (const line of record.lines) {
    if (line.received==null || !line.productId) continue;
    const bad = record.receipt.issues.filter(i=>i.lineId===line.id&&(i.kind==='DAMAGED'||i.kind==='INCORRECT')).reduce((s,i)=>s+(i.quantity||0),0);
    const usable = Math.max(0,line.received-bad);
    if (!usable) continue;
    const isCase = line.id.endsWith(':case');
    const t = totals.get(line.productId) || {productId:line.productId,name:line.name,cases:0,packs:0};
    if (isCase) t.cases = round3(t.cases+usable); else t.packs = round3(t.packs+usable);
    totals.set(line.productId,t);
  }
  return {id:`delivery_${record.id}`,kind:'DELIVERY',branchId:record.branchId,caseId:record.id,supplierId:record.supplierId,supplierName:record.supplierName,
    at:record.receipt.submittedAt,by:record.receipt.submittedBy||'',lines:[...totals.values()]};
}

/** Stock HTOS expects on hand: last approved count + deliveries since - waste since (cancelled waste ignored). */
export function expectedStock(baseline:StockCountLine[]|null, deliveries:DeliveryMovement[], waste:WasteEntry[]):Record<string,StockQty> {
  const out:Record<string,StockQty> = {};
  for (const l of baseline||[]) out[l.productId] = addQty(out[l.productId],{cases:l.cases||0,packs:l.packs||0});
  for (const d of deliveries) for (const l of d.lines) out[l.productId] = addQty(out[l.productId],l);
  const cancelled = new Set(waste.filter(w=>w.kind==='CANCEL').map(w=>w.cancelsId));
  for (const w of waste) if (w.kind==='ENTRY' && w.item==='PRODUCT' && w.productId && !cancelled.has(w.id)) out[w.productId] = addQty(out[w.productId],w,-1);
  return out;
}

export interface WasteSummary {entries:number;valuePence:number;unpriced:number;byReason:Record<string,number>;top:{name:string;valuePence:number;entries:number}[]}
export function wasteSummary(waste:WasteEntry[]):WasteSummary {
  const cancelled = new Set(waste.filter(w=>w.kind==='CANCEL').map(w=>w.cancelsId));
  const live = waste.filter(w=>w.kind==='ENTRY'&&!cancelled.has(w.id));
  const byReason:Record<string,number> = {}, items = new Map<string,{name:string;valuePence:number;entries:number}>();
  let valuePence = 0, unpriced = 0;
  for (const w of live) {
    if (w.valuePence==null) unpriced++; else valuePence += w.valuePence;
    byReason[w.reason] = (byReason[w.reason]||0)+(w.valuePence||0);
    const key = w.productId||`dish:${w.name.toLowerCase()}`;
    const i = items.get(key)||{name:w.name,valuePence:0,entries:0};
    i.valuePence += w.valuePence||0; i.entries++; items.set(key,i);
  }
  return {entries:live.length,valuePence,unpriced,byReason,top:[...items.values()].sort((a,b)=>b.valuePence-a.valuePence||b.entries-a.entries).slice(0,10)};
}

export const londonDay = (iso:string) => iso?new Date(iso).toLocaleDateString('en-CA',{timeZone:'Europe/London'}):'';
export const formatQty = (q:{cases?:number|null;packs?:number|null}, caseUnit='cases', packUnit='units') => {
  const parts:string[] = [];
  if (q.cases) parts.push(`${q.cases} ${caseUnit}`);
  if (q.packs) parts.push(`${q.packs} ${packUnit}`);
  return parts.join(' + ')||'0';
};
