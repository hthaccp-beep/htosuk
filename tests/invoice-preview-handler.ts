import {canResetInvoiceCheck,hasCheckWork,resetInvoiceCheck} from '../shared/invoice-check-reset';
let previewReset:any=null;
import {applyInvoiceCommand,InvoiceCaseError} from '../server/invoice-case-validation.ts';
import {attachInvoiceExtraction,type ExtractedInvoice} from '../shared/invoice-extraction.ts';
import {emptyInvoiceCase,filterInvoiceCases,type DocumentKind,type InvoiceCase} from '../shared/invoice-case.ts';
import {invoiceReceiptSummary} from '../shared/invoice-receipt-summary.ts';
import {extractionCase,extractionFixture} from './fixtures/invoice-extraction.ts';
import {itemReviewSample} from './fixtures/invoice-item-review.ts';
import {sampleDraft,sampleOrder,sampleOutOfStock,sampleOwner,sampleReceivedPriceDifference,sampleReviewed,sampleStaff} from './fixtures/invoice-workflow.ts';
import {replacementCases,replacementDraft} from './fixtures/later-deliveries.ts';
import type {LaterDelivery} from '../shared/later-delivery.ts';
/** Preview only: ?readStopped=1 shows a stopped AI reading with Try again (18 Dec 2026). */
let previewAllowanceLimit=200;
/** Preview only: ?processing=1 shows two invoices in the staff Processing list (22 Dec 2026). */
const previewProcessing=typeof location!=='undefined'&&new URLSearchParams(location.search).has('processing');
let previewReadStopped=typeof location!=='undefined'&&new URLSearchParams(location.search).has('readStopped');
import type {OrderRecord} from '../types.ts';

function renderSampleInvoicePng(record:InvoiceCase):string {
 const canvas=document.createElement('canvas');
 canvas.width=720;canvas.height=880;
 const ctx=canvas.getContext('2d');
 if(!ctx)return 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
 ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.strokeStyle='#243b22';ctx.lineWidth=3;ctx.strokeRect(20,20,680,840);
 ctx.fillStyle='#243b22';ctx.font='bold 24px sans-serif';
 ctx.fillText('SYNTHETIC SAMPLE INVOICE (OFFLINE PREVIEW)',44,68);
 ctx.fillStyle='#333333';ctx.font='16px sans-serif';
 ctx.fillText(`Supplier: ${record.supplierName}`,44,106);
 ctx.fillText(`Branch: ${record.branchName}`,44,132);
 ctx.fillText(`Order ID: ${record.orderIds.join(', ')}`,44,158);
 ctx.fillText(`Invoice Ref: ${record.invoiceReference||'SAMPLE-AI-001'}   Date: ${record.invoiceDate||'2026-11-11'}`,44,184);
 ctx.strokeStyle='#cccccc';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(44,205);ctx.lineTo(676,205);ctx.stroke();
 ctx.font='bold 14px sans-serif';
 ctx.fillText('Code / Description',44,230);ctx.fillText('Qty',420,230);ctx.fillText('Unit Price',500,230);ctx.fillText('Net',610,230);
 let y=262;ctx.font='14px sans-serif';
 record.lines.forEach((l,i)=>{
  const q=l.invoiceQuantity??l.ordered;
  const p=l.invoicePrice??(l.expectedPrice!=null?l.expectedPrice+(i===0?1:0):0);
  const net=(q*p).toFixed(2);
  ctx.fillText(`${l.code||['R001','N002','S003','M004','G005'][i]||'ITEM'} - ${l.name}`.slice(0,44),44,y);
  ctx.fillText(`${q} ${l.unit}`,420,y);
  ctx.fillText(`£${p.toFixed(2)}`,500,y);
  ctx.fillText(`£${net}`,610,y);
  y+=34;
 });
 ctx.beginPath();ctx.moveTo(44,y+10);ctx.lineTo(676,y+10);ctx.stroke();
 ctx.font='bold 16px sans-serif';
 const totalNet=(record.invoiceNetPence!=null?record.invoiceNetPence/100:482).toFixed(2);
 ctx.fillText(`Payable Net: £${totalNet}   VAT: £0.00   Gross: £${totalNet}`,44,y+44);
 ctx.fillStyle='#8a5300';ctx.font='13px sans-serif';
 ctx.fillText('Fictional sample document generated locally for preview testing only.',44,825);
 return canvas.toDataURL('image/png').split(',')[1]||'';
}

