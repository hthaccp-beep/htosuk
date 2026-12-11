/**
 * How a product is stored, set once per product: in Products › Bulk edit, or by staff at the delivery check.
 * Only chilled and frozen products are listed for a delivery temperature check; ambient ones are not probed.
 */
export type ProductStorage = 'AMBIENT'|'CHILLED'|'FROZEN';
export const PRODUCT_STORAGES:ProductStorage[] = ['CHILLED','FROZEN','AMBIENT'];
export const productStorageLabels:Record<ProductStorage,string> = {CHILLED:'Chilled',FROZEN:'Frozen',AMBIENT:'Ambient (no probe)'};
export const isProductStorage = (value:unknown):value is ProductStorage => typeof value==='string' && (PRODUCT_STORAGES as string[]).includes(value);
export const needsProbe = (value:unknown) => value==='CHILLED' || value==='FROZEN';

/** Split a delivery's lines: probe (chilled or frozen), not set yet (staff decide), and no probe (ambient). */
export function deliveryProbeGroups<T extends {lineId:string}>(lines:T[], storage:Record<string,string|undefined>) {
  const probe:T[]=[], notSet:T[]=[], other:T[]=[];
  for (const line of lines) {
    const s = storage[line.lineId];
    (needsProbe(s)?probe:s==='AMBIENT'?other:notSet).push(line);
  }
  return {probe,notSet,other};
}
