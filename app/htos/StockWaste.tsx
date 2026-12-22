import {useNavigate,useSearchParams} from 'react-router-dom';
import {wasteInHaccp} from './workspaces';
import React,{useCallback,useEffect,useMemo,useState} from 'react';
import {can as canUser,useAppStore} from '../../store';
import {hasBranchScope} from '../../shared/order-scope';
import {getCaseUnitLabel,getPackUnitLabel,isCaseQtyAllowed,isPackQtyAllowed,type Product} from '../../types';
import {Button,Empty,Field,Heading,Modal,Panel,Tag,api,money,today,useAction} from './ui';
import {countStatusLabels,formatQty,wasteReasons,type StockCount,type StockCountLine,type StockQty,type WasteEntry,type WasteReason,type WasteSummary} from '../../shared/stock';
import './stock.css';

/** Stock & Waste calls go to the server only; the browser never writes stock records. */
export const stockTransport = {call:(body:Record<string,unknown>):Promise<any> => api('/api/admin/workspace', body, {notifyChange:false})};
const st = (body:Record<string,unknown>) => stockTransport.call(body);
const requestId = () => (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g,'').slice(0,60);
const pounds = (p:number|null|undefined) => p==null?'—':money(p/100);
const ukDateTime = (iso?:string) => iso?new Date(iso).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
const localNow = () => { const d = new Date(); d.setSeconds(0,0); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16); };
const daysAgo = (n:number) => new Date(Date.now()-n*86400000).toLocaleDateString('en-CA',{timeZone:'Europe/London'});
const NOT_PLACED = 'Not placed yet';

interface Overview {
  settings:{version:number;areas:string[];productAreas:Record<string,string>};permissions:string[];
  openCount:{id:string;status:StockCount['status'];startedAt:string;startedByName:string;returnedNote:string}|null;
  lastCount:{id:string;submittedAt:string;approvedAt:string;approvedByName:string;products:number;valuePence:number|null}|null;
  deliveriesSince:{since:string;count:number;recent:{id:string;at:string;supplierName:string;items:number}[]};
  wasteWeek:{entries:number;valuePence:number|null;unpriced:number};
}
const tabs = [{id:'overview',label:'Overview'},{id:'count',label:'Stock take'},{id:'waste',label:'Waste log'},{id:'deliveries',label:'Deliveries in'},{id:'setup',label:'Storage areas',permission:'approve_stock_counts'}];

function useBranchProducts(branchId:string){
 const products=useAppStore(s=>s.products),suppliers=useAppStore(s=>s.suppliers);
 return useMemo(()=>{
  const names=new Map(suppliers.map(s=>[s.id,s.name]));
  return products.filter(p=>p.active!==false&&!p.removedAt&&(!p.allowedBranchIds?.length||p.allowedBranchIds.includes(branchId)))
   .map(p=>({...p,supplierName:names.get(p.supplierId)||'Other supplier'}))
   .sort((a,b)=>a.supplierName.localeCompare(b.supplierName)||(a.cataloguePosition??a.displayOrder??0)-(b.cataloguePosition??b.displayOrder??0)||a.name.localeCompare(b.name));
 },[products,suppliers,branchId]);
}
type BranchProduct = Product & {supplierName:string};
const qtyLabel = (p:Product|undefined, q:{cases?:number|null;packs?:number|null}) => formatQty(q,getCaseUnitLabel(p).toLowerCase(),getPackUnitLabel(p).toLowerCase());

