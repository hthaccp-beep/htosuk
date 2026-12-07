import type {Product} from '../types.ts';
import {getPackUnitLabel,isCaseQtyAllowed,isPackQtyAllowed} from '../types.ts';

const known=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;

/**
 * The price shown beside a product in the catalogue list. The box price is
 * shown when the item is sold by the box and has one. Otherwise (bottle-only
 * items, or a £0 box price) the unit price is shown with its unit, e.g.
 * "£16.00 per unit". Returns null when no price is known.
 */
export function catalogueListPrice(product:Partial<Product>):{amount:number;perUnit?:string}|null {
 if(isCaseQtyAllowed(product)&&known(product.casePrice))return {amount:product.casePrice};
 if(isPackQtyAllowed(product)&&known(product.packPrice))return {amount:product.packPrice,perUnit:getPackUnitLabel(product).toLowerCase()};
 return null;
}