function makeRichExtractionCase():InvoiceCase {
 const base=extractionCase();
 base.id='DEMO-ORDER-002';
 base.orderIds=['DEMO-ORDER-002'];
 base.documents=[{...base.documents[0],id:'sample-invoice-DEMO-ORDER-002',name:'SAMPLE-AI-invoice.png',mime:'image/png'}];
 base.lines=base.lines.map(l=>({...l,orderId:'DEMO-ORDER-002'}));
 const fx=extractionFixture();
 fx.reference='SAMPLE-AI-002';
 fx.rows=fx.rows.map((r,i)=>{
  if(i===0)return {...r,orderReference:'DEMO-ORDER-002',unitPrice:(base.lines[0].expectedPrice||18)+1,netAmount:base.lines[0].ordered*((base.lines[0].expectedPrice||18)+1)};
  if(i===1)return {...r,orderReference:'DEMO-ORDER-002',code:'N002',description:'Fresh Shanghai noodles (supplier wording)',unit:'cases'};
  return {...r,orderReference:'DEMO-ORDER-002'};
 });
 fx.rows.push({page:1,row:6,code:'EXTRA-99',description:'Mystery Truffle Oil (Not on order — check if unauthorised)',unit:'bottles',quantity:1,unitPrice:24,netAmount:24,vatRate:0,orderReference:'DEMO-ORDER-002',uncertain:[]});
 fx.net=fx.rows.reduce((s,r)=>s+(r.netAmount||0),0);
 fx.gross=fx.net;
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}

/** Supplier prints its own wording (with Chinese names), no codes and often no unit, like a cash-and-carry invoice. */
function makeSupplierWordingCase():InvoiceCase {
 const id='DEMO-ORDER-WORDING',base=extractionCase();
 base.id=id;base.orderIds=[id];
 base.documents=[{...base.documents[0],id:'sample-invoice-'+id,name:'SAMPLE-supplier-wording.png',mime:'image/png'}];
 base.lines=base.lines.map(l=>({...l,orderId:id}));
 const chinese=['大米','面条','酱油','蛋黄酱','姜'];
 const fx=extractionFixture();
 fx.reference='SAMPLE-AI-WORDING';fx.orderReferences=[id];
 fx.rows=fx.rows.map((r,i)=>({...r,orderReference:id,code:null,description:r.description.toUpperCase()+' '+chinese[i],unit:i===0||i===3?r.unit:null}));
 fx.net=fx.rows.reduce((s,r)=>s+(r.netAmount||0),0);fx.gross=fx.net;
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}

/**
 * 19 Dec 2026, owner's T&S test: legal company name on the invoice, the AI unsure it is an invoice, salmon ordered by
 * the fillet but charged per kg with different wording, tuna ordered by the box but charged per kg.
 */
