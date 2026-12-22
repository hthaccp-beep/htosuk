import {invoiceFromSections} from '../shared/invoice-section-extraction.ts';
import {scoreReading,figuresFromReading,type CheckedFigures,type TrialScore} from '../shared/ai-trial-score.ts';
import type {InvoiceCase} from '../shared/invoice-case.ts';
import type {ExtractedInvoice} from '../shared/invoice-extraction.ts';
import {InvoiceCaseError} from './invoice-case-validation.ts';
import {invoiceReadJobId} from './invoice-case-reader.ts';
import {loadStoredInvoicePreparation} from './invoice-preparation-storage.ts';
import {geminiKey,geminiModelLabels,geminiTrialModels,readSectionWithGemini,tidyGeminiSection,type GeminiModel} from './gemini-section-provider.ts';
import {readSection as readSectionWithOpenAI} from './invoice-section-provider.ts';
import {aiFailureText} from '../shared/invoice-ai-failure.ts';

/**
 * 22 Dec 2026 (owner "ok"): GPT-6 Luna joins the test next to Gemini, as the cheapest option. It reads with the
 * same OpenAI reader and instructions as the live reader; only the model and price differ. Test only: live
 * invoices still use the live reader. Prices from OpenAI's model page, checked 22 Dec 2026 (US$ per 1M tokens).
 */
export const trialModels=[...geminiTrialModels,'gpt-6-luna'] as const;
export type TrialModel=typeof trialModels[number];
const openaiTrialRates:Record<string,{input:number;output:number}>={'gpt-6-luna':{input:0.10,output:0.50}};
export const trialModelLabels:Record<TrialModel,string>={...geminiModelLabels,'gpt-6-luna':'OpenAI GPT-6 Luna (cheapest)'};
const isOpenAIModel=(m:string)=>m in openaiTrialRates;
const openaiTrialKey=(env:NodeJS.ProcessEnv)=>{const k=(env.HTOS_INVOICE_OPENAI_API_KEY||'').trim();return k.startsWith('sk-')?k:'';};
const trialKey=(m:TrialModel,env:NodeJS.ProcessEnv)=>isOpenAIModel(m)?openaiTrialKey(env):geminiKey(env);

/**
 * 18 Dec 2026 (owner: "use all Google, OpenAI as backup", test first). Owner-only AI reading test: Gemini
 * re-reads the SAME cleaned invoice sections that OpenAI already read, and both are scored against the
 * figures Accounts checked. Nothing on the invoice record changes. Its own small spending cap.
 */
export const TRIAL_CAP_PENCE=500;
const RESERVE_PENCE=15;
const trials=(db:any)=>db.collection('_invoice_ai_trials');
const ownerOnly=async(db:any,uid:string)=>{const u=(await db.collection('users').doc(uid).get()).data();if(u?.role!=='CREATOR')throw new InvoiceCaseError('Only the owner can run the AI reading test.',403);};
const pick=(record:InvoiceCase)=>record.documents.find(d=>d.id===record.invoiceDocumentId&&['INVOICE','DELIVERY'].includes(d.kind))||record.documents.find(d=>d.kind==='INVOICE');
export function checkedFigures(record:InvoiceCase):CheckedFigures|null{
 if(record.status!=='APPROVED'||!record.totalsVerified)return null;
 return {reference:record.invoiceReference||'',date:record.invoiceDate||'',netPence:record.invoiceNetPence,vatPence:record.invoiceVatPence,grossPence:record.invoiceGrossPence,
  lines:record.lines.filter(l=>l.invoicePrice!=null&&l.invoiceQuantity!==0).map(l=>({name:l.name,quantity:l.invoiceQuantity,price:l.invoicePrice}))};
}
/**
 * The OpenAI reading saved on the invoice. 20 Dec 2026 fix: the case stores the matched draft
 * ({extracted, rows:[{source…}]}), and the printed figures are inside .extracted. Reading the outer object
 * gave "0/0" (no invoice number, totals or prices found) for every invoice compared with OpenAI.
 */
export function openaiReading(v:any):ExtractedInvoice|null{
 if(v?.extracted&&Array.isArray(v.extracted.rows))return v.extracted as ExtractedInvoice;
 return v&&Array.isArray(v.rows)&&!v.rows.some((r:any)=>r&&typeof r==='object'&&'source' in r)?v as ExtractedInvoice:null;
}
const isDraft=(v:any)=>!!openaiReading(v);

