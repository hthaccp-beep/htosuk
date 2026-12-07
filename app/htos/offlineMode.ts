import {create} from 'zustand';
import {useAppStore} from '../../store';
import {buildOrderPack,saveOrderPack,readOrderPack,clearOrderPack,type OrderPack} from '../../shared/order-pack';
import {readPending,type PendingOrder} from '../../shared/offline-orders';

// Offline ordering state for this device: whether lists come from the saved order pack, and the pending orders.
export const useOfflineState=create<{packSavedAt:string|null;pending:PendingOrder[];refresh:()=>void}>(set=>({
 packSavedAt:null,pending:[],
 refresh:()=>{const uid=useAppStore.getState().currentUser?.id;set({pending:uid?readPending(localStorage,uid):[]});},
}));

/** Signed in, but no connection to check the account: open with the saved order pack instead of signing out. */
export function openFromOrderPack(uid:string):boolean{
 const pack=readOrderPack(localStorage,uid);
 if(!pack)return false;
 useAppStore.setState({branches:pack.branches,suppliers:pack.suppliers,categories:pack.categories,products:pack.products,...(pack.rolePermissions?{rolePermissions:pack.rolePermissions}:{})});
 useAppStore.getState().setCurrentUser({...pack.profile,id:uid});
 useOfflineState.setState({packSavedAt:pack.savedAt});
 useOfflineState.getState().refresh();
 return true;
}

let previous:OrderPack|null=null,timer:ReturnType<typeof setTimeout>|undefined;
/** Keeps the order pack up to date while online (at most once every 20 seconds). */
export function scheduleOrderPackSave(){
 if(typeof navigator!=='undefined'&&navigator.onLine===false)return;
 clearTimeout(timer);
 timer=setTimeout(()=>{
  const s=useAppStore.getState();
  if(!s.currentUser||!s.branches.length)return;
  previous=previous||readOrderPack(localStorage,s.currentUser.id);
  const pack=buildOrderPack(s,previous);
  if(pack&&saveOrderPack(localStorage,pack)){previous=pack;useOfflineState.setState({packSavedAt:null});}
 },20_000);
}

export function forgetOrderPack(){clearTimeout(timer);previous=null;clearOrderPack(localStorage);useOfflineState.setState({packSavedAt:null,pending:[]});}
