import {createHash} from 'node:crypto';
import {FieldPath} from 'firebase-admin/firestore';
import {InvoiceCaseError} from './invoice-case-validation.ts';
import {invoiceFileStore,invoiceDocumentPath,type InvoiceFileStore} from './invoice-file-store.ts';
import {moveSealedPreparationToStorage} from './invoice-preparation-storage.ts';

/**
 * 9.113 (owner, 23 Dec 2026: "can u move the old invoice to here?"): moves invoice files saved inside the
 * database before 9.111 into Firebase Storage, a few at a time, owner only.
 *
 * Every file is checked before the database copy is removed: it is copied to Storage, read back, and its
 * fingerprint (sha256) must match the one recorded when it was uploaded. If anything does not match, the
 * file stays in the database exactly as it was and is listed as a problem. Reuses the 9.111 Storage code
 * (invoice-file-store.ts) and the AI-picture move (moveSealedPreparationToStorage); nothing new is stored.
 */
const BATCH=12,TIME_BUDGET_MS=35_000,PROBE_PATH='invoice-documents/_check/storage-check.txt';
const stateRef=(db:any)=>db.collection('settings').doc('invoice_file_move');
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
export type MoveProblem={documentId:string;caseId:string;reason:string};
export type MoveState={moved:number;alreadyInStorage:number;pictures:number;freedBytes:number;problems:MoveProblem[];cursor:string|null;done:boolean;startedAt?:string;updatedAt?:string;finishedAt?:string};
const emptyState=():MoveState=>({moved:0,alreadyInStorage:0,pictures:0,freedBytes:0,problems:[],cursor:null,done:false});

async function ownerOnly(db:any,uid:string){
 const u=(await db.collection('users').doc(uid).get()).data();
 if(u?.role!=='CREATOR'||u?.active===false)throw new InvoiceCaseError('Only the owner can move invoice files.',403);
}

/** Proves the server can write, read and delete in Storage, so nothing moves to a store that does not work. */
export async function checkInvoiceFileStore(store:InvoiceFileStore|null){
 if(!store)return {working:false,reason:'Firebase Storage is not set up for HTOS yet.'};
 try{
  const bytes=Buffer.from('HTOS storage check '+new Date().toISOString());
  await store.save(PROBE_PATH,bytes,'text/plain');
  const back=await store.load(PROBE_PATH);await store.remove(PROBE_PATH);
  return back.equals(bytes)?{working:true}:{working:false,reason:'Storage gave back a different file.'};
 }catch(e){return {working:false,reason:'HTOS could not save a test file in Firebase Storage'+(e instanceof Error&&e.message?': '+e.message.slice(0,160):'.')};}
}

async function remaining(db:any){
 try{const q=db.collection('_invoice_case_documents').where('parts','>',0);if(typeof q.count!=='function')return null;return (await q.count().get()).data().count as number;}catch{return null;}
}

/** One file: copy to Storage, read back, check, then point the record at Storage and remove the database parts. */
async function moveOne(db:any,store:InvoiceFileStore,doc:{id:string;data:()=>any},state:MoveState){
 const ref=db.collection('_invoice_case_documents').doc(doc.id),data=doc.data()||{};
 const problem=(reason:string)=>{state.problems=[...state.problems.filter(p=>p.documentId!==doc.id),{documentId:doc.id,caseId:String(data.caseId||''),reason}].slice(-50);};
 if(typeof data.storagePath==='string'&&data.storagePath)state.alreadyInStorage++;
 else if(Number.isInteger(data.parts)&&data.parts>0&&data.parts<=40&&typeof data.caseId==='string'){
  let expected=data.document?.sha256,mime=data.document?.mime;
  if(!expected){const record=(await db.collection('_invoice_cases').doc(data.caseId).get()).data(),d=record?.documents?.find((x:any)=>x.id===doc.id);expected=d?.sha256;mime=d?.mime;}
  const chunks=await Promise.all(Array.from({length:data.parts},(_,i)=>ref.collection('parts').doc(String(i)).get()));
  const text=chunks.map((c:any)=>c.data()?.base64||'').join(''),bytes=Buffer.from(text,'base64');
  if(!expected)problem('No fingerprint was recorded for this file, so it was left in the database.');
  else if(sha(bytes)!==expected)problem('The file in the database does not match its fingerprint, so it was left as it is.');
  else{
   const path=invoiceDocumentPath(data.caseId,doc.id);
   await store.save(path,bytes,typeof mime==='string'?mime:'application/octet-stream');
   const back=await store.load(path);
   if(sha(back)!==expected){await store.remove(path).catch(()=>undefined);problem('The copy in Storage did not match, so the file stayed in the database.');}
   else{
    // Same record, now pointing at Storage; only then are the database parts removed.
    await ref.set({...data,parts:0,storagePath:path});
    const batch=db.batch();for(let i=0;i<data.parts;i++)batch.delete(ref.collection('parts').doc(String(i)));await batch.commit();
    state.moved++;state.freedBytes+=text.length;
    state.problems=state.problems.filter(p=>p.documentId!==doc.id);
   }
  }
 }
 // The AI working pictures for this file (9.85+) move too, with the same checks.
 const preparations=await ref.collection('preparations').get();
 for(const p of preparations.docs){const v=p.data();if(v?.state==='READY'&&!v.storagePaths&&await moveSealedPreparationToStorage(db,doc.id,p.id))state.pictures++;}
}

export async function invoiceFileMoveAction(db:any,uid:string,body:any,now=()=>new Date()){
 await ownerOnly(db,uid);
 const store=await invoiceFileStore();
 if(body?.action==='invoice-case-files-status'){
  const [check,snap,left]=await Promise.all([checkInvoiceFileStore(store),stateRef(db).get(),remaining(db)]);
  return {storage:check,state:{...emptyState(),...(snap.data()||{})},left};
 }
 if(body?.action!=='invoice-case-files-move')throw new InvoiceCaseError('Unknown invoice file action.');
 const check=await checkInvoiceFileStore(store);
 if(!check.working||!store)throw new InvoiceCaseError((check.reason||'Firebase Storage is not working.')+' Nothing was moved.',503);
 const stored=(await stateRef(db).get()).data() as MoveState|undefined;
 const state:MoveState=body.restart||!stored||stored.done?{...emptyState(),startedAt:now().toISOString()}:{...emptyState(),...stored};
 const started=Date.now();
 let query=db.collection('_invoice_case_documents').orderBy(FieldPath.documentId());
 if(state.cursor)query=query.startAfter(state.cursor);
 const page=await query.limit(BATCH).get();
 for(const doc of page.docs){
  if(Date.now()-started>TIME_BUDGET_MS)break;
  try{await moveOne(db,store,doc,state);}
  catch(e){state.problems=[...state.problems.filter(p=>p.documentId!==doc.id),{documentId:doc.id,caseId:String(doc.data()?.caseId||''),reason:'Could not be moved this time ('+(e instanceof Error?e.message.slice(0,120):'error')+'). It is still in the database.'}].slice(-50);}
  state.cursor=doc.id;
 }
 const finishedPage=page.docs.length<BATCH&&state.cursor===(page.docs.at(-1)?.id??state.cursor);
 state.done=finishedPage;state.updatedAt=now().toISOString();if(state.done){state.finishedAt=state.updatedAt;state.cursor=null;}
 await stateRef(db).set(state);
 return {state,left:state.done?await remaining(db):null};
}
