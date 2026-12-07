import {useEffect,useState} from 'react';
import {api} from './ui';
import {useAppStore} from '../../store';

// Owner-only view of today's database use against Firestore's free daily allowance.
// Checked when the app opens and every 30 minutes while the tab is visible.
export const USAGE_CHECK_MS=30*60*1000;
type Usage={available:true;resetsAt:string;checkedAt:string;totals:{reads:number;writes:number;deletes:number};free:{reads:number;writes:number;deletes:number};hourlyReads:{hour:string;reads:number}[];warning:''|'near'|'over'}|{available:false;reason:'permission'|'unavailable';checkedAt:string};

const n=(v:number)=>v.toLocaleString('en-GB');
const time=(iso:string)=>new Date(iso).toLocaleTimeString('en-GB',{hour:'numeric',minute:'2-digit',timeZone:'Europe/London'});
export function usageShare(u:Usage){if(!u.available)return 0;return Math.max(u.totals.reads/u.free.reads,u.totals.writes/u.free.writes,u.totals.deletes/u.free.deletes);}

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

export function DatabaseUsageNotice({usage}:{usage:Usage|null}){
 const [open,setOpen]=useState(false);
 if(!usage?.available||!usage.warning)return null;
 const {totals,free}=usage,pct=Math.round(usageShare(usage)*100);
 return <div className={`h-notice ${usage.warning==='over'?'error':'warning'}`} role="status">
  <strong>Database use today: {pct}% of the free daily allowance.</strong> {n(totals.reads)} of {n(free.reads)} reads, {n(totals.writes)} of {n(free.writes)} saves. It resets at {time(usage.resetsAt)}.
  {usage.warning==='near'?' Ask staff to avoid refreshing pages and to close spare HTOS tabs.':' On the free plan HTOS stops loading and saving until the reset.'}
  {' '}<button type="button" className="h-text-button" onClick={()=>setOpen(!open)}>{open?'Hide hours':'Show by hour'}</button>
  {open&&<table className="h-usage-hours"><thead><tr><th>Hour ending</th><th>Reads</th></tr></thead><tbody>{usage.hourlyReads.map(h=><tr key={h.hour}><td>{time(h.hour)}</td><td>{n(h.reads)}</td></tr>)}</tbody></table>}
 </div>;
}

export function usageLabel(usage:Usage|null){return usage?.available?` · ${Math.round(usageShare(usage)*100)}% used`:'';}