export default function StockWaste(){
 const store=useAppStore(),user=store.currentUser!;
 const branches=store.branches.filter(b=>b.active&&hasBranchScope(user as any,b.id));// Settings > Branches order, same as Orders
 const [params,setParams]=useSearchParams();
 const branchId=params.get('branch')||(branches.length===1?branches[0].id:'');
 const tab=params.get('tab')||'overview';
 const [data,setData]=useState<Overview|null>(null);
 const load=useAction();
 const go=(next:Record<string,string>)=>setParams(old=>{const p=new URLSearchParams(old);for(const [k,v] of Object.entries(next))v?p.set(k,v):p.delete(k);return p;});
 const refresh=useCallback(()=>{if(!branchId)return;setData(null);void load.run(async()=>setData(await st({action:'stock-overview',branchId})),'');},[branchId]);
 useEffect(refresh,[refresh]);
 const can=(p:string)=>!!data?.permissions.includes(p);
 const moved=wasteInHaccp(user),navigate=useNavigate();
 // Waste now lives in HACCP; old links to the waste tab follow it there.
 useEffect(()=>{if(moved&&tab==='waste')navigate('/kitchen?'+new URLSearchParams({...(branchId?{branch:branchId}:{}),tab:'waste'}).toString(),{replace:true});},[moved,tab,branchId]);
 const title=moved?'Stock':'Stock & Waste';
 const branchPicker=branches.length>1&&<select aria-label="Branch" value={branchId} onChange={e=>go({branch:e.target.value})}><option value="">Choose a branch</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>;
 return <>
  <Heading eyebrow={title.toUpperCase()} title={title} scope={branchPicker}>Deliveries into stock, stock takes{moved?'':' and the waste log'} for {branches.find(b=>b.id===branchId)?.name||'your branch'}.</Heading>
  {!branches.length?<Empty title="No branches available">Ask your administrator to check your branch access.</Empty>
   :!branchId?<Empty title="Choose a branch">Pick the branch you are working in.</Empty>
   :!data?<>{load.feedback}{!load.error&&<p role="status">Loading {title}…</p>}{load.error&&<Button onClick={refresh}>Try again</Button>}</>
   :<>
    <nav className="h-tabs sw-tabs" aria-label={title+' sections'}>{tabs.filter(t=>(!t.permission||can(t.permission))&&!(moved&&t.id==='waste')).map(t=><button key={t.id} type="button" aria-current={t.id===tab?'page':undefined} className={t.id===tab?'active':''} onClick={()=>go({tab:t.id})}>{t.label}</button>)}</nav>
    {tab==='overview'&&<OverviewTab data={data} can={can} go={go}/>}
    {tab==='count'&&<CountTab key={branchId} branchId={branchId} data={data} can={can} onChanged={refresh}/>}
    {tab==='waste'&&!moved&&<WasteTab key={branchId} branchId={branchId} can={can} onChanged={refresh}/>}
    {tab==='deliveries'&&<DeliveriesTab key={branchId} branchId={branchId}/>}
    {tab==='setup'&&can('approve_stock_counts')&&<SetupTab key={branchId} branchId={branchId} data={data} onSaved={refresh}/>}
   </>}
 </>;
}

function OverviewTab({data,can,go}:{data:Overview;can:(p:string)=>boolean;go:(n:Record<string,string>)=>void}){
 const prices=can('view_prices'),moved=wasteInHaccp(useAppStore(s=>s.currentUser));
 return <>
  <div className="h-metrics">
   <div className="h-metric"><div><span>Last approved stock take</span></div><strong>{data.lastCount?new Date(data.lastCount.submittedAt).toLocaleDateString('en-GB',{day:'numeric',month:'short'}):'None yet'}</strong><small>{data.lastCount?`${data.lastCount.products} products · approved by ${data.lastCount.approvedByName}`:'The first approved count sets the starting point.'}</small></div>
   {prices&&<div className="h-metric"><div><span>Stock value at that count</span></div><strong>{pounds(data.lastCount?.valuePence)}</strong><small>At approved prices</small></div>}
   <div className="h-metric"><div><span>Deliveries in since {data.lastCount?'that count':'last 7 days'}</span></div><strong>{data.deliveriesSince.count}</strong><small>Added from submitted Receiving checks</small></div>
   <div className="h-metric"><div><span>Waste in the last 7 days</span></div><strong>{prices?pounds(data.wasteWeek.valuePence):data.wasteWeek.entries}</strong><small>{data.wasteWeek.entries} entr{data.wasteWeek.entries===1?'y':'ies'}{data.wasteWeek.unpriced?` · ${data.wasteWeek.unpriced} without a price`:''}</small></div>
  </div>
  <Panel title="What to do next" subtitle="Stock levels come from the last approved count, plus deliveries, minus waste.">
   <div className="sw-next">
    {data.openCount?<div><Tag tone={data.openCount.status==='SUBMITTED'?'amber':''}>{countStatusLabels[data.openCount.status]}</Tag><p>Stock take started {ukDateTime(data.openCount.startedAt)} by {data.openCount.startedByName}.{data.openCount.returnedNote&&<> Sent back: “{data.openCount.returnedNote}”</>}</p><Button onClick={()=>go({tab:'count'})}>Open stock take</Button></div>
     :can('count_stock')&&<div><p>No stock take in progress.</p><Button onClick={()=>go({tab:'count'})}>Start a stock take</Button></div>}
    {can('record_waste')&&<div><p>Something thrown away, dropped or given away?</p><Button variant="secondary" onClick={()=>go({tab:'waste'})}>Record waste{moved?' in HACCP':''}</Button></div>}
   </div>
  </Panel>
 </>;
}

