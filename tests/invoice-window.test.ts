import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canUseInvoiceWindow,openInvoiceWindow} from '../app/htos/InvoiceViewer.tsx';

// 30 Dec 2026 (owner): Enlarge opens the invoice in its own large window on a computer.
const fakeWindow=(width:number,coarse=false,blocked=false)=>{
 const opened:any[]=[];
 const popupDoc={title:'',head:{children:[] as any[],querySelectorAll:()=>[],appendChild(n:any){this.children.push(n);}},body:{innerHTML:'old',className:''}};
 const w:any={innerWidth:width,matchMedia:(q:string)=>({matches:coarse&&q.includes('coarse')}),screen:{availWidth:1920,availHeight:1040,availLeft:0,availTop:0},
  document:{querySelectorAll:()=>[]},open:(...a:any[])=>{opened.push(a);return blocked?null:{document:popupDoc};}};
 return {w,opened,popupDoc};
};
test('a separate window is used on computer screens only',()=>{
 assert.equal(canUseInvoiceWindow(fakeWindow(1440).w),true);
 assert.equal(canUseInvoiceWindow(fakeWindow(800).w),false,'phone or small window enlarges in place');
 assert.equal(canUseInvoiceWindow(fakeWindow(1280,true).w),false,'touch tablet enlarges in place');
});
test('the window opens on the right, large, reused by name, with a clean page',()=>{
 const f=fakeWindow(1440),win=openInvoiceWindow('Invoice – HTOS',f.w);
 assert.ok(win);const [url,name,features]=f.opened[0];
 assert.equal(url,'');assert.equal(name,'htos-invoice-window');
 assert.match(features,/popup=yes,width=1056,height=1040,left=864,top=0/);
 assert.equal(f.popupDoc.title,'Invoice – HTOS');assert.equal(f.popupDoc.body.innerHTML,'');assert.equal(f.popupDoc.body.className,'ic-window-body');
});
test('a blocked window returns nothing so the panel enlarges in place',()=>{
 assert.equal(openInvoiceWindow('x',fakeWindow(1440,false,true).w),null);
});
