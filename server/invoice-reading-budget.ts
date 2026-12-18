import type {Environment} from '../shared/htos-config.ts';

/**
 * 18 Dec 2026: what one AI section may cost at most, held while it is read. A section really costs 1-5p (worst case about 6p)
 * (gpt-5.4-mini, at most 4,000 output tokens); the old 60p hold made a small allowance look used up.
 */
export const SECTION_RESERVE_PENCE=15;
/** The owner may set a monthly limit in Settings, up to this much. */
export const MAX_MONTHLY_ALLOWANCE_PENCE=10000;

/** A server-configured, explicitly approved stage. Never accept amounts from browser requests. */
export function invoiceBudgetConfig(env:Environment){
 const id=env.HTOS_INVOICE_READING_BUDGET_ID,raw=env.HTOS_INVOICE_READING_CAP_PENCE,approval=env.HTOS_INVOICE_READING_BUDGET_APPROVAL;
 if(!id||!/^[\w-]{1,80}$/.test(id)||!raw||!/^\d{1,7}$/.test(raw)||!approval||!/^[\w .:-]{8,160}$/.test(approval))return null;
 const capPence=Number(raw);if(!Number.isSafeInteger(capPence)||capPence<1||capPence>1000000)return null;
 return {id,capPence,approval};
}

export type InvoiceBudgetConfig=NonNullable<ReturnType<typeof invoiceBudgetConfig>>;
/**
 * The approved limit: from the server settings, or (when only HTOS_INVOICE_READING_BUDGET_ID is set) the
 * limit already approved on that budget, carried over as the monthly limit.
 */
export async function resolveBudgetConfig(db:any,env:Environment):Promise<InvoiceBudgetConfig|null>{
 const config=invoiceBudgetConfig(env);if(config)return config;
 const id=env.HTOS_INVOICE_READING_BUDGET_ID;if(!id||!/^[\w-]{1,80}$/.test(id))return null;
 const legacy=(await db.collection('_invoice_read_jobs').doc('budget-'+id).get()).data();
 if(legacy?.approved!==true||!Number.isSafeInteger(legacy.capPence)||legacy.capPence<1||legacy.capPence>1000000)return null;
 return {id,capPence:legacy.capPence,approval:'Carried over from approved budget '+id};
}

/** London calendar month, e.g. 2026-12. The allowance starts again on the 1st (18 Dec 2026). */
export function allowanceMonth(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit'}).formatToParts(now);
 return `${parts.find(p=>p.type==='year')!.value}-${parts.find(p=>p.type==='month')!.value}`;
}
export const monthlyBudgetId=(id:string,now=new Date())=>`${id}-${allowanceMonth(now)}`;

/** The owner's monthly limit from Settings, or the server's configured limit when none is set. */
export async function monthlyLimitPence(db:any,config:NonNullable<ReturnType<typeof invoiceBudgetConfig>>){
 const saved=(await db.collection('settings').doc('invoice_ai_allowance').get()).data()?.monthlyLimitPence;
 return Number.isSafeInteger(saved)&&saved>=0&&saved<=MAX_MONTHLY_ALLOWANCE_PENCE?saved:config.capPence;
}

/**
 * This month's allowance, created on first use. A changed limit (owner in Settings, or the server setting)
 * applies to the current month straight away; what has been used is never reset or topped up.
 */
export async function ensureInvoiceReadingBudget(db:any,config:NonNullable<ReturnType<typeof invoiceBudgetConfig>>,now=new Date()){
 const capPence=await monthlyLimitPence(db,config),month=allowanceMonth(now);
 const ref=db.collection('_invoice_read_jobs').doc('budget-'+monthlyBudgetId(config.id,now));
 return db.runTransaction(async(tx:any)=>{
  const snap=await tx.get(ref);
  if(snap.exists){
   const budget=snap.data();
   if(budget.approved!==true||!Number.isSafeInteger(budget.allocatedPence)||budget.allocatedPence<0)throw new Error('Reading budget is not approved. No allowance was reset.');
   if(budget.capPence!==capPence){const next={...budget,capPence,limitChangedAt:now.toISOString()};tx.set(ref,next);return next;}
   return budget;
  }
  const budget={approved:true,capPence,allocatedPence:0,approval:config.approval,month,approvedAt:now.toISOString()};
  tx.set(ref,budget);return budget;
 });
}

/** Used / left this month, for Accounts and the owner. Never contacts the AI. */
export async function invoiceAllowanceSummary(db:any,config:ReturnType<typeof invoiceBudgetConfig>,now=new Date()){
 if(!config)return {configured:false as const};
 const limitPence=await monthlyLimitPence(db,config);
 const budget=(await db.collection('_invoice_read_jobs').doc('budget-'+monthlyBudgetId(config.id,now)).get()).data();
 const usedPence=Number.isSafeInteger(budget?.allocatedPence)?budget.allocatedPence:0;
 return {configured:true as const,month:allowanceMonth(now),limitPence,usedPence,leftPence:Math.max(0,limitPence-usedPence),serverLimitPence:config.capPence};
}

export async function saveMonthlyAllowance(db:any,uid:string,value:unknown){
 const pence=Number(value);
 if(!Number.isSafeInteger(pence)||pence<0||pence>MAX_MONTHLY_ALLOWANCE_PENCE)throw new Error(`Choose a monthly limit from £0 to £${MAX_MONTHLY_ALLOWANCE_PENCE/100}.`);
 await db.collection('settings').doc('invoice_ai_allowance').set({monthlyLimitPence:pence,updatedBy:uid,updatedAt:new Date().toISOString()});
 return pence;
}
