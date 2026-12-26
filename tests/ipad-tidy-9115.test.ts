import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cutoffCountdown} from '../utils/deliveryScheduler.ts';
import {orderByText} from '../app/htos/orderByNote.ts';
import {showsEmailLabel,followsUpMinimum} from '../app/htos/historyFilters.ts';
import {translate} from '../app/htos/i18n.ts';

const supplier:any={id:'s',name:'Supplier',active:true,deliveryRules:{},deliverySlots:{default:{AM:{enabled:true,cutoff:'23:59',daysBefore:1},PM:{enabled:false,cutoff:'11:00',daysBefore:0}}}};
const t=(text:string,vars?:any)=>translate(text,vars,'en');
const note=(date:string,now:string)=>orderByText(cutoffCountdown(supplier,'b',date,'AM',new Date(now))!,t);

test('the order-by note is short, and shows the time left only in the last two hours',()=>{
 assert.equal(note('2026-12-30','2026-12-29T12:00:00Z'),'Order by 23:59 today');
 assert.equal(note('2026-12-31','2026-12-29T12:00:00Z'),'Order by 23:59 tomorrow');
 assert.match(note('2027-01-02','2026-12-30T12:00:00Z'),/^Order by 23:59 Fri 1 Jan$/);
 assert.match(note('2026-12-30','2026-12-29T23:00:00Z'),/^Order within 59m/);
});

test('order rows label only emails that need attention',()=>{
 const o=(emailStatus:any,status:any='PLACED',archived=false)=>showsEmailLabel({emailStatus,status,archived});
 assert.equal(o('SENT'),false);
 for(const s of ['FAILED','PARTIAL','UNCERTAIN','PENDING','OFFLINE_MANUAL',undefined])assert.equal(o(s),true,String(s));
 assert.equal(o('FAILED','CANCELLED'),false);assert.equal(o('FAILED','PLACED',true),false);
});

test('minimum follow-up is for managers, not staff',()=>{
 assert.ok(['CREATOR','GM','MANAGER'].every(followsUpMinimum));assert.equal(followsUpMinimum('STAFF'),false);
});

test('a scan sent straight from Send uses the current delivery-note tick, not the first one',()=>{
 const source=readFileSync(new URL('../app/htos/StaffScanCapture.tsx',import.meta.url),'utf8');
 assert.match(source,/const docKind=kindRef\.current/);assert.match(source,/upload\(scan\.pdf,docKind\)/);
});
