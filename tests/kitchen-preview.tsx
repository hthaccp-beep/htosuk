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
import {tr} from '../app/htos/i18n';
import '../app/htos/design5.css';
import '../app/htos/invoice-cases.css';
import '../app/htos/workspaces.css';
import {KITCHEN_SECTIONS,KITCHEN_GROUPS} from '../app/htos/workspaces';

// Offline preview: the real Kitchen Safety server logic runs against an in-memory store of synthetic records.
// Nothing here connects to production. Limits are synthetic test values, not HACCP guidance.
const NOW = new URLSearchParams(location.search).get('now') || '2026-12-02T12:30:00.000Z';
const data = new Map<string,any>(Object.entries({
  'users/owner':{role:'CREATOR',active:true,displayName:'Preview owner'},
  'settings/role_permissions':{map:{}},
  'branches/b1':{name:'Test branch',active:true,openingHours:Array.from({length:7},()=>({closed:false,open:'08:00',close:'23:45'})),closedDates:['2026-12-25']},
  'departments/dept_bar':{name:'Bar',displayOrder:1},'departments/dept_kitchen':{name:'Kitchen',displayOrder:2},'departments/dept_sushi':{name:'Sushi',displayOrder:3},
  'branches/b2':{name:'Second test branch',active:true},
  'branches/b3':{name:'New test branch',active:true},
  'ks_cooling/cool1':{branchId:'b1',branchName:'Test branch',product:'Test rice batch',batch:'R1',method:'Tray',status:'ACTIVE',startedAt:'2026-12-02T11:45:00.000Z',startReading:72,steps:[{recordId:'x1',step:'START',at:'2026-12-02T11:45:00.000Z',reading:72,byName:'Preview owner',exception:false},{recordId:'x2',step:'CHECK',at:'2026-12-02T12:05:00.000Z',reading:41,byName:'Preview owner',exception:false}],finishedAt:'',stopReason:'',version:2},
  'ks_cooling/cool2':{branchId:'b1',branchName:'Test branch',product:'Test curry sauce',batch:'',method:'Ice bath',status:'ACTIVE',startedAt:'2026-12-02T11:20:00.000Z',startReading:80,steps:[{recordId:'x3',step:'START',at:'2026-12-02T11:20:00.000Z',reading:80,byName:'Preview owner',exception:false},{recordId:'x4',step:'CHECK',at:'2026-12-02T11:50:00.000Z',reading:52,byName:'Preview owner',exception:false}],finishedAt:'',stopReason:'',version:2},
  'menu_recipes/m1':{kind:'dish',name:'Test chicken katsu curry',code:'T01',category:'Mains',status:'approved',allergenStatus:'reviewed',allergenReviewedByName:'Preview owner',allergenReviewedAt:'2026-11-28T10:00:00.000Z',
    allergens:{'Cereals containing gluten':'CONTAINS',Eggs:'CONTAINS',Soya:'CONTAINS',Milk:'MAY_CONTAIN',Celery:'FREE',Crustaceans:'FREE',Fish:'FREE',Lupin:'FREE',Molluscs:'FREE',Mustard:'FREE','Tree nuts':'FREE',Peanuts:'FREE',Sesame:'MAY_CONTAIN',Sulphites:'FREE'}},
  'menu_recipes/m2':{kind:'dish',name:'Test salmon nigiri',code:'T02',category:'Sushi',status:'draft',allergenStatus:'not_reviewed',allergens:{Fish:'CONTAINS'}},
  'menu_recipes/m3':{kind:'dish',name:'Test edamame',code:'T03',category:'Sides',status:'approved',allergenStatus:'reviewed',allergenReviewedByName:'Preview owner',allergenReviewedAt:'2026-11-30T10:00:00.000Z',allergens:{Soya:'CONTAINS'}},
  // ?storage=set: products have a storage type (Products › Bulk edit); ?storage=ambient: nothing to probe.
  ...(()=>{const mode=new URLSearchParams(location.search).get('storage');const s=mode==='set'?['CHILLED','FROZEN','AMBIENT']:mode==='ambient'?['AMBIENT','AMBIENT','AMBIENT']:[];
   return Object.fromEntries(['Test chicken thighs 2 kg','Test frozen edamame 1 kg','Test jasmine rice 20 kg'].map((name,i)=>[`products/p${i+1}`,{name,supplierId:'s1',...(s[i]?{storage:s[i]}:{})}]));})(),
  'orders/o1':{status:'PLACED',branchId:'b1',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',items:[{productId:'p1',productNameSnapshot:'Test chicken thighs 2 kg'},{productId:'p2',productNameSnapshot:'Test frozen edamame 1 kg'},{productId:'p3',productNameSnapshot:'Test jasmine rice 20 kg'}],manualItems:[]},
  'suppliers/s1':{name:'Synthetic supplier',active:true},'suppliers/s2':{name:'Test fishmonger',active:true},
}));
const snapshot = (path:string) => ({id:path.split('/').at(-1),exists:data.has(path),data:()=>structuredClone(data.get(path))});
class Query { filters:Array<[string,unknown,string?]>=[];count=1000; constructor(public path:string){}
  copy(){return Object.assign(new Query(this.path),this);} where(k:string,o:string,v:unknown){const q=this.copy();q.filters=[...this.filters,[k,v,o]];return q;}
  orderBy(){return this.copy();} limit(n:number){const q=this.copy();q.count=n;return q;} }
const db:any = {doc:(path:string)=>({path}),collection:(path:string)=>new Query(path),runTransaction:async(fn:any)=>{
  const writes:any[]=[];
  const result = await fn({get:async(ref:any)=>{ if(!(ref instanceof Query))return snapshot(ref.path);
    const paths=[...data.keys()].filter(p=>p.startsWith(ref.path+'/')&&p.split('/').length===2&&ref.filters.every(([k,v,op]:any)=>{const x=data.get(p)[k];return op==='array-contains'?Array.isArray(x)&&x.includes(v):op==='in'?Array.isArray(v)&&v.includes(x):Array.isArray(v)?JSON.stringify(x)===JSON.stringify(v):x===v;})).sort().slice(0,ref.count);
    return {docs:paths.map(snapshot),size:paths.length}; },
    create:(ref:any,value:any)=>writes.push({path:ref.path,value,create:true}),set:(ref:any,value:any)=>writes.push({path:ref.path,value}),update:(ref:any,value:any)=>writes.push({path:ref.path,value:{...data.get(ref.path),...value}})});
  for (const w of writes) if (w.create&&data.has(w.path)) throw new Error('Duplicate document');
  for (const w of writes) data.set(w.path,structuredClone(w.value));
  return result;
}};
let clock = NOW;
// "Upload a form" preview: a fixed synthetic AI reply, never a real AI call.
const previewFormReader = async () => ({model:'preview',text:JSON.stringify({name:'Toilet and changing room cleaning',kind:'CLEANING',frequency:'DAILY',notes:'The last row was faint on the photo.',items:[
  {section:'Toilets',label:'Toilets, urinals and seats cleaned and sanitised',answer:'YES_NO',expected:'YES'},{section:'Toilets',label:'Hand wash basin stocked with soap and paper towels',answer:'YES_NO',expected:'YES'},
  {section:'Toilets',label:'Bins emptied',answer:'YES_NO',expected:'YES'},{section:'Changing room',label:'Floor swept and mopped',answer:'YES_NO',expected:'YES'},
  {section:'Changing room',label:'Any signs of pests?',answer:'YES_NO',expected:'NO'},{section:'Sign off',label:'Cleaned by',answer:'TEXT',expected:'YES'}]})});
// T1 preview: a fixed synthetic "handwriting" reply, never a real AI call. Chicken is clear, edamame is unsure.
const previewTemperatureReader = async () => ({model:'preview',text:JSON.stringify({readings:[{lineId:'p1',reading:4.2,sure:true},{lineId:'p2',reading:-18,sure:false}]})});
const call = (body:any) => kitchenAction(db,'owner',body,()=>clock,previewFormReader,previewTemperatureReader);
const previewParams = new URLSearchParams(location.search);
// A stand-in scanned page (blank canvas) so the delivery check can show the "read from your photo" flow.
const previewPhotoPages = previewParams.get('photo')==='1' ? [{plan:{documentHash:'preview-page'},cropSourceUrl:(()=>{const c=document.createElement('canvas');c.width=400;c.height=560;const x=c.getContext('2d')!;x.fillStyle='#fff';x.fillRect(0,0,400,560);return c.toDataURL('image/png');})(),originalUrl:''}] as any : undefined;
kitchenTransport.call = async body => { await new Promise(r=>setTimeout(r,120)); return call(body); };

async function seed(){
  const at = (t:string) => `2026-12-02T${t}:00.000Z`;
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'walkin',departmentId:'dept_kitchen',branchId:'b1',name:'Walk-in fridge',kind:'FRIDGE',location:'Back kitchen',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'Morning',dueFrom:'08:00',dueBy:'11:00'},{name:'Afternoon',dueFrom:'14:00',dueBy:'17:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'freezer',departmentId:'dept_kitchen',branchId:'b1',name:'Chest freezer',kind:'FREEZER',location:'Store room',draftMin:null,draftMax:-15,responsibleRole:'STAFF',checks:[{name:'Morning',dueFrom:'08:00',dueBy:'11:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'kf1',departmentId:'dept_kitchen',branchId:'b1',name:'Kitchen_Fridge01',kind:'FRIDGE',location:'Line',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'AM',dueFrom:'08:00',dueBy:'11:00'},{name:'PM',dueFrom:'17:00',dueBy:'20:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'kf2',departmentId:'dept_kitchen',branchId:'b1',name:'Kitchen_Fridge02',kind:'FRIDGE',location:'Line',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'AM',dueFrom:'08:00',dueBy:'11:00'},{name:'PM',dueFrom:'17:00',dueBy:'20:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'kf3',departmentId:'dept_kitchen',branchId:'b1',name:'Kitchen_Fridge03',kind:'FRIDGE',location:'Line',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'AM',dueFrom:'08:00',dueBy:'11:00'},{name:'PM',dueFrom:'17:00',dueBy:'20:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'sushi',departmentId:'dept_sushi',branchId:'b1',name:'Sushi counter fridge',kind:'FRIDGE',location:'Front counter',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'Morning',dueFrom:'10:00',dueBy:'12:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'probe1',branchId:'b1',name:'Probe 1',kind:'PROBE',location:'Pass'}});
  // One-flow change (9 Dec 2026): a pH meter is equipment too, and a second copy of the opening checks shows in the tidy-up list.
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'phm1',departmentId:'dept_sushi',branchId:'b1',name:'Sushi pH meter',kind:'PH_METER',location:'Sushi counter'}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'opening',departmentId:'dept_kitchen',name:'Opening checks',kind:'OPENING',templateKey:'opening',branchIds:['b1'],schedule:{frequency:'DAILY',dueFrom:'07:00',dueBy:'10:00',responsibleRole:'MANAGER'},items:[
    {id:'o1',section:'Kitchen',label:'Hand wash basins stocked with soap and paper towels',answer:'YES_NO'},
    {id:'o2',section:'Kitchen',label:'Work surfaces clean and sanitised',answer:'YES_NO'},
    {id:'o3',section:'Kitchen',label:'Drainage system running freely',answer:'YES_NO',supplement:true},
    {id:'o4',section:'Sushi',label:'Sushi rice acidity reading',answer:'NUMBER',required:false},
    {id:'o5',section:'Pests',label:'Any sign of pests?',answer:'YES_NO',expected:'NO'}]}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'closing',name:'Closing checks',kind:'CLOSING',branchIds:['b1'],schedule:{frequency:'DAILY',dueFrom:'21:00',dueBy:'23:30',responsibleRole:'MANAGER'},items:[
    {id:'c1',section:'',label:'All food covered, labelled and dated',answer:'YES_NO'},{id:'c2',section:'',label:'Bins emptied',answer:'YES_NO'}]}});
  for (const id of ['opening2','opening3']) await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id,name:id==='opening2'?'Opening and pest checks':'Morning opening',kind:'OPENING',templateKey:'opening',branchIds:['b2'],schedule:{frequency:'DAILY',dueFrom:'07:00',dueBy:'11:00',responsibleRole:''},items:[{id:'x1',section:'Staff',label:'Handwashing on arrival checked',answer:'YES_NO'}]}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'deep',departmentId:'dept_kitchen',name:'Kitchen deep clean',kind:'CLEANING',branchIds:['b1'],schedule:{frequency:'WEEKLY',weekdays:[3],dueFrom:'15:00',dueBy:'18:00',responsibleRole:'STAFF'},items:[{id:'d1',section:'',label:'Extraction hood filters cleaned',answer:'YES_NO'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'dish1',branchId:'b1',name:'Dishwasher',kind:'DISHWASHER',location:'Wash-up',draftMin:82,draftMax:null,responsibleRole:'STAFF',checks:[{name:'Lunch',dueFrom:'11:00',dueBy:'13:00'}]}});
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'b2fridge',branchId:'b2',name:'Prep fridge',kind:'FRIDGE',location:'Kitchen',draftMin:0,draftMax:5,responsibleRole:'STAFF',checks:[{name:'Morning',dueFrom:'08:00',dueBy:'10:00'}]}});
  // Departments (owner, 9 Dec 2026): a Bar fridge and lists, and weekly and monthly tasks, one missed on its day.
  await call({action:'ks-equipment-save',expectedVersion:0,equipment:{id:'barfridge',departmentId:'dept_bar',branchId:'b1',name:'Bar bottle fridge',kind:'FRIDGE',location:'Bar',draftMin:0,draftMax:8,responsibleRole:'STAFF',checks:[{name:'AM',dueFrom:'10:00',dueBy:'11:30'},{name:'PM',dueFrom:'18:00',dueBy:'19:00'}]}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'baropen',departmentId:'dept_bar',name:'Bar opening checks',kind:'OPENING',branchIds:['b1'],schedule:{frequency:'DAILY',dueFrom:'10:00',dueBy:'11:00',responsibleRole:''},items:[
    {id:'bo1',section:'',label:'Ice machine clean and full',answer:'YES_NO'},{id:'bo2',section:'',label:'Glass washer at temperature',answer:'YES_NO'}]}});
  await call({action:'ks-checklist-save',expectedVersion:0,checklist:{id:'barclean',departmentId:'dept_bar',name:'Bar deep clean',kind:'CLEANING',branchIds:['b1'],schedule:{frequency:'WEEKLY',weekdays:[1],dueFrom:'',dueBy:'23:00',responsibleRole:''},items:[
    {id:'bc1',section:'',label:'Beer lines cleaned',answer:'YES_NO'},{id:'bc2',section:'',label:'Back bar shelves cleaned',answer:'YES_NO'}]}});
  // Stage 2 (owner, 9 Dec 2026): cooking methods with items per weekday, and scheduled routines.
  const all=[0,1,2,3,4,6];
  await call({action:'ks-plan-save',expectedVersion:0,plan:{id:'cook',use:'COOKING',name:'Cooking',kind:'COOKING',departmentId:'dept_kitchen',branchIds:['b1'],freeDays:[5],freeMin:3,
    items:[{id:'katsu',name:'Chicken katsu',weekdays:all},{id:'pork',name:'Pork belly',weekdays:[3,6]},{id:'curry',name:'Beef curry',weekdays:[2,4]},{id:'gyoza',name:'Pork gyoza',weekdays:all}]}});
  await call({action:'ks-plan-save',expectedVersion:0,plan:{id:'reheat',use:'COOKING',name:'Reheat',kind:'REHEATING',departmentId:'dept_kitchen',branchIds:['b1'],freeDays:[],freeMin:3,
    items:[{id:'sauce',name:'Katsu curry sauce',weekdays:[0,1,2,3,4,5,6]}]}});
  await call({action:'ks-plan-save',expectedVersion:0,plan:{id:'thermo',use:'ROUTINE',name:'Thermometer calibration',kind:'PROBE_CALIBRATION',departmentId:'dept_kitchen',branchIds:['b1'],schedule:{frequency:'MONTHLY',monthDay:2},checks:[{name:'Check',dueFrom:'',dueBy:'23:00'}]}});
  await call({action:'ks-plan-save',expectedVersion:0,plan:{id:'phmeter',use:'ROUTINE',name:'pH meter calibration',kind:'PH_CALIBRATION',departmentId:'dept_sushi',branchIds:['b1'],schedule:{frequency:'MONTHLY',monthDay:1},checks:[{name:'Check',dueFrom:'',dueBy:'23:00'}]}});
  await call({action:'ks-plan-save',expectedVersion:0,plan:{id:'rice',use:'ROUTINE',name:'Rice pH',kind:'RICE_PH',departmentId:'dept_sushi',branchIds:['b1'],schedule:{frequency:'DAILY'},checks:[{name:'AM',dueFrom:'10:00',dueBy:'12:00'},{name:'PM',dueFrom:'17:00',dueBy:'19:00'}]}});
  await call({action:'ks-process-limits-save',expectedVersion:0,cookingMin:75,reheatingMin:75,hotHoldMin:63,riceMaxPh:4.3,coolingTargetMax:8,coolingMaxMinutes:90,probeTolerance:1,phTolerance:0.1});
  for (const [i,d] of ['2026-11-26','2026-11-27','2026-11-28','2026-11-29','2026-11-30','2026-12-01'].entries()) {
    clock=`${d}T23:59:00.000Z`;
    if (i!==2) await call({action:'ks-record',requestId:`h${i}`,record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'walkin',slot:'e:walkin:Morning',observedAt:`${d}T${i%3?'09':'11'}:30:00.000Z`,reading:3}});
    await call({action:'ks-record',requestId:`h${i}b`,record:{type:'CHECKLIST',branchId:'b1',checklistId:'opening',checklistVersion:1,slot:'c:opening',observedAt:`${d}T08:40:00.000Z`,answers:[{itemId:'o1',value:'YES'},{itemId:'o2',value:'YES'},{itemId:'o3',value:'YES'},{itemId:'o4',value:''},{itemId:'o5',value:'NO'}]}});
    if (i>3) await call({action:'ks-record',requestId:`h${i}c`,record:{type:'TEMPERATURE',branchId:'b2',equipmentId:'b2fridge',slot:'e:b2fridge:Morning',observedAt:`${d}T08:50:00.000Z`,reading:4}});
  }
  clock = '2026-12-01T20:00:00.000Z';
  clock = at('11:30');
  const display = () => { const c=document.createElement('canvas');c.width=480;c.height=320;const g=c.getContext('2d')!;g.fillStyle='#2d3a2a';g.fillRect(0,0,480,320);g.fillStyle='#111';g.fillRect(90,90,300,140);
    g.fillStyle='#7CFC9A';g.font='bold 84px monospace';g.fillText('3.4°C',110,190);g.fillStyle='#ccc';g.font='20px sans-serif';g.fillText('Synthetic preview photo',130,280);return c.toDataURL('image/jpeg',0.8).split(',')[1]; };
  await call({action:'ks-record',requestId:'s1',record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'walkin',slot:'e:walkin:Morning',observedAt:at('09:05'),reading:3.4,photos:[{mime:'image/jpeg',base64:display()}]}});
  await call({action:'ks-reminders-save',branchId:'b1',expectedVersion:0,enabled:true,recipients:'manager@test.example'});
  await call({action:'ks-record',requestId:'s2',record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'freezer',slot:'e:freezer:Morning',observedAt:at('09:07'),reading:-12,immediateAction:'Door was left open. Closed it, rechecked in 30 minutes and told the manager.'}});
  await call({action:'ks-record',requestId:'s3',record:{type:'CHECKLIST',branchId:'b1',checklistId:'opening',checklistVersion:1,slot:'c:opening',observedAt:at('09:20'),
    answers:[{itemId:'o1',value:'NO'},{itemId:'o2',value:'YES'},{itemId:'o3',value:'YES'},{itemId:'o4',value:''},{itemId:'o5',value:'NO'}],immediateAction:'Refilled paper towels at basin 2.'}});
  clock = NOW;
  await call({action:'ks-record',requestId:'p1',record:{type:'PROCESS',branchId:'b1',slot:'k:cook:katsu',observedAt:at('11:10'),process:{kind:'COOKING',product:'Chicken katsu',batch:'A1',probeId:'probe1',reading:79.5}}});
  await call({action:'ks-record',requestId:'p2',record:{type:'PROCESS',branchId:'b1',observedAt:at('08:15'),process:{kind:'PROBE_CALIBRATION',probeId:'probe1',reading:0.2,reading2:99.6,outcome:'IN_USE',method:'Iced and boiling water'}}});
  await call({action:'ks-record',requestId:'p5',record:{type:'PROCESS',branchId:'b1',observedAt:at('10:05'),process:{kind:'RICE_PH',batch:'Rice 1',session:'AM',acidifiedAt:at('09:40'),method:'pH meter 1',calibrationRef:'Buffer check 1 Dec',reading:4.1,reading2:24}}});
  await call({action:'ks-record',requestId:'p6',record:{type:'PROCESS',branchId:'b1',observedAt:at('11:20'),process:{kind:'RICE_PH',batch:'Rice 2',session:'AM',acidifiedAt:at('11:00'),method:'pH strips',reading:4.6,reading2:26},immediateAction:'Held the batch and added more vinegar mix. Manager told.'}});
  await call({action:'ks-record',requestId:'p11',record:{type:'PROCESS',branchId:'b1',slot:'k:cook:pork',observedAt:at('11:30'),process:{kind:'COOKING',product:'Pork belly',notMade:'Not enough pork delivered'}}});
  await call({action:'ks-record',requestId:'p7',record:{type:'PROCESS',branchId:'b1',observedAt:at('12:00'),process:{kind:'HOT_HOLDING',product:'Test katsu curry sauce',probeId:'probe1',reading:68}}});
  await call({action:'ks-action-note',id:'a_r_s2',expectedVersion:1,stage:'AWAITING_REVIEW',text:'Freezer back to -19°C after 30 minutes. Stock checked, still frozen.'});
  await call({action:'ks-record',requestId:'p3',record:{type:'PROCESS',branchId:'b1',observedAt:at('11:00'),process:{kind:'COOLING',step:'START',product:'Test curry sauce',batch:'CS-12',method:'Shallow trays in the walk-in',probeId:'probe1',reading:68}}});
  await call({action:'ks-record',requestId:'p4',record:{type:'PROCESS',branchId:'b1',observedAt:at('11:45'),process:{kind:'COOLING',step:'CHECK',coolingId:'c_r_p3',expectedVersion:1,probeId:'probe1',reading:31}}});
  await call({action:'ks-record',requestId:'p8',record:{type:'PROCESS',branchId:'b1',observedAt:at('08:30'),process:{kind:'PH_CALIBRATION',method:'Hanna pH meter 1',reading:7.03,reading2:4.02,outcome:'IN_USE'}}});
  await call({action:'ks-record',requestId:'p9',record:{type:'PROCESS',branchId:'b1',observedAt:at('09:00'),process:{kind:'PARASITE_FREEZE',product:'Test wild tuna loin',batch:'D-0212',method:'FROZEN_IN_HOUSE',startedAt:'2026-11-30T08:00:00.000Z',reading:-22}}});
  await call({action:'ks-record',requestId:'p10',record:{type:'PROCESS',branchId:'b1',observedAt:at('09:05'),process:{kind:'PARASITE_FREEZE',product:'Test farmed salmon',batch:'D-0213',method:'SUPPLIER_EXEMPT',evidence:'Supplier spec on file (test)'}}});
  const cert = btoa('%PDF-1.4\n% synthetic certificate\n%%EOF');
  await call({action:'ks-doc-upload',requestId:'doc3',title:'BRCGS certificate (test)',category:'Supplier certificate',supplierName:'Test supplier A',expiresOn:'2026-11-20',branchIds:[],fileName:'brcgs-test.pdf',mime:'application/pdf',base64:cert});
  await call({action:'ks-doc-upload',requestId:'doc4',title:'SALSA certificate (test)',category:'Supplier certificate',supplierName:'Test supplier B',expiresOn:'2026-12-29',branchIds:[],fileName:'salsa-test.pdf',mime:'application/pdf',base64:cert});
  await call({action:'ks-doc-upload',requestId:'doc5',title:'Halal certificate (test)',category:'Supplier certificate',supplierName:'Test supplier C',expiresOn:'2027-08-31',branchIds:[],fileName:'halal-test.pdf',mime:'application/pdf',base64:cert});
  await call({action:'ks-doc-upload',requestId:'doc1',title:'HACCP plan (test)',category:'HACCP plan',branchIds:[],fileName:'haccp-plan-test.pdf',mime:'application/pdf',base64:btoa('%PDF-1.4\n% synthetic preview file\n%%EOF')});
  await call({action:'ks-doc-upload',requestId:'doc2',title:'Pest control visit report',category:'Pest control',branchIds:['b1'],fileName:'pest-visit-nov.pdf',mime:'application/pdf',base64:btoa('%PDF-1.4\n% synthetic\n%%EOF')});
  await call({action:'ks-manual-start'});
  await call({action:'ks-manual-approve',id:'team',expectedVersion:1,reviewDue:'2027-12-01'});
  // A page edited after approval, so the approve screen can show what changed (synthetic wording).
  const team = (await call({action:'ks-manual-list'})).pages.find((p:any)=>p.id==='team');
  await call({action:'ks-manual-save',expectedVersion:1,page:{...team,changeReason:'Team list updated and review dates added',readBy:'ALL',suggestions:team.suggestions.map((x:any,i:number)=>i===0?{...x,status:'DONE'}:x),
    body:team.body.replace('Staff representatives (ideally one from','Staff representatives (one from')+'\nThe team last reviewed this plan on 1 December 2026. Next review: December 2027.'}});
  const ccp = (await call({action:'ks-manual-list'})).pages.find((p:any)=>p.id==='ccp');
  const {STARTER_CCPS} = await import('../shared/haccp-manual');
  const limits = ['75°C core for 30 seconds (test value)','8°C within 90 minutes (test value)','63°C or above (test value)','5°C or below (test value)','','pH 4.3 or below (test value)'];
  await call({action:'ks-manual-save',expectedVersion:1,page:{...ccp,changeReason:'CCP table added',ccps:STARTER_CCPS.map((r,i)=>({...r,id:`c${i}`,limit:limits[i]}))}});
  await call({action:'ks-manual-branch-save',branchId:'b1',pageId:'team',expectedVersion:0,text:'# Test branch team\n- Branch manager: Test manager\n- Head chef: Test chef'});
  await call({action:'ks-manual-review-save',requestId:'rv1',expectedVersion:0,review:{trigger:'NEW_SUPPLIER',title:'New fish supplier (test)',details:'Test fishmonger starts in January.',pageIds:['sushi','suppliers'],answers:{suppliers:'NO'},people:'Preview owner',findings:'',actions:[{id:'a1',text:'Get the supplier freezing evidence',owner:'GM',due:'2026-12-20'}]}});
  await call({action:'ks-manual-comment',pageId:'team',requestId:'cm1',text:'Is the external expert still F. H. Hau Centre? (test)'});
  clock = NOW;
}
useAppStore.setState({currentUser:{id:'owner',role:'CREATOR',active:true,displayName:'Preview owner'} as any,branches:[{id:'b1',name:'Test branch',active:true},{id:'b2',name:'Second test branch',active:true},{id:'b3',name:'New test branch',active:true}] as any,roles:[{id:'MANAGER',name:'Manager'},{id:'STAFF',name:'Staff'}] as any,
  suppliers:[{id:'s1',name:'Synthetic supplier',active:true},{id:'s2',name:'Test fishmonger',active:true}] as any,orders:[{id:'o1',status:'PLACED',branchId:'b1',supplierId:'s1',supplierNameSnapshot:'Synthetic supplier',createdAt:NOW,deliveryDate:NOW.slice(0,10),items:[{},{},{}],manualItems:[]}] as any});