async function spent(db:any){return Number((await trials(db).doc('_budget').get()).data()?.spentPence)||0;}
function summarise(results:any[]){
 const by:Record<string,any>={};
 for(const r of results){
  const s=by[r.model]??={model:r.model,label:trialModelLabels[r.model as TrialModel]||r.model,tested:0,failed:0,againstChecked:0,geminiCorrect:0,openaiCorrect:0,checks:0,costPence:0,seconds:0};
  s.tested++;s.costPence+=r.costPence||0;s.seconds+=r.seconds||0;
  if(r.failed){s.failed++;continue;}
  if(r.truth==='CHECKED'){s.againstChecked++;s.checks+=r.gemini.checked;s.geminiCorrect+=r.gemini.correct;s.openaiCorrect+=r.openai?.correct||0;}
  // Not checked by Accounts yet: how often Gemini read the same figures as OpenAI (a hint, not a mark).
  else if(r.truth==='OPENAI'&&r.gemini?.checked){s.agreeChecks=(s.agreeChecks||0)+r.gemini.checked;s.agreeSame=(s.agreeSame||0)+r.gemini.correct;}
 }
 return Object.values(by).map((s:any)=>({...s,agreePercent:s.agreeChecks?Math.round(s.agreeSame*100/s.agreeChecks):null,geminiPercent:s.checks?Math.round(s.geminiCorrect*100/s.checks):null,openaiPercent:s.checks?Math.round(s.openaiCorrect*100/s.checks):null,avgCostPence:s.tested?Math.round(s.costPence/s.tested*10)/10:0,avgSeconds:s.tested?Math.round(s.seconds/s.tested):0}));
}

/** Latest invoices that have a cleaned scan saved (uploaded since 9.85), checked ones first. */
export async function listTrialInvoices(db:any,uid:string){
 await ownerOnly(db,uid);
 const snap=await db.collection('_invoice_cases').orderBy('updatedAt','desc').limit(60).get();
 const cases:InvoiceCase[]=snap.docs.map((d:any)=>d.data() as InvoiceCase).filter((r:InvoiceCase)=>!!pick(r));
 const sources:any[]=cases.length?await db.getAll(...cases.map((r:InvoiceCase)=>db.collection('_invoice_case_documents').doc(pick(r)!.id))):[];
 const invoices=cases.map((r,i)=>({r,prepared:!!sources[i]?.data()?.preparedId})).filter(x=>x.prepared).slice(0,40).map(({r})=>({
  caseId:r.id,supplier:r.supplierName,branch:r.branchName,date:r.invoiceDate||r.createdAt.slice(0,10),reference:r.invoiceReference||'',checked:!!checkedFigures(r),openaiRead:isDraft(r.extraction?.draft)}));
 const results=(await trials(db).orderBy('at','desc').limit(200).get()).docs.map((d:any)=>d.data()).filter((r:any)=>r.caseId);
 return {invoices:invoices.sort((a:any,b:any)=>Number(b.checked)-Number(a.checked)),results,summary:summarise(results),models:trialModels.map(m=>({id:m,label:trialModelLabels[m],ready:!!trialKey(m,process.env)})),spentPence:await spent(db),capPence:TRIAL_CAP_PENCE,keyReady:trialModels.some(m=>!!trialKey(m,process.env))};
}

