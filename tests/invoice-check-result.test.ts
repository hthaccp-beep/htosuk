import {test} from 'node:test';
import assert from 'node:assert/strict';
import {invoiceIssueList} from '../shared/invoice-issue-list.ts';
import {needsPhotoShrink} from '../app/htos/photoShrink.ts';

const row=(over:any={})=>({id:'o1',orderProductName:'Chicken thigh',orderPrice:38.5,orderQty:4,orderUnit:'cases',receivePrice:38.5,receiveQty:4,receiveBilledQty:4,priceDiffers:false,qtyDiffers:false,codeDiffers:false,nameDiffers:false,unitNote:undefined,statusLabel:'Matched',creditEstimatePence:0,mark:'DONE' as const,...over});
const extra=(over:any={})=>({id:'u1',receiveProductName:'Soy sauce 5L',receivePrice:12,receiveQty:2,receiveUnit:'bottles',lineAmountPence:2400,mark:'FOLLOW' as const,...over});

test('a fully matching invoice shows one all-clear message',()=>{
 const list=invoiceIssueList([row(),row({id:'o2',orderProductName:'Rice'})],[]);
 assert.equal(list.allMatched,true);assert.equal(list.items.length,0);assert.equal(list.openCount,0);
});
test('price, quantity and not-ordered items become plain sentences with a claim estimate',()=>{
 const list=invoiceIssueList([
  row({priceDiffers:true,receivePrice:42,mark:'FOLLOW',creditEstimatePence:1400}),
  row({id:'o2',orderProductName:'Rice',qtyDiffers:true,receiveQty:3,receiveBilledQty:4,statusLabel:'Missing (1) · Price',mark:'FOLLOW',creditEstimatePence:2000}),
  row({id:'o3',orderProductName:'Noodles',nameDiffers:true,mark:'DONE'}),
 ],[extra()]);
 assert.deepEqual(list.items.map(i=>i.name),['Chicken thigh','Rice','Noodles','Soy sauce 5L']);
 assert.equal(list.items[0].problems[0],'Billed £42.00 each, agreed price £38.50');
 assert.equal(list.items[1].problems[0],'Quantity: ordered 4, received 3, billed 4 cases. Staff reported: missing 1');
 assert.match(list.items[2].problems[0],/code or name/);
 assert.equal(list.items[3].problems[0],'On the invoice but not on the order: billed 2 bottles at £12.00');
 assert.equal(list.openCount,3);assert.equal(list.acceptedCount,1);assert.equal(list.estimatePence,1400+2000+2400);
});
test('accepted problems stay listed but leave the claim estimate',()=>{
 const list=invoiceIssueList([row({priceDiffers:true,receivePrice:42,mark:'DONE',creditEstimatePence:1400})],[extra({mark:'DONE',matchedOpt:{name:'Soy sauce'}})]);
 assert.equal(list.openCount,0);assert.equal(list.estimatePence,0);assert.equal(list.items.length,2);
 assert.match(list.items[1].problems[0],/matched to supplier item Soy sauce/);
});
test('large or HEIC phone photos are converted before upload; PDFs and small JPEGs are left alone',()=>{
 assert.equal(needsPhotoShrink({type:'image/jpeg',size:5*1024*1024}),true);
 assert.equal(needsPhotoShrink({type:'image/heic',size:900000}),true);
 assert.equal(needsPhotoShrink({type:'image/jpeg',size:900000}),false);
 assert.equal(needsPhotoShrink({type:'application/pdf',size:5*1024*1024}),false);
});
