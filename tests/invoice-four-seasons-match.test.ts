import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {invoiceCaseAction} from '../server/invoice-case-service.ts';
import {invoiceMemoryStore} from './fixtures/invoice-memory-store.ts';
import {sampleOwner,sampleStaff} from './fixtures/invoice-workflow.ts';
import {extractionCase} from './fixtures/invoice-extraction.ts';
import {attachInvoiceExtraction,documentBranchMismatch,documentIdentityProblems,invoiceExtractionDraft,type ExtractedInvoice} from '../shared/invoice-extraction.ts';
import {buildSimpleInvoiceTable} from '../shared/simple-invoice-table.ts';
import {invoiceIssueList,plainRowReason} from '../shared/invoice-issue-list.ts';
import {suggestInvoiceItems} from '../shared/invoice-match-assistance.ts';
import {branchNameKey} from '../shared/invoice-supplier-memory.ts';

/**
 * 20 Dec 2026, owner's Four Seasons invoice: printed for "Hare and Tortoise 4" (HT4 = Kensington), short wording
 * (F/BEANS, BEAN SPROUT, CAP (G), S/ONIONS, L.R.CHILLIES), Watermelon ordered but not billed, no units printed.
 */
const scope={branchIds:['sample-putney'],supplierIds:['sample-foods']};
const accounts={id:'sample-accounts',active:true,role:'STAFF',...scope,permissionMode:'CUSTOM',customPermissions:['review_invoices','view_prices']};
const PRINTED='Hare and Tortoise 4';
const ordered=[['Fine Bean','Box'],['Pepper Green','Box'],['Watermelon','Unit'],['Beansprouts','Unit'],['Red Chilli','Box']];
const billed=[['F/BEANS 豆仔',1,10],['CAP (G) 青椒',1,16.5],['BEAN SPROUT 芽菜',5,1.05],['L.R.CHILLIES',1,15]] as const;

function fsCase(id:string,branch=PRINTED){
 const base:any={...extractionCase(),id,orderIds:[id]};
 const template=base.lines[0];
 base.lines=ordered.map(([name,unit],i)=>({...template,id:'l'+i,orderId:id,productId:'p'+i,code:'',name,unit,ordered:i===3?5:1,received:i===3?5:1,expectedPrice:undefined}));
 const rows=billed.map(([description,quantity,unitPrice],i)=>({page:1,row:i+1,code:null,description,unit:null,quantity,unitPrice,netAmount:Math.round(quantity*unitPrice*100)/100,vatRate:0,orderReference:null,uncertain:[]}));
 const net=Math.round(rows.reduce((s,r)=>s+r.netAmount*100,0))/100;
 const fx:ExtractedInvoice={documentType:'INVOICE',reference:'FS-'+id,date:'2026-12-19',supplier:base.supplierName,branch,orderReferences:[],currency:'GBP',priceBasis:'NET',rows,net,vat:0,gross:net,adjustment:null,warnings:[]} as any;
 return attachInvoiceExtraction(base,base.documents[0].id,fx);
}
function setup(records:any[]){
 const memory=invoiceMemoryStore([...records.map(r=>['_invoice_cases/'+r.id,r] as [string,any]),...[sampleOwner,sampleStaff,accounts].map(u=>['users/'+u.id,u] as [string,any]),['settings/role_permissions',{map:{}}]]);
 const get=(id:string)=>structuredClone(memory.data.get('_invoice_cases/'+id));
 const call=(id:string,body:any,uid:string)=>invoiceCaseAction(memory.db,uid,{caseId:id,...body},true);
 const command=(id:string,kind:string,uid:string,payload:any={})=>call(id,{action:'invoice-case-command',command:{kind,requestId:randomUUID(),expectedVersion:get(id).version,...payload}},uid);
 return {memory,get,call,command};
}
const issues=(record:any,readingDone=true)=>{const t=buildSimpleInvoiceTable(record,[]);return invoiceIssueList(t.ordered.map(r=>({...r,mark:r.defaultMark})),t.unmatched.map(u=>({...u,mark:u.defaultMark})),{readingDone});};

test('V: the branch code counts as the branch ("Hare and Tortoise 4" = HT4)',()=>{
 const r=fsCase('fs-1');
 const extracted=invoiceExtractionDraft(r)!.extracted;
 assert.match(documentIdentityProblems(r,extracted).join(' '),/Hare and Tortoise 4/);
 assert.deepEqual(documentIdentityProblems({...r,branchCode:'HT4'},extracted),[]);
 assert.equal(documentBranchMismatch({...r,branchCode:'HT5'},extracted),PRINTED);
 assert.equal(branchNameKey('Hare & Tortoise 4'),branchNameKey(PRINTED));
});