/** Reads one invoice with one test model (Gemini or GPT-6 Luna) and saves the comparison. */
export async function runTrialInvoice(db:any,uid:string,body:any,options:{fetch?:typeof fetch;env?:NodeJS.ProcessEnv;now?:()=>Date;loadPlan?:typeof loadStoredInvoicePreparation}={}){
 await ownerOnly(db,uid);
 const model=body?.model as TrialModel;
 if(!trialModels.includes(model))throw new InvoiceCaseError('Choose an AI model to test.');
 if(typeof body?.caseId!=='string'||!/^[\w-]{1,128}$/.test(body.caseId))throw new InvoiceCaseError('Choose an invoice to test.');
 const openaiModel=isOpenAIModel(model),apiKey=trialKey(model,options.env??process.env);
 if(!apiKey)throw new InvoiceCaseError(openaiModel?'The OpenAI key is not set on the server (HTOS_INVOICE_OPENAI_API_KEY in Vercel, starting with sk-).':'The Gemini key is not set on the server (GEMINI_API_KEY in Vercel).',503);
 const record=(await db.collection('_invoice_cases').doc(body.caseId).get()).data() as InvoiceCase|undefined;
 const document=record&&pick(record);
 if(!record||!document)throw new InvoiceCaseError('Invoice not found.',404);
 const plan=await (options.loadPlan??loadStoredInvoicePreparation)(db,document.id,document.sha256,invoiceReadJobId(record.id,document.sha256));
 const used=await spent(db);
 if(used+plan.sections.length*RESERVE_PENCE>TRIAL_CAP_PENCE)throw new InvoiceCaseError(`The AI test has used £${(used/100).toFixed(2)} of its £${(TRIAL_CAP_PENCE/100).toFixed(2)} limit, so it stopped here.`);
 const now=options.now??(()=>new Date()),started=Date.now();
 // All parts at once, so one invoice fits inside the server's 60 second limit.
 const settled=await Promise.allSettled(plan.sections.map(s=>openaiModel?readSectionWithOpenAI(s.kind,Buffer.from(s.base64,'base64'),s.sha256,{apiKey,model,rates:openaiTrialRates[model],tidy:tidyGeminiSection,fetch:options.fetch,timeoutMs:40000}):readSectionWithGemini(s.kind,Buffer.from(s.base64,'base64'),s.sha256,{apiKey,model:model as GeminiModel,fetch:options.fetch,timeoutMs:40000,now:now()})));
 const usd=settled.reduce((n,r:any)=>n+(r.status==='fulfilled'?r.value.usage.estimatedUsd:r.reason?.usage?.estimatedUsd||0),0);
 const costPence=Math.round(usd*80*10)/10; // US$ to pence at about 80p per dollar, for the owner's comparison only.
 await trials(db).doc('_budget').set({spentPence:used+Math.ceil(costPence)},{merge:true});
 const seconds=Math.round((Date.now()-started)/1000);
 const truthFromPeople=checkedFigures(record),openai=openaiReading(record.extraction?.draft);
 const base={caseId:record.id,model,supplier:record.supplierName,branch:record.branchName,reference:record.invoiceReference||'',at:now().toISOString(),costPence,seconds,sections:plan.sections.length};
 let result:any,hint:string|null=null;
 const failed=settled.find((r):r is PromiseRejectedResult=>r.status==='rejected');
 if(failed){
  const d=failed.reason?.diagnostics||{};
  // Which parts failed and why, e.g. "rows BAD_ROW ×3", so a failure says what to fix (20 Dec 2026).
  const why=new Map<string,number>();
  settled.forEach((r,i)=>{if(r.status==='rejected'){const k=`${plan.sections[i].kind} ${r.reason?.diagnostics?.errorCode||r.reason?.diagnostics?.phase||'ERROR'}`;why.set(k,(why.get(k)||0)+1);}});
  result={...base,failed:true,reason:`${settled.filter(r=>r.status==='rejected').length} of ${settled.length} parts failed: ${[...why].map(([k,n])=>n>1?`${k} ×${n}`:k).join(', ')}`,code:[d.httpStatus,d.errorCode,d.phase].filter(Boolean).join(' ')};
  hint=openaiModel&&!/^BAD_/.test(d.errorCode||'')?aiFailureText({httpStatus:d.httpStatus??undefined,errorCode:d.errorCode??undefined,phase:d.phase,elapsedMs:d.elapsedMs})?.text??null:geminiFailureText(result.code);
 }else{
  const gemini=invoiceFromSections({schemaVersion:1,documentHash:plan.documentHash,plan:plan.sections.map(({id,kind,page})=>({id,kind,page})),results:plan.sections.map((s,i)=>({id:s.id,data:(settled[i] as PromiseFulfilledResult<any>).value.data}))},plan.documentHash);
  const truth=truthFromPeople??(openai?figuresFromReading(openai):null);
  const trim=(s:TrialScore)=>({checked:s.checked,correct:s.correct,percent:s.percent,checks:s.checks.slice(0,80)});
  result={...base,failed:false,truth:truthFromPeople?'CHECKED':openai?'OPENAI':'NONE',
   gemini:truth?trim(scoreReading(gemini,truth)):{checked:0,correct:0,percent:null,checks:[]},
   openai:truthFromPeople&&openai?trim(scoreReading(openai,truthFromPeople)):null,
   geminiRows:gemini.rows.length,openaiRows:openai?.rows.length??null};
 }
 await trials(db).doc(`${record.id}--${model}`).set(JSON.parse(JSON.stringify(result)));
 return {result,spentPence:used+Math.ceil(costPence),capPence:TRIAL_CAP_PENCE,hint};
}

/** Plain words for what Google answered, and what fixes it. */
export function geminiFailureText(code:string=''){
 const [status,error='']=code.split(' ');const s=Number(status)||0;
 if(error==='FAILED_PRECONDITION'||/location/i.test(error))return 'Google refused because the Gemini key is on the free plan, which is not allowed in the UK. Switch on billing for the key\'s Google project, then test again.';
 if(s===429||error==='RESOURCE_EXHAUSTED')return 'Google said the Gemini limit or credit was reached. Check billing on the key\'s Google project, wait a minute and test again.';
 if(s===401||s===403||error==='PERMISSION_DENIED'||error==='UNAUTHENTICATED')return 'Google did not accept the Gemini key saved in Vercel (GEMINI_API_KEY).';
 if(s===404||error==='NOT_FOUND')return 'This Gemini model is not available on the key\'s Google project. Try the other model.';
 if(s===400)return 'Google did not accept the app\'s request. This needs a fix in the app.';
 if(s>=500)return 'Google had a fault on its side. Test again in a few minutes.';
 if(error.startsWith('finish_'))return 'Gemini stopped its answer early on part of this invoice.';
 if(error==='BAD_JSON'||error==='NO_ANSWER')return 'The AI answered, but not in the layout the app asked for on part of this invoice.';
 if(/^BAD_/.test(error))return 'The AI answered, but part of its reading did not pass the app\'s checks (for example a figure that is not a number). The app keeps that part out rather than guess.';
 if(error==='ABORT_ERR'||!s)return 'Gemini did not answer in time, or could not be reached. Test again.';
 return null;
}

export async function invoiceAiTrialAction(db:any,uid:string,body:any){
 if(body?.action==='invoice-case-ai-trial-list')return listTrialInvoices(db,uid);
 if(body?.action==='invoice-case-ai-trial-run')return runTrialInvoice(db,uid,body);
 throw new InvoiceCaseError('Unknown AI test action.',400);
}
