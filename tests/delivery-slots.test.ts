import test from 'node:test';
import assert from 'node:assert/strict';
import {cutoffCountdown,deliveryOptions,describeDeliveryRules,openDeliverySlots,slotsFromNote,validateDeliveryDate,withDeliverySlot} from '../utils/deliveryScheduler.ts';
import {mobileDeliveryDates} from '../app/htos/mobileDeliveryDates.ts';
import {orderWithoutPrices} from '../shared/price-visibility.ts';
import type {Supplier} from '../types.ts';

// Owner's example (10 Dec 2026): morning delivery closes 23:59 the day before, afternoon delivery closes 11:00 the same day.
const supplier:Supplier={id:'s',name:'Sample',email:'s@example.invalid',active:true,deliveryRules:{},deliverySchedules:{default:'Morning Delivery:23:59 , Afternoon Delivery:11:00'},
 deliverySlots:{default:{AM:{enabled:true,cutoff:'23:59',daysBefore:1},PM:{enabled:true,cutoff:'11:00',daysBefore:0}}}};
const at=(iso:string)=>new Date(iso);

test('before 11:00 staff can order PM delivery for today',()=>{
 const now=at('2026-12-10T10:30:00Z');// Thursday, London = UTC in December
 assert.deepEqual(openDeliverySlots('2026-12-10',supplier,'b',now).map(s=>s.slot),['PM']);
 assert.equal(validateDeliveryDate('2026-12-10',supplier,'b',now,'PM').valid,true);
 assert.equal(validateDeliveryDate('2026-12-10',supplier,'b',now,'AM').valid,false);
 assert.equal(deliveryOptions(supplier,'b',now)[0].label,'Today, Thu 10 Dec · Afternoon (PM)');
 assert.equal(mobileDeliveryDates(supplier,'b',now)[0].value,'2026-12-10');
});

test('after 11:00 the earliest delivery is tomorrow morning, and the PM choice is refused on save',()=>{
 const now=at('2026-12-10T11:00:00Z');
 assert.deepEqual(openDeliverySlots('2026-12-10',supplier,'b',now),[]);
 const refused=validateDeliveryDate('2026-12-10',supplier,'b',now,'PM');
 assert.equal(refused.valid,false);assert.match(refused.error!,/closed at 11:00.*Tomorrow, Fri 11 Dec · Morning \(AM\)/);
 assert.equal(deliveryOptions(supplier,'b',now)[0].label,'Tomorrow, Fri 11 Dec · Morning (AM)');
});

test('the morning cut-off is 23:59 the day before',()=>{
 assert.equal(validateDeliveryDate('2026-12-11',supplier,'b',at('2026-12-10T23:58:00Z'),'AM').valid,true);
 assert.equal(validateDeliveryDate('2026-12-11',supplier,'b',at('2026-12-10T23:59:00Z'),'AM').valid,false);
 assert.equal(validateDeliveryDate('2026-12-11',supplier,'b',at('2026-12-10T23:59:00Z'),'PM').valid,true);
});

test('London summer time is used for cut-offs',()=>{
 // 09:30 UTC in July is 10:30 in London: still before 11:00.
 assert.equal(validateDeliveryDate('2026-07-02',supplier,'b',at('2026-07-02T09:30:00Z'),'PM').valid,true);
 assert.equal(validateDeliveryDate('2026-07-02',supplier,'b',at('2026-07-02T10:05:00Z'),'PM').valid,false);
});

test('delivery days, bank holidays and branch times still apply',()=>{
 const branch:Supplier={...supplier,deliveryRules:{b:[1,3,5]},deliverySlots:{...supplier.deliverySlots,b:{PM:{enabled:true,cutoff:'09:00',daysBefore:0}}}};
 const now=at('2026-12-09T08:00:00Z');// Wednesday
 assert.deepEqual(openDeliverySlots('2026-12-09',branch,'b',now).map(s=>s.slot),['PM']);
 assert.equal(validateDeliveryDate('2026-12-10',branch,'b',now,'PM').valid,false);// Thursday is not a delivery day
 assert.equal(validateDeliveryDate('2026-12-09',branch,'b',now,'AM').valid,false);// branch has no AM delivery
 assert.equal(validateDeliveryDate('2026-12-09',branch,'other',now,'AM').valid,false);// other branches use the default: AM closed last night
 assert.equal(validateDeliveryDate('2026-12-25',supplier,'b',at('2026-12-24T09:00:00Z'),'AM').valid,false);
});

