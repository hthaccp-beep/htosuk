import type {InvoiceCase,InvoiceCaseLine} from './invoice-case.ts';
import type {ExtractedInvoiceRow} from './invoice-extraction.ts';

/**
 * Accounts-confirmed supplier wording: "this supplier's printed name (or code) is our product X,
 * and their printed unit means the unit we ordered". Only an Accounts confirmation creates one.
 */
export interface InvoiceSupplierMemoryEntry {
 key:string;
 productId:string;
 orderUnit:string;
 invoiceUnit:string;
 wording:string;
 productName:string;
 by:string;
 at:string;
 /** Pack size Accounts confirmed: how many invoice units make one ordered unit (e.g. 20 Packet per Box). */
 perOrderUnit?:number;
 /** Accounts confirmed this supplier charges this item by weight (e.g. per kg) although HTOS orders it by count. */
 byWeight?:boolean;
}

/**
 * A name this supplier prints on its invoices, confirmed once by Accounts (19 Dec 2026), e.g.
 * "T & S Enterprises (London) Ltd" for the HTOS supplier "T&S Enterprise (Atariya)".
 */
export interface InvoiceSupplierNameEntry {key:string;name:string;by:string;at:string}
export const SUPPLIER_NAME_LIMIT=20;
/** 20 Dec 2026: how a supplier prints one of our branches ("Hare and Tortoise 4" = Kensington), confirmed by Accounts. */
export interface InvoiceBranchNameEntry {key:string;name:string;branchId:string;by:string;at:string}

export const SUPPLIER_MEMORY_LIMIT=600;

/** NFKC, lower case, letters and digits only, so "AVOCADO 牛油果" and "Avocado." compare by their Latin words. */
export function wordingKey(value:string|null|undefined){
 const text=(value||'').normalize('NFKC').toLowerCase();
 const latin=text.replace(/[^a-z0-9/.]+/g,' ').replace(/(?<![0-9])[./]|[./](?![0-9])/g,' ').trim().replace(/\s+/g,' ');
 const words=latin.split(' ').filter(Boolean).map(singular);
 if(words.length)return words.join(' ');
 // No Latin words at all: keep the original script so a Chinese-only name can still be remembered.
 return text.replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
}

function singular(word:string){
 if(word.length<=3||/\d/.test(word)||word.endsWith('ss'))return word;
 if(word.endsWith('ies'))return word.slice(0,-3)+'y';
 if(word.endsWith('oes'))return word.slice(0,-2);
 if(word.endsWith('s'))return word.slice(0,-1);
 return word;
}

/** Same product wording once supplier formatting (case, punctuation, translations, plurals) is ignored. */
export function sameWording(a:string|null|undefined,b:string|null|undefined){
 const x=wordingKey(a),y=wordingKey(b);
 return !!x&&x===y;
}

const unitKey=(value:string|null|undefined)=>{
 const u=(value||'').normalize('NFKC').trim().toLowerCase().replace(/\.$/,'');
 return ({boxes:'box',bx:'box',bags:'bag',cases:'case',cs:'case',packs:'pack',pk:'pack',pkt:'pack',units:'unit',pieces:'piece',pcs:'piece',pc:'piece',bottles:'bottle',kilograms:'kg',kilogram:'kg',kgs:'kg','unit unclear':''} as Record<string,string>)[u]??u;
};
export const sameUnit=(a:string|null|undefined,b:string|null|undefined)=>!!unitKey(a)&&unitKey(a)===unitKey(b);
export const invoiceUnitKey=unitKey;

export function memoryKeys(row:Pick<ExtractedInvoiceRow,'code'|'description'>){
 const keys:string[]=[];
 const code=(row.code||'').normalize('NFKC').trim().toLowerCase();
 if(code)keys.push('code:'+code);
 const words=wordingKey(row.description);
 if(words)keys.push('name:'+words);
 return keys;
}

export function supplierMemory(record:Pick<InvoiceCase,'extraction'>):InvoiceSupplierMemoryEntry[]{
 const list=(record.extraction as {supplierMemory?:unknown}).supplierMemory;
 return Array.isArray(list)?list.filter(validEntry):[];
}

function validEntry(e:any):e is InvoiceSupplierMemoryEntry{
 return !!e&&typeof e.key==='string'&&typeof e.productId==='string'&&typeof e.orderUnit==='string'&&typeof e.invoiceUnit==='string';
}

