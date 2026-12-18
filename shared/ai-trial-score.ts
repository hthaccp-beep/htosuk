import type {ExtractedInvoice} from './invoice-extraction';

/**
 * 18 Dec 2026: scores an AI reading of an invoice against figures a person has checked, so the owner can
 * see which AI reads Hare & Tortoise invoices better. Pure: no database, no AI.
 */
export interface CheckedFigures {reference:string;date:string;netPence?:number;vatPence?:number;grossPence?:number;lines:{name:string;quantity?:number;price?:number}[]}
export interface TrialCheck {label:string;expected:string;found:string;ok:boolean}
export interface TrialScore {checked:number;correct:number;percent:number|null;checks:TrialCheck[]}

const ref=(v:unknown)=>String(v??'').toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/^0+/,'');
const money=(p?:number|null)=>p==null?'—':'£'+(p/100).toFixed(2);
const pence=(v:number|null|undefined)=>v==null||!Number.isFinite(v)?null:Math.round(v*100);
const near=(a:number|null|undefined,b:number|null|undefined,tol:number)=>a!=null&&b!=null&&Math.abs(a-b)<=tol;

export function scoreReading(draft:ExtractedInvoice|null|undefined,truth:CheckedFigures):TrialScore{
 const checks:TrialCheck[]=[],add=(label:string,expected:string,found:string,ok:boolean)=>checks.push({label,expected,found,ok});
 if(truth.reference)add('Invoice number',truth.reference,draft?.reference||'—',!!draft&&ref(draft.reference)===ref(truth.reference));
 if(truth.date)add('Invoice date',truth.date,draft?.date||'—',!!draft&&draft.date===truth.date);
 for(const [label,want,got] of [['Net total',truth.netPence,pence(draft?.net)],['VAT',truth.vatPence,pence(draft?.vat)],['Invoice total',truth.grossPence,pence(draft?.gross)]] as const)
  if(want!=null)add(label,money(want),money(got),near(want,got,1));
 // Each checked item must appear as a row with the same unit price (and quantity when checked). Rows are
 // matched by figures, not names, because suppliers print names differently from our product list.
 const rows=[...(draft?.rows||[])],used=new Set<number>();
 for(const line of truth.lines){
  if(line.price==null)continue;
  const i=rows.findIndex((r,j)=>!used.has(j)&&near(r.unitPrice,line.price!,0.005)&&(line.quantity==null||near(r.quantity,line.quantity,0.001)));
  if(i>=0)used.add(i);
  const r=i>=0?rows[i]:null;
  add(line.name,`${line.quantity??'?'} × £${line.price.toFixed(2)}`,r?`${r.quantity??'?'} × £${(r.unitPrice??0).toFixed(2)}`:'not found',i>=0);
 }
 const correct=checks.filter(c=>c.ok).length;
 return {checked:checks.length,correct,percent:checks.length?Math.round(correct*100/checks.length):null,checks};
}

/** Uses another AI's reading as the yardstick when no person has checked the invoice yet. */
export function figuresFromReading(draft:ExtractedInvoice):CheckedFigures{
 return {reference:draft.reference||'',date:draft.date||'',netPence:pence(draft.net)??undefined,vatPence:pence(draft.vat)??undefined,grossPence:pence(draft.gross)??undefined,
  lines:(draft.rows||[]).filter(r=>r.unitPrice!=null).map(r=>({name:r.description,quantity:r.quantity??undefined,price:r.unitPrice!}))};
}
