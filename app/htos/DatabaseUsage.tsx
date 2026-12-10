import {useEffect,useRef,useState} from 'react';
import {api} from './ui';
import {useAppStore} from '../../store';
import {auth} from '../../firebase-config';
import {FLUSH_MS,pendingCount,putBack,takeCounts} from '../../shared/read-tally';

// Owner-only view of today's database use against Firestore's free daily allowance.
// Checked when the app opens and every 30 minutes while the tab is visible.
export const USAGE_CHECK_MS=30*60*1000;
// Firebase sign-in tokens last an hour; refresh the kept copy well before that.
export const TOKEN_REFRESH_MS=20*60*1000;
type Areas={rows:{screen:string;data:string;reads:number}[];total:number};
export type Usage={areas?:Areas}&({available:true;resetsAt:string;checkedAt:string;totals:{reads:number;writes:number;deletes:number};free:{reads:number;writes:number;deletes:number};hourlyReads:{hour:string;reads:number}[];warning:''|'near'|'over'}|{available:false;reason:'permission'|'unavailable';checkedAt:string});

const n=(v:number)=>v.toLocaleString('en-GB');
const time=(iso:string)=>new Date(iso).toLocaleTimeString('en-GB',{hour:'numeric',minute:'2-digit',timeZone:'Europe/London'});
const hourLabel=(iso:string)=>new Date(iso).toLocaleTimeString('en-GB',{hour:'2-digit',hour12:false,timeZone:'Europe/London'});
export function usageShare(u:Usage){if(!u.available)return 0;return Math.max(u.totals.reads/u.free.reads,u.totals.writes/u.free.writes,u.totals.deletes/u.free.deletes);}
// Pay-as-you-go (Blaze): use above the free allowance is billed, not blocked. Rough Firestore list price.
export function extraCostPence(u:Usage){if(!u.available)return 0;return Math.max(0,u.totals.reads-u.free.reads)/100000*5+Math.max(0,u.totals.writes-u.free.writes)/100000*15;}

/** Every signed-in device sends its read counts every 15 minutes and when the app is hidden. */
export function useReadLogFlush(active:boolean){
 useEffect(()=>{
  if(!active)return;
  const flush=()=>{if(!pendingCount())return;const counts=takeCounts();api('/api/admin/workspace',{action:'read-log',counts},{notifyChange:false}).catch(()=>putBack(counts));};
  // Reloads, app updates and closing the tab used to lose the counts not yet sent (10 Dec 2026: about a third of
  // the day's reads never reached the log). Keep a sign-in token ready, so the counts can go in a request the
  // browser finishes after the page has gone.
  let token='';const keepToken=()=>{void auth?.currentUser?.getIdToken().then((value:string)=>{token=value;}).catch(()=>{});};
  keepToken();const tokenTimer=setInterval(keepToken,TOKEN_REFRESH_MS);
  const leaving=()=>{
   if(!pendingCount())return;if(!token){flush();return;}
   const counts=takeCounts();
   try{void fetch('/api/admin/workspace',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'read-log',counts})}).then(r=>{if(!r.ok)putBack(counts);}).catch(()=>putBack(counts));}catch{putBack(counts);}
  };
  const hidden=()=>{if(document.visibilityState==='hidden')leaving();};
  const timer=setInterval(flush,FLUSH_MS);document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',leaving);
  return()=>{clearInterval(timer);clearInterval(tokenTimer);document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',leaving);flush();};
 },[active]);
}

export function useDatabaseUsage(){
 const owner=useAppStore(s=>s.currentUser?.role==='CREATOR'&&s.currentUser?.active===true);
 const [usage,setUsage]=useState<Usage|null>(null);
 useEffect(()=>{
  if(!owner){setUsage(null);return;}
  let alive=true;
  const check=()=>{if(document.visibilityState!=='visible')return;api('/api/admin/workspace',{action:'database-usage'},{notifyChange:false}).then(r=>{if(alive)setUsage(r as Usage);}).catch(()=>{});};
  check();const timer=setInterval(check,USAGE_CHECK_MS);
  return()=>{alive=false;clearInterval(timer);};
 },[owner]);
 return usage;
}

function Meter({label,used,free}:{label:string;used:number;free:number}){
 const pct=Math.round(used/free*100);
 return <div className="h-usage-meter"><div><span>{label}</span><strong>{n(used)}</strong><small>of {n(free)} free</small></div><i><b style={{width:`${Math.min(100,pct)}%`}} className={pct>=100?'is-over':pct>=80?'is-near':''}/></i></div>;
}

