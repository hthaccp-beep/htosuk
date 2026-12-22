/**
 * Snap first (owner, 22 Dec 2026): which open order does an invoice photo belong to?
 * Uses what the AI read from the top of the invoice (supplier, delivery address, order numbers, date)
 * and the branch's own open orders. A suggestion only: staff always confirm with a tap.
 */
export interface MatchIdentity {supplier:string|null;customerName?:string|null;branch?:string|null;date?:string|null;orderReferences?:string[]}
export interface MatchOrder {id:string;supplierName:string;branchName:string;deliveryDate?:string;createdAt?:string}
export interface RankedOrder<T extends MatchOrder=MatchOrder> {order:T;score:number;reasons:string[]}

const STOP=new Set(['ltd','limited','plc','llp','co','company','the','and','uk','foods','food','trading','group','international','wholesale','wholesalers','supplies','supplier','services','inc']);
export function nameTokens(v:string|null|undefined){
 return (v||'').toLowerCase().replace(/\b([a-z])\s*(?:&|\+|and)\s*([a-z])\b/g,'$1$2').replace(/&/g,' and ').replace(/[^a-z0-9\u00c0-\u024f\u4e00-\u9fff]+/g,' ').split(' ').filter(t=>t.length>1&&!STOP.has(t));
}
/** 0 to 1: how much of the shorter name is found in the longer one (word by word, or as one run of letters). */
export function nameSimilarity(a:string|null|undefined,b:string|null|undefined){
 const x=nameTokens(a),y=nameTokens(b);if(!x.length||!y.length)return 0;
 const joinX=x.join(''),joinY=y.join('');
 if(joinX===joinY)return 1;
 if(joinX.length>=4&&joinY.includes(joinX)||joinY.length>=4&&joinX.includes(joinY))return 0.9;
 const [short,long]=x.length<=y.length?[x,y]:[y,x];
 const hits=short.filter(t=>long.some(u=>u===t||t.length>=4&&(u.startsWith(t)||t.startsWith(u)))).length;
 return hits/short.length;
}
const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
/** Reads common UK invoice dates: 2026-12-18, 18/12/2026, 18-12-26, 18 Dec 2026. Returns YYYY-MM-DD or null. */
export function invoiceDateKey(v:string|null|undefined):string|null{
 const s=(v||'').trim().toLowerCase();if(!s)return null;
 let m=s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);if(m)return iso(+m[1],+m[2],+m[3]);
 m=s.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);if(m)return iso(+m[3]<100?2000+ +m[3]:+m[3],+m[2],+m[1]);
 m=s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?,?\s+(\d{2,4})/);if(m&&MONTHS.includes(m[2]))return iso(+m[3]<100?2000+ +m[3]:+m[3],MONTHS.indexOf(m[2])+1,+m[1]);
 return null;
}
function iso(y:number,mo:number,d:number){if(mo<1||mo>12||d<1||d>31||y<2000||y>2100)return null;return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;}
const days=(a:string,b:string)=>Math.round(Math.abs(Date.parse(a+'T00:00:00Z')-Date.parse(b.slice(0,10)+'T00:00:00Z'))/86400000);

export function rankOrdersForInvoice<T extends MatchOrder>(identity:MatchIdentity|null,orders:T[]):RankedOrder<T>[]{
 const refs=(identity?.orderReferences||[]).map(r=>r.toUpperCase().replace(/[^A-Z0-9]/g,'')).filter(r=>r.length>=6);
 const date=invoiceDateKey(identity?.date);
 const ranked=orders.map(order=>{
  let score=0;const reasons:string[]=[];
  if(identity){
   const supplier=nameSimilarity(identity.supplier,order.supplierName);
   if(supplier>=0.5){score+=Math.round(60*supplier);reasons.push('supplier');}
   const short=order.id.slice(0,8).toUpperCase(),full=order.id.toUpperCase().replace(/[^A-Z0-9]/g,'');
   if(refs.some(r=>r.includes(short)||full.includes(r))){score+=50;reasons.push('order number');}
   const branch=Math.max(nameSimilarity(identity.branch,order.branchName),nameSimilarity(identity.customerName,order.branchName));
   if(branch>=0.5){score+=Math.round(15*branch);reasons.push('branch');}
   const when=order.deliveryDate||order.createdAt;
   if(date&&when){const gap=days(date,when);if(gap===0){score+=15;reasons.push('date');}else if(gap===1){score+=10;reasons.push('date');}else if(gap<=3)score+=5;}
  }
  return {order,score,reasons};
 });
 // Ties (or no AI reading): the delivery nearest today first, then the newest order.
 return ranked.sort((a,b)=>b.score-a.score||String(b.order.deliveryDate||'').localeCompare(String(a.order.deliveryDate||''))||String(b.order.createdAt||'').localeCompare(String(a.order.createdAt||'')));
}
/** The top order is suggested only when the supplier matched and nothing else comes close. */
export function confidentMatch<T extends MatchOrder>(ranked:RankedOrder<T>[]):RankedOrder<T>|null{
 const [first,second]=ranked;
 if(!first||!first.reasons.includes('supplier')&&!first.reasons.includes('order number')||first.score<45)return null;
 if(second&&second.score>first.score-10)return null;
 return first;
}