// ---------- stock take ----------
function CountTab({branchId,data,can,onChanged}:{branchId:string;data:Overview;can:(p:string)=>boolean;onChanged:()=>void}){
 const [count,setCount]=useState<StockCount|null>(null),[history,setHistory]=useState<any[]|null>(null);
 const load=useAction(),act=useAction();
 const openId=data.openCount?.id;
 useEffect(()=>{void load.run(async()=>{
  const [c,h]=await Promise.all([openId?st({action:'stock-count-get',branchId,id:openId}):Promise.resolve(null),st({action:'stock-counts',branchId})]);
  setCount(c?.count||null);setHistory(h.counts);
 },'');},[branchId,openId]);
 const start=()=>act.run(async()=>{const r=await st({action:'stock-count-start',branchId,requestId:requestId()});setCount(r.count);onChanged();},'Stock take started.');
 if(!history)return <>{load.feedback}<p role="status">Loading stock takes…</p></>;
 return <>
  {act.feedback}
  {!count?<Panel title="Stock take" subtitle="Count what is on the shelves, area by area. A manager approves the count before it becomes the new stock level.">
    <div className="sw-pad">{can('count_stock')?<Button busy={act.busy} onClick={start}>Start a stock take</Button>:<p>Your account can view stock takes but not count. Ask a manager for “Count stock”.</p>}</div>
   </Panel>
   :count.status==='DRAFT'?(can('count_stock')?<CountSheet branchId={branchId} count={count} areas={data.settings.areas} productAreas={data.settings.productAreas} onSaved={c=>{setCount(c);if(c.status!=='DRAFT')onChanged();}}/>:<Panel title="Stock take in progress"><p className="sw-pad">Counting is under way.</p></Panel>)
   :<CountReview branchId={branchId} count={count} can={can} onDecided={c=>{setCount(c.status==='APPROVED'?null:c);onChanged();}}/>}
  <Panel title="Recent stock takes">
   {history.length?<div className="h-table-wrap sw-cards"><table className="h-table"><thead><tr><th>Started</th><th>Status</th><th className="number">Products</th>{can('view_prices')&&<th className="number">Value</th>}<th>Approved by</th></tr></thead>
    <tbody>{history.map(h=><tr key={h.id}><td>{ukDateTime(h.startedAt)}<small>{h.startedByName}</small></td><td data-label="Status"><Tag tone={h.status==='APPROVED'?'green':h.status==='SUBMITTED'?'amber':''}>{countStatusLabels[h.status as StockCount['status']]}</Tag></td><td data-label="Products" className="number">{h.products}</td>{can('view_prices')&&<td data-label="Value" className="number">{pounds(h.valuePence)}</td>}<td data-label="Approved by">{h.approvedByName||'—'}</td></tr>)}</tbody></table></div>
    :<p className="sw-pad">No stock takes yet.</p>}
  </Panel>
 </>;
}

