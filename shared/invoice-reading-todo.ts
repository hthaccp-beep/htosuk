/**
 * Turns the reading's warnings into a short, numbered action plan in plain English.
 * "todo" items need someone to do something; "info" items are for awareness only.
 */
export type ReadingTodoJump='UPLOAD'|'ITEMS'|'TOTALS';
export interface ReadingTodoItem {kind:'todo'|'info';action:string;why:string;jump?:ReadingTodoJump;button?:string}

interface Rule {test:RegExp;item:(deliveryNote:boolean)=>ReadingTodoItem}
const rules:Rule[]=[
 {test:/^This is not a confirmed invoice/,item:()=>({kind:'todo',action:'Upload the supplier invoice when it arrives.',why:'This is a delivery note. It proves what arrived, but prices are only checked against the invoice.',jump:'UPLOAD',button:'Upload invoice'})},
 {test:/^Document was uploaded as a delivery note/,item:()=>({kind:'todo',action:'Confirm this document is the invoice.',why:'It was uploaded as a delivery note but reads like an invoice. Upload it again as an invoice if so.',jump:'UPLOAD',button:'Upload as invoice'})},
 {test:/^Different supplier or branch on the document/,item:()=>({kind:'todo',action:'Check this is the right invoice.',why:'The supplier or branch printed on the document is different from this order. It may belong to another supplier or branch.'})},
 {test:/^Supplier's own order number/,item:()=>({kind:'info',action:'The supplier\'s own order number is on the document.',why:'It is kept for information only. Items are matched by product, not by that number.'})},
 {test:/^Confirm supplier and branch/,item:()=>({kind:'todo',action:'Check the supplier and branch printed on the document.',why:'The names on the document do not exactly match this order. Make sure it is the right delivery.'})},
 {test:/another or unrecognised order reference|^Multiple order references/,item:()=>({kind:'todo',action:'Match each row to the right order.',why:'The document mentions another order number, so some rows may belong to a different order.',jump:'ITEMS',button:'Go to items'})},
 {test:/^No readable order reference/,item:d=>({kind:d?'info':'todo',action:d?'No order number was found on the document.':'Check the order number on the document.',why:d?'Fine for a delivery note. Check it on the invoice.':'No order number could be read. Check it matches this order.'})},
 {test:/^Confirm currency and net\/VAT/,item:d=>({kind:d?'info':'todo',action:d?'Price basis to be checked on the invoice.':'Check prices are in £ and before VAT.',why:d?'Not needed for a delivery note.':'The reading could not confirm the currency or whether prices include VAT.',...(d?{}:{jump:'TOTALS' as const,button:'Go to totals'})})},
 {test:/^Invoice reference or date needs review/,item:d=>({kind:d?'info':'todo',action:d?'Invoice number and date come with the invoice.':'Type the invoice number and date from the document.',why:d?'A delivery note does not have them.':'They could not be read clearly.',...(d?{}:{jump:'TOTALS' as const,button:'Go to totals'})})},
 {test:/^Totals are missing|^Net plus VAT|^Printed line amounts|^Some line amounts|^The printed subtotal/,item:d=>({kind:d?'info':'todo',action:d?'Totals will be checked on the invoice.':'Check the totals against the original.',why:d?'Not needed for a delivery note.':'The printed totals do not add up or could not be read.',...(d?{}:{jump:'TOTALS' as const,button:'Go to totals'})})},
 {test:/^Preprinted product list/,item:()=>({kind:'todo',action:'Check each row lines up with the right product.',why:'The supplier uses a pre-printed product list, so rows can be misread by one line.',jump:'ITEMS',button:'Go to items'})},
 {test:/^Document-wide discount or charge/,item:()=>({kind:'todo',action:'Decide how the discount or extra charge applies.',why:'The document has one discount or charge for the whole order.',jump:'TOTALS',button:'Go to totals'})},
 {test:/^Some ordered items have no document match/,item:()=>({kind:'todo',action:'Check the ordered items that are not on this document.',why:'Ask the branch if they arrived. Not being listed does not prove they were out of stock.',jump:'ITEMS',button:'Go to items'})},
];

export function readingTodo(warnings:string[],deliveryNote:boolean):ReadingTodoItem[]{
 const seen=new Set<string>();
 const items:ReadingTodoItem[]=[];
 for(const w of warnings){
  const rule=rules.find(r=>r.test.test(w.trim()));
  const item=rule?rule.item(deliveryNote):{kind:'info' as const,action:'Note from the reading',why:w.trim()};
  const key=item.action+'|'+item.why;
  if(seen.has(key))continue;
  seen.add(key);items.push(item);
 }
 // Things to do first, then notes; the original order is kept inside each group.
 return [...items.filter(i=>i.kind==='todo'),...items.filter(i=>i.kind==='info')];
}
