// The "order pack": a small copy of what a signed-in person needs to place an order with no internet
// (their profile, branches, suppliers, categories and the products already opened on this device).
// Kept only while signed in and wiped at sign-out, because HTOS keeps no business data on shared devices otherwise.
import type {User,Branch,Supplier,Category,Product,RolePermissions} from '../types.ts';
import type {KeyValueStore} from './offline-orders.ts';

export type OrderPack={version:1;savedAt:string;uid:string;profile:User;branches:Branch[];suppliers:Supplier[];categories:Category[];products:Product[];rolePermissions?:RolePermissions};
export const ORDER_PACK_MAX_AGE_MS=14*24*3600_000;
const KEY='htos-order-pack';
const MAX_BYTES=2_500_000;

/** Large text fields (photos, spec sheets) are dropped: an order only needs names, codes, units and prices. */
function slim<T extends Record<string,any>>(row:T):T{
 const out:Record<string,any>={};
 for(const [k,v] of Object.entries(row))if(!(typeof v==='string'&&v.length>1000))out[k]=v;
 return out as T;
}

export function buildOrderPack(state:{currentUser:User|null;branches:Branch[];suppliers:Supplier[];categories:Category[];products:Product[];rolePermissions?:RolePermissions},previous:OrderPack|null,now=new Date()):OrderPack|null{
 const user=state.currentUser;
 if(!user?.id||user.active!==true)return null;
 // Products load per supplier: keep earlier suppliers' products and replace those loaded again now.
 const fresh=state.products.filter(p=>p.active!==false).map(slim);
 const freshSuppliers=new Set(fresh.map(p=>p.supplierId));
 const kept=previous?.uid===user.id?previous.products.filter(p=>!freshSuppliers.has(p.supplierId)):[];
 // Categories load per supplier too: keep the names of suppliers not opened this time, for ordering with no internet.
 const categoryIds=new Set(state.categories.map(c=>c.id)),categorySuppliers=new Set(state.categories.map(c=>c.supplierId).filter(Boolean));
 const keptCategories=previous?.uid===user.id?previous.categories.filter(c=>!categoryIds.has(c.id)&&!(c.supplierId&&categorySuppliers.has(c.supplierId))):[];
 return {version:1,savedAt:now.toISOString(),uid:user.id,profile:user,branches:state.branches.map(slim),suppliers:state.suppliers.map(slim),categories:[...state.categories,...keptCategories],products:[...fresh,...kept],...(state.rolePermissions?{rolePermissions:state.rolePermissions}:{})};
}

export function saveOrderPack(store:KeyValueStore,pack:OrderPack){
 let text=JSON.stringify(pack);
 if(text.length>MAX_BYTES){
  // Too big for this device's storage: keep the newest suppliers' products only.
  const products=pack.products.slice(0,Math.max(0,Math.floor(pack.products.length*MAX_BYTES/text.length)-50));
  text=JSON.stringify({...pack,products});
 }
 try{store.setItem(KEY,text);return true;}catch{return false;}
}

export function readOrderPack(store:KeyValueStore,uid:string,now=Date.now()):OrderPack|null{
 try{
  const pack=JSON.parse(store.getItem(KEY)||'null') as OrderPack|null;
  if(!pack||pack.version!==1||pack.uid!==uid||pack.profile?.active!==true)return null;
  if(now-Date.parse(pack.savedAt)>ORDER_PACK_MAX_AGE_MS)return null;
  return pack;
 }catch{return null;}
}

export function clearOrderPack(store:KeyValueStore){try{store.removeItem(KEY);}catch{/* storage blocked */}}