type Entry = {cases:string;packs:string};
function CountSheet({branchId,count,areas,productAreas,onSaved}:{branchId:string;count:StockCount;areas:string[];productAreas:Record<string,string>;onSaved:(c:StockCount)=>void}){
 const list=useBranchProducts(branchId);
 const [entries,setEntries]=useState<Record<string,Entry>>(()=>Object.fromEntries(count.lines.map(l=>[l.productId,{cases:l.cases==null?'':String(l.cases),packs:l.packs==null?'':String(l.packs)}])));
 const [dirty,setDirty]=useState(false),[area,setArea]=useState(areas[0]||NOT_PLACED),[search,setSearch]=useState(''),[confirm,setConfirm]=useState(false);
 const save=useAction();
 const areaOf=(p:Product)=>productAreas[p.id]&&areas.includes(productAreas[p.id])?productAreas[p.id]:NOT_PLACED;
 const tabsList=[...areas,...(list.some(p=>areaOf(p)===NOT_PLACED)?[NOT_PLACED]:[])];
 const term=search.trim().toLowerCase();
 const shown=list.filter(p=>term?(p.name.toLowerCase().includes(term)||(p.itemCode||'').toLowerCase().includes(term)):areaOf(p)===area);
 const lines=():StockCountLine[]=>Object.entries(entries).map(([productId,e])=>({productId,cases:e.cases.trim()===''?null:Number(e.cases),packs:e.packs.trim()===''?null:Number(e.packs)})).filter(l=>l.cases!=null||l.packs!=null);
 const counted=lines().length;
 const set=(id:string,key:keyof Entry,value:string)=>{setEntries(e=>({...e,[id]:{...(e[id]||{cases:'',packs:''}),[key]:value}}));setDirty(true);};
 const send=(submit:boolean)=>save.run(async()=>{const r=await st({action:submit?'stock-count-submit':'stock-count-save',branchId,id:count.id,expectedVersion:count.version,lines:lines()});setDirty(false);setConfirm(false);onSaved(r.count);},submit?'Sent to a manager for approval.':'Progress saved.');
 return <Panel title="Stock take" subtitle={`Started ${ukDateTime(count.startedAt)} by ${count.startedByName}. ${counted} of ${list.length} products counted.`} action={<div className="h-actions"><Button variant="secondary" busy={save.busy} disabled={!dirty} onClick={()=>send(false)}>Save progress</Button><Button disabled={save.busy||!counted} onClick={()=>setConfirm(true)}>Submit for approval</Button></div>}>
  {count.returnedNote&&<div className="h-notice" role="status">Sent back by {count.returnedBy}: “{count.returnedNote}”</div>}
  {save.feedback}
  <div className="h-toolbar sw-toolbar" data-update-safe><input type="search" aria-label="Find a product" placeholder="Find a product in any area" value={search} onChange={e=>setSearch(e.target.value)}/></div>
  {!term&&<nav className="h-tabs sw-areas" aria-label="Storage areas">{tabsList.map(a=><button key={a} type="button" className={a===area?'active':''} aria-current={a===area?'true':undefined} onClick={()=>setArea(a)}>{a} <small>{list.filter(p=>areaOf(p)===a&&lines().some(l=>l.productId===p.id)).length}/{list.filter(p=>areaOf(p)===a).length}</small></button>)}</nav>}
  {shown.length?<div className="h-table-wrap sw-cards"><table className="h-table sw-count"><thead><tr><th>Product</th><th>Cases</th><th>Units</th></tr></thead><tbody>
   {shown.map(p=>{const e=entries[p.id]||{cases:'',packs:''};return <tr key={p.id}><td><strong>{p.name}</strong><small>{p.supplierName}{p.packSize?` · ${p.packSize}`:''}{term?` · ${areaOf(p)}`:''}</small></td>
    <td data-label="Cases">{isCaseQtyAllowed(p)?<label className="sw-qty"><input inputMode="decimal" type="number" min="0" step="any" aria-label={`${p.name} ${getCaseUnitLabel(p)}`} value={e.cases} onChange={x=>set(p.id,'cases',x.target.value)}/><span>{getCaseUnitLabel(p)}</span></label>:<small>—</small>}</td>
    <td data-label="Units">{isPackQtyAllowed(p)?<label className="sw-qty"><input inputMode="decimal" type="number" min="0" step="any" aria-label={`${p.name} ${getPackUnitLabel(p)}`} value={e.packs} onChange={x=>set(p.id,'packs',x.target.value)}/><span>{getPackUnitLabel(p)}</span></label>:<small>—</small>}</td></tr>;})}
  </tbody></table></div>:<p className="sw-pad">{term?'No products match.':'No products in this area yet. A manager can place products in Storage areas.'}</p>}
  {confirm&&<Modal title="Submit this stock take?" onClose={()=>setConfirm(false)}>
   <p>{counted} of {list.length} products counted. Products you leave blank are treated as <strong>none in stock</strong> once a manager approves this count.</p>
   <p>After submitting you can no longer change the numbers unless a manager sends it back.</p>
   {save.feedback}
   <div className="h-dialog-foot"><Button variant="secondary" onClick={()=>setConfirm(false)}>Keep counting</Button><Button busy={save.busy} onClick={()=>send(true)}>Submit for approval</Button></div>
  </Modal>}
 </Panel>;
}

