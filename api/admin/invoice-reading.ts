import {withServerReadLog} from '../../server/read-log-service.ts';
import {db as readLogDb} from '../firebase-admin.ts';
import type {VercelRequest,VercelResponse} from '@vercel/node';
import {getAdmin} from '../firebase-admin.ts';
import {invoiceCaseAction} from '../../server/invoice-case-service.ts';
import {configuredInvoiceReader} from '../../server/invoice-reader-connection.ts';
import {InvoiceCaseError} from '../../server/invoice-case-validation.ts';
import {waitUntil} from '@vercel/functions';
import {readInvoiceInBackground,handOverUrl,backgroundReadLimits} from '../../server/invoice-background-read.ts';

/** One durable section per authenticated request, or (9.85) a background reading started after staff submit. No automatic retry. */
async function handler(req:VercelRequest,res:VercelResponse){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'POST required.'});
 const token=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
 if(!token)return res.status(401).json({error:'Please sign in.'});
 const background=req.body?.action==='invoice-case-read-background';
 if(req.body?.action!=='invoice-case-read'&&!background)return res.status(400).json({error:'Choose an invoice reading action.'});
 if(process.env.HTOS_ENABLE_INVOICE_CASES!=='true'||process.env.HTOS_ENABLE_INVOICE_READING!=='true')return res.status(503).json({error:'Invoice reading is not enabled.'});
 try{
  const {auth,db}=getAdmin();let uid:string;
  try{uid=(await auth.verifyIdToken(token,true)).uid;}catch{return res.status(401).json({error:'Please sign in again.'});}
  const reader=configuredInvoiceReader(db,process.env,globalThis.fetch);
  if(background){
   const {caseId,documentId}=req.body,hop=Number(req.body.hop||0);
   if(typeof caseId!=='string'||!/^[\w-]{1,128}$/.test(caseId)||typeof documentId!=='string'||!/^[\w-]{1,128}$/.test(documentId)||!Number.isSafeInteger(hop)||hop<0||hop>=backgroundReadLimits.maxHops)return res.status(400).json({error:'Choose a submitted invoice document.'});
   if(!reader)return res.status(503).json({error:'Invoice reading is not enabled.'});
   // Access is checked again by the reading command itself on every section.
   const url=handOverUrl(req.headers.host);
   waitUntil(readInvoiceInBackground({db,uid,caseId,documentId,reader,hop,handOver:async next=>{
    if(!url)return false;
    const r=await globalThis.fetch(url,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({action:'invoice-case-read-background',caseId,documentId,hop:next})});
    return r.status===202;
   }}).catch(()=>'STOPPED'));
   return res.status(202).json({queued:true});
  }
  return res.status(200).json(await invoiceCaseAction(db,uid,req.body,true,reader));
 }catch(e){return res.status(e instanceof InvoiceCaseError?e.status:503).json({error:e instanceof InvoiceCaseError?e.message:'Reading stopped. Check saved progress and usage before continuing; no automatic retry was made.'});}
}
export default withServerReadLog('invoice-reading',handler,()=>readLogDb);
