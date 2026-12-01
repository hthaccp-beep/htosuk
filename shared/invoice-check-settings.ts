/** Owner-set rules for the invoice check. Stored in settings/invoice_check. */
export interface InvoiceCheckSettings {
 /** Price differences up to this many pence per unit are treated as rounding. */
 priceTolerancePence:number;
 /** Or up to this percent of the agreed price, whichever is larger. */
 priceTolerancePercent:number;
 /** Approve an invoice automatically when Accounts opens it and everything matches. */
 autoApprove:boolean;
}

export const defaultInvoiceCheckSettings:InvoiceCheckSettings={priceTolerancePence:2,priceTolerancePercent:0,autoApprove:false};

export function sanitiseInvoiceCheckSettings(value:any):InvoiceCheckSettings{
 const pence=Number(value?.priceTolerancePence),percent=Number(value?.priceTolerancePercent);
 return {
  priceTolerancePence:Number.isFinite(pence)&&pence>=0&&pence<=100?Math.round(pence):defaultInvoiceCheckSettings.priceTolerancePence,
  priceTolerancePercent:Number.isFinite(percent)&&percent>=0&&percent<=10?Math.round(percent*10)/10:defaultInvoiceCheckSettings.priceTolerancePercent,
  autoApprove:value?.autoApprove===true,
 };
}

/** The allowed difference in pence per unit for this agreed price. */
export function priceTolerancePenceFor(agreedPrice:number,settings:Pick<InvoiceCheckSettings,'priceTolerancePence'|'priceTolerancePercent'>){
 return Math.max(settings.priceTolerancePence,Math.floor(agreedPrice*100*settings.priceTolerancePercent/100));
}

/** True when the billed price differs from the agreed price only by the allowed rounding. */
export function withinPriceTolerance(agreedPrice:number,billedPrice:number,settings:Pick<InvoiceCheckSettings,'priceTolerancePence'|'priceTolerancePercent'>){
 const diff=Math.abs(Math.round(billedPrice*100)-Math.round(agreedPrice*100));
 return diff>0&&diff<=priceTolerancePenceFor(agreedPrice,settings);
}