function CountReview({branchId,count,can,onDecided}:{branchId:string;count:StockCount;can:(p:string)=>boolean;onDecided:(c:StockCount)=>void}){
 const list=useBranchProducts(branchId),byId=new Map(list.map(p=>[p.id,p]));
 const products=useAppStore(s=>s.products),all=new Map(products.map(p=>[p.id,p]));
 const [note,setNote]=useState(''),[sending,setSending]=useState(false);
 const act=useAction();
 const prices=can('view_prices'),approver=can('approve_stock_counts');
 const expected=count.expected?.lines||{},firstCount=!count.expected?.baselineCountId;
 const counted=new Map(count.lines.map(l=>[l.productId,l]));
 const ids=[...new Set([...counted.keys(),...Object.keys(expected).filter(id=>byId.has(id))])];
 const value=(p:Product|undefined,q:StockQty)=>p&&(q.cases&&p.casePrice==null||q.packs&&p.packPrice==null)?null:Math.round(q.cases*(p?.casePrice||0)*100+q.packs*(p?.packPrice||0)*100);
 const rows=ids.map(id=>{const p=all.get(id),c=counted.get(id),got={cases:c?.cases||0,packs:c?.packs||0},exp=expected[id]||{cases:0,packs:0};
  const diff={cases:+(got.cases-exp.cases).toFixed(3),packs:+(got.packs-exp.packs).toFixed(3)};const dv=value(p,diff);
  return {id,p,got,exp,diff,dv,counted:!!c,valueNow:value(p,got)};}).sort((a,b)=>Math.abs(b.dv||0)-Math.abs(a.dv||0)||(a.p?.name||'').localeCompare(b.p?.name||''));
 const total=rows.reduce((s,r)=>s+(r.valueNow||0),0),totalDiff=rows.reduce((s,r)=>s+(r.dv||0),0);
 const decide=(approve:boolean)=>act.run(async()=>{const r=await st({action:approve?'stock-count-approve':'stock-count-return',branchId,id:count.id,expectedVersion:count.version,note});onDecided(r.count);},approve?'Stock take approved. It is now the starting point for stock levels.':'Sent back for recounting.');
 if(!approver)return <Panel title="Stock take submitted" subtitle={`Submitted ${ukDateTime(count.submittedAt)} by ${count.submittedByName}.`}><p className="sw-pad">Waiting for a manager to approve it. Counts are blind: the people counting do not see what HTOS expected.</p></Panel>;
 return <Panel title="Check and approve this stock take" subtitle={`Submitted ${ukDateTime(count.submittedAt)} by ${count.submittedByName}. ${count.lines.length} products counted.`} action={<div className="h-actions"><Button variant="secondary" onClick={()=>setSending(true)}>Send back</Button><Button busy={act.busy} onClick={()=>decide(true)}>Approve count</Button></div>}>
  {act.feedback}
  {firstCount?<div className="h-notice" role="status">This is the first stock take, so there is nothing to compare against. Once approved it becomes the starting point.</div>
   :<p className="sw-pad sw-lead">Expected = last approved count + deliveries since − waste since. Biggest differences first.</p>}
  {prices&&<div className="h-mini-stats sw-stats"><div><span>Counted value (current approved prices)</span><strong>{pounds(total)}</strong></div>{!firstCount&&<div><span>Difference from expected</span><strong className={totalDiff<0?'sw-neg':''}>{pounds(totalDiff)}</strong></div>}</div>}
  <div className="h-table-wrap sw-cards"><table className="h-table"><thead><tr><th>Product</th><th className="number">Counted</th>{!firstCount&&<><th className="number">Expected</th><th className="number">Difference</th></>}{prices&&!firstCount&&<th className="number">Difference £</th>}</tr></thead><tbody>
   {rows.map(r=><tr key={r.id} className={!r.counted?'sw-missing':''}><td><strong>{r.p?.name||'Product no longer listed'}</strong>{!r.counted&&<small>Not counted: will be treated as none in stock</small>}</td>
    <td data-label="Counted" className="number">{r.counted?qtyLabel(r.p,r.got):'—'}</td>
    {!firstCount&&<><td data-label="Expected" className="number">{qtyLabel(r.p,r.exp)}</td><td data-label="Difference" className={`number ${r.diff.cases<0||r.diff.packs<0?'sw-neg':''}`}>{r.diff.cases||r.diff.packs?[r.diff.cases?`${r.diff.cases>0?'+':''}${r.diff.cases} ${getCaseUnitLabel(r.p).toLowerCase()}`:'',r.diff.packs?`${r.diff.packs>0?'+':''}${r.diff.packs} ${getPackUnitLabel(r.p).toLowerCase()}`:''].filter(Boolean).join(', '):'—'}</td></>}
    {prices&&!firstCount&&<td data-label="Difference £" className={`number ${(r.dv||0)<0?'sw-neg':''}`}>{r.dv?pounds(r.dv):'—'}</td>}
   </tr>)}
  </tbody></table></div>
  {sending&&<Modal title="Send back for recounting" onClose={()=>setSending(false)}>
   <Field label="What needs recounting?"><textarea rows={3} value={note} maxLength={500} onChange={e=>setNote(e.target.value)} placeholder="For example: recount the freezer, chicken looks low"/></Field>
   {act.feedback}
   <div className="h-dialog-foot"><Button variant="secondary" onClick={()=>setSending(false)}>Cancel</Button><Button busy={act.busy} disabled={!note.trim()} onClick={async()=>{if(await decide(false))setSending(false);}}>Send back</Button></div>
  </Modal>}
 </Panel>;
}

// ---------- waste ----------
/** The waste log on its own, as shown in the HACCP workspace. Same server actions and permissions as Stock & Waste. */
export function WasteLog({branchId}:{branchId:string}){
 const user=useAppStore(s=>s.currentUser);
 return <WasteTab key={branchId} branchId={branchId} can={p=>canUser(user,p as any)} onChanged={()=>{}}/>;
}

