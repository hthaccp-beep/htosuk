import type {InvoiceCase} from '../shared/invoice-case.ts';
import {SUPPLIER_MEMORY_LIMIT,sanitiseMemory,supplierMemory,type InvoiceSupplierMemoryEntry} from '../shared/invoice-supplier-memory.ts';

/** Private per-supplier wording memory. Written only by Accounts confirmations through invoice commands. */
export const supplierMemoryRef=(db:any,supplierId:string)=>db.collection('_invoice_supplier_memory').doc(supplierId);

export async function readSupplierMemory(tx:any,db:any,supplierId:string):Promise<InvoiceSupplierMemoryEntry[]>{
 if(typeof supplierId!=='string'||!/^[\w-]{1,128}$/.test(supplierId))return [];
 const snap=await tx.get(supplierMemoryRef(db,supplierId));
 return snap.exists?sanitiseMemory(snap.data()?.entries):[];
}

/** The case sees the supplier's latest memory, so matching is the same for every invoice from that supplier. */
export function withSupplierMemory(record:InvoiceCase,entries:InvoiceSupplierMemoryEntry[]):InvoiceCase{
 // Only wording for products on this order is copied, so the case stays small.
 const products=new Set(record.lines.map(l=>l.productId));
 const relevant=entries.filter(e=>products.has(e.productId));
 if(!relevant.length&&!supplierMemory(record).length)return record;
 return {...record,extraction:{...record.extraction,supplierMemory:relevant}};
}

const same=(a:InvoiceSupplierMemoryEntry,b:InvoiceSupplierMemoryEntry)=>a.key===b.key&&a.at===b.at&&a.productId===b.productId;

/** Applies this case's additions and removals to the supplier's full memory. */
export function mergeSupplierMemory(full:InvoiceSupplierMemoryEntry[],before:InvoiceCase,after:InvoiceCase){
 const was=supplierMemory(before),now=supplierMemory(after);
 const added=now.filter(e=>!was.some(w=>same(w,e))),removed=was.filter(w=>!now.some(e=>same(w,e)));
 if(!added.length&&!removed.length)return null;
 const kept=full.filter(e=>!removed.some(r=>same(r,e))&&!added.some(a=>a.key===e.key));
 return [...added,...kept].slice(0,SUPPLIER_MEMORY_LIMIT);
}

export function writeSupplierMemoryIfChanged(tx:any,db:any,supplierId:string,full:InvoiceSupplierMemoryEntry[],before:InvoiceCase,after:InvoiceCase,at:string){
 const merged=mergeSupplierMemory(full,before,after);
 if(!merged)return;
 tx.set(supplierMemoryRef(db,supplierId),{supplierId,entries:JSON.parse(JSON.stringify(merged)),updatedAt:at});
}
