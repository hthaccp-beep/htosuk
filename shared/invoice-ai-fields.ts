import type {ExtractedInvoice} from './invoice-extraction.ts';

/** 18 Dec 2026: each invoice detail box says whether the AI filled it, so Accounts know what to check. */
export type AiFieldMark='AI'|'CHANGED'|'NOT_READ';
export type AiField='reference'|'date'|'net'|'vat'|'gross'|'adjustment';
export interface AiFieldInputs {reference:string;date:string;net:string;vat:string;gross:string;adjustment:string}

/** dd/mm/yyyy, d.m.yy or yyyy-mm-dd into yyyy-mm-dd; null when it is not a clear date. */
export function isoInvoiceDate(raw:string|null|undefined):string|null{
 const text=String(raw||'').trim();
 let m=text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
 if(m)return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
 m=text.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/);
 if(!m)return null;
 const year=m[3].length===2?'20'+m[3]:m[3];
 return `${year}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;
}
const pence=(v:string|number|null|undefined)=>{if(v===null||v===undefined||String(v).trim()==='')return null;const n=Number(v);return Number.isFinite(n)?Math.round(n*100):null;};

export function aiFieldMarks(extracted:Pick<ExtractedInvoice,'reference'|'date'|'net'|'vat'|'gross'|'adjustment'>|null|undefined,inputs:AiFieldInputs):Partial<Record<AiField,AiFieldMark>>{
 if(!extracted)return {};
 const marks:Partial<Record<AiField,AiFieldMark>>={};
 const text=(field:'reference'|'date',ai:string|null,typed:string)=>{
  if(!ai){marks[field]='NOT_READ';return;}
  if(!typed.trim())return;
  marks[field]=ai.trim().toLowerCase()===typed.trim().toLowerCase()?'AI':'CHANGED';
 };
 text('reference',extracted.reference,inputs.reference);
 text('date',isoInvoiceDate(extracted.date),inputs.date);
 for(const field of ['net','vat','gross','adjustment'] as const){
  const ai=pence(extracted[field]),typed=pence(inputs[field]);
  if(ai===null){if(field!=='adjustment')marks[field]='NOT_READ';continue;}
  if(field==='adjustment'&&ai===0)continue;
  if(typed===null)continue;
  marks[field]=ai===typed?'AI':'CHANGED';
 }
 return marks;
}

export function aiFieldHint(mark:AiFieldMark|undefined,ai?:string|number|null){
 if(mark==='AI')return 'Filled by AI: please check against the invoice.';
 if(mark==='CHANGED')return ai!=null&&ai!==''?`Changed by you (AI read ${ai}).`:'Changed by you.';
 if(mark==='NOT_READ')return 'AI could not read this: type it from the invoice.';
 return undefined;
}