type WasteRow = WasteEntry & {cancelled:{at:string;byName:string;reason:string}|null};
function WasteTab({branchId,can,onChanged}:{branchId:string;can:(p:string)=>boolean;onChanged:()=>void}){
 const [from,setFrom]=useState(daysAgo(6)),[to,setTo]=useState(today());
 const [data,setData]=useState<{entries:WasteRow[];summary:WasteSummary}|null>(null),[adding,setAdding]=useState(false),[cancelling,setCancelling]=useState<WasteRow|null>(null);
 const load=useAction();
 const user=useAppStore(s=>s.currentUser),products=useAppStore(s=>s.products),byId=new Map(products.map(p=>[p.id,p]));
 const refresh=()=>{void load.run(async()=>setData(await st({action:'stock-waste-list',branchId,from,to})),'');};
 useEffect(refresh,[branchId,from,to]);
 const prices=can('view_prices');
 return <>
  <Panel title="Waste log" subtitle="Record anything thrown away, over-prepped, dropped or given away. Cost uses approved prices." action={can('record_waste')&&<Button onClick={()=>setAdding(true)}>Record waste</Button>}>
   <div className="h-report-filters"><Field label="From"><input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)}/></Field><Field label="To"><input type="date" value={to} min={from} max={today()} onChange={e=>setTo(e.target.value)}/></Field></div>
   {load.feedback}
   {data&&<>
    <div className="h-mini-stats sw-stats"><div><span>Entries</span><strong>{data.summary.entries}</strong></div>{prices&&<div><span>Waste cost</span><strong>{pounds(data.summary.valuePence)}</strong></div>}{data.summary.unpriced>0&&<div><span>Without a price</span><strong>{data.summary.unpriced}</strong></div>}</div>
    {prices&&data.summary.top.length>0&&<div className="sw-pad"><h3 className="sw-h3">Most wasted by cost</h3><ol className="sw-top">{data.summary.top.slice(0,5).map(t=><li key={t.name}><span>{t.name}</span><span>{pounds(t.valuePence)} · {t.entries}×</span></li>)}</ol></div>}
    {data.entries.length?<div className="h-table-wrap sw-cards"><table className="h-table"><thead><tr><th>When</th><th>Item</th><th>Amount</th><th>Reason</th>{prices&&<th className="number">Cost</th>}<th>By</th><th/></tr></thead><tbody>
     {data.entries.map(w=><tr key={w.id} className={w.cancelled?'sw-cancelled':''}><td>{ukDateTime(w.at)}</td><td><strong>{w.name}</strong><small>{w.item==='DISH'?'Prepared dish':'Product'}{w.notes?` · ${w.notes}`:''}</small></td>
      <td data-label="Amount">{w.item==='DISH'?`${w.portions||0} portion${w.portions===1?'':'s'}`:qtyLabel(byId.get(w.productId||''),w)}{w.weightKg!=null&&<small>{w.weightKg} kg</small>}</td>
      <td data-label="Reason">{wasteReasons[w.reason]}</td>{prices&&<td data-label="Cost" className="number">{pounds(w.valuePence)}{w.costBasis==='ESTIMATE'&&<small>Estimate</small>}</td>}<td data-label="By">{w.byName}</td>
      <td>{w.cancelled?<small>Cancelled by {w.cancelled.byName}: {w.cancelled.reason}</small>:(can('record_waste')&&(w.by===user?.id||can('approve_stock_counts')))&&<Button variant="quiet" onClick={()=>setCancelling(w)}>Cancel entry</Button>}</td></tr>)}
    </tbody></table></div>:<p className="sw-pad">No waste recorded in these dates.</p>}
   </>}
  </Panel>
  {adding&&<WasteForm branchId={branchId} prices={prices} onClose={()=>setAdding(false)} onSaved={()=>{setAdding(false);refresh();onChanged();}}/>}
  {cancelling&&<CancelWaste branchId={branchId} entry={cancelling} onClose={()=>setCancelling(null)} onDone={()=>{setCancelling(null);refresh();onChanged();}}/>}
 </>;
}
function WasteForm({branchId,prices,onClose,onSaved}:{branchId:string;prices:boolean;onClose:()=>void;onSaved:()=>void}){
 const list=useBranchProducts(branchId);
 const [item,setItem]=useState<'PRODUCT'|'DISH'>('PRODUCT'),[search,setSearch]=useState(''),[productId,setProductId]=useState('');
 const [f,setF]=useState({cases:'',packs:'',name:'',portions:'',costPerPortion:'',weightKg:'',reason:'' as WasteReason|'',notes:'',at:localNow()});
 const [rid]=useState(requestId);
 const save=useAction();
 const product=list.find(p=>p.id===productId);
 const term=search.trim().toLowerCase();
 const matches=term?list.filter(p=>p.name.toLowerCase().includes(term)||(p.itemCode||'').toLowerCase().includes(term)).slice(0,8):[];
 const set=(k:keyof typeof f,v:string)=>setF(x=>({...x,[k]:v}));
 const estimate=product&&prices?(f.cases?Number(f.cases)*(product.casePrice??NaN):0)+(f.packs?Number(f.packs)*(product.packPrice??NaN):0):null;
 const submit=()=>save.run(async()=>{await st({action:'stock-waste-record',branchId,requestId:rid,entry:{item,productId:item==='PRODUCT'?productId:undefined,cases:f.cases,packs:f.packs,name:f.name,portions:f.portions,costPerPortion:f.costPerPortion,weightKg:f.weightKg,reason:f.reason,notes:f.notes,at:new Date(f.at).toISOString()}});onSaved();},'Waste recorded.');
 return <Modal title="Record waste" onClose={onClose}>
  <div className="sw-switch" role="radiogroup" aria-label="What was wasted">
   <label><input type="radio" checked={item==='PRODUCT'} onChange={()=>setItem('PRODUCT')}/> A product from our suppliers</label>
   <label><input type="radio" checked={item==='DISH'} onChange={()=>setItem('DISH')}/> A prepared dish or prep</label>
  </div>
  <div className="h-form-grid single">
   {item==='PRODUCT'?<>
    {product?<div className="sw-chosen"><div><strong>{product.name}</strong><small>{product.supplierName}{product.packSize?` · ${product.packSize}`:''}</small></div><Button variant="quiet" onClick={()=>{setProductId('');setSearch('');}}>Change</Button></div>
     :<Field label="Product"><input type="search" autoFocus placeholder="Start typing a product name" value={search} onChange={e=>setSearch(e.target.value)}/>{matches.length>0&&<ul className="sw-matches">{matches.map(p=><li key={p.id}><button type="button" onClick={()=>setProductId(p.id)}>{p.name}<small>{p.supplierName}</small></button></li>)}</ul>}</Field>}
    {product&&<div className="sw-two">
     {isCaseQtyAllowed(product)&&<Field label={`How many ${getCaseUnitLabel(product).toLowerCase()}`}><input type="number" inputMode="decimal" min="0" step="any" value={f.cases} onChange={e=>set('cases',e.target.value)}/></Field>}
     {isPackQtyAllowed(product)&&<Field label={`How many ${getPackUnitLabel(product).toLowerCase()}`}><input type="number" inputMode="decimal" min="0" step="any" value={f.packs} onChange={e=>set('packs',e.target.value)}/></Field>}
    </div>}
   </>:<>
    <Field label="Dish or prep"><input value={f.name} maxLength={80} placeholder="For example: chicken katsu curry" onChange={e=>set('name',e.target.value)}/></Field>
    <div className="sw-two"><Field label="Portions"><input type="number" inputMode="decimal" min="0" step="any" value={f.portions} onChange={e=>set('portions',e.target.value)}/></Field>
     {prices&&<Field label="Estimated cost per portion (£)" hint="Optional. Recipe costs will replace this once Menu is live."><input type="number" inputMode="decimal" min="0" step="0.01" value={f.costPerPortion} onChange={e=>set('costPerPortion',e.target.value)}/></Field>}</div>
   </>}
   <div className="sw-two"><Field label="Weight (kg)" hint="Optional, if you weighed it"><input type="number" inputMode="decimal" min="0" step="any" value={f.weightKg} onChange={e=>set('weightKg',e.target.value)}/></Field>
    <Field label="When"><input type="datetime-local" value={f.at} max={localNow()} onChange={e=>set('at',e.target.value)}/></Field></div>
   <Field label="Why was it wasted?"><select value={f.reason} onChange={e=>set('reason',e.target.value)}><option value="">Choose a reason</option>{Object.entries(wasteReasons).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>
   <Field label="Notes" required={f.reason==='OTHER'}><textarea rows={2} maxLength={500} value={f.notes} onChange={e=>set('notes',e.target.value)}/></Field>
   {prices&&item==='PRODUCT'&&product&&estimate!=null&&Number.isFinite(estimate)&&estimate>0&&<p className="sw-lead">Cost at approved prices: <strong>{money(estimate)}</strong></p>}
  </div>
  {save.feedback}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.busy} disabled={!f.reason||(item==='PRODUCT'?!product:!f.name.trim())} onClick={submit}>Save waste</Button></div>
 </Modal>;
}
function CancelWaste({branchId,entry,onClose,onDone}:{branchId:string;entry:WasteRow;onClose:()=>void;onDone:()=>void}){
 const [reason,setReason]=useState(''),[rid]=useState(requestId);const act=useAction();
 return <Modal title="Cancel this waste entry?" onClose={onClose}>
  <p>{entry.name}, recorded {ukDateTime(entry.recordedAt)} by {entry.byName}. The entry stays in the log marked as cancelled, with your reason.</p>
  <Field label="Why cancel it?"><input value={reason} maxLength={300} placeholder="For example: entered twice" onChange={e=>setReason(e.target.value)}/></Field>
  {act.feedback}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Keep it</Button><Button busy={act.busy} disabled={!reason.trim()} onClick={()=>act.run(async()=>{await st({action:'stock-waste-cancel',branchId,id:entry.id,requestId:rid,reason});onDone();},'Entry cancelled.')}>Cancel entry</Button></div>
 </Modal>;
}

