import {invoiceCaseAction} from './invoice-case-service.ts';
import type {InvoiceReadGate} from './invoice-case-reader.ts';

/**
 * 9.85 (owner, 11 Dec 2026: "all the ai process should run at background automatically").
 * After staff submit, the server reads the scan section by section on its own, so the screen can be closed.
 * It uses the same reading command, budget and no-retry rules as the screen did: a failed section stops the
 * reading and Accounts see it as before. One run stops starting new sections before the time limit and
 * hands over to a fresh run, at most `maxHops` times.
 */
// 18 Dec 2026: a run may last 120 s and one AI section may take up to 90 s, so a run stops starting new
// sections after 20 s. Before, a section started at 74 s was cut off at 120 s and the reading stopped for good.
export const backgroundReadLimits={runMs:20000,maxHops:15};
export interface BackgroundReadDeps {
 db:any;uid:string;caseId:string;documentId:string;reader:InvoiceReadGate;
 now?:()=>number;
 /** Start the next run (a fresh function call). Returns true when it was accepted. */
 handOver:(hop:number)=>Promise<boolean>;
 hop:number;
}
export type BackgroundReadOutcome='COMPLETE'|'HANDED_OVER'|'STOPPED';
export async function readInvoiceInBackground(deps:BackgroundReadDeps):Promise<BackgroundReadOutcome>{
 const now=deps.now||Date.now,started=now();
 for(;;){
  if(now()-started>backgroundReadLimits.runMs){
   if(deps.hop+1>=backgroundReadLimits.maxHops)return 'STOPPED';
   return await deps.handOver(deps.hop+1).catch(()=>false)?'HANDED_OVER':'STOPPED';
  }
  // The trusted current version, so a draft saved meanwhile never blocks the reading.
  const snap=await deps.db.collection('_invoice_cases').doc(deps.caseId).get();
  if(!snap.exists)return 'STOPPED';
  let result:any;
  try{result=await invoiceCaseAction(deps.db,deps.uid,{action:'invoice-case-read',caseId:deps.caseId,documentId:deps.documentId,documentIds:[deps.documentId],expectedVersion:snap.data().version},true,deps.reader);}
  catch{return 'STOPPED';}
  if(result?.record||result?.reading?.state==='COMPLETE')return 'COMPLETE';
  if(result?.reading?.state!=='PAUSED')return 'STOPPED';
 }
}
/** Only hand over to this app's own address, never to a host taken blindly from a request. */
export function handOverUrl(host:unknown):string|null{
 if(typeof host!=='string')return null;
 const h=host.toLowerCase();
 if(h==='htosuk.vercel.app'||/^htos-[a-z0-9-]{1,80}\.vercel\.app$/.test(h))return `https://${h}/api/admin/invoice-reading`;
 if(/^(localhost|127\.0\.0\.1)(:\d{2,5})?$/.test(h))return `http://${h}/api/admin/invoice-reading`;
 return null;
}
