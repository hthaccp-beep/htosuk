import {useEffect,useRef,useState} from 'react';
import {api} from './ui';
import {useAppStore} from '../../store';

// Owner-only view of today's database use against Firestore's free daily allowance.
// Checked when the app opens and every 30 minutes while the tab is visible.
export const USAGE_CHECK_MS=30*60*1000;
export type Usage={available:true;resetsAt:string;checkedAt:string;totals:{reads:number;writes:number;deletes:number};free:{reads:number;writes:number;deletes:number};hourlyReads:{hour:string;reads:number}[];warning:''|'near'|'over'}|{available:false;reason:'permission'|'unavailable';checkedAt:string};

const n=(v:number)=>v.toLocaleString('en-GB');
const time=(iso:string)=>new Date(iso).toLocaleTimeString('en-GB',{hour:'numeric',minute:'2-digit',timeZone:'Europe/London'});
const hourLabel=(iso:string)=>new Date(iso).toLocaleTimeString('en-GB',{hour:'2-digit',hour12:false,timeZone:'Europe/London'});
export function usageShare(u:Usage){if(!u.available)return 0;return Math.max(u.totals.reads/u.free.reads,u.totals.writes/u.free.writes,u.totals.deletes/u.free.deletes);}
// Pay-as-you-go (Blaze): use above the free allowance is billed, not blocked. Rough Firestore list price.
export function extraCostPence(u:Usage){if(!u.available)return 0;return Math.max(0,u.totals.reads-u.free.reads)/100000*5+Math.max(0,u.totals.writes-u.free.writes)/100000*15;}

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
  <button type="button" className={`h-usage-pill ${tone}`} aria-expanded={open} aria-haspopup="dialog" onClick={()=>setOpen(!open)} title="Database use today (owner only)"><i/>Database {pct}%</button>
  {open&&<div className="h-usage-panel" role="dialog" aria-label="Database use today">
   <header><span className="h-eyebrow">OWNER ONLY</span><h3>Database use today</h3><p>Since 8:00. The free allowance resets at {time(usage.resetsAt)}.</p></header>
   <Meter label="Reads" used={usage.totals.reads} free={usage.free.reads}/>
   <Meter label="Saves" used={usage.totals.writes} free={usage.free.writes}/>
   {usage.hourlyReads.length>0&&<figure className="h-usage-chart" aria-label="Reads by hour">
    <figcaption>Reads by hour</figcaption>
    <div>{usage.hourlyReads.map(h=><span key={h.hour} title={`${hourLabel(h.hour)}:00 – ${n(h.reads)} reads`}><b style={{height:`${Math.max(2,Math.round(h.reads/peak*100))}%`}}/><small>{hourLabel(h.hour)}</small></span>)}</div>
   </figure>}
   <p className="h-usage-note">{pct>=100
    ?<>Over the free allowance today. HTOS keeps working on the pay-as-you-go plan; the extra is about {pence<1?'under 1p':`${Math.round(pence)}p`} so far.</>
    :pct>=80?<>Close to the free allowance. HTOS keeps working; use above it is charged at about 5p per 100,000 reads.</>
    :<>Well within the free allowance.</>}</p>
   <small className="h-usage-checked">Checked {time(usage.checkedAt)}. Updates every 30 minutes.</small>
  </div>}
 </div>;
}
