import {createHash} from 'node:crypto';
import {FieldPath} from 'firebase-admin/firestore';
import {InvoiceCaseError} from './invoice-case-validation.ts';
import {invoiceReadJobId,STALLED_READING_MS} from './invoice-case-reader.ts';
import {readSupplierMemory,withSupplierMemory} from './invoice-supplier-memory-store.ts';
import {canResetInvoiceCheck,hasCheckWork,resetInvoiceCheck,resettableStatuses} from '../shared/invoice-check-reset.ts';
import {autoReadDocumentId} from '../shared/invoice-auto-read.ts';
import {invoiceExtractionDraft} from '../shared/invoice-extraction.ts';
import type {InvoiceCase} from '../shared/invoice-case.ts';

/**
 * 28 Dec 2026 (owner: "reset all the check page", chose "Clear checks, keep good AI readings").
 * Owner only, a few invoices per call. Clears what Accounts entered on invoices still being checked.
 * Finished AI readings are kept; a reading that stopped is made ready to start again when the invoice is
 * opened, so the reset itself never contacts the AI. The record before the reset is kept as a revision and
 * listed in one private document, so the last reset can be undone for invoices nobody has worked on since.
 */
const BATCH=15;
interface ResetEntry {id:string;version:number;undone?:true}
interface ResetLog {startedAt:string;by:string;done:boolean;finishedAt?:string;undoneAt?:string;entries:ResetEntry[];problems:string[]}
const logRef=(db:any)=>db.collection('_invoice_check_resets').doc('latest');
const clean=(v:unknown)=>JSON.parse(JSON.stringify(v));
const referenceRef=(db:any,r:InvoiceCase)=>r.invoiceReference?db.collection('_invoice_case_references').doc(createHash('sha256').update(r.supplierId+'|'+r.invoiceReference.trim().toUpperCase()).digest('hex')):null;
const waiting=(db:any)=>db.collection('_invoice_cases').where('status','in',[...resettableStatuses]).orderBy(FieldPath.documentId());

async function assertOwner(tx:any,db:any,uid:string){
 const u=(await tx.get(db.collection('users').doc(uid))).data();
 if(u?.role!=='CREATOR'||u.active!==true)throw new InvoiceCaseError('Only the owner can reset the invoice checks.',403);
}
const summary=(log?:ResetLog)=>log?{startedAt:log.startedAt,done:log.done,reset:log.entries.length,undoable:log.entries.filter(e=>!e.undone).length,undoneAt:log.undoneAt||null,problems:log.problems.length}:null;

/** A reading that never gave a result can start again. Finished parts are kept; spent allowance stays counted. */
async function readingToRestart(tx:any,db:any,record:InvoiceCase,at:string){
 if(invoiceExtractionDraft(record))return null;
 const document=record.documents.find(d=>d.id===autoReadDocumentId(record));if(!document)return null;
 const jobRef=db.collection('_invoice_read_jobs').doc(invoiceReadJobId(record.id,document.sha256)),job=(await tx.get(jobRef)).data();
 // The AI finished but its result is no longer on the invoice: opening it uses the saved result, free.
 if(job?.state==='COMPLETE'&&job.result?.draft)return ()=>tx.set(jobRef,clean({...job,state:'RESULT_REQUIRES_RECOVERY'}));
 const cutOff=job?.state==='RUNNING'&&Date.parse(at)-Date.parse(job.startedAt||job.updatedAt||'')>STALLED_READING_MS;
 if(job?.state!=='FAILED_OR_UNCERTAIN'&&!cutOff)return null;
 const partsRef=jobRef.collection('sections').doc('state'),parts=(await tx.get(partsRef)).data();
 for(const s of parts?.sections||[])if(s.state==='RESERVED'||s.state==='UNCERTAIN'){s.state='PENDING';delete s.token;}
 const total=parts?.sections?.length||0,completed=(parts?.sections||[]).filter((s:any)=>s.state==='COMPLETE').length;
 return ()=>{if(parts?.sections)tx.set(partsRef,clean(parts));tx.set(jobRef,{caseId:record.id,documentId:document.id,state:'PAUSED',completed,total,lastStop:cutOff?'CUT_OFF':job.reason||'OTHER',updatedAt:at});};
}

async function resetOne(db:any,uid:string,caseId:string,at:string){
 const ref=db.collection('_invoice_cases').doc(caseId);
 await db.runTransaction(async(tx:any)=>{
  await assertOwner(tx,db,uid);
  const [snap,logSnap]=await Promise.all([tx.get(ref),tx.get(logRef(db))]);
  const stored=snap.data() as InvoiceCase|undefined,log=logSnap.data() as ResetLog;
  if(!stored||!canResetInvoiceCheck(stored))return;
  const restart=await readingToRestart(tx,db,stored,at);
  if(!hasCheckWork(stored)){restart?.();return;}
  const next=resetInvoiceCheck(withSupplierMemory(stored,await readSupplierMemory(tx,db,stored.supplierId)),uid,at);
  const reserved=referenceRef(db,stored),reservedSnap=reserved?await tx.get(reserved):null;
  if(reservedSnap?.exists&&reservedSnap.data()?.caseId===caseId)tx.delete(reserved);
  tx.set(ref.collection('revisions').doc(String(stored.version)),clean(stored));tx.set(ref,clean(next));
  tx.set(logRef(db),clean({...log,entries:[...log.entries,{id:caseId,version:stored.version}]}));
  restart?.();
 });
}

