import {createHash,randomUUID} from 'node:crypto';
import {preparedImageInfo} from '../shared/prepared-image.ts';
import {schemas,sectionInstruction,validate,SectionError,type Kind} from './invoice-section-provider.ts';

/**
 * 18 Dec 2026: Gemini reader for one prepared invoice section. It uses the SAME instructions, answer layout
 * and checks as the OpenAI reader (invoice-section-provider.ts), so the two can be compared fairly and either
 * can stand in for the other. No automatic retry; only short error codes are kept, never message text.
 */
export const geminiTrialModels=['gemini-3.5-flash-lite','gemini-3.8-flash'] as const;
export type GeminiModel=typeof geminiTrialModels[number];
export const geminiModelLabels:Record<GeminiModel,string>={'gemini-3.5-flash-lite':'Gemini 3.5 Flash-Lite (cheaper)','gemini-3.8-flash':'Gemini 3.8 Flash (stronger)'};

/** Google's paid-tier prices in US$ per million tokens, checked 18 Dec 2026. 3.8 Flash doubles on 1 Jan 2027. */
export function geminiRates(model:GeminiModel,now=new Date()):{input:number;output:number}{
 if(model==='gemini-3.5-flash-lite')return {input:0.30,output:2.50};
 return now>=new Date('2027-01-01T00:00:00Z')?{input:1.50,output:7.50}:{input:0.75,output:3.75};
}
export const geminiKey=(env:NodeJS.ProcessEnv=process.env)=>(env.GEMINI_API_KEY||env.GOOGLE_GENAI_API_KEY||env.API_KEY||'').trim();

export async function readSectionWithGemini(kind:Kind,bytes:Buffer,sha256:string,options:{apiKey:string;model:GeminiModel;fetch?:typeof fetch;timeoutMs?:number;now?:Date}){
 if(!options.apiKey)throw Error('Gemini key unavailable.');
 if(!geminiTrialModels.includes(options.model))throw Error('Unknown Gemini model.');
 if(bytes.length<24||bytes.length>3*1024*1024||createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('Section integrity failed.');
 const image=preparedImageInfo(bytes);if(image.width<32||image.height<16||image.width>3000||image.height>3000)throw Error('Invalid prepared dimensions.');
 const timeoutMs=options.timeoutMs??40000;if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>90000)throw Error('Invalid deadline.');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs),started=Date.now(),id=randomUUID();
 let usage:any,httpStatus:number|null=null,phase='REQUEST',errorCode:string|null=null;
 const diagnostics=()=>({clientRequestId:id,providerRequestId:null,httpStatus,phase,errorCode,elapsedMs:Date.now()-started});
 try{
  const body={
   systemInstruction:{parts:[{text:sectionInstruction(kind)}]},
   contents:[{role:'user',parts:[{text:'Read this section independently. It belongs to one invoice; other sections will be reconciled separately.'},{inlineData:{mimeType:image.mime,data:bytes.toString('base64')}}]}],
   generationConfig:{temperature:0,maxOutputTokens:kind==='rows'?8000:2400,responseMimeType:'application/json',responseJsonSchema:schemas[kind],mediaResolution:'MEDIA_RESOLUTION_HIGH',thinkingConfig:{thinkingLevel:'low'}},
  };
  const response=await(options.fetch??fetch)(`https://generativelanguage.googleapis.com/v1beta/models/${options.model}:generateContent`,{method:'POST',redirect:'error',signal:controller.signal,headers:{'x-goog-api-key':options.apiKey,'Content-Type':'application/json'},body:JSON.stringify(body)});
  httpStatus=response.status;
  if(!response.ok){
   const text=await response.text().catch(()=>'');let code:unknown=null;
   try{const e=JSON.parse(text)?.error;code=e?.status||e?.code;}catch{}
   if(typeof code==='string'&&/^[\w-]{1,60}$/.test(code))errorCode=code;
   throw Error('HTTP '+response.status);
  }
  phase='BODY';const raw=await response.text();if(raw.length>300000)throw Error('Oversized response.');
  phase='VALIDATION';const p=JSON.parse(raw),m=p.usageMetadata||{};
  const input=m.promptTokenCount,output=(m.candidatesTokenCount||0)+(m.thoughtsTokenCount||0);
  if(!Number.isSafeInteger(input)||!Number.isSafeInteger(output)||input<0||output<0){errorCode='NO_USAGE';throw Error('Usage unavailable.');}
  const rate=geminiRates(options.model,options.now);
  usage={inputTokens:input,outputTokens:output,estimatedUsd:(input*rate.input+output*rate.output)/1000000};
  const candidate=p.candidates?.[0],finish=candidate?.finishReason;
  if(finish!=='STOP'){if(typeof finish==='string'&&/^[\w-]{1,60}$/.test(finish))errorCode='finish_'+finish;else errorCode=p.promptFeedback?.blockReason?'blocked':'NO_ANSWER';throw Error('Incomplete reading.');}
  const answer=(candidate.content?.parts??[]).filter((x:any)=>!x.thought&&typeof x.text==='string').map((x:any)=>x.text).join('');
  let parsed:any;
  try{parsed=JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/g,''));}catch{errorCode='BAD_JSON';throw Error('Unreadable answer.');}
  let data:any;
  try{data=validate(kind,tidyGeminiSection(kind,parsed));}catch(e:any){errorCode=validationCode(e?.message);throw e;}
  phase='COMPLETE';return {data,usage,diagnostics:diagnostics(),model:options.model};
 }catch(error:any){
  const candidate=error?.cause?.code??error?.code;
  errorCode=errorCode??(typeof candidate==='string'&&/^[A-Z_]{3,40}$/.test(candidate)?candidate:null);
  throw new SectionError(controller.signal.aborted?'Gemini did not answer in time.':`Gemini could not read this part${httpStatus?' (HTTP '+httpStatus+')':''}.`,usage,diagnostics());
 }finally{clearTimeout(timer);}
}

