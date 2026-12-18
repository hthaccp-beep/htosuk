/**
 * 18 Dec 2026 (owner: "AI should read through all the detail and list down any issue"): the invoice-wide
 * checks, shown at the top of the Check result next to the item problems, so nothing hides in another panel.
 * Wrong supplier/branch and duplicate invoice already have their own red warning there, so they are not repeated.
 */
export type InvoiceCheckTarget='TOTALS'|'READING';
export interface InvoiceLevelCheck {id:string;text:string;target:InvoiceCheckTarget}

const money=(p:number)=>'£'+(Math.abs(p)/100).toFixed(2);

/** AI notes in plain words. Notes about supplier/branch identity are left out: they have their own warning. */
const aiNotes:[RegExp,string][]=[
 [/No readable order reference/i,'The AI found no order number on the invoice. Check it is for this order.'],
 [/another or unrecognised order reference|Multiple order references/i,'The invoice mentions more than one order. Check which items belong to this order.'],
 [/not a confirmed invoice/i,'This looks like a delivery note, not an invoice. Ask the supplier for the invoice if prices are missing.'],
 [/uploaded as a delivery note/i,'The file was uploaded as a delivery note but reads like an invoice.'],
 [/currency and net\/VAT price basis/i,'The AI is not sure if prices include VAT. Check the price column on the invoice.'],
 [/Preprinted product list/i,'The invoice is a preprinted product list. Check each row lines up with the right item.'],
 [/Document-wide discount or charge/i,'The invoice has a discount or delivery charge. Check the Charges / discounts box.'],
 [/printed subtotal and adjustment/i,'The printed subtotal and discount do not add up to the net total.'],
];
export function plainAiNotes(warnings:string[]|undefined):string[]{
 const out:string[]=[];
 for(const w of warnings||[])for(const [match,text] of aiNotes)if(match.test(w)&&!out.includes(text))out.push(text);
 return out;
}

export function invoiceLevelChecks(input:{
 hasDraft:boolean;
 reference:string;
 date:string;
 netPence?:number;
 vatPence?:number;
 grossPence?:number;
 /** Ordered + extra lines + charges, when every billed line is known. */
 linesPence?:number;
 aiWarnings?:string[];
}):InvoiceLevelCheck[]{
 const checks:InvoiceLevelCheck[]=[];
 if(!input.reference.trim())checks.push({id:'reference',text:'Invoice number is missing.',target:'TOTALS'});
 if(!input.date.trim())checks.push({id:'date',text:'Invoice date is missing.',target:'TOTALS'});
 if(input.netPence==null)checks.push({id:'net',text:'Invoice net total is missing.',target:'TOTALS'});
 if(input.grossPence==null)checks.push({id:'gross',text:'Invoice gross total is missing.',target:'TOTALS'});
 if(input.netPence!=null&&input.grossPence!=null&&input.netPence+(input.vatPence||0)!==input.grossPence)
  checks.push({id:'vat',text:`Net ${money(input.netPence)} + VAT ${money(input.vatPence||0)} does not equal the gross ${money(input.grossPence)}.`,target:'TOTALS'});
 if(input.netPence!=null&&input.linesPence!=null&&input.linesPence!==input.netPence){
  const diff=input.netPence-input.linesPence;
  checks.push({id:'lines',text:`The items add up to ${money(input.linesPence)}, but the invoice net is ${money(input.netPence)} (${money(diff)} ${diff>0?'more':'less'}).`,target:'TOTALS'});
 }
 if(input.hasDraft)for(const [i,text] of plainAiNotes(input.aiWarnings).entries())checks.push({id:'ai-'+i,text,target:'READING'});
 return checks;
}
