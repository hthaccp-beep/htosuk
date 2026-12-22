import {createSharedListeners,type SourceControl} from '../shared/shared-listener.ts';
import {firebaseConfig} from '../firebase-config';
// No persistent business-data cache on shared devices.
const environment=typeof window!=='undefined'&&typeof BroadcastChannel!=='undefined'&&navigator.locks ? {
 channel:(name:string)=>new BroadcastChannel(name),
 lock:(name:string,signal:AbortSignal,run:()=>Promise<void>)=>navigator.locks.request(name,{signal},run),
}:undefined;
// Keep a page's live data for 10 minutes after leaving it. Coming back (Orders -> Settings -> Orders)
// then reuses it, instead of reading every product and order again.
export const LISTENER_LINGER_MS=10*60*1000;
const subscribe=createSharedListeners(environment,LISTENER_LINGER_MS);
/** Close all unused live data at once, e.g. on sign-out. */
export const releaseIdleListeners=()=>subscribe.releaseIdle?.();
// Release ownership before a tab is frozen or enters the back/forward cache.
// Restoring that tab reconnects its consumers using the current shared source.
let suspended=false;
const consumers=new Set<{pause:()=>void;resume:()=>void}>();
if(typeof window!=='undefined'){
 const pause=()=>{if(suspended)return;suspended=true;consumers.forEach(c=>c.pause());subscribe.releaseIdle?.();};
 const resume=()=>{if(!suspended)return;suspended=false;consumers.forEach(c=>c.resume());};
 window.addEventListener('pagehide',pause);
 window.addEventListener('pageshow',resume);
 document.addEventListener('freeze',pause);
 document.addEventListener('resume',resume);
}
export function shareFirestore<T>(scope:string,key:string,start:(next:(value:T)=>void,error:(error:any)=>void,control:SourceControl)=>()=>void,next:(value:T)=>void,error:(error:any)=>void){
 let stop:((options?:{immediate?:boolean})=>void)|undefined;
 // A frozen or hidden page gives up its sources at once; leaving a screen lets them linger.
 const consumer={pause:()=>{stop?.({immediate:true});stop=undefined;},resume:()=>{if(!stop)stop=subscribe(JSON.stringify([firebaseConfig.projectId,scope,key]),start,next,error);}};
 consumers.add(consumer);if(!suspended)consumer.resume();
 return()=>{consumers.delete(consumer);stop?.();stop=undefined;};
}