/** Short code for which check the answer failed, shown in the owner's test so the cause is visible (20 Dec 2026). */
export function validationCode(message:unknown){
 const m=String(message||'');
 return /row values/i.test(m)?'BAD_ROW':/rows/i.test(m)?'BAD_ROWS':/header/i.test(m)?'BAD_HEADER':/totals/i.test(m)?'BAD_TOTALS':'BAD_SECTION';
}

const NUMBER_FIELDS={rows:['quantity','orderedQuantity','unitPrice','netAmount','weightQuantity','vatRate'],header:[],totals:['net','vat','gross','netBeforeAdjustment','adjustment']} as const;
const TEXT_FIELDS={rows:['code','unit','weightUnit','priceUnit','orderReference'],header:['supplier','customerName','branch','branchEvidence','reference','date'],totals:['currency']} as const;
/** "£12.50", "1,250.00" or "12.5" → a number; anything else unreadable → null. */
function toNumber(v:any){
 if(v===null||v===undefined||v==='')return null;
 if(typeof v==='number')return Number.isFinite(v)?v:null;
 if(typeof v!=='string')return null;
 const t=v.replace(/[£$€,\s]/g,'');
 return /^-?\d+(\.\d+)?$/.test(t)?Number(t):null;
}
const toText=(v:any)=>v===null||v===undefined?null:typeof v==='number'?String(v):typeof v==='string'?(v.trim()?v.slice(0,1000):null):null;
const toWarnings=(v:any)=>Array.isArray(v)?v.filter((s:any)=>typeof s==='string'&&s.trim()).slice(0,50).map((s:string)=>s.slice(0,1000)):[];

/**
 * 20 Dec 2026, owner's test: Gemini's answers failed the shared checks ("200 VALIDATION") although it read the
 * invoice. Gemini sometimes leaves out empty fields, writes numbers as text ("£12.50") or returns a blank
 * catalogue row with no description. This tidies those into the exact layout the OpenAI reader returns, so the
 * shared checks still decide. It never invents a figure: unreadable values become empty (null), and a row
 * with figures but no readable name is kept as "Unclear row" with a warning so a person checks it.
 */
export function tidyGeminiSection(kind:Kind,v:any){
 if(!v||typeof v!=='object'||Array.isArray(v))return v;
 const out:any={...v,warnings:toWarnings(v.warnings)};
 if(kind==='rows'){
  out.sectionSubtotal=toNumber(v.sectionSubtotal);
  out.rows=(Array.isArray(v.rows)?v.rows:[]).filter((r:any)=>r&&typeof r==='object').map((r:any)=>{
   const row:any={...r,warnings:toWarnings(r.warnings)};
   for(const k of NUMBER_FIELDS.rows)row[k]=toNumber(r[k]);
   for(const k of TEXT_FIELDS.rows)row[k]=toText(r[k]);
   // A negative amount is not a product row the shared checks accept: keep it as a warning instead of failing the part.
   for(const k of ['quantity','unitPrice','netAmount','weightQuantity'] as const)if(row[k]!=null&&row[k]<0){row.warnings.push(`Negative ${k} ${row[k]} printed: check this row.`);row[k]=null;}
   row.description=typeof r.description==='string'?r.description.trim().slice(0,1000):'';
   return row;
  }).filter((r:any)=>r.description||['quantity','unitPrice','netAmount','weightQuantity'].some(k=>r[k]!=null))
   .map((r:any)=>r.description?r:{...r,description:'Unclear row',warnings:[...r.warnings,'The item name could not be read.']}).slice(0,100);
 }else{
  for(const k of NUMBER_FIELDS[kind])out[k]=toNumber(v[k]);
  for(const k of TEXT_FIELDS[kind])out[k]=toText(v[k]);
  if(kind==='header'&&!Array.isArray(v.orderReferences))out.orderReferences=[];
  if(kind==='totals')for(const k of ['net','vat','gross'] as const)if(out[k]!=null&&out[k]<0){out.warnings.push(`Negative ${k} printed.`);out[k]=null;}
 }
 return out;
}
