// Shared pieces for the quick, phone-first way of recording kitchen checks:
import {tr} from './i18n';
// pick the item from a tile list, set the reading on a dial with big buttons, then an optional comment and Submit.
// The flow is copied from how Leafe works; the wording, food list and look are HTOS's own.
import React,{useMemo,useState} from 'react';
import {Button,Modal} from './ui';

// ---------- food list ----------
export interface FoodGroup {id:string;label:string;icon:string;items:string[]}
export const FOOD_GROUPS:FoodGroup[] = [
 {id:'chicken',label:'Chicken',icon:'🍗',items:['Chicken katsu','Chicken thigh','Chicken breast','Chicken wings','Teriyaki chicken','Chicken gyoza','Chicken curry','Chicken stock']},
 {id:'beef',label:'Beef',icon:'🥩',items:['Beef brisket','Sliced beef','Beef rendang','Beef stock','Minced beef']},
 {id:'pork',label:'Pork and duck',icon:'🥓',items:['Pork belly','Chashu pork','Pork gyoza','Char siu','Crispy duck','Duck breast']},
 {id:'fish',label:'Fish and seafood',icon:'🐟',items:['Salmon','Tuna','Prawns','Tempura prawns','Squid','Crab','Fish cake','Cod']},
 {id:'rice',label:'Rice and noodles',icon:'🍚',items:['Steamed rice','Sushi rice','Fried rice','Ramen noodles','Udon noodles','Rice noodles','Egg noodles']},
 {id:'eggs',label:'Eggs and tofu',icon:'🥚',items:['Ramen egg','Omelette','Fried egg','Tofu','Agedashi tofu']},
 {id:'soups',label:'Soups and sauces',icon:'🍲',items:['Ramen broth','Miso soup','Laksa broth','Katsu curry sauce','Teriyaki sauce','Satay sauce']},
 {id:'veg',label:'Vegetables',icon:'🥦',items:['Pak choi','Mixed vegetables','Edamame','Vegetable gyoza','Spring rolls','Vegetable tempura']},
 {id:'desserts',label:'Desserts',icon:'🍮',items:['Mochi','Ice cream','Cheesecake','Custard']},
];
export const PRODUCE_GROUPS:FoodGroup[] = [
 {id:'salad',label:'Salad and leaves',icon:'🥬',items:['Lettuce','Mixed leaves','Spring onion','Coriander','Mint','Thai basil']},
 {id:'veg',label:'Vegetables',icon:'🥕',items:['Carrot','Cucumber','Beansprouts','Pak choi','Peppers','Chilli','Ginger']},
 {id:'fruit',label:'Fruit',icon:'🍓',items:['Strawberries','Berries','Mango','Lime','Lemon','Apples','Grapes']},
];