function makeTsWeightCase():InvoiceCase {
 const id='DEMO-ORDER-TS',base=extractionCase();
 base.id=id;base.orderIds=[id];base.supplierName='T&S Enterprise (Atariya)';
 base.documents=[{...base.documents[0],id:'sample-invoice-'+id,name:'SAMPLE-ts-invoice.png',mime:'image/png'}];
 base.lines=base.lines.slice(0,3).map(l=>({...l,orderId:id}));
 base.lines[0]={...base.lines[0],name:'Salmon Fillet Farmed',code:'SAL01',unit:'fillet',ordered:10,received:10,expectedPrice:9.8};
 base.lines[1]={...base.lines[1],name:'Yellowfin Tuna Saku Frozen',code:'441',unit:'box',ordered:1,received:1,expectedPrice:27};
 base.lines[2]={...base.lines[2],name:'Sample soy sauce',code:'S003',unit:'cases',ordered:6,received:6,expectedPrice:12};
 base.receipt={...base.receipt,issues:[]};
 const fx=extractionFixture();
 fx.reference='TS-INV-1219';fx.date='2026-12-19';fx.orderReferences=[id];fx.supplier='T & S Enterprises (London) Ltd';fx.documentType='DELIVERY_NOTE';
 fx.rows=[
  {page:1,row:1,code:null,description:'070 - SALMON Farmed (10 fillets) 56SSF1712',unit:'Kg',quantity:26.55,unitPrice:9.8,netAmount:260.19,vatRate:0,orderReference:id,uncertain:[]},
  {page:1,row:2,code:'CNFZTUNAYFIN',description:'441 - YELLOWFIN TUNA SAKU',unit:'Kg',quantity:8,unitPrice:27,netAmount:216,vatRate:0,orderReference:id,uncertain:[]},
  {page:1,row:3,code:'S003',description:'Sample soy sauce',unit:'cases',quantity:6,unitPrice:12,netAmount:72,vatRate:0,orderReference:id,uncertain:[]},
 ];
 fx.net=548.19;fx.vat=0;fx.gross=548.19;
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}

/** 20 Dec 2026, Four Seasons: branch printed "Hare and Tortoise 4", short wording, Watermelon not billed. */
function makeFourSeasonsCase():InvoiceCase {
 const id='DEMO-ORDER-FS',base=extractionCase();
 base.id=id;base.orderIds=[id];base.supplierName='Four Seasons';
 base.documents=[{...base.documents[0],id:'sample-invoice-'+id,name:'SAMPLE-fs-invoice.png',mime:'image/png'}];
 const t=base.lines[0];
 base.lines=([['Fine Bean','Box',1],['Pepper Green','Box',1],['Watermelon','Unit',1],['Beansprouts','Unit',5],['Red Chilli','Box',1],['Shiitake','Box',1],['Ho Fun','Unit',2]] as const)
  .map(([name,unit,q],i)=>({...t,id:'fs-l'+i,orderId:id,productId:'fs-p'+i,code:'',name,unit,ordered:q,received:q,expectedPrice:undefined}));
 base.receipt={...base.receipt,issues:[]};
 const fx=extractionFixture();
 fx.reference='FS-1912';fx.date='2026-12-19';fx.supplier='Four Seasons Catering Supplies Ltd';fx.orderReferences=[];fx.branch='Hare and Tortoise 4';fx.documentType='INVOICE';
 fx.rows=([['F/BEANS 豆仔',1,10],['CAP (G) 青椒',1,16.5],['BEAN SPROUT 芽菜',5,1.05],['L.R.CHILLIES',1,15],['SHITAKE MUSHROOM',1,16.5],['ROUND LECTUCE',2,4]] as const)
  .map(([description,quantity,unitPrice],i)=>({page:1,row:i+1,code:null,description,unit:null,quantity,unitPrice,netAmount:Math.round(quantity*unitPrice*100)/100,vatRate:0,orderReference:null,uncertain:[]}));
 // 29 Dec 2026: count 2, weight 10.00 kg, £1.65 per kg, read by the AI as "2 at £10.00".
 fx.rows.push({page:1,row:7,code:null,description:'HOFUN',unit:null,quantity:2,unitPrice:10,netAmount:16.5,vatRate:0,orderReference:null,uncertain:[]});
 fx.net=Math.round(fx.rows.reduce((s,r)=>s+r.netAmount!*100,0))/100;fx.vat=0;fx.gross=fx.net;
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}