// ---------- deliveries ----------
function DeliveriesTab({branchId}:{branchId:string}){
 const [list,setList]=useState<any[]|null>(null);const load=useAction();
 const products=useAppStore(s=>s.products),byId=new Map(products.map(p=>[p.id,p]));
 useEffect(()=>{void load.run(async()=>setList((await st({action:'stock-deliveries',branchId})).deliveries),'');},[branchId]);
 return <Panel title="Deliveries into stock" subtitle="Added automatically when staff submit a Receiving check. Missing, damaged and incorrect items are not added.">
  {load.feedback}
  {!list?<p className="sw-pad" role="status">Loading…</p>:list.length?<div className="sw-deliveries">{list.map(d=><details key={d.id}><summary><span><strong>{d.supplierName}</strong><small>{ukDateTime(d.at)}</small></span><Tag>{d.lines.length} item{d.lines.length===1?'':'s'}</Tag></summary>
   <ul>{d.lines.map((l:any)=><li key={l.productId}><span>{l.name}</span><span>{qtyLabel(byId.get(l.productId),l)}</span></li>)}</ul></details>)}</div>
   :<p className="sw-pad">No deliveries added yet. They appear here once staff submit a Receiving check for this branch.</p>}
 </Panel>;
}

// ---------- storage areas ----------
function SetupTab({branchId,data,onSaved}:{branchId:string;data:Overview;onSaved:()=>void}){
 const list=useBranchProducts(branchId);
 const [areas,setAreas]=useState<string[]>(data.settings.areas),[placed,setPlaced]=useState<Record<string,string>>(data.settings.productAreas),[newArea,setNewArea]=useState(''),[supplier,setSupplier]=useState('');
 const save=useAction();
 const suppliers=[...new Set(list.map(p=>p.supplierName))];
 const shown=list.filter(p=>!supplier||p.supplierName===supplier);
 return <Panel title="Storage areas" subtitle="Where products are kept, so a stock take can walk the kitchen in order." action={<Button busy={save.busy} onClick={()=>save.run(async()=>{await st({action:'stock-settings-save',branchId,expectedVersion:data.settings.version,areas,productAreas:placed});onSaved();},'Storage areas saved.')}>Save</Button>}>
  {save.feedback}
  <div className="sw-pad"><div className="sw-area-list">{areas.map(a=><span key={a} className="h-tag">{a}<button type="button" aria-label={`Remove ${a}`} onClick={()=>setAreas(x=>x.filter(y=>y!==a))}>×</button></span>)}</div>
   <div className="sw-add"><input value={newArea} maxLength={40} placeholder="Add an area, for example Sushi counter" onChange={e=>setNewArea(e.target.value)}/><Button variant="secondary" disabled={!newArea.trim()||areas.some(a=>a.toLowerCase()===newArea.trim().toLowerCase())||areas.length>=12} onClick={()=>{setAreas(x=>[...x,newArea.trim()]);setNewArea('');}}>Add</Button></div></div>
  <div className="h-toolbar"><select aria-label="Supplier" value={supplier} onChange={e=>setSupplier(e.target.value)}><option value="">All suppliers</option>{suppliers.map(s=><option key={s}>{s}</option>)}</select></div>
  <div className="h-table-wrap sw-cards"><table className="h-table"><thead><tr><th>Product</th><th>Kept in</th></tr></thead><tbody>
   {shown.map(p=><tr key={p.id}><td><strong>{p.name}</strong><small>{p.supplierName}</small></td><td data-label="Kept in"><select aria-label={`Where ${p.name} is kept`} value={areas.includes(placed[p.id])?placed[p.id]:''} onChange={e=>setPlaced(x=>{const n={...x};if(e.target.value)n[p.id]=e.target.value;else delete n[p.id];return n;})}><option value="">{NOT_PLACED}</option>{areas.map(a=><option key={a}>{a}</option>)}</select></td></tr>)}
  </tbody></table></div>
 </Panel>;
}