const store={
 get(key:string):string[]{try{const v=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string'):[];}catch{return [];}},
 set(key:string,v:string[]){try{localStorage.setItem(key,JSON.stringify(v.slice(0,60)));}catch{/* private mode: favourites are a convenience only */}},
};
/** Remembers a food was used on this device so it shows under "Most used". */
export function rememberFood(list:string,name:string){
 const key=`htos-ks-used-${list}`;
 store.set(key,[name,...store.get(key)].slice(0,60));
}
function mostUsed(list:string):string[]{
 const counts=new Map<string,number>();for(const n of store.get(`htos-ks-used-${list}`))counts.set(n,(counts.get(n)||0)+1);
 return [...counts.entries()].sort((a,b)=>b[1]-a[1]).map(([n])=>n).slice(0,8);
}

/** Tile list of foods with favourites, most used, groups, search and "add your own". */
export function FoodPicker({list='food',groups=FOOD_GROUPS,value,onPick}:{list?:string;groups?:FoodGroup[];value:string;onPick:(name:string)=>void}){
 const favKey=`htos-ks-fav-${list}`;
 const [favs,setFavs]=useState(()=>store.get(favKey)),[used]=useState(()=>mostUsed(list));
 const [tab,setTab]=useState<string>(()=>favs.length?'fav':used.length?'used':groups[0].id),[find,setFind]=useState(''),[own,setOwn]=useState('');
 const toggleFav=(name:string)=>{const next=favs.includes(name)?favs.filter(f=>f!==name):[name,...favs];setFavs(next);store.set(favKey,next);};
 const q=find.trim().toLowerCase();
 const items=useMemo(()=>q?[...new Set(groups.flatMap(g=>g.items))].filter(n=>n.toLowerCase().includes(q))
  :tab==='fav'?favs:tab==='used'?used:groups.find(g=>g.id===tab)?.items||[],[q,tab,favs,used,groups]);
 const icon=(name:string)=>groups.find(g=>g.items.includes(name))?.icon||'🍽️';
 return <div className="lf-picker">
  <input className="lf-search" type="search" aria-label={tr('Find a food')} placeholder={tr('Find a food')} value={find} onChange={e=>setFind(e.target.value)}/>
  {!q&&<div className="lf-tabs" role="tablist">
   {[{id:'fav',label:'★ '+tr('Favourites')},{id:'used',label:tr('Most used')},...groups.map(g=>({id:g.id,label:`${g.icon} ${tr(g.label)}`}))].map(t=><button key={t.id} type="button" role="tab" aria-selected={tab===t.id} className={tab===t.id?'on':''} onClick={()=>setTab(t.id)}>{t.label}</button>)}
  </div>}
  {items.length?<div className="lf-tiles">{items.map(n=><div key={n} className={`lf-tile ${value===n?'on':''}`}>
   <button type="button" className="lf-tile-main" onClick={()=>onPick(n)}><span className="lf-icon" aria-hidden="true">{icon(n)}</span><span>{n}</span></button>
   <button type="button" className={`lf-star ${favs.includes(n)?'on':''}`} aria-label={favs.includes(n)?tr('Remove {name} from favourites',{name:n}):tr('Add {name} to favourites',{name:n})} onClick={()=>toggleFav(n)}>★</button>
  </div>)}</div>
  :<p className="h-muted lf-empty">{tr(q?'No food matches. Add it below.':tab==='fav'?'Tap the star on any food to keep it here.':'Foods you record on this device will show here.')}</p>}
  <div className="lf-own"><input aria-label={tr('Add your own food')} maxLength={120} placeholder={tr('Not listed? Type the food')} value={own} onChange={e=>setOwn(e.target.value)}/><Button type="button" variant="secondary" disabled={!own.trim()} onClick={()=>onPick(own.trim())}>{tr('Use this')}</Button></div>
 </div>;
}

/** Simple tiles for choosing one thing, such as a probe or a fridge. */
export function ChoiceTiles({options,value,onPick}:{options:{id:string;label:string;detail?:string;icon?:string;done?:boolean}[];value:string;onPick:(id:string)=>void}){
 return <div className="lf-tiles">{options.map(o=><div key={o.id} className={`lf-tile ${value===o.id?'on':''} ${o.done?'done':''}`}>
  <button type="button" className="lf-tile-main" onClick={()=>onPick(o.id)}>{o.icon&&<span className="lf-icon" aria-hidden="true">{o.icon}</span>}<span>{tr(o.label)}{o.detail&&<small>{tr(o.detail)}</small>}</span></button>
 </div>)}</div>;
}

// ---------- reading dial ----------
const round1=(n:number)=>Math.round(n*10)/10;
/** Big minus and plus buttons, the number in the middle, and a dial showing where the reading sits against the draft limit. */
export function ReadingDial({label,value,setValue,lo,hi,start,min,max,unit='°C',step=1,fine=0.1,limitText}:{label:string;value:string;setValue:(v:string)=>void;lo:number;hi:number;start:number;min:number|null;max:number|null;unit?:string;step?:number;fine?:number;limitText:string}){
 const n=value===''?null:Number(value),ok=n==null||!Number.isFinite(n)?null:!((min!=null&&n<min)||(max!=null&&n>max));
 const bump=(d:number)=>setValue(String(round1((n!=null&&Number.isFinite(n)?n:start)+d)));
 // Semicircle from lo (left) to hi (right).
 const angle=(v:number)=>Math.PI*(1-Math.min(1,Math.max(0,(v-lo)/(hi-lo))));
 const pt=(v:number,r:number)=>[100+r*Math.cos(angle(v)),100-r*Math.sin(angle(v))];
 const arc=(a:number,b:number)=>{const [x1,y1]=pt(a,80),[x2,y2]=pt(b,80);return `M${x1.toFixed(1)} ${y1.toFixed(1)} A80 80 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;};
 const zoneA=min??lo,zoneB=max??hi,hasZone=min!=null||max!=null;
 const needle=n!=null&&Number.isFinite(n)?pt(n,66):null;
 return <div className={`lf-dial ${ok===true?'ok':ok===false?'bad':''}`}>
  <svg viewBox="0 0 200 112" role="img" aria-label={`${label}: ${n==null?'not set':`${n}${unit}`}. ${limitText}`}>
   <path d={arc(lo,hi)} className="lf-track"/>
   {hasZone&&<path d={arc(Math.max(lo,zoneA),Math.min(hi,zoneB))} className="lf-zone"/>}
   {needle&&<><line x1="100" y1="100" x2={needle[0].toFixed(1)} y2={needle[1].toFixed(1)} className="lf-needle"/><circle cx="100" cy="100" r="5" className="lf-hub"/></>}
   <text x="20" y="110" className="lf-scale">{lo}</text><text x="180" y="110" className="lf-scale" textAnchor="end">{hi}</text>
  </svg>
  <div className="lf-reading">
   <button type="button" className="lf-big" aria-label={`Down ${step}`} onClick={()=>bump(-step)}>−</button>
   <label className="lf-value"><span className="sr-only">{tr(label)}</span><input type="number" inputMode="decimal" step={fine} required value={value} placeholder={String(start)} onChange={e=>setValue(e.target.value)}/><span>{unit}</span></label>
   <button type="button" className="lf-big" aria-label={`Up ${step}`} onClick={()=>bump(step)}>+</button>
  </div>
  <div className="lf-fine"><button type="button" onClick={()=>bump(-fine)}>−{fine}</button><button type="button" onClick={()=>bump(fine)}>+{fine}</button></div>
  <p className="lf-target"><strong>{tr(label)}</strong> · {tr(limitText)}</p>
  {ok===false&&<p className="lf-warn" role="alert">{tr('Outside the draft limit')}</p>}
 </div>;
}

// ---------- step-by-step form ----------
export interface Step {title:string;body:React.ReactNode;ready?:boolean;hint?:string}
/** A full-page form shown one step at a time, with Back, Next and a final Submit. */
export function StepForm({title,steps,onClose,onSubmit,submitLabel='Submit record',busy,feedback,startAt=0}:{title:string;steps:Step[];onClose:()=>void;onSubmit:()=>void;submitLabel?:string;busy?:boolean;feedback?:React.ReactNode;startAt?:number}){
 const [at,setAt]=useState(Math.min(startAt,steps.length-1));
 const step=steps[Math.min(at,steps.length-1)],last=at>=steps.length-1;
 const next=(e:React.FormEvent)=>{e.preventDefault();if(last)onSubmit();else setAt(a=>a+1);};
 return <Modal title={title} wide className="ks-form-page lf-form" onClose={onClose}><form onSubmit={next}>
  <ol className="lf-steps" aria-label={tr('Steps')}>{steps.map((s,i)=><li key={s.title} className={i===at?'on':i<at?'done':''}>{tr(s.title)}</li>)}</ol>
  <div className="lf-step">{step.body}</div>
  {feedback}
  <div className="h-dialog-foot lf-foot">
   {at>0?<Button type="button" variant="secondary" onClick={()=>setAt(a=>a-1)}>{tr('Back')}</Button>:<Button type="button" variant="secondary" onClick={onClose}>{tr('Cancel')}</Button>}
   <Button type="submit" busy={last&&busy} disabled={step.ready===false}>{tr(last?submitLabel:'Next')}</Button>
  </div>
  {step.ready===false&&step.hint&&<p className="h-muted lf-hint">{tr(step.hint)}</p>}
 </form></Modal>;
}
