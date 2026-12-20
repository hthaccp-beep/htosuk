import type {InvoiceCase} from '../shared/invoice-case.ts';
import {SUPPLIER_MEMORY_LIMIT,branchNames,sanitiseBranchNames,sanitiseMemory,sanitiseSupplierNames,supplierMemory,supplierNames,type InvoiceBranchNameEntry,type InvoiceSupplierMemoryEntry,type InvoiceSupplierNameEntry} from '../shared/invoice-supplier-memory.ts';

/** Private per-supplier wording memory. Written only by Accounts confirmations through invoice commands. */
export const supplierMemoryRef=(db:any,supplierId:string)=>db.collection('_invoice_supplier_memory').doc(supplierId);

/** Wording entries plus the supplier's confirmed invoice names (19 Dec 2026), from one private document. */
export type SupplierMemory=InvoiceSupplierMemoryEntry[]&{names?:InvoiceSupplierNameEntry[];branchNames?:InvoiceBranchNameEntry[]};

export async function readSupplierMemory(tx:any,db:any,supplierId:string):Promise<SupplierMemory>{
 if(typeof supplierId!=='string'||!/^[\w-]{1,128}$/.test(supplierId))return [];
 const snap=await tx.get(supplierMemoryRef(db,supplierId));
 if(!snap.exists)return [];
 const entries:SupplierMemory=sanitiseMemory(snap.data()?.entries);
 entries.names=sanitiseSupplierNames(snap.data()?.names);
 entries.branchNames=sanitiseBranchNames(snap.data()?.branchNames);
 return entries;
}

/** The case sees the supplier's latest memory, so matching is the same for every invoice from that supplier. */
export function withSupplierMemory(record:InvoiceCase,entries:SupplierMemory):InvoiceCase{
 // Only wording for products on this order is copied, so the case stays small.
 const products=new Set(record.lines.map(l=>l.productId));
 const relevant=entries.filter(e=>products.has(e.productId));
 const names=entries.names||[];
 // Branch names: only this case's branch, so one branch never sees another's confirmations.
 const places=(entries.branchNames||[]).filter(e=>e.branchId===record.branchId);
 if(!relevant.length&&!supplierMemory(record).length&&!names.length&&!supplierNames(record).length&&!places.length&&!branchNames(record).length)return record;
 return {...record,extraction:{...record.extraction,supplierMemory:relevant,supplierNames:names,branchNames:places}};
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

const sameNames=(a:InvoiceSupplierNameEntry[],b:InvoiceSupplierNameEntry[])=>a.length===b.length&&a.every((e,i)=>e.key===b[i].key&&e.at===b[i].at);

export function writeSupplierMemoryIfChanged(tx:any,db:any,supplierId:string,full:SupplierMemory,before:InvoiceCase,after:InvoiceCase,at:string){
 const merged=mergeSupplierMemory(full,before,after);
 const namesBefore=supplierNames(before),namesAfter=supplierNames(after),namesChanged=!sameNames(namesBefore,namesAfter);
 const placesBefore=branchNames(before),placesAfter=branchNames(after),placesChanged=!sameNames(placesBefore,placesAfter);
 if(!merged&&!namesChanged&&!placesChanged)return;
 // This case holds only its own branch's names: keep every other branch's entries as stored.
 const places=placesChanged?[...placesAfter,...(full.branchNames||[]).filter(e=>e.branchId!==after.branchId)]:full.branchNames||[];
 tx.set(supplierMemoryRef(db,supplierId),{supplierId,entries:JSON.parse(JSON.stringify(merged||[...full])),names:JSON.parse(JSON.stringify(namesChanged?namesAfter:full.names||[])),branchNames:JSON.parse(JSON.stringify(places)),updatedAt:at});
}
