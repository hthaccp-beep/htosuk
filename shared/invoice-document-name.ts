import type {InvoiceCase,InvoiceDocument,DocumentKind} from './invoice-case.ts';

const kindLabels:Record<DocumentKind,string>={INVOICE:'Invoice',DELIVERY:'Delivery note',EVIDENCE:'Photo evidence',CREDIT:'Credit note',LATER_INVOICE:'Later invoice',LATER_DELIVERY:'Later delivery note',ORIGINAL:'Original photo'};
const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','application/pdf':'pdf','image/webp':'webp','image/heic':'heic'};

function day(at:string){
 const d=new Date(at);
 return Number.isNaN(d.getTime())?'':d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/London'});
}

/**
 * Clear name for an uploaded document, e.g. "Tazaki – Delivery note – 19 Nov 2026" or "… (2)" for a second one.
 * Phones name every photo "image.jpg", so the stored file name is not used for display. The original file is unchanged.
 */
export function documentDisplayName(record:Pick<InvoiceCase,'supplierName'|'documents'>,doc:Pick<InvoiceDocument,'id'|'kind'|'uploadedAt'|'copy'>){
 const label=kindLabels[doc.kind]||'Document';
 const when=day(doc.uploadedAt);
 const supplier=(record.supplierName||'').trim();
 const copy=doc.copy==='CORRECT'?'Correct copy':doc.copy==='EARLIER'?'Earlier copy':'';
 const base=[supplier,label,when,copy].filter(Boolean).join(' – ');
 const same=record.documents.filter(d=>d.kind===doc.kind&&d.copy===doc.copy&&day(d.uploadedAt)===when);
 const index=same.findIndex(d=>d.id===doc.id);
 return same.length>1&&index>=0?`${base} (${index+1})`:base;
}

/** Download name with the original file's extension. */
export function documentDownloadName(record:Pick<InvoiceCase,'supplierName'|'documents'>,doc:Pick<InvoiceDocument,'id'|'kind'|'uploadedAt'|'mime'|'name'|'copy'>){
 const ext=extensions[doc.mime]||(doc.name.match(/\.([a-z0-9]{2,5})$/i)?.[1]||'').toLowerCase();
 const safe=documentDisplayName(record,doc).replace(/[\\/:*?"<>|]+/g,'-');
 return ext?`${safe}.${ext}`:safe;
}