/** The remembered entry for this printed row and order line, if Accounts confirmed it before. */
export function rememberedFor(record:Pick<InvoiceCase,'extraction'>,row:Pick<ExtractedInvoiceRow,'code'|'description'|'unit'>,line:Pick<InvoiceCaseLine,'productId'|'unit'>){
 const keys=memoryKeys(row);
 return supplierMemory(record).find(e=>keys.includes(e.key)&&e.productId===line.productId&&e.orderUnit===line.unit&&e.invoiceUnit===unitKey(row.unit));
}

export function rememberWording(list:InvoiceSupplierMemoryEntry[],row:Pick<ExtractedInvoiceRow,'code'|'description'|'unit'>,line:Pick<InvoiceCaseLine,'productId'|'unit'|'name'>,by:string,at:string,perOrderUnit?:number,byWeight=false){
 const keys=memoryKeys(row);
 const pack=validPack(perOrderUnit)?{perOrderUnit}:{};
 const fresh=keys.map(key=>({key,productId:line.productId,orderUnit:line.unit,invoiceUnit:unitKey(row.unit),wording:row.description.slice(0,200),productName:line.name.slice(0,200),by,at,...pack,...(byWeight?{byWeight:true}:{})}));
 // A key now points to one product and unit only; the newest confirmation wins.
 const kept=list.filter(e=>!keys.includes(e.key));
 return [...fresh,...kept].slice(0,SUPPLIER_MEMORY_LIMIT);
}

const validPack=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>1&&n<=100000;

/**
 * Pack size Accounts confirmed before for this supplier wording, product and pair of units, e.g. 20 when
 * the supplier bills "Packet" and HTOS orders "Box". Only a saved Accounts confirmation creates one.
 */
export function rememberedPackSize(record:Pick<InvoiceCase,'extraction'>,row:Pick<ExtractedInvoiceRow,'code'|'description'|'unit'>,line:Pick<InvoiceCaseLine,'productId'|'unit'>):number|undefined{
 if(!unitKey(row.unit)||sameUnit(row.unit,line.unit))return undefined;
 const keys=memoryKeys(row);
 const found=supplierMemory(record).find(e=>keys.includes(e.key)&&e.productId===line.productId&&unitKey(e.orderUnit)===unitKey(line.unit)&&e.invoiceUnit===unitKey(row.unit)&&validPack(e.perOrderUnit));
 return found?.perOrderUnit;
}

export function forgetWording(list:InvoiceSupplierMemoryEntry[],key:string){
 const target=list.find(e=>e.key===key);
 if(!target)return list;
 // Forget both the name and code saved by the same confirmation.
 return list.filter(e=>!(e.productId===target.productId&&e.wording===target.wording&&e.at===target.at));
}

export function sanitiseMemory(value:unknown):InvoiceSupplierMemoryEntry[]{
 if(!Array.isArray(value))return [];
 return value.filter(validEntry).slice(0,SUPPLIER_MEMORY_LIMIT).map(e=>({key:String(e.key).slice(0,300),productId:String(e.productId).slice(0,128),orderUnit:String(e.orderUnit).slice(0,60),invoiceUnit:String(e.invoiceUnit).slice(0,60),wording:String(e.wording||'').slice(0,200),productName:String(e.productName||'').slice(0,200),by:String(e.by||''),at:String(e.at||''),...(validPack(e.perOrderUnit)?{perOrderUnit:e.perOrderUnit}:{}),...(e.byWeight===true?{byWeight:true}:{})}));
}

const weightUnits=new Set(['kg','g','gram','grams','gr','lb','lbs','kilo','kilos']);
/** A printed unit that is a weight, so the row is charged per weight rather than per ordered item. */
export function isWeightUnit(value:string|null|undefined){return weightUnits.has(unitKey(value));}

/** The remembered by-weight entry for this printed row and order line, if Accounts confirmed it before. */
export function rememberedByWeight(record:Pick<InvoiceCase,'extraction'>,row:Pick<ExtractedInvoiceRow,'code'|'description'|'unit'>,line:Pick<InvoiceCaseLine,'productId'|'unit'>){
 if(!isWeightUnit(row.unit))return undefined;
 const keys=memoryKeys(row);
 return supplierMemory(record).find(e=>e.byWeight===true&&keys.includes(e.key)&&e.productId===line.productId&&e.orderUnit===line.unit&&e.invoiceUnit===unitKey(row.unit));
}

