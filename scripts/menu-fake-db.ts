// In-memory stand-in for the Firestore calls Menu & Recipes uses. Synthetic data only; never connects to a database.
export function createFakeDb(data:Map<string,any>) {
  const reads:string[]=[];let failNext=false;
  const snapshot=(path:string,fields?:string[])=>({id:path.split('/').at(-1),exists:data.has(path),data:()=>{
    const value=structuredClone(data.get(path));return value&&fields?Object.fromEntries(fields.filter(k=>k in value).map(k=>[k,value[k]])):value;
  }});
  class Query {
    filters:Array<[string,string,unknown]>=[];sort='__name__';direction='asc';count=1000;cursor:any;fields?:string[];
    constructor(public path:string){}
    copy(){return Object.assign(new Query(this.path),this);}
    doc(id:string){return doc(`${this.path}/${id}`);}
    where(key:string,op:string,value:unknown){const q=this.copy();q.filters=[...this.filters,[key,op,value]];return q;}
    orderBy(key:string,dir='asc'){const q=this.copy();q.sort=key;q.direction=dir;return q;}
    limit(count:number){const q=this.copy();q.count=count;return q;}
    startAfter(cursor:any){const q=this.copy();q.cursor=cursor;return q;}
    select(...fields:string[]){const q=this.copy();q.fields=fields;return q;}
    async get(){return run(this);}
  }
  const doc=(path:string):any=>({path,collection:(name:string)=>new Query(`${path}/${name}`),get:async()=>{reads.push(path);return snapshot(path);},
    set:async(value:any)=>{data.set(path,structuredClone(value));},delete:async()=>{data.delete(path);}});
  // Comparison and 'in' filters too (weekly group report tests, 6 Dec 2026).
  const match=(field:any,op:string,value:any)=>op==='array-contains'?(field||[]).includes(value):op==='in'?(value as any[]).includes(field):op==='>='?field!==undefined&&field>=value:op==='>'?field!==undefined&&field>value:op==='<'?field!==undefined&&field<value:op==='<='?field!==undefined&&field<=value:field===value;
  const run=(ref:any)=>{
    reads.push(ref.path);
    let paths=[...data.keys()].filter(p=>p.startsWith(ref.path+'/')&&p.split('/').length===ref.path.split('/').length+1&&ref.filters.every(([key,op,value]:any)=>match(data.get(p)[key],op,value)));
    const key=(p:string)=>ref.sort==='__name__'?p.split('/').at(-1)!:data.get(p)[ref.sort];
    paths.sort((a,b)=>(key(a)<key(b)?-1:key(a)>key(b)?1:0)*(ref.direction==='desc'?-1:1));
    if(ref.cursor)paths=paths.filter(p=>ref.direction==='desc'?key(p)<ref.cursor:key(p)>ref.cursor);
    paths=paths.slice(0,ref.count);return {docs:paths.map(p=>snapshot(p,ref.fields)),size:paths.length};
  };
  const db:any={doc,collection:(path:string)=>new Query(path),getAll:async(...refs:any[])=>refs.map(r=>{reads.push(r.path);return snapshot(r.path);}),runTransaction:async(fn:any)=>{
    const writes:Array<{path:string;value:any;create:boolean}>=[];
    const result=await fn({get:async(ref:any)=>{
      if(writes.length)throw new Error('Transactions must finish all reads before writes.');reads.push(ref.path);
      if(!(ref instanceof Query))return snapshot(ref.path);
      reads.pop();return run(ref);
    },create:(ref:any,value:any)=>writes.push({path:ref.path,value,create:true}),set:(ref:any,value:any)=>writes.push({path:ref.path,value,create:false})});
    if(failNext){failNext=false;throw new Error('Synthetic connection failure');}
    for(const w of writes)if(w.create&&data.has(w.path))throw new Error('Duplicate document');
    for(const w of writes)data.set(w.path,structuredClone(w.value));return result;
  }};
  return {db,reads,fail:()=>{failNext=true;}};
}
