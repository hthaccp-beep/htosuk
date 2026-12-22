import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {scoreReading,figuresFromReading} from '../shared/ai-trial-score.ts';
import {readSectionWithGemini,geminiRates} from '../server/gemini-section-provider.ts';
import {runTrialInvoice,geminiFailureText,checkedFigures,TRIAL_CAP_PENCE} from '../server/invoice-ai-trial.ts';
import {schemas} from '../server/invoice-section-provider.ts';

// A tiny valid PNG header (prepared sections are PNG or JPEG).
const png=(()=>{const b=Buffer.alloc(40);Buffer.from([137,80,78,71,13,10,26,10]).copy(b,0);b.writeUInt32BE(13,8);b.write('IHDR',12,'latin1');b.writeUInt32BE(200,16);b.writeUInt32BE(100,20);return b;})();
const sha=createHash('sha256').update(png).digest('hex');
const draft=(o:any={})=>({documentType:'INVOICE',reference:'INV-0042',date:'2026-12-10',supplier:'Tazaki',branch:null,orderReferences:[],currency:'GBP',priceBasis:'NET',net:100,vat:20,gross:120,adjustment:null,warnings:[],
 rows:[{page:1,row:1,code:null,description:'Salmon',unit:null,quantity:2,unitPrice:30,netAmount:60,vatRate:null,orderReference:null,uncertain:[]},{page:1,row:2,code:null,description:'Rice',unit:null,quantity:1,unitPrice:40,netAmount:40,vatRate:null,orderReference:null,uncertain:[]}],...o});
const truth={reference:'inv-0042',date:'2026-12-10',netPence:10000,vatPence:2000,grossPence:12000,lines:[{name:'Salmon fillet',quantity:2,price:30},{name:'Sushi rice',quantity:1,price:40}]};
const reply=(data:any,finish='STOP',usage={promptTokenCount:2000,candidatesTokenCount:300,thoughtsTokenCount:100})=>new Response(JSON.stringify({candidates:[{finishReason:finish,content:{parts:[{text:'thinking',thought:true},{text:JSON.stringify(data)}]}}],usageMetadata:usage}),{status:200});

test('a reading is marked against the figures Accounts checked, matching items by price and quantity', () => {
  const good=scoreReading(draft() as any,truth);
  assert.equal(good.checked,7);assert.equal(good.correct,7);assert.equal(good.percent,100);
  const bad=scoreReading(draft({gross:121,rows:[draft().rows[0]]}) as any,truth);
  assert.equal(bad.correct,5);
  assert.deepEqual(bad.checks.filter(c=>!c.ok).map(c=>c.label),['Invoice total','Sushi rice']);
  assert.equal(scoreReading(null,truth).correct,0);
  // One AI row cannot be counted for two checked items.
  assert.equal(scoreReading(draft({rows:[draft().rows[0]]}) as any,{...truth,lines:[truth.lines[0],truth.lines[0]]}).checks.filter(c=>c.ok&&c.label==='Salmon fillet').length,1);
  assert.equal(figuresFromReading(draft() as any).lines.length,2);
});

test('only invoices approved with checked totals count as checked by Accounts', () => {
  const record:any={status:'APPROVED',totalsVerified:true,invoiceReference:'A1',invoiceDate:'2026-12-01',invoiceNetPence:100,invoiceVatPence:20,invoiceGrossPence:120,lines:[{name:'x',invoiceQuantity:1,invoicePrice:1},{name:'y',invoiceQuantity:0,invoicePrice:2},{name:'z'}]};
  assert.equal(checkedFigures(record)!.lines.length,1);
  assert.equal(checkedFigures({...record,status:'REVIEW'}),null);
  assert.equal(checkedFigures({...record,totalsVerified:false}),null);
});

