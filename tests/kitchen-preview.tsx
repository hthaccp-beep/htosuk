import React from 'react';
import {createRoot} from 'react-dom/client';
import {HashRouter} from 'react-router-dom';
import {useAppStore} from '../store';
import KitchenSafety from '../app/htos/KitchenSafety';
import {DeliveryTemperatures} from '../app/htos/DeliveryTemperatures';
import {kitchenTransport} from '../app/htos/kitchenApi';
import {kitchenAction} from '../server/kitchen-safety-service';
import '../app/htos/htos.css';
import '../app/htos/brand.css';
import '../app/htos/polish.css';
import '../app/htos/design5.css';
import '../app/htos/invoice-cases.css';

// Offline preview: the real Kitchen Safety server logic runs against an in-memory store of synthetic records.
// Nothing here connects to production. Limits are synthetic test values, not HACCP guidance.
const NOW = new URLSearchParams(location.search).get('now') || '2026-12-02T12:30:00.000Z';
const data = new Map<string,any>(Object.entries({
  'users/owner':{role:'CREATOR',active:true,displayName:'Preview owner'},
  'settings/role_permissions':{map:{}},
  'branches/b1':{name:'Test branch',active:true},
  'orders/o1':{status:'PLACED',branchId:'b1',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',items:[{productId:'p1',productNameSnapshot:'Test chicken thighs 2 kg'},{productId:'p2',productNameSnapshot:'Test frozen edamame 1 kg'},{productId:'p3',productNameSnapshot:'Test jasmine rice 20 kg'}],manualItems:[]},
}));
const snapshot = (path:string) => ({id:path.split('/').at(-1),exists:data.has(path),data:()=>structuredClone(data.get(path))});
class Query { filters:Array<[string,unknown]>=[];count=1000; constructor(public path:string){}
  copy(){return Object.assign(new Query(this.path),this);} where(k:string,_o:string,v:unknown){const q=this.copy();q.filters=[...this.filters,[k,v]];return q;}
  orderBy(){return this.copy();} limit(n:number){const q=this.copy();q.count=n;return q;} }
const db:any = {doc:(path:string)=>({path}),collection:(path:string)=>new Query(path),runTransaction:async(fn:any)=>{
  const writes:any[]=[];
  const result = await fn({get:async(ref:any)=>{ if(!(ref instanceof Query))return snapshot(ref.path);
    const paths=[...data.keys()].filter(p=>p.startsWith(ref.path+'/')&&p.split('/').length===2&&ref.filters.every(([k,v])=>data.get(p)[k]===v)).sort().slice(0,ref.count);
    return {docs:paths.map(snapshot),size:paths.length}; },
    create:(ref:any,value:any)=>writes.push({path:ref.path,value,create:true}),set:(ref:any,value:any)=>writes.push({path:ref.path,value})});
  for (const w of writes) if (w.create&&data.has(w.path)) throw new Error('Duplicate document');
  for (const w of writes) data.set(w.path,structuredClone(w.value));
  return result;
}};
let clock = NOW;
const call = (body:any) => kitchenAction(db,'owner',body,()=>clock);
kitchenTransport.call = async body => { await new Promise(r=>setTimeout(r,120)); return call(body); };

async function seed(){
  const at = (t:string) => `2026-12-02T${t}:00.000Z`;
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'walkin',branchId:'b1',name:'Walk-in fridge',kind:'FRIDGE',location:'Back kitchen',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'Morning',dueFrom:'08:00',dueBy:'11:00'},{name:'Afternoon',dueFrom:'14:00',dueBy:'17:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'freezer',branchId:'b1',name:'Chest freezer',kind:'FREEZER',location:'Store room',draftMin:null,draftMax:-15,responsibleRole:'STAFF',checks:[{name:'Morning',dueFrom:'08:00',dueBy:'11:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'sushi',branchId:'b1',name:'Sushi counter fridge',kind:'FRIDGE',location:'Front counter',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'Morning',dueFrom:'10:00',dueBy:'12:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'probe1',branchId:'b1',name:'Probe 1',kind:'PROBE',location:'Pass'}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'opening',name:'Opening checks',kind:'OPENING',branchIds:['b1'],schedule:{frequency:'DAILY',dueFrom:'07:00',dueBy:'10:00',responsibleRole:'MANAGER'},items:[
    {id:'o1',section:'Kitchen',label:'Hand wash basins stocked with soap and paper towels',answer:'YES_NO'},
    {id:'o2',section:'Kitchen',label:'Work surfaces clean and sanitised',answer:'YES_NO'},
    {id:'o3',section:'Kitchen',label:'Drainage system running freely',answer:'YES_NO',supplement:true},
    {id:'o4',section:'Sushi',label:'Sushi rice acidity reading',answer:'NUMBER',required:false},
    {id:'o5',section:'Pests',label:'Any sign of pests?',answer:'YES_NO',expected:'NO'}]}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'closing',name:'Closing checks',kind:'CLOSING',branchIds:['b1'],schedule:{frequency:'DAILY',dueFrom:'21:00',dueBy:'23:30',responsibleRole:'MANAGER'},items:[
    {id:'c1',section:'',label:'All food covered, labelled and dated',answer:'YES_NO'},{id:'c2',section:'',label:'Bins emptied',answer:'YES_NO'}]}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'deep',name:'Weekly deep clean',kind:'CLEANING',branchIds:['b1'],schedule:{frequency:'WEEKLY',weekdays:[3],dueFrom:'15:00',dueBy:'18:00',responsibleRole:'STAFF'},items:[{id:'d1',section:'',label:'Extraction hood filters cleaned',answer:'YES_NO'}]}});
  clock = at('11:30');
  await call({action:'ks-record',requestId:'s1',record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'walkin',slot:'e:walkin:Morning',observedAt:at('09:05'),reading:3.4}});
  await call({action:'ks-record',requestId:'s2',record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'freezer',slot:'e:freezer:Morning',observedAt:at('09:07'),reading:-12,immediateAction:'Door was left open. Closed it, rechecked in 30 minutes and told the manager.'}});
  await call({action:'ks-record',requestId:'s3',record:{type:'CHECKLIST',branchId:'b1',checklistId:'opening',checklistVersion:1,slot:'c:opening',observedAt:at('09:20'),
    answers:[{itemId:'o1',value:'NO'},{itemId:'o2',value:'YES'},{itemId:'o3',value:'YES'},{itemId:'o4',value:''},{itemId:'o5',value:'NO'}],immediateAction:'Refilled paper towels at basin 2.'}});
  clock = NOW;
}
useAppStore.setState({currentUser:{id:'owner',role:'CREATOR',active:true,displayName:'Preview owner'} as any,branches:[{id:'b1',name:'Test branch',active:true}] as any,roles:[{id:'MANAGER',name:'Manager'},{id:'STAFF',name:'Staff'}] as any});
const view = new URLSearchParams(location.search).get('view');
seed().then(()=>createRoot(document.getElementById('root')!).render(<HashRouter><main className="h-content" style={{maxWidth:1180,margin:'0 auto'}}>
  {view==='delivery'?<section className="h-dialog-inner ic-staff-report" style={{background:'#fff',borderRadius:16}}><h2>Upload document &amp; report delivery</h2><p className="h-muted">Preview of the new section only; the invoice upload and issue steps above it are unchanged.</p><DeliveryTemperatures orderId="o1"/></section>:<KitchenSafety/>}
</main></HashRouter>));