test('V: "Yes, this is our branch" is remembered for that supplier and branch only, and can be forgotten',async()=>{
 const first=fsCase('fs-2'),second=fsCase('fs-3'),other={...fsCase('fs-4'),branchId:'sample-other',branchName:'Hare & Tortoise - Ealing'};
 const f=setup([first,second,other]);
 await assert.rejects(()=>f.command(first.id,'confirm-branch-name',sampleStaff.id),/access/);
 const done=await f.command(first.id,'confirm-branch-name',accounts.id);
 assert.equal(done.record.audit.at(-1).action,'confirm-branch-name');
 const stored=f.memory.data.get('_invoice_supplier_memory/'+first.supplierId).branchNames;
 assert.deepEqual(stored.map((n:any)=>[n.name,n.branchId]),[[PRINTED,first.branchId]]);
 await assert.rejects(()=>f.command(first.id,'confirm-branch-name',accounts.id),/already matches/);
 const opened=(await f.call(second.id,{action:'invoice-case-get'},accounts.id)).record;
 assert.deepEqual(documentIdentityProblems(opened,invoiceExtractionDraft(opened)!.extracted),[]);
 // Another branch's invoice with the same printed name still warns.
 assert.equal(documentBranchMismatch(other,invoiceExtractionDraft(other)!.extracted),PRINTED);
 await f.command(second.id,'forget-branch-name',accounts.id,{key:opened.extraction.branchNames[0].key});
 assert.equal(f.memory.data.get('_invoice_supplier_memory/'+first.supplierId).branchNames.length,0);
});

test('Y: short forms, plurals and joined words are suggested; different items are not',()=>{
 const r=fsCase('fs-5');
 const best=(d:string)=>suggestInvoiceItems(r,{description:d,quantity:1,unitPrice:1,netAmount:1,uncertain:[]} as any)[0]?.name;
 assert.equal(best('F/BEANS 豆仔'),'Fine Bean');
 assert.equal(best('BEAN SPROUT 芽菜'),'Beansprouts');
 assert.equal(best('L.R.CHILLIES'),'Red Chilli');
 assert.equal(best('CAP (G) 青椒'),undefined);
 assert.equal(best('GREEN BEANS'),undefined);
 assert.equal(best('WATER CHESTNUT'),undefined);
});

test('Z: once the invoice is read, an ordered item with no line is "not found on the invoice"',()=>{
 const r=fsCase('fs-6');
 const done=issues(r),before=issues(r,false);
 const melon=done.items.find(i=>i.name==='Watermelon')!;
 assert.equal(melon.group,'NOT_BILLED');assert.match(melon.problems[0],/Staff received 1 Unit, but the invoice has no line for it/);
 assert.equal(before.items.find(i=>i.name==='Watermelon')!.group,'NOT_READ');
 const t=buildSimpleInvoiceTable(r,[]);
 const row=t.ordered.find(o=>o.orderProductName==='Watermelon')!;
 assert.equal(plainRowReason(row,{readingDone:true}),'Not found on the invoice: nothing billed for it');
});

test('W: "This is…" pairs an extra line with an ordered item and remembers it for the next invoice',async()=>{
 const first=fsCase('fs-7'),second=fsCase('fs-8');
 const list=issues(first);
 assert.deepEqual(list.unbilledLines.map(l=>l.name).sort(),['Pepper Green','Watermelon']);
 const cap=list.items.find(i=>i.kind==='EXTRA'&&/CAP/.test(i.name))!;
 assert.ok(cap.source);
 // Smarter matching (Y) asks the short forms as "Yes, same item" questions on the ordered items.
 for(const [name,wording] of [['Fine Bean','F/BEANS'],['Beansprouts','BEAN SPROUT'],['Red Chilli','L.R.CHILLIES']]){
  const item=list.items.find(i=>i.name===name)!;assert.equal(item.group,'CONFIRM');assert.match(item.confirm!.wording,new RegExp(wording.replace('/','\\/')));
 }
 const f=setup([first,second]);
 const pepper=first.lines.find((l:any)=>l.name==='Pepper Green')!;
 const done=(await f.command(first.id,'confirm-supplier-match',accounts.id,{...cap.source,lineId:pepper.id})).record;
 const after=issues(done);
 assert.equal(after.items.some(i=>i.kind==='EXTRA'&&/CAP/.test(i.name)),false);
 assert.equal(after.unbilledLines.some(l=>l.name==='Pepper Green'),false);
 const next=(await f.call(second.id,{action:'invoice-case-get'},accounts.id)).record;
 const row=buildSimpleInvoiceTable(next,[]).ordered.find(o=>o.orderProductName==='Pepper Green')!;
 assert.equal(row.receiveBilledQty,1);assert.equal(row.receivePrice,16.5);
});