async function undoOne(db:any,uid:string,entry:ResetEntry,at:string):Promise<boolean>{
 const ref=db.collection('_invoice_cases').doc(entry.id);
 return db.runTransaction(async(tx:any)=>{
  await assertOwner(tx,db,uid);
  const [snap,before,logSnap]=await Promise.all([tx.get(ref),tx.get(ref.collection('revisions').doc(String(entry.version))),tx.get(logRef(db))]);
  const current=snap.data() as InvoiceCase|undefined,old=before.data() as InvoiceCase|undefined,log=logSnap.data() as ResetLog;
  // Opened or changed since the reset: that newer work is kept.
  if(!current||!old||current.version!==entry.version+1||log.entries.find(e=>e.id===entry.id)?.undone)return false;
  const reserved=referenceRef(db,old),reservedSnap=reserved?await tx.get(reserved):null;
  if(reservedSnap?.exists&&reservedSnap.data()?.caseId!==entry.id)return false;
  if(reserved)tx.set(reserved,{caseId:entry.id,value:old.invoiceReference});
  tx.set(ref.collection('revisions').doc(String(current.version)),clean(current));
  tx.set(ref,clean({...old,version:current.version+1,updatedAt:at,audit:[...current.audit,{at,by:uid,action:'undo-reset-check',details:'Owner undid the reset. The earlier check is back.'}]}));
  tx.set(logRef(db),clean({...log,entries:log.entries.map(e=>e.id===entry.id?{...e,undone:true}:e)}));
  return true;
 });
}

export async function invoiceCheckResetAction(db:any,uid:string,body:any,now=()=>new Date()){
 await assertOwner({get:(ref:any)=>ref.get()},db,uid);
 const at=now().toISOString(),readLog=async()=>(await logRef(db).get()).data() as ResetLog|undefined;
 if(body?.action==='invoice-case-reset-status'){
  let toReset=0,unread=0,skipped=0,cursor='';
  for(;;){
   const page=await (cursor?waiting(db).startAfter(cursor):waiting(db)).limit(100).get();
   for(const d of page.docs){const r=d.data() as InvoiceCase;if(!canResetInvoiceCheck(r)){skipped++;continue;}if(hasCheckWork(r))toReset++;if(!invoiceExtractionDraft(r))unread++;}
   if(page.docs.length<100)break;cursor=page.docs.at(-1).id;
  }
  return {toReset,unread,skipped,last:summary(await readLog())};
 }
 if(body?.action==='invoice-case-reset-run'){
  const cursor=typeof body.cursor==='string'&&/^[\w-]{1,128}$/.test(body.cursor)?body.cursor:'';
  const existing=await readLog();
  // A reset that was interrupted carries on in the same log, so its first part can still be undone.
  if(!cursor)await logRef(db).set(existing&&!existing.done?{...existing,problems:[]}:{startedAt:at,by:uid,done:false,entries:[],problems:[]});
  else if(!existing)throw new InvoiceCaseError('Start the reset again.',409);
  const page=await (cursor?waiting(db).startAfter(cursor):waiting(db)).limit(BATCH).get(),problems:string[]=[];
  for(const d of page.docs)try{await resetOne(db,uid,d.id,at);}catch{problems.push(d.id);}
  const done=page.docs.length<BATCH,log=(await readLog())!;
  const next:ResetLog={...log,problems:[...log.problems,...problems],done,...(done?{finishedAt:at}:{})};
  await logRef(db).set(clean(next));
  return {done,cursor:page.docs.at(-1)?.id||null,last:summary(next)};
 }
 if(body?.action==='invoice-case-reset-undo'){
  const log=await readLog(),offset=Number.isSafeInteger(body.offset)&&body.offset>0?body.offset:0;
  if(!log?.entries.length)throw new InvoiceCaseError('There is no reset to undo.',409);
  let restored=0,kept=0;const batch=log.entries.slice(offset,offset+BATCH);
  for(const entry of batch){if(entry.undone)continue;if(await undoOne(db,uid,entry,at).catch(()=>false))restored++;else kept++;}
  const done=offset+BATCH>=log.entries.length;
  if(done)await logRef(db).set(clean({...(await readLog())!,undoneAt:at}));
  return {done,offset:offset+BATCH,restored,kept,last:summary(await readLog())};
 }
 throw new InvoiceCaseError('Unknown reset action.');
}