test('Gemini reads a section with the same instructions and answer layout as OpenAI', async () => {
  let call:any;
  const fetch=async(url:any,init:any)=>{call={url,init,body:JSON.parse(init.body)};return reply({net:100,vat:20,gross:120,currency:'GBP',netBeforeAdjustment:null,adjustment:null,warnings:[]});};
  const r=await readSectionWithGemini('totals',png,sha,{apiKey:'k',model:'gemini-3.5-flash-lite',fetch:fetch as any,now:new Date('2026-12-18')});
  assert.match(call.url,/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(call.init.headers['x-goog-api-key'],'k');
  assert.deepEqual(call.body.generationConfig.responseJsonSchema,schemas.totals);
  assert.match(call.body.systemInstruction.parts[0].text,/untrusted document evidence/);
  assert.equal(call.body.contents[0].parts[1].inlineData.mimeType,'image/png');
  assert.equal((r.data as any).gross,120);
  // Thinking tokens are billed as output.
  assert.equal(r.usage.outputTokens,400);
  assert.ok(Math.abs(r.usage.estimatedUsd-(2000*0.30+400*2.50)/1e6)<1e-12);
});

test('Gemini failures keep only short codes and never retry', async () => {
  let calls=0;
  const quota=async()=>{calls++;return new Response(JSON.stringify({error:{code:429,status:'RESOURCE_EXHAUSTED',message:'secret detail'}}),{status:429});};
  await assert.rejects(readSectionWithGemini('totals',png,sha,{apiKey:'k',model:'gemini-3.8-flash',fetch:quota as any}),(e:any)=>e.diagnostics.httpStatus===429&&e.diagnostics.errorCode==='RESOURCE_EXHAUSTED'&&!e.message.includes('secret'));
  assert.equal(calls,1);
  await assert.rejects(readSectionWithGemini('totals',png,sha,{apiKey:'k',model:'gemini-3.8-flash',fetch:(async()=>reply({},'MAX_TOKENS')) as any}),(e:any)=>e.diagnostics.errorCode==='finish_MAX_TOKENS');
  await assert.rejects(readSectionWithGemini('totals',png,'0'.repeat(64),{apiKey:'k',model:'gemini-3.8-flash',fetch:quota as any}),/integrity/);
  assert.equal(calls,1);
  assert.match(geminiFailureText('400 FAILED_PRECONDITION')!,/billing/);
  assert.match(geminiFailureText('429 RESOURCE_EXHAUSTED')!,/limit or credit/);
});

test('3.8 Flash price doubles on 1 January 2027', () => {
  assert.equal(geminiRates('gemini-3.8-flash',new Date('2026-12-31T23:00:00Z')).input,0.75);
  assert.equal(geminiRates('gemini-3.8-flash',new Date('2027-01-01T00:00:00Z')).input,1.50);
});

function fakeDb(role='CREATOR',spent=0){
  const docs=new Map<string,any>([['users/owner',{role}],['_invoice_ai_trials/_budget',{spentPence:spent}],['_invoice_cases/c1',{id:'c1',supplierName:'Tazaki',branchName:'HT4',status:'APPROVED',totalsVerified:true,invoiceReference:'INV-0042',invoiceDate:'2026-12-10',invoiceNetPence:10000,invoiceVatPence:2000,invoiceGrossPence:12000,invoiceDocumentId:'d1',documents:[{id:'d1',kind:'INVOICE',sha256:'b'.repeat(64)}],lines:[{name:'Salmon',invoiceQuantity:2,invoicePrice:30},{name:'Rice',invoiceQuantity:1,invoicePrice:40}],extraction:{state:'READY',warnings:[],draft:{schemaVersion:1,documentId:'d1',documentHash:'b'.repeat(64),extracted:draft({gross:999}),rows:[{source:{description:'Salmon'},lineId:null}],warnings:[],unmatchedOrderLineIds:[]}}}]]);
  const writes:string[]=[];
  return {docs,writes,collection:(c:string)=>({doc:(id:string)=>({get:async()=>({exists:docs.has(c+'/'+id),data:()=>docs.get(c+'/'+id)}),set:async(v:any,o?:any)=>{writes.push(c+'/'+id);docs.set(c+'/'+id,o?.merge?{...docs.get(c+'/'+id),...v}:v);}})})};
}
const plan={documentHash:'b'.repeat(64),revision:'r',confirmed:true,sections:[{id:'h',kind:'header',page:1},{id:'r1',kind:'rows',page:1},{id:'t',kind:'totals',page:1}].map(s=>({...s,sha256:sha,base64:png.toString('base64'),width:200,height:100,reservePence:15}))};
const answers:any={header:{supplier:'Tazaki',customerName:null,branch:null,branchEvidence:null,reference:'INV-0042',date:'2026-12-10',documentType:'INVOICE',priceBasis:'NET',layout:'TABLE',orderReferences:[],warnings:[]},
 rows:{rows:[{description:'Salmon',code:null,unit:null,quantity:2,orderedQuantity:null,unitPrice:30,netAmount:60,weightQuantity:null,weightUnit:null,priceUnit:null,orderReference:null,vatRate:null,warnings:[]},{description:'Rice',code:null,unit:null,quantity:1,orderedQuantity:null,unitPrice:40,netAmount:40,weightQuantity:null,weightUnit:null,priceUnit:null,orderReference:null,vatRate:null,warnings:[]}],sectionSubtotal:null,warnings:[]},
 totals:{net:100,vat:20,gross:120,currency:'GBP',netBeforeAdjustment:null,adjustment:null,warnings:[]}};
const geminiFetch=(async(_u:any,init:any)=>{const text=JSON.parse(init.body).systemInstruction.parts[0].text;const kind=/Transcribe EVERY/.test(text)?'rows':/issuer and recipient/.test(text)?'header':'totals';return reply(answers[kind]);}) as any;

test('the owner test reads an invoice with Gemini and marks both AIs, without changing the invoice', async () => {
  const db=fakeDb();const before=JSON.stringify(db.docs.get('_invoice_cases/c1'));
  const out=await runTrialInvoice(db,'owner',{caseId:'c1',model:'gemini-3.5-flash-lite'},{fetch:geminiFetch,env:{GEMINI_API_KEY:'k'} as any,loadPlan:async()=>plan as any});
  assert.equal(out.result.failed,false);assert.equal(out.result.truth,'CHECKED');
  assert.equal(out.result.gemini.correct,out.result.gemini.checked);
  assert.equal(out.result.openai.correct,out.result.openai.checked-1); // OpenAI misread the total in this example
  assert.equal(JSON.stringify(db.docs.get('_invoice_cases/c1')),before);
  assert.deepEqual(db.writes.sort(),['_invoice_ai_trials/_budget','_invoice_ai_trials/c1--gemini-3.5-flash-lite']);
  assert.ok(out.spentPence>=1);
});

test('only the owner can run the test, it needs the Gemini key, and it stops at its spending limit', async () => {
  await assert.rejects(runTrialInvoice(fakeDb('ACCOUNTS'),'owner',{caseId:'c1',model:'gemini-3.5-flash-lite'},{fetch:geminiFetch,env:{GEMINI_API_KEY:'k'} as any,loadPlan:async()=>plan as any}),/Only the owner/);
  await assert.rejects(runTrialInvoice(fakeDb(),'owner',{caseId:'c1',model:'gemini-3.5-flash-lite'},{fetch:geminiFetch,env:{} as any,loadPlan:async()=>plan as any}),/GEMINI_API_KEY/);
  await assert.rejects(runTrialInvoice(fakeDb(),'owner',{caseId:'c1',model:'gpt-5'},{fetch:geminiFetch,env:{GEMINI_API_KEY:'k'} as any,loadPlan:async()=>plan as any}),/Choose an AI model/);
  let calls=0;
  await assert.rejects(runTrialInvoice(fakeDb('CREATOR',TRIAL_CAP_PENCE-10),'owner',{caseId:'c1',model:'gemini-3.5-flash-lite'},{fetch:(async()=>{calls++;}) as any,env:{GEMINI_API_KEY:'k'} as any,loadPlan:async()=>plan as any}),/test has used/);
  assert.equal(calls,0);
});

test('a failed Gemini part is saved as a failed test with a plain reason', async () => {
  const db=fakeDb();
  const out=await runTrialInvoice(db,'owner',{caseId:'c1',model:'gemini-3.8-flash'},{fetch:(async()=>new Response(JSON.stringify({error:{status:'FAILED_PRECONDITION'}}),{status:400})) as any,env:{GEMINI_API_KEY:'k'} as any,loadPlan:async()=>plan as any});
  assert.equal(out.result.failed,true);assert.match(out.result.code,/400 FAILED_PRECONDITION/);
  assert.match(out.hint!,/free plan/);
});

test('20 Dec 2026: Gemini answers with missing fields, numbers as text or blank rows are tidied, never guessed', async () => {
  const {tidyGeminiSection,validationCode}=await import('../server/gemini-section-provider.ts');
  const {validate}=await import('../server/invoice-section-provider.ts');
  const rows=tidyGeminiSection('rows',{rows:[
   {description:'F/BEANS',quantity:'1',unitPrice:'£10.00',netAmount:'10.00'},
   {description:'',quantity:null,unitPrice:null,netAmount:null},
   {description:' ',quantity:2,unitPrice:4,netAmount:8},
   {description:'Deposit returned',quantity:1,unitPrice:-5,netAmount:-5,warnings:[]},
  ]});
  validate('rows',rows);
  assert.equal(rows.rows.length,3);
  assert.deepEqual([rows.rows[0].quantity,rows.rows[0].unitPrice,rows.rows[0].netAmount,rows.rows[0].weightQuantity,rows.rows[0].code],[1,10,10,null,null]);
  assert.equal(rows.rows[1].description,'Unclear row');assert.match(rows.rows[1].warnings.join(' '),/could not be read/);
  assert.equal(rows.rows[2].unitPrice,null);assert.match(rows.rows[2].warnings.join(' '),/Negative/);
  assert.equal(rows.sectionSubtotal,null);
  const header=tidyGeminiSection('header',{supplier:'Four Seasons',documentType:'INVOICE',priceBasis:'NET',layout:'TABLE'});
  validate('header',header);assert.deepEqual(header.orderReferences,[]);assert.equal(header.branch,null);
  const totals=tidyGeminiSection('totals',{net:'395.75',vat:0,gross:'£395.75'});
  validate('totals',totals);assert.deepEqual([totals.net,totals.gross,totals.currency],[395.75,395.75,null]);
  assert.equal(tidyGeminiSection('totals',{net:'about 400'}).net,null);
  assert.equal(validationCode('Invalid row values.'),'BAD_ROW');
});

test('20 Dec 2026: the OpenAI reading is taken from the saved draft, so "compared with OpenAI" is not 0/0', async () => {
  const {openaiReading}=await import('../server/invoice-ai-trial.ts');
  const extracted=draft();
  assert.equal(openaiReading({schemaVersion:1,extracted,rows:[{source:{}}]}),extracted);
  assert.equal(openaiReading({rows:[{source:{}}]}),null);
  assert.equal(openaiReading(null),null);
  const truth=figuresFromReading(openaiReading({schemaVersion:1,extracted,rows:[]})!);
  assert.ok(scoreReading(extracted as any,truth).checked>=5);
});

// 22 Dec 2026: GPT-6 Luna joins the test, read by the same OpenAI reader with only the model and price changed.
const openaiReply=(data:any,usage={input_tokens:3000,output_tokens:500})=>new Response(JSON.stringify({id:'resp_1',status:'completed',usage,output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(data)}]}]}),{status:200});
test('GPT-6 Luna is tested with the OpenAI key, the same instructions and its own price, and the live reader is unchanged', async () => {
  const bodies:any[]=[];
  const fetch=(async(url:any,init:any)=>{assert.equal(url,'https://api.openai.com/v1/responses');const b=JSON.parse(init.body);bodies.push(b);const kind=/Transcribe EVERY/.test(b.instructions)?'rows':/issuer and recipient/.test(b.instructions)?'header':'totals';return openaiReply(answers[kind]);}) as any;
  const db=fakeDb();
  const out=await runTrialInvoice(db,'owner',{caseId:'c1',model:'gpt-6-luna'},{fetch,env:{HTOS_INVOICE_OPENAI_API_KEY:' sk-test '} as any,loadPlan:async()=>plan as any});
  assert.equal(out.result.failed,false);assert.equal(out.result.model,'gpt-6-luna');
  assert.equal(out.result.gemini.correct,out.result.gemini.checked);
  assert.ok(bodies.length===3&&bodies.every(b=>b.model==='gpt-6-luna'&&b.text.format.strict===true));
  // 3 parts × (3000 in × $0.10 + 500 out × $0.50) per million, at 80p per dollar.
  assert.equal(out.result.costPence,Math.round(3*(3000*0.10+500*0.50)/1e6*80*10)/10);
  assert.ok(db.writes.includes('_invoice_ai_trials/c1--gpt-6-luna'));
  // Without an OpenAI key Luna can't run, even when the Gemini key is set.
  await assert.rejects(runTrialInvoice(fakeDb(),'owner',{caseId:'c1',model:'gpt-6-luna'},{fetch,env:{GEMINI_API_KEY:'k'} as any,loadPlan:async()=>plan as any}),/HTOS_INVOICE_OPENAI_API_KEY/);
  // A refused OpenAI key is explained in plain words.
  const refused=await runTrialInvoice(fakeDb(),'owner',{caseId:'c1',model:'gpt-6-luna'},{fetch:(async()=>new Response(JSON.stringify({error:{code:'insufficient_quota'}}),{status:429})) as any,env:{HTOS_INVOICE_OPENAI_API_KEY:'sk-x'} as any,loadPlan:async()=>plan as any});
  assert.equal(refused.result.failed,true);assert.match(refused.hint!,/no credit left/);
});

