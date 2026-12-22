import type {Category,Product} from '../types.ts';
/** Categories used by this supplier's active products that are not on this device yet. */
export function missingCategoryIds(products:Pick<Product,'supplierId'|'categoryId'|'active'>[],categories:Pick<Category,'id'>[],supplierId:string):string[]{
 const known=new Set(categories.map(c=>c.id));
 return [...new Set(products.filter(p=>p.supplierId===supplierId&&p.active!==false&&p.categoryId&&!p.categoryId.includes('/')&&!known.has(p.categoryId)).map(p=>p.categoryId))].sort();
}
