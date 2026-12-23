import {createHash} from 'node:crypto';
import {readServerConfig} from './htos-runtime.ts';

/**
 * Invoice files in Firebase Storage (owner, 22 Dec 2026, Dext-style option 1).
 *
 * Until 9.110 every invoice file was saved inside the Firestore database as text in 700 KB parts.
 * New files now go to Firebase Storage (about 6-7 times cheaper and faster to open); the database keeps
 * only a small record that says where the file is. Older files stay where they are and still open.
 * If Storage is not switched on for the project, or a save fails, the file is saved the old way, so an
 * upload never fails because of Storage.
 */
export interface InvoiceFileStore {
 save(path:string,bytes:Buffer,mime:string):Promise<void>;
 load(path:string):Promise<Buffer>;
 remove(path:string):Promise<void>;
}

let override:InvoiceFileStore|null|undefined;
let cached:InvoiceFileStore|null|undefined;
let pausedUntil=0;

/** Tests (and the offline preview) choose the store; null means "database only". */
export function setInvoiceFileStoreForTests(store:InvoiceFileStore|null|undefined){override=store;cached=undefined;pausedUntil=0;}

export function invoiceFileBucketName(env:NodeJS.ProcessEnv=process.env){
 return (env.HTOS_INVOICE_FILES_BUCKET||env.FIREBASE_STORAGE_BUCKET||env.VITE_FIREBASE_STORAGE_BUCKET||'').trim();
}

/** The live store, or null when Storage is not set up (emulator, tests, no bucket name). Never throws. */
export async function invoiceFileStore():Promise<InvoiceFileStore|null>{
 if(override!==undefined)return override;
 if(Date.now()<pausedUntil)return null;
 if(cached!==undefined)return cached;
 const name=invoiceFileBucketName();
 let cloud=false;try{cloud=readServerConfig(process.env).mode==='cloud';}catch{}
 if(!name||!cloud){cached=null;return null;}
 try{
  const [{getStorage},{getAdmin}]=await Promise.all([import('firebase-admin/storage'),import('../api/firebase-admin.ts')]);
  const bucket=getStorage(getAdmin().app).bucket(name);
  cached={
   async save(path,bytes,mime){await bucket.file(path).save(bytes,{resumable:false,contentType:mime,metadata:{cacheControl:'private, max-age=0'}});},
   async load(path){const [bytes]=await bucket.file(path).download();return bytes;},
   async remove(path){await bucket.file(path).delete({ignoreNotFound:true});},
  };
 }catch{cached=null;}
 return cached;
}

/** After a Storage failure, use the database for 10 minutes instead of waiting on Storage for every upload. */
export function pauseInvoiceFileStore(){if(override===undefined){pausedUntil=Date.now()+10*60*1000;cached=undefined;}}

export const invoiceDocumentPath=(caseId:string,documentId:string)=>`invoice-documents/${caseId}/${documentId}`;
export const invoiceSectionPath=(caseId:string,documentId:string,preparationId:string,sectionId:string)=>`invoice-documents/${caseId}/${documentId}/ai/${preparationId}/${sectionId}`;

/**
 * Reads a saved invoice file from wherever it was saved: Firebase Storage (manifest.storagePath, from 9.111)
 * or the database parts (before). The caller's sha256 must match, so a changed or missing file is never used.
 */
export async function loadInvoiceDocumentBase64(db:any,documentId:string,options:{caseId:string;sha256:string;maxParts?:number;manifest?:any}):Promise<string>{
 const docRef=db.collection('_invoice_case_documents').doc(documentId);
 const data=options.manifest??(await docRef.get()).data();
 if(data?.caseId!==options.caseId)throw new InvoiceFileError('Document not available.',404);
 let bytes:Buffer;
 if(typeof data.storagePath==='string'&&data.storagePath){
  const store=await invoiceFileStore();
  if(!store)throw new InvoiceFileError('The invoice file store is unavailable. Try again shortly.',503);
  bytes=await store.load(data.storagePath);
 }else{
  const max=options.maxParts??20;
  if(!Number.isInteger(data.parts)||data.parts<1||data.parts>max)throw new InvoiceFileError('Document not available.',404);
  const chunks=await Promise.all(Array.from({length:data.parts},(_,i)=>docRef.collection('parts').doc(String(i)).get()));
  bytes=Buffer.from(chunks.map((d:any)=>d.data()?.base64||'').join(''),'base64');
 }
 if(createHash('sha256').update(bytes).digest('hex')!==options.sha256)throw new InvoiceFileError('Document integrity check failed.',503);
 return bytes.toString('base64');
}

export class InvoiceFileError extends Error {status:number;constructor(message:string,status=400){super(message);this.status=status;}}