test('GPT-6 Luna answers get the same tidy-up as Gemini, so a blank or negative row no longer fails the whole part (22 Dec 2026)', async () => {
  const messy={...answers.rows,rows:[...answers.rows.rows,{...answers.rows.rows[0],description:'',quantity:null,unitPrice:null,netAmount:null},{...answers.rows.rows[0],description:'Discount',quantity:1,unitPrice:-2,netAmount:-2}]};
  const fetch=(async(_u:any,init:any)=>{const b=JSON.parse(init.body);const kind=/Transcribe EVERY/.test(b.instructions)?'rows':/issuer and recipient/.test(b.instructions)?'header':'totals';return openaiReply(kind==='rows'?messy:answers[kind]);}) as any;
  const out=await runTrialInvoice(fakeDb(),'owner',{caseId:'c1',model:'gpt-6-luna'},{fetch,env:{HTOS_INVOICE_OPENAI_API_KEY:'sk-x'} as any,loadPlan:async()=>plan as any});
  assert.equal(out.result.failed,false);
  assert.equal(out.result.gemini.correct,out.result.gemini.checked);
  // A part that still fails the checks names the check instead of a bare "VALIDATION".
  const bad=(async(_u:any,init:any)=>{const b=JSON.parse(init.body);return openaiReply(/Transcribe EVERY/.test(b.instructions)?null:/issuer and recipient/.test(b.instructions)?answers.header:answers.totals);}) as any;
  const failed=await runTrialInvoice(fakeDb(),'owner',{caseId:'c1',model:'gpt-6-luna'},{fetch:bad,env:{HTOS_INVOICE_OPENAI_API_KEY:'sk-x'} as any,loadPlan:async()=>plan as any});
  assert.equal(failed.result.failed,true);assert.match(failed.result.reason,/rows BAD_SECTION/);
  assert.match(failed.hint!,/did not pass the app's checks/);
});

test('the live invoice reader tidies answers too, so a blank-named or minus row no longer stops the whole part (22 Dec 2026)', async () => {
  const {invoiceSectionProvider}=await import('../server/invoice-section-provider.ts');
  const rows={...answers.rows,rows:[...answers.rows.rows,{...answers.rows.rows[0],description:'',quantity:null,unitPrice:null,netAmount:null},{...answers.rows.rows[0],description:'Discount',quantity:1,unitPrice:-2,netAmount:-2}]};
  let model='';
  const fetch=(async(_u:any,init:any)=>{model=JSON.parse(init.body).model;return openaiReply(rows);}) as any;
  const read=invoiceSectionProvider({apiKey:'sk-live',fetch});
  const out:any=await read({...plan.sections[1],reservePence:15} as any,'req-1');
  assert.equal(model,'gpt-5.4-mini-2026-03-17'); // the live model is unchanged
  assert.deepEqual(out.data.rows.map((r:any)=>r.description),['Salmon','Rice','Discount']);
  assert.equal(out.data.rows[2].unitPrice,null);
  assert.match(out.data.rows[2].warnings.join(' '),/Negative unitPrice/);
});
