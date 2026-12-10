export interface InvoiceFilters {branchId:string;supplierId:string;status:string;search:string}
export const emptyInvoiceFilters:InvoiceFilters={branchId:'',supplierId:'',status:'',search:''};
export function parseInvoiceFilters(value:string|null):InvoiceFilters{
 try{const v=JSON.parse(value||'null');return Object.fromEntries(Object.keys(emptyInvoiceFilters).map(k=>[k,typeof v?.[k]==='string'&&v[k].length<=200?v[k]:''])) as unknown as InvoiceFilters;}catch{return {...emptyInvoiceFilters};}
}
/** The Accounts inbox opens on To do (10 Dec 2026): approved invoices are one choice away, and are not read every visit. */
export const defaultInvoiceFilters:InvoiceFilters={...emptyInvoiceFilters,status:'TODO'};
export function loadInvoiceFilters(scope?:string):InvoiceFilters{
 try{const saved=scope?sessionStorage.getItem('htos:invoice-filters:'+scope):null;return saved?parseInvoiceFilters(saved):{...defaultInvoiceFilters};}catch{return {...defaultInvoiceFilters};}
}
export function saveInvoiceFilters(scope:string|undefined,value:InvoiceFilters){
 try{if(scope)sessionStorage.setItem('htos:invoice-filters:'+scope,JSON.stringify(value));}catch{/* Storage is optional; filtering still works. */}
}