const view = new URLSearchParams(location.search).get('view');
const offline = new URLSearchParams(location.search).get('offline')==='1';
seed().then(async()=>{
  if (previewParams.get('sorted')==='1') await call({action:'ks-delivery-storage',orderId:'o1',lineId:'p1',storage:'CHILLED'});
  if (offline) {
    localStorage.setItem('htos-kitchen-setup:b1',JSON.stringify(await call({action:'ks-setup',branchId:'b1'})));
    const day = new Date().toLocaleDateString('en-CA',{timeZone:'Europe/London'});
    localStorage.setItem(`htos-kitchen-today:b1:${day}`,JSON.stringify({savedAt:'2026-12-02T12:05:00.000Z',data:await call({action:'ks-today',branchId:'b1',date:day})}));
    localStorage.setItem('htos-kitchen-queue',JSON.stringify([{id:'q1',label:'Sushi counter fridge temperature',queuedAt:clock,body:{action:'ks-record',requestId:'q1',record:{type:'TEMPERATURE',branchId:'b1',equipmentId:'sushi',slot:'e:sushi:Morning',observedAt:clock,reading:4}},error:''}]));
    kitchenTransport.call = async () => { throw new TypeError('Failed to fetch'); };
  } else { localStorage.removeItem('htos-kitchen-queue'); }
}).then(()=>createRoot(document.getElementById('root')!).render(<HashRouter>{view==='delivery'?<main className="h-content" style={{maxWidth:1180,margin:'0 auto'}}>
  {view==='delivery'?<section className="h-dialog-inner ic-staff-report" style={{background:'#fff',borderRadius:16}}><h2>Upload document &amp; report delivery</h2><p className="h-muted">Preview of the new section only; the invoice upload and issue steps above it are unchanged.</p><DeliveryTemperatures orderId="o1" handle={previewParams.get('embedded')==='1'?{current:null}:undefined} photoPages={previewPhotoPages}/></section>:<KitchenSafety/>}
</main>:<PreviewShell/>}</HashRouter>));
/** A stand-in for the real HTOS sidebar, built from the same section list and groups, so screenshots show the menu. */
function PreviewShell(){
  const tab=new URLSearchParams(location.hash.split('?')[1]||'').get('tab')||'overview';
  const phone=window.innerWidth<700;
  return <div className="h-app is-nav-expanded" style={{display:"flex",minHeight:"100vh"}}>
    {!phone&&<aside className="h-sidebar" style={{position:'sticky',top:0,height:'100vh',width:236,flex:'none',background:'#22381f',padding:'18px 14px',overflow:'auto',boxSizing:'border-box'}}>
      <div style={{color:'#fff',fontWeight:700,fontSize:18,margin:'4px 8px 10px'}}>HTOS</div>
      <div className="h-workspace-label" style={{fontSize:11,padding:'8px 8px 0'}}>HTOS HACCP</div>
      <nav className="ws-kitchen" style={{display:'grid'}}>{KITCHEN_SECTIONS.filter(t=>!t.hidden).map((t,i,list)=><React.Fragment key={t.id}>{t.group!==list[i-1]?.group&&<div className="h-nav-group">{tr(KITCHEN_GROUPS[t.group])}</div>}
        <a href={'#/?branch=b1&tab='+t.id} className={tab===t.id?'active':''} style={{display:'block',padding:'9px 12px',fontSize:13,textDecoration:'none'}}>{tr(t.label)}</a></React.Fragment>)}</nav>
    </aside>}
    <main className="h-content" style={{flex:1,minWidth:0,maxWidth:1180,margin:'0 auto',padding:phone?12:'24px 32px',boxSizing:'border-box'}}><KitchenSafety/></main>
  </div>;
}
