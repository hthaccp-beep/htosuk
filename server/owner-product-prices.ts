import {canSetPricesDirectly} from '../shared/new-product-pricing.ts';

type PriceSource={source:string;reason:string;fileSource?:any};
const BULK_EDIT:PriceSource={source:'OWNER_BULK_EDIT',reason:'Owner confirmed bulk product changes'};

/**
 * Apply reviewed owner or GM prices immediately, with an immutable audit history.
 * Shared by Bulk edit and supplier file / CSV imports. A notice flagged
 * clearCasePrice / clearPackPrice removes that price (the update holds null,
 * which the writer turns into a field delete).
 */
export function applyOwnerProductPrices(user:any,body:any,products:any[],plan:{updates:any[];notices:any[]},from:PriceSource=BULK_EDIT){
 const history:any[]=[];
 if(!canSetPricesDirectly(user))return history;
 for(const notice of plan.notices){
  const old=products.find(p=>p.id===notice.productId);
  let update=plan.updates.find(u=>u.id===old.id);
  if(!update){update={id:old.id,changes:{},before:{}};plan.updates.push(update);}
  const record:any={id:`ph_${notice.id}`,productId:old.id,productName:notice.productName,itemCode:notice.itemCode,supplierId:old.supplierId,supplierName:body.supplierName||old.supplierId,effectiveDate:notice.effectiveDate,detectedDate:notice.detectedDate,approvedAt:notice.detectedDate,approvedByUserId:user.id,approvedByUserName:user.displayName||user.id,status:'ACTIVE',source:from.source,changeType:'PRICE_UPDATE',reason:from.reason,...(from.fileSource!==undefined?{fileSource:from.fileSource}:{})};
  for(const [field,previous,next,clear,removed] of [['casePrice','previousCasePrice','newCasePrice','clearCasePrice','removedCasePrice'],['packPrice','previousPackPrice','newPackPrice','clearPackPrice','removedPackPrice']]){
   if(old[field]!==undefined)record[previous]=old[field];
   if(notice[clear]&&old[field]!=null){record[removed]=true;update.changes[field]=null;update.before[field]=old[field];}
   else if(notice[next]!==undefined){record[next]=notice[next];if(notice[next]!==old[field]){update.changes[field]=notice[next];update.before[field]=old[field]??null;}}
  }
  history.push(record);
 }
 plan.notices=[];
 return history;
}