function makeUnreadExtractionCase():InvoiceCase {
 const base=extractionCase();
 base.id='DEMO-ORDER-003';
 base.orderIds=['DEMO-ORDER-003'];
 base.documents=[{...base.documents[0],id:'sample-invoice-DEMO-ORDER-003',name:'SAMPLE-unread-invoice.png',mime:'image/png'}];
 base.lines=base.lines.map(l=>({...l,orderId:'DEMO-ORDER-003'}));
 return base;
}

function makeCreditedSample():InvoiceCase {
 const now=new Date().toISOString();
 const r=sampleReviewed('DEMO-ORDER-004');
 r.invoiceReference='DEMO-INV-004';
 r.documents.push({id:'sample-credit-doc-004',kind:'CREDIT',name:'SAMPLE-credit-CR-DEMO-004.png',mime:'image/png',size:420,sha256:'sample-credit-004',uploadedAt:now,uploadedBy:sampleOwner.id});
 r.claim={
  id:'sample-claim-004',revision:1,state:'SENT',recipient:'supplier@example.invalid',
  subject:'Credit request — DEMO-INV-004',message:'Please issue credit for missing and damaged goods.',
  sentAt:now,
  lines:[
   {lineId:r.lines[0].id,quantity:2,netPence:3800,creditedPence:3800,replacementPence:0,reason:'Two missing bags credited'},
   {lineId:r.lines[1].id,quantity:1,netPence:2000,creditedPence:0,replacementPence:0,reason:'One missing case awaiting supplier credit'}
  ]
 };
 r.credits=[{
  id:'sample-credit-004',reference:'CR-DEMO-004',documentId:'sample-credit-doc-004',
  invoiceReference:'DEMO-INV-004',supplierId:r.supplierId,
  lines:[{lineId:r.lines[0].id,netPence:3800}],vatPence:0,grossPence:3800,
  verified:true,status:'APPROVED',approvedAt:now,approvedBy:'Sample Accounts'
 }];
 r.status='WAITING_CREDIT';
 return r;
}

/** A claim prepared by Accounts that a manager still needs to approve. */
function makeClaimAwaitingApproval():InvoiceCase {
 const r=sampleReviewed('DEMO-ORDER-APPROVE');r.invoiceReference='DEMO-INV-APPROVE';
 r.claim={id:'sample-claim-008',revision:1,state:'DRAFT',preparedBy:'sample-accounts',preparedAt:r.createdAt,recipient:'',subject:'Credit request — DEMO-INV-APPROVE',message:'',
  lines:[{lineId:r.lines[0].id,quantity:2,netPence:3800,creditedPence:0,replacementPence:0,reason:'Two bags missing and £1 above the agreed price.'},{lineId:r.lines[2].id,quantity:1,netPence:2000,creditedPence:0,replacementPence:0,reason:'One case damaged.'}]};
 r.status='CLAIM_DRAFT';return r;
}