const SCREEN:Record<string,string>={home:'Home (workspace choice)',overview:'Overview',orders:'Order history',deliveries:'Incoming orders',checks:'Delivery checks','new-order':'Place an order',checklists:'Order checklist',settings:'Settings',haccp:'HACCP',kitchen:'HACCP',menu:'Menu',stock:'Stock & waste',cron:'Automatic jobs',reports:'Reports','catalogue-prices':'Price approvals',catalogue:'Catalogue',prices:'Prices'};
const screenName=(s:string)=>SCREEN[s]||SCREEN[s.split('-')[0]]||(s.startsWith('settings-')?'Settings · '+s.slice(9).replace(/-/g,' '):s.replace(/-/g,' '));
/** One line per area: HACCP's sub-pages (kitchen, kitchen-daily, haccp…) and Settings' tabs each count once. */
export const areaName=(s:string)=>screenName(s).split(' · ')[0];
export function readsByArea(rows:Areas['rows']){
 const by=new Map<string,number>();
 for(const r of rows){const a=areaName(r.screen);by.set(a,(by.get(a)||0)+r.reads);}
 return [...by].sort((a,b)=>b[1]-a[1]);
}
const dataName=(d:string)=>d.replace(/^data-read-/,'').replace(/^ks-/,'HACCP ').replace(/-/g,' ');
function AreaList({areas}:{areas:Areas}){
 const [all,setAll]=useState(false);
 const screens=readsByArea(areas.rows),shown=all?areas.rows.slice(0,25):[];
 return <section className="h-usage-areas"><h4>Where the reads came from <small>HTOS log</small></h4>
  <ul>{screens.slice(0,6).map(([s,r])=><li key={s}><span>{screenName(s)}</span><i><b style={{width:`${Math.max(2,Math.round(r/areas.total*100))}%`}}/></i><em>{Math.round(r/areas.total*100)}%</em></li>)}</ul>
  <button type="button" className="h-text-button" onClick={()=>setAll(!all)}>{all?'Hide details':'Show details'}</button>
  {all&&<table><tbody>{shown.map(r=><tr key={r.screen+r.data}><td>{screenName(r.screen)}</td><td>{dataName(r.data)}</td><td>{n(r.reads)}</td></tr>)}</tbody></table>}
 </section>;
}

/** Header badge for the owner; opens a small panel. Renders nothing for everyone else. */
export function DatabaseUsageBadge({usage}:{usage:Usage|null}){
 const [open,setOpen]=useState(false),ref=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!open)return;
  const away=(e:MouseEvent)=>{if(!ref.current?.contains(e.target as Node))setOpen(false);};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};
  document.addEventListener('mousedown',away);document.addEventListener('keydown',key);
  return()=>{document.removeEventListener('mousedown',away);document.removeEventListener('keydown',key);};
 },[open]);
 if(!usage?.available)return null;
 const pct=Math.round(usageShare(usage)*100),tone=pct>=100?'is-over':pct>=80?'is-near':'',peak=Math.max(1,...usage.hourlyReads.map(h=>h.reads));
 const pence=extraCostPence(usage);
 return <div className="h-usage" ref={ref}>
  <button type="button" className={`h-usage-pill ${tone}`} aria-expanded={open} aria-haspopup="dialog" onClick={()=>setOpen(!open)} title="Database use today (owner only)"><i/><span className="h-usage-word">Database </span>{pct}%</button>
  {open&&<div className="h-usage-panel" role="dialog" aria-label="Database use today">
   <header><span className="h-eyebrow">OWNER ONLY</span><h3>Database use today</h3><p>Since 8:00. The free allowance resets at {time(usage.resetsAt)}.</p></header>
   <Meter label="Reads" used={usage.totals.reads} free={usage.free.reads}/>
   <Meter label="Saves" used={usage.totals.writes} free={usage.free.writes}/>
   {usage.hourlyReads.length>0&&<figure className="h-usage-chart" aria-label="Reads by hour">
    <figcaption>Reads by hour</figcaption>
    <div>{usage.hourlyReads.map(h=><span key={h.hour} title={`${hourLabel(h.hour)}:00 – ${n(h.reads)} reads`}><b style={{height:`${Math.max(2,Math.round(h.reads/peak*100))}%`}}/><small>{hourLabel(h.hour)}</small></span>)}</div>
   </figure>}
   {usage.areas&&usage.areas.total>0&&<AreaList areas={usage.areas}/>}
   <p className="h-usage-note">{pct>=100
    ?<>Over the free allowance today. HTOS keeps working on the pay-as-you-go plan; the extra is about {pence<1?'under 1p':`${Math.round(pence)}p`} so far.</>
    :pct>=80?<>Close to the free allowance. HTOS keeps working; use above it is charged at about 5p per 100,000 reads.</>
    :<>Well within the free allowance.</>}</p>
   <small className="h-usage-checked">Checked {time(usage.checkedAt)}. Updates every 30 minutes.</small>
  </div>}
 </div>;
}
