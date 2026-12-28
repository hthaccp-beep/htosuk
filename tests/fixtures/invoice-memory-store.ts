/** Isolated Firestore-shaped store for offline tests/preview. No Firebase initialisation. */
export function invoiceMemoryStore(initial:Iterable<[string,any]>,persist?:(entries:[string,any][])=>void){
 const data=new Map<string,any>(structuredClone([...initial])),reads:string[]=[];let serial=Promise.resolve();
 const snap=(path:string)=>{reads.push(path);return {exists:data.has(path),data:()=>structuredClone(data.get(path))};};
 const doc=(path:string):any=>({path,get:async()=>snap(path),set:async(v:any)=>{data.set(path,structuredClone(v));},delete:async()=>{data.delete(path);},collection:(n:string)=>coll(path+'/'+n)});
 // Minimal equality queries for list screens: where(field,'==',value), orderBy(document id), limit, get.
 const query=(path:string,filters:[string,any][]=[],max=Infinity,after=''):any=>({
  where:(field:string,op:string,value:any)=>{if(op!=='=='&&op!=='in')throw Error('Only equality queries are supported offline.');return query(path,[...filters,[field,op==='in'?value:[value]]],max,after);},
  orderBy:()=>query(path,filters,max,after),limit:(n:number)=>query(path,filters,n,after),startAfter:(id:string)=>query(path,filters,max,id),
  get:async()=>{const docs=[...data.keys()].filter(k=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')&&k.slice(path.length+1)>after).sort().map(k=>{reads.push(k);return {id:k.slice(path.length+1),data:()=>structuredClone(data.get(k))};}).filter(d=>filters.every(([f,v])=>v.includes(d.data()[f]))).slice(0,max);return {docs};},
 });
 const coll=(path:string):any=>({doc:(id:string)=>doc(path+'/'+id),...query(path)});
 const db={collection:coll,batch:()=>{const ops:(()=>void)[]=[];return {delete:(r:any)=>{ops.push(()=>data.delete(r.path));},commit:async()=>{for(const op of ops)op();}};},runTransaction:async(fn:any)=>{
  const p=serial.then(async()=>{const writes:[string,any][]=[];const result=await fn({get:async(r:any)=>{if(writes.length)throw Error('Transaction reads must precede writes.');return snap(r.path);},set:(r:any,v:any)=>writes.push([r.path,structuredClone(v)]),delete:(r:any)=>writes.push([r.path,undefined])});
   if(writes.length){const next=new Map(data);const apply=(m:Map<string,any>)=>{for(const [p,v] of writes)if(v===undefined)m.delete(p);else m.set(p,v);};apply(next);persist?.([...next]);apply(data);}return result;
  });serial=p.then(()=>undefined,()=>undefined);return p;
 }};
 return {db,data,reads};
}
