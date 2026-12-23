import {createHash} from 'node:crypto';
import {checkUserActionPermission} from './order-authorization.ts';
import {canReviewInvoices} from '../shared/invoice-case.ts';
import {preparedImageInfo} from '../shared/prepared-image.ts';
import {readSection,tidySectionAnswer} from './invoice-section-provider.ts';
import {externalServiceEnabled} from './htos-runtime.ts';
import {InvoiceCaseError} from './invoice-case-validation.ts';

/**
 * Snap first, HTOS finds the order (owner, 22 Dec 2026, Dext-style option 3).
 * Staff take the invoice photo before choosing an order. The AI reads only the top of the page (supplier,
 * delivery address, invoice number, date, order numbers) and the app suggests the matching open order;
 * staff confirm it with one tap. Nothing is saved here except a daily count; the photo is not stored.
 * The reader is injected, so the live AI (OpenAI today, maybe Gemini later) can be swapped in one place.
 */
export interface InvoiceIdentity {supplier:string|null;customerName:string|null;branch:string|null;reference:string|null;date:string|null;orderReferences:string[];documentType:string}
export type IdentifyReader=(jpeg:Buffer,sha256:string)=>Promise<any>;

export const DAILY_IDENTIFY_READS=300;
const MAX_BASE64=Math.ceil(600*1024/3)*4+4;
const text=(v:unknown,max=160)=>typeof v==='string'&&v.trim()?v.replace(/[\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max):null;

/** Keeps only short text fields; anything odd becomes null. */
export function cleanIdentity(v:any):InvoiceIdentity{
 return {supplier:text(v?.supplier),customerName:text(v?.customerName),branch:text(v?.branch),reference:text(v?.reference,60),date:text(v?.date,30),
  orderReferences:(Array.isArray(v?.orderReferences)?v.orderReferences:[]).map((r:unknown)=>text(r,60)).filter(Boolean).slice(0,10) as string[],
  documentType:['INVOICE','DELIVERY_NOTE','CREDIT_NOTE'].includes(v?.documentType)?v.documentType:'UNKNOWN'};
}

/** The live reader: the same "top of the invoice" reading the full invoice reader uses, with a short time limit. */
export function configuredIdentifyReader(env:NodeJS.ProcessEnv,transport:typeof fetch):IdentifyReader|undefined{
 if(env.HTOS_ENABLE_INVOICE_CASES!=='true'||env.HTOS_ENABLE_INVOICE_READING!=='true'||!externalServiceEnabled('OCR',env))return undefined;
 const apiKey=env.HTOS_INVOICE_OPENAI_API_KEY;if(!apiKey?.startsWith('sk-'))return undefined;
 return async(jpeg,sha256)=>(await readSection('header',jpeg,sha256,{apiKey,fetch:transport,timeoutMs:40000,tidy:tidySectionAnswer})).data;
}

export async function identifyInvoicePhoto(db:any,uid:string,body:any,reader:IdentifyReader|undefined,now=()=>new Date().toISOString()):Promise<{identity:InvoiceIdentity}>{
 const base64=typeof body?.base64==='string'?body.base64:'';
 if(!base64||base64.length>MAX_BASE64||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw new InvoiceCaseError('Send one JPG photo up to 600 KB.');
 const bytes=Buffer.from(base64,'base64');
 let size:{width:number;height:number};
 try{size=preparedImageInfo(bytes);}catch{throw new InvoiceCaseError('Send one JPG photo up to 600 KB.');}
 if(size.width<32||size.height<32||size.width>3000||size.height>3000)throw new InvoiceCaseError('The photo size is not supported.');
 const day=now().slice(0,10),usage=db.collection('_invoice_identify_usage').doc(day);
 await db.runTransaction(async(tx:any)=>{
  const [profile,roles,used]=await Promise.all([tx.get(db.collection('users').doc(uid)),tx.get(db.collection('settings').doc('role_permissions')),tx.get(usage)]);
  const user={...profile.data(),id:uid},map=roles.data()?.map||{};
  if(user.active!==true||!(checkUserActionPermission(user as any,'scan_invoices',map)||canReviewInvoices(user as any,map)))throw new InvoiceCaseError('Your account does not upload invoices.',403);
  const count=used.data()?.count||0;
  if(count>=DAILY_IDENTIFY_READS)throw new InvoiceCaseError("Finding the order from the photo has reached today's limit. Choose the order from the list.",429);
  tx.set(usage,{count:count+1,updatedAt:now()});
 });
 if(!reader)throw new InvoiceCaseError('Finding the order from the photo is not switched on. Choose the order from the list.',503);
 try{return {identity:cleanIdentity(await reader(bytes,createHash('sha256').update(bytes).digest('hex')))};}
 catch{throw new InvoiceCaseError('The photo could not be read just now. Choose the order from the list.',503);}
}