test('suppliers without delivery times keep the single next-day cut-off and no same-day delivery',()=>{
 const legacy:Supplier={...supplier,deliverySlots:undefined};
 const now=at('2026-12-10T10:30:00Z');
 assert.equal(validateDeliveryDate('2026-12-10',legacy,'b',now).valid,false);
 assert.equal(validateDeliveryDate('2026-12-11',legacy,'b',now).valid,true);
 assert.match(describeDeliveryRules(legacy),/One delivery time: order by Midnight \(23:59\) for delivery the next day/);
 // Switched-off slots also fall back to the old rule.
 const off:Supplier={...supplier,deliverySlots:{default:{AM:{enabled:false,cutoff:'23:59',daysBefore:1}}}};
 assert.equal(validateDeliveryDate('2026-12-10',off,'b',now).valid,false);
});

test('countdown, plain-English summary and note reader',()=>{
 const c=cutoffCountdown(supplier,'b','2026-12-10','PM',at('2026-12-10T10:00:00Z'))!;
 assert.equal(c.text,'Order within 1h 0m for this delivery (cut-off 11:00 today).');assert.equal(c.urgency,'APPROACHING');
 assert.equal(cutoffCountdown(supplier,'b','2026-12-10','PM',at('2026-12-10T10:45:00Z'))!.urgency,'URGENT');
 assert.equal(cutoffCountdown(supplier,'b','2026-12-10','PM',at('2026-12-10T11:30:00Z'))!.urgency,'PASSED');
 assert.equal(describeDeliveryRules(supplier),'Morning (AM) delivery: order by 23:59 the day before · Afternoon (PM) delivery: order by 11:00 the same day');
 assert.deepEqual(slotsFromNote('Morning Delivery:23:59 , Afternoon Delivery:11:00'),supplier.deliverySlots!.default);
 assert.equal(slotsFromNote('Order by 10pm'),null);
});

test('the slot is shown with the date and survives the no-prices view',()=>{
 assert.equal(withDeliverySlot('10 Dec 2026','PM'),'10 Dec 2026 · PM');
 assert.equal(withDeliverySlot('10 Dec 2026','AM',true),'10 Dec 2026 · Morning (AM)');
 assert.equal(withDeliverySlot('10 Dec 2026',undefined),'10 Dec 2026');
 assert.equal(orderWithoutPrices({id:'o',deliveryDate:'2026-12-10',deliverySlot:'PM',items:[],manualItems:[]}).deliverySlot,'PM');
});

test('AM applies at every branch; an unticked branch only loses PM',()=>{
 const now=at('2026-12-10T10:30:00Z');
 for(const entry of [{PM:{enabled:false,cutoff:'11:00',daysBefore:0}},{AM:{enabled:false,cutoff:'22:00',daysBefore:1},PM:{enabled:false,cutoff:'11:00',daysBefore:0}}]){
  const chosen:Supplier={...supplier,deliverySlots:{...supplier.deliverySlots,ealing:entry as any}};
  assert.equal(validateDeliveryDate('2026-12-10',chosen,'ealing',now,'PM').valid,false);
  assert.equal(validateDeliveryDate('2026-12-11',chosen,'ealing',now,'AM').valid,true);
  assert.equal(validateDeliveryDate('2026-12-11',chosen,'ealing',now,'PM').valid,false);
  assert.equal(describeDeliveryRules(chosen,'ealing'),'Morning (AM) delivery: order by 23:59 the day before');
  assert.equal(validateDeliveryDate('2026-12-10',chosen,'brunswick',now,'PM').valid,true);
 }
 // Own times still override slot by slot.
 const own:Supplier={...supplier,deliverySlots:{...supplier.deliverySlots,putney:{PM:{enabled:true,cutoff:'09:00',daysBefore:0}}}};
 assert.equal(validateDeliveryDate('2026-12-10',own,'putney',now,'PM').valid,false);
 assert.equal(validateDeliveryDate('2026-12-11',own,'putney',now,'AM').valid,true);
});
