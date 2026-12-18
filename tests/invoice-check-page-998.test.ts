import {test} from 'node:test';
import assert from 'node:assert/strict';
import {invoiceIssueList,plainRowReason} from '../shared/invoice-issue-list.ts';
import {invoiceLevelChecks,plainAiNotes} from '../shared/invoice-level-checks.ts';
import {aiFieldMarks,aiFieldHint,isoInvoiceDate} from '../shared/invoice-ai-fields.ts';
import {nextZoom,viewerZoomSteps} from '../app/htos/InvoiceViewer.tsx';

const row=(over:any={})=>({id:'o1',lineId:'l1',orderProductName:'Salmon Fillet Farmed',orderPrice:9.8,orderQty:4,orderUnit:'fillet',receivePrice:9.8,receiveQty:4,receiveBilledQty:4,priceDiffers:false,qtyDiffers:false,codeDiffers:false,nameDiffers:false,unitNote:undefined,statusLabel:'Matched',creditEstimatePence:0,mark:'DONE' as const,...over});

test('an item the AI could not read says so, instead of "Marked for follow-up"',()=>{
 const unread=row({receivePrice:undefined,receiveBilledQty:undefined,statusLabel:'Check price / unit',mark:'FOLLOW'});
 const list=invoiceIssueList([unread,row({id:'o2',orderProductName:'Roe Flying Fish Orange Tobiko',receivePrice:undefined,receiveBilledQty:undefined,mark:'FOLLOW'})],[]);
 assert.deepEqual(list.groups.map(g=>g.title),['Not read from the invoice yet']);
 assert.match(list.items[0].problems[0],/Not read from the invoice yet/);
 assert.ok(!list.items.some(i=>i.problems.includes('Marked for follow-up')));
 assert.equal(plainRowReason(unread),'Not read from the invoice yet: billed quantity and price unknown');
});

test('plain reasons for the Difference column',()=>{
 assert.equal(plainRowReason(row()),'Matches the order');
 assert.equal(plainRowReason(row({receiveQty:3,qtyDiffers:true})),'Short: received 3 of 4 fillet. Billed 4 but received 3');
 assert.equal(plainRowReason(row({priceDiffers:true,receivePrice:10.5})),'Price £0.70 more than agreed each');
 assert.equal(plainRowReason(row({orderPrice:undefined})),'No agreed price to compare');
 assert.equal(plainRowReason(row({statusLabel:'Damage (1)'})),'Staff reported damage 1');
});

test('invoice-wide checks: missing details, VAT and lines that do not add up',()=>{
 const none=invoiceLevelChecks({hasDraft:false,reference:'',date:'',linesPence:10520});
 assert.deepEqual(none.map(c=>c.id),['reference','date','net','gross']);
 const sums=invoiceLevelChecks({hasDraft:true,reference:'INV1',date:'2026-12-18',netPence:10520,vatPence:0,grossPence:10620,linesPence:10400,aiWarnings:['No readable order reference: confirm the order manually.','Different supplier or branch on the document: x']});
 assert.deepEqual(sums.map(c=>c.id),['vat','lines','ai-0']);
 assert.match(sums[1].text,/£104\.00, but the invoice net is £105\.20 \(£1\.20 more\)/);
 assert.equal(invoiceLevelChecks({hasDraft:true,reference:'A',date:'2026-12-18',netPence:100,vatPence:20,grossPence:120,linesPence:100}).length,0);
 assert.deepEqual(plainAiNotes(['Different supplier or branch on the document: x']),[]);
});

test('detail boxes say whether the AI filled them',()=>{
 assert.equal(isoInvoiceDate('18/12/2026'),'2026-12-18');
 assert.equal(isoInvoiceDate('1.2.26'),'2026-02-01');
 assert.equal(isoInvoiceDate('soon'),null);
 const marks=aiFieldMarks({reference:'TS-123',date:'18/12/2026',net:105.2,vat:null,gross:105.2,adjustment:0},{reference:'TS-123',date:'2026-12-18',net:'104.00',vat:'0.00',gross:'',adjustment:'0.00'});
 assert.deepEqual(marks,{reference:'AI',date:'AI',net:'CHANGED',vat:'NOT_READ'});
 assert.deepEqual(aiFieldMarks(null,{reference:'',date:'',net:'',vat:'',gross:'',adjustment:''}),{});
 assert.match(aiFieldHint('CHANGED','£105.20')!,/AI read £105\.20/);
 assert.equal(aiFieldHint(undefined),undefined);
});

test('viewer zoom steps stop at the ends',()=>{
 assert.equal(nextZoom(1,1),1.25);assert.equal(nextZoom(1,-1),0.75);
 assert.equal(nextZoom(viewerZoomSteps[viewerZoomSteps.length-1],1),4);assert.equal(nextZoom(0.5,-1),0.5);
});

test('AI service answers in plain words',async()=>{
 const {aiFailureText}=await import('../shared/invoice-ai-failure.ts');
 assert.match(aiFailureText({httpStatus:429,errorCode:'insufficient_quota'})!.text,/no credit left/);
 assert.match(aiFailureText({httpStatus:429,errorCode:'rate_limit_exceeded'})!.text,/too many requests/);
 assert.match(aiFailureText({httpStatus:401})!.text,/key/);
 assert.match(aiFailureText({httpStatus:404,errorCode:'model_not_found'})!.text,/model/);
 assert.match(aiFailureText({httpStatus:200,phase:'VALIDATION',errorCode:'incomplete_max_output_tokens'})!.text,/answer limit/);
 assert.match(aiFailureText({phase:'VALIDATION'})!.text,/did not fit/);
 assert.match(aiFailureText({phase:'REQUEST',errorCode:'ABORT_ERR',elapsedMs:90000})!.text,/90 seconds/);
 assert.equal(aiFailureText(null),null);
 assert.equal(aiFailureText({httpStatus:429,errorCode:'insufficient_quota'})!.code,'429 insufficient_quota');
});