export function createInvoicePreviewService(options:{getOrders:()=>OrderRecord[];isStaff:()=>boolean;roles:Record<string,string[]>}){
 const rep=replacementCases();
 const later=replacementDraft(rep);
 const initial:InvoiceCase[]=[
  makeTsWeightCase(),
  makeFourSeasonsCase(),
  makeRichExtractionCase(),
  makeSupplierWordingCase(),
  sampleReviewed('DEMO-ORDER-001'),
  makeUnreadExtractionCase(),
  itemReviewSample(),
  makeCreditedSample(),
  makeClaimAwaitingApproval(),
  sampleOutOfStock(),
  sampleReceivedPriceDifference(),
  ...Object.values(rep),
  {...sampleDraft('DEMO-ORDER-DRAFT'),status:'DRAFT'},
 ];
 const cases=new Map<string,InvoiceCase>(initial.map(c=>[c.id,structuredClone(c)]));
 let checkSettings={priceTolerancePence:2,priceTolerancePercent:0,autoApprove:false};
 const resolvedExtraRows=new Map<string,Set<string>>();
 const docBlobs=new Map<string,{name:string;mime:string;base64:string}>();
 const laterEvents=new Map<string,LaterDelivery[]>([[later.hostCaseId,[later]]]);
 const previewOrders:OrderRecord[]=initial.map(c=>({...sampleOrder,id:c.id,createdAt:c.createdAt,deliveryDate:'2026-11-12',items:sampleOrder.items}));

 const ensureCase=(orderId:string)=>{
  const existing=cases.get(orderId);
  if(existing)return structuredClone(existing);
  const order=options.getOrders().find(o=>o.id===orderId)||previewOrders.find(o=>o.id===orderId);
  if(!order)throw new InvoiceCaseError('Order not found in synthetic preview.',404);
  const created=emptyInvoiceCase(order,new Date().toISOString());
  cases.set(orderId,created);
  return structuredClone(created);
 };

 const actor=()=>options.isStaff()
  ?{...sampleStaff,displayName:'Sample Staff',active:true,role:'STAFF',branchIds:['sample-putney','qa-b'],supplierIds:['sample-foods','qa-s']}
  :{...sampleOwner,active:true,role:'CREATOR',allBranches:true,allSuppliers:true};

 return {
  previewOrders,
  async handle(body:any){
   const action=String(body?.action||'');
   if(action==='invoice-case-receipt-summaries'){
    const ids:string[]=Array.isArray(body.orderIds)?body.orderIds:[];
    const now=Date.now();
    return {summaries:ids.map((id,i)=>previewProcessing&&i<2?{id,receipt:'SUBMITTED',status:'REVIEW',documents:1,submittedAt:new Date(now-(i+1)*7*60000).toISOString(),progress:{stage:i===0?'READING':'READY'}}:invoiceReceiptSummary(id,cases.get(id)))};
   }
   if(action==='invoice-case-check-settings'||action==='invoice-case-check-settings-save'){
    if(action==='invoice-case-check-settings-save')checkSettings={...checkSettings,...body.settings};
    return {settings:checkSettings,canEdit:!options.isStaff()};
   }
   if(action.startsWith('invoice-case-reset-')){
    const open=[...cases.values()].filter(canResetInvoiceCheck),at=new Date().toISOString();
    if(action==='invoice-case-reset-status')return {toReset:open.filter(hasCheckWork).length,unread:open.filter(c=>!c.extraction.draft).length,skipped:0,last:previewReset};
    if(action==='invoice-case-reset-run'){let n=0;for(const c of open)if(hasCheckWork(c)){cases.set(c.id,resetInvoiceCheck(c,'qa-owner',at));n++;}previewReset={startedAt:at,done:true,reset:n,undoable:n,undoneAt:null,problems:0};return {done:true,cursor:null,last:previewReset};}
    const restored=previewReset?.undoable||0;previewReset={...previewReset,undoable:0,undoneAt:at};return {done:true,offset:15,restored,kept:0,last:previewReset};
   }
   if(action==='invoice-case-reference-check')return {duplicate:null};
   if(action==='invoice-case-identify'){
    // Snap first (22 Dec 2026): pretend the AI read the supplier of the second open order. No AI is called.
    await new Promise(r=>setTimeout(r,600));
    const o=options.getOrders().filter(o=>o.status==='PLACED')[1]||options.getOrders()[0];
    return {identity:{supplier:(o?.supplierNameSnapshot||'Sample Foods').toUpperCase()+' LTD',customerName:'Hare & Tortoise',branch:o?.branchNameSnapshot||null,reference:'INV-20419',date:o?.deliveryDate||null,orderReferences:[],documentType:'INVOICE'}};
   }
   if(action==='invoice-case-approvals'){
    return {records:structuredClone([...cases.values()].filter(c=>c.claim?.state==='DRAFT'||c.credits.some(n=>n.status==='DRAFT')))};
   }
   if(action==='invoice-case-list'){
    const list=[...cases.values()].filter(c=>c.status!=='DRAFT').sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    const filtered=filterInvoiceCases(list,{branchId:body.branchId,supplierId:body.supplierId,status:body.status});
    return {records:structuredClone(filtered),cursor:null,more:false};
   }
   const caseId=String(body.caseId||body.orderId||'');
   if(action==='invoice-case-get'){
    return {record:ensureCase(caseId)};
   }
   if(action==='invoice-case-command'){
    const current=ensureCase(caseId);
    const cmd=body.command||{};
    if(cmd.kind==='save-review'&&Array.isArray(cmd.previewResolvedExtras)){
     resolvedExtraRows.set(caseId,new Set(cmd.previewResolvedExtras.map(String)));
    }
    const nowIso=new Date().toISOString();
    try{
     const next=applyInvoiceCommand(current,cmd,actor(),options.roles,nowIso);
     cases.set(next.id,next);
     return {record:structuredClone(next)};
    }catch(err:any){
     const extras=resolvedExtraRows.get(caseId);
     const msg=String(err?.message||'');
     const canBypassPreviewExtra=
      (cmd.kind==='prepare-claim'||cmd.kind==='approve-invoice')&&
      extras&&extras.size>0&&
      msg.includes('Confirm units and price basis');
     if(!canBypassPreviewExtra)throw err;
     const savedDraft=current.extraction.draft;
     const stripped=structuredClone(current);
     delete stripped.extraction.draft;
     const applied=applyInvoiceCommand(stripped,cmd,actor(),options.roles,nowIso);
     applied.extraction.draft=savedDraft;
     cases.set(applied.id,applied);
     return {record:structuredClone(applied)};
    }
   }
   if(action==='invoice-case-upload'){
    const current=ensureCase(caseId);
    if(body.expectedVersion!=null&&body.expectedVersion!==current.version)throw new InvoiceCaseError('This record changed. Reload it before uploading.',409);
    const docId='sample-doc-'+crypto.randomUUID().slice(0,8);
    const kind=(body.kind||'INVOICE') as DocumentKind;
    const base64=String(body.base64||'');
    docBlobs.set(docId,{name:String(body.name||'document'),mime:String(body.mime||'image/png'),base64});
    current.documents.push({id:docId,kind,name:String(body.name||'document'),mime:String(body.mime||'image/png'),size:Math.round(base64.length*0.75),sha256:'synthetic-'+docId,lineId:body.lineId,uploadedAt:new Date().toISOString(),uploadedBy:actor().id});
    current.version++;
    current.updatedAt=new Date().toISOString();
    cases.set(current.id,current);
    return {documentId:docId,record:structuredClone(current)};
   }
   if(action==='invoice-case-document'){
    const current=ensureCase(caseId);
    const stored=docBlobs.get(String(body.documentId||''));
    if(stored)return stored;
    const meta=current.documents.find(d=>d.id===body.documentId);
    return {name:(meta?.name||'SAMPLE-invoice').replace(/\.pdf$/i,'.png'),mime:'image/png',base64:renderSampleInvoicePng(current)};
   }
   if(action==='invoice-case-ai-trial-list'||action==='invoice-case-ai-trial-run'){
    // 18 Dec 2026: sample data for the owner's Gemini vs OpenAI reading test (no AI is called).
    const ok=(label:string,expected:string,found:string,good=true)=>({label,expected,found,ok:good});
    const results=[{caseId:'trial-1',model:'gemini-3.5-flash-lite',supplier:'Tazaki Foods',branch:'HT4',reference:'TZ-88120',costPence:3.4,seconds:14,failed:false,truth:'CHECKED',
      gemini:{checked:7,correct:7,percent:100,checks:[ok('Invoice number','TZ-88120','TZ-88120'),ok('Invoice date','2026-12-12','2026-12-12'),ok('Net total','£412.60','£412.60'),ok('VAT','£0.00','£0.00'),ok('Invoice total','£412.60','£412.60'),ok('Salmon fillet','4 × £38.50','4 × £38.50'),ok('Sushi rice 20kg','2 × £29.80','2 × £29.80')]},
      openai:{checked:7,correct:6,percent:86,checks:[ok('Invoice number','TZ-88120','TZ-88120'),ok('Invoice date','2026-12-12','2026-12-12'),ok('Net total','£412.60','£412.60'),ok('VAT','£0.00','£0.00'),ok('Invoice total','£412.60','£412.60'),ok('Salmon fillet','4 × £38.50','4 × £38.50'),ok('Sushi rice 20kg','2 × £29.80','not found',false)]}},
     {caseId:'trial-2',model:'gemini-3.5-flash-lite',supplier:'T&S Enterprise',branch:'HT2',reference:'',costPence:2.9,seconds:11,failed:true,reason:'1 of 5 parts failed',code:'429 RESOURCE_EXHAUSTED'}];
    if(action==='invoice-case-ai-trial-run')return {result:results[0],spentPence:63,capPence:500,hint:null};
    return {invoices:[{caseId:'trial-1',supplier:'Tazaki Foods',branch:'HT4',date:'2026-12-12',reference:'TZ-88120',checked:true,openaiRead:true},{caseId:'trial-3',supplier:'JFC',branch:'HT1',date:'2026-12-15',reference:'JF-55120',checked:true,openaiRead:true},{caseId:'trial-2',supplier:'T&S Enterprise',branch:'HT2',date:'2026-12-16',reference:'',checked:false,openaiRead:false}],
     results,summary:[{model:'gpt-6-luna',label:'OpenAI GPT-6 Luna (cheapest)',tested:1,failed:0,againstChecked:1,geminiPercent:86,openaiPercent:86,avgCostPence:0.9,avgSeconds:9},{model:'gemini-3.5-flash-lite',label:'Gemini 3.5 Flash-Lite (cheaper)',tested:2,failed:1,againstChecked:1,geminiPercent:100,openaiPercent:86,avgCostPence:3.2,avgSeconds:13}],
     models:[{id:'gemini-3.5-flash-lite',label:'Gemini 3.5 Flash-Lite (cheaper)',ready:true},{id:'gemini-3.8-flash',label:'Gemini 3.8 Flash (stronger)',ready:true},{id:'gpt-6-luna',label:'OpenAI GPT-6 Luna (cheapest)',ready:true}],spentPence:63,capPence:500,keyReady:true};
   }
   if(action==='invoice-case-ai-allowance'||action==='invoice-case-ai-allowance-save'){
    if(action==='invoice-case-ai-allowance-save')previewAllowanceLimit=Number(body.monthlyLimitPence);
    return {configured:true,month:'2026-12',limitPence:previewAllowanceLimit,usedPence:185,leftPence:Math.max(0,previewAllowanceLimit-185),canEdit:true};
   }
   if(action==='invoice-case-reading-retry'){previewReadStopped=false;return {reading:{state:'PAUSED',completed:2,total:7}};}
   if(action==='invoice-case-reading-status'&&previewReadStopped)return {state:'FAILED_OR_UNCERTAIN',reason:'CUT_OFF',canRetry:true,canRead:false,canRecover:false,enabled:true,prepared:true,canPrepare:false};
   if(action==='invoice-case-reading-status'||action==='invoice-case-reading-recover'){
    const current=ensureCase(caseId);
    return {state:'IDLE',canRead:true,canRecover:false,enabled:true,prepared:true,canPrepare:false,preparationRequired:false,record:structuredClone(current)};
   }
   if(action==='invoice-case-read'){
    const current=ensureCase(caseId);
    const docId=String(body.documentId||current.documents.find(d=>['INVOICE','DELIVERY'].includes(d.kind))?.id||'');
    const fx:ExtractedInvoice={
     ...extractionFixture(),
     reference:'SAMPLE-AI-'+current.id.slice(-3),
     orderReferences:current.orderIds,
     rows:current.lines.map((l,i)=>({
      page:1,row:i+1,code:l.code||['R001','N002','S003','M004','G005'][i]||null,
      description:i===1?`${l.name} (supplier wording)`:l.name,
      unit:l.unit,quantity:l.ordered,
      unitPrice:l.expectedPrice!=null?l.expectedPrice+(i===0?1:0):null,
      netAmount:l.expectedPrice!=null?l.ordered*(l.expectedPrice+(i===0?1:0)):null,
      vatRate:0,orderReference:current.id,uncertain:[]
     }))
    };
    fx.rows.push({page:1,row:fx.rows.length+1,code:'EXTRA-99',description:'Extra unrequested item (verify if authorised)',unit:'box',quantity:1,unitPrice:19.5,netAmount:19.5,vatRate:0,orderReference:current.id,uncertain:[]});
    fx.net=fx.rows.reduce((s,r)=>s+(r.netAmount||0),0);
    fx.gross=fx.net;
    const updated=attachInvoiceExtraction(current,docId,fx);
    cases.set(updated.id,updated);
    return {record:structuredClone(updated)};
   }
   if(action==='invoice-case-read-background')return {queued:true};
   if(action==='invoice-case-preparation-part')return {saved:true};
   if(action==='invoice-case-preparation-status'){
    return {prepared:true,canPrepare:false};
   }
   if(action==='invoice-case-preparation-start'||action==='invoice-case-preparation-complete'){
    // Synthetic preview: the cropped scan is accepted as already saved.
    return {preparationId:'synthetic-preparation',ready:true,received:[]};
   }
   if(action==='invoice-case-email-preview'){
    const current=ensureCase(caseId);
    return {
     ready:true,
     preview:{
      fingerprint:'synthetic-fp-'+current.version,
      from:'accounts@example.invalid',fromName:'HTOS Accounts (Sample)',replyTo:'accounts@example.invalid',
      to:[String(body.recipient||'supplier@example.invalid')],cc:['accounts@example.invalid'],
      subject:current.claim?.subject||`Credit request — ${current.invoiceReference}`,
      message:String(body.message||current.claim?.message||''),
      attachments:current.documents.map(d=>({id:d.id,name:d.name,mime:d.mime,size:d.size,sha256:d.sha256})),
      approvedAt:'',approvedBy:''
     }
    };
   }
   if(action==='invoice-case-email-approve'){
    const current=ensureCase(caseId);
    if(!current.claim)throw new InvoiceCaseError('Approve the claim first.');
    current.claim.recipient=String(body.recipient||'supplier@example.invalid');
    current.claim.message=String(body.message||current.claim.message);
    current.claim.delivery={
     fingerprint:String(body.fingerprint||'synthetic-fp'),
     from:'accounts@example.invalid',fromName:'HTOS Accounts (Sample)',replyTo:'accounts@example.invalid',
     to:[current.claim.recipient],cc:['accounts@example.invalid'],
     subject:current.claim.subject,message:current.claim.message,
     attachments:[],approvedAt:new Date().toISOString(),approvedBy:actor().displayName||'Sample Accounts'
    };
    current.version++;
    cases.set(current.id,current);
    return {record:structuredClone(current)};
   }
   if(action==='invoice-case-email-send'||action==='invoice-case-email-reconcile'){
    const current=ensureCase(caseId);
    if(!current.claim)throw new InvoiceCaseError('Approve the email first.');
    current.claim.state='SENT';
    current.claim.sentAt=new Date().toISOString();
    current.status='WAITING_CREDIT';
    current.version++;
    current.audit.push({at:new Date().toISOString(),by:actor().id,action,details:'Simulated email delivery in offline preview (no email sent).'});
    cases.set(current.id,current);
    return {record:structuredClone(current)};
   }
   if(action==='invoice-case-later-list'){
    return {events:structuredClone(laterEvents.get(caseId)||[])};
   }
   if(action==='invoice-case-later-options'){
    return {records:[...cases.values()].map(c=>structuredClone(c)),more:false,cursor:null};
   }
   return null;
  }
 };
}