/** Printed supplier name, compared without case, punctuation, "Ltd" and "(London)"-style brackets. */
export function supplierNameKey(value:string|null|undefined){
 return (value||'').normalize('NFKC').toLowerCase().replace(/&/g,' and ').replace(/\([^)]*\)/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ')
  .replace(/\b(ltd|limited|plc|llp|inc|co|company|the|uk)\b/g,' ').replace(/\s+/g,'').trim();
}

export function supplierNames(record:Pick<InvoiceCase,'extraction'>):InvoiceSupplierNameEntry[]{
 const list=(record.extraction as {supplierNames?:unknown}).supplierNames;
 return sanitiseSupplierNames(list);
}

export function sanitiseSupplierNames(value:unknown):InvoiceSupplierNameEntry[]{
 if(!Array.isArray(value))return [];
 return value.filter((e:any)=>!!e&&typeof e.name==='string'&&!!e.name.trim()&&typeof e.key==='string'&&!!e.key).slice(0,SUPPLIER_NAME_LIMIT)
  .map((e:any)=>({key:String(e.key).slice(0,200),name:String(e.name).trim().slice(0,200),by:String(e.by||''),at:String(e.at||'')}));
}

export function knownSupplierName(record:Pick<InvoiceCase,'extraction'>,printed:string|null|undefined){
 const key=supplierNameKey(printed);
 return !!key&&supplierNames(record).some(e=>e.key===key);
}

export function rememberSupplierName(list:InvoiceSupplierNameEntry[],name:string,by:string,at:string){
 const key=supplierNameKey(name);
 if(!key)return list;
 return [{key,name:name.trim().slice(0,200),by,at},...list.filter(e=>e.key!==key)].slice(0,SUPPLIER_NAME_LIMIT);
}

export function forgetSupplierName(list:InvoiceSupplierNameEntry[],key:string){return list.filter(e=>e.key!==key);}

/** Printed branch name, compared without case, punctuation and "Hare & Tortoise"-style words. */
export function branchNameKey(value:string|null|undefined){
 return (value||'').normalize('NFKC').toLowerCase().replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ')
  .replace(/\b(hare|tortoise|ht|ltd|limited|restaurant|restaurants|branch|the|and)\b/g,' ').replace(/\s+/g,'').trim()
  ||(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
}

export function sanitiseBranchNames(value:unknown):InvoiceBranchNameEntry[]{
 if(!Array.isArray(value))return [];
 return value.filter((e:any)=>!!e&&typeof e.name==='string'&&!!e.name.trim()&&typeof e.key==='string'&&!!e.key&&typeof e.branchId==='string'&&/^[\w-]{1,128}$/.test(e.branchId)).slice(0,SUPPLIER_NAME_LIMIT*5)
  .map((e:any)=>({key:String(e.key).slice(0,200),name:String(e.name).trim().slice(0,200),branchId:String(e.branchId),by:String(e.by||''),at:String(e.at||'')}));
}

/** Branch names remembered for this supplier; a case carries only the entries for its own branch. */
export function branchNames(record:Pick<InvoiceCase,'extraction'>):InvoiceBranchNameEntry[]{
 return sanitiseBranchNames((record.extraction as {branchNames?:unknown}).branchNames);
}

export function knownBranchName(record:Pick<InvoiceCase,'extraction'|'branchId'>,printed:string|null|undefined){
 const key=branchNameKey(printed);
 return !!key&&branchNames(record).some(e=>e.key===key&&e.branchId===record.branchId);
}

export function rememberBranchName(list:InvoiceBranchNameEntry[],name:string,branchId:string,by:string,at:string){
 const key=branchNameKey(name);
 if(!key)return list;
 return [{key,name:name.trim().slice(0,200),branchId,by,at},...list.filter(e=>!(e.key===key&&e.branchId===branchId))].slice(0,SUPPLIER_NAME_LIMIT*5);
}

export function forgetBranchName(list:InvoiceBranchNameEntry[],key:string,branchId:string){return list.filter(e=>!(e.key===key&&e.branchId===branchId));}
