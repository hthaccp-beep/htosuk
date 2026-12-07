import React,{useEffect,useState} from 'react';
import {Button,Empty,Field,Modal,Panel,Tag,csv,today,useAction} from './ui';
import {ks,newRequestId,ukDateTime} from './kitchenApi';
import {recordTitle} from './KitchenForms';
import {ALLERGENS,actionStage,actionStages,AWAITING_HACCP,documentCategories,CERTIFICATE_CATEGORY,EXPIRY_WARNING_DAYS,expiryState,recordTypes,scorePercent,storageLabels,
  type AllergenValue,type CorrectiveAction,type DayScore,type KitchenDocument,type KitchenRecord,type Review} from '../../shared/kitchen-safety';
import type {Branch} from '../../types';
import {useAllBranchAccess} from './KitchenBranches';

const SCORE_NOTE = 'This measures record keeping (checks saved on time). It is not a food safety rating, a pass or proof of compliance.';
const pct = (n:number|null) => n==null?'No checks due':`${n}%`;

// ---------- All branches ----------
interface DashboardRow {branchId:string;branchName:string;score:DayScore;overdue:string[];openActions:number;activeCooling:number}
export function GroupDashboard({onOpenBranch}:{onOpenBranch:(branchId:string)=>void}){
 const [date,setDate]=useState(today()),[rows,setRows]=useState<DashboardRow[]|null>(null),load=useAction();
 useEffect(()=>{setRows(null);void load.run(async()=>setRows((await ks({action:'ks-dashboard',date})).branches),'');},[date]);
 return <Panel title="All branches" subtitle={`Checks across every branch you can see. ${SCORE_NOTE}`} action={<input className="ks-date" type="date" aria-label="Date" value={date} max={today()} onChange={e=>e.target.value&&setDate(e.target.value)}/>}>
  {!rows?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading branches…</p>}</div>:!rows.length?<p className="ks-pad h-muted">No branches in your access.</p>
   :<div className="h-table-wrap"><table className="h-table ks-tasks"><thead><tr><th>Branch</th><th>Done on time</th><th>Overdue now</th><th>Missed</th><th>Open actions</th><th>Cooling</th><th/></tr></thead><tbody>{rows.map(r=>{
    const p=scorePercent([r.score]);
    return <tr key={r.branchId}>
     <td><strong>{r.branchName}</strong><small>{r.score.onTime+r.score.late} of {r.score.scheduled} checks done</small></td>
     <td><Tag tone={p==null?'':p>=90?'green':p>=70?'amber':'red'}>{pct(p)}</Tag></td>
     <td>{r.overdue.length?<><Tag tone="red">{r.overdue.length}</Tag><small>{r.overdue.slice(0,3).join(', ')}{r.overdue.length>3?'…':''}</small></>:'0'}</td>
     <td>{r.score.missed?<Tag tone="red">{r.score.missed}</Tag>:'0'}</td>
     <td>{r.openActions?<Tag tone="amber">{r.openActions}</Tag>:'0'}</td>
     <td>{r.activeCooling?`${r.activeCooling} in progress`:'None'}</td>
     <td className="number"><Button variant="quiet" onClick={()=>onOpenBranch(r.branchId)}>Open</Button></td>
    </tr>;})}</tbody></table></div>}
 </Panel>;
}

// ---------- Scores and leaderboard ----------
interface ScoreData {days:DayScore[];people:{name:string;records:number;onTime:number;exceptionsRaised:number}[]}
export function Scores({branchId}:{branchId:string}){
 const [days,setDays]=useState(7),[data,setData]=useState<ScoreData|null>(null),load=useAction();
 useEffect(()=>{setData(null);void load.run(async()=>setData(await ks({action:'ks-scores',branchId,days})),'');},[branchId,days]);
 const overall=data?scorePercent(data.days):null;
 return <div className="ks-grid">
  <Panel title="Branch score" subtitle={SCORE_NOTE} action={<select aria-label="Period" value={days} onChange={e=>setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={14}>Last 14 days</option><option value={28}>Last 28 days</option></select>}>
   {!data?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading…</p>}</div>:<>
    <div className="h-mini-stats ks-pad-x"><div><span>Done on time</span><strong>{pct(overall)}</strong></div><div><span>Done late</span><strong>{data.days.reduce((n,d)=>n+d.late,0)}</strong></div><div><span>Missed</span><strong>{data.days.reduce((n,d)=>n+d.missed,0)}</strong></div></div>
    <ul className="ks-bars">{data.days.map(d=>{const p=scorePercent([d]);return <li key={d.date}><span>{new Date(d.date+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})}</span>
     <div className="ks-bar" role="img" aria-label={`${pct(p)} on time`}><i style={{width:`${p??0}%`}}/></div><b>{pct(p)}</b></li>;})}</ul>
   </>}
  </Panel>
  <Panel title="Staff leaderboard" subtitle="Who kept the records. Raising a follow-up is good practice and never counts against anyone.">
   {!data?null:!data.people.length?<p className="ks-pad h-muted">No records in this period.</p>
    :<div className="h-table-wrap"><table className="h-table"><thead><tr><th>#</th><th>Name</th><th className="number">On time</th><th className="number">Records</th><th className="number">Follow-ups raised</th></tr></thead><tbody>{data.people.map((p,i)=><tr key={p.name+i}>
     <td>{i+1}</td><td>{p.name}</td><td className="number">{p.onTime}</td><td className="number">{p.records}</td><td className="number">{p.exceptionsRaised}</td></tr>)}</tbody></table></div>}
  </Panel>
 </div>;
}

// ---------- Inspection pack ----------
interface Pack {branchName:string;month:string;generatedAt:string;generatedByName:string;records:KitchenRecord[];actions:CorrectiveAction[];reviews:Review[];truncated:boolean}
const esc = (s:unknown) => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function detailText(r:KitchenRecord):string {
 if (r.type==='TEMPERATURE') return `${r.reading}°C`;
 if (r.type==='CHECKLIST') return (r.answers||[]).map(a=>`${a.label}: ${a.value||'not answered'}${a.exception?' (follow-up)':''}`).join('; ');
 if (r.type==='DELIVERY_TEMPERATURE') return (r.delivery?.lines||[]).map(l=>`${l.name} (${storageLabels[l.storage]}): ${l.reading}°C`).join('; ');
 const p=r.process; if(!p) return '';
 return [p.product,p.batch&&`batch ${p.batch}`,p.reading==null?p.method:`${p.reading}°C`,p.reading2!=null&&(p.kind==='SOUS_VIDE'?`water bath ${p.reading2}°C`:`boiling ${p.reading2}°C`),p.elapsedMinutes!=null&&p.step&&p.step!=='START'&&`after ${p.elapsedMinutes} min`,p.probeName&&`probe ${p.probeName}`].filter(Boolean).join(', ');
}
function packRows(pack:Pack){
 const reviews=new Map(pack.reviews.map(v=>[v.recordId,v]));
 return pack.records.map(r=>{const v=reviews.get(r.id);return [
  r.date,ukDateTime(r.observedAt),recordTypes[r.type],recordTitle(r),detailText(r),r.exception?'Yes':'No',r.exceptionReasons.join(' '),r.immediateAction,r.notes,r.recordedByName,
  r.correctsRecordId?`Corrects ${r.correctsRecordId}: ${r.correctionReason}`:'',r.photos?.length||0,v?v.reviewedByName:'',v?ukDateTime(v.reviewedAt):'',r.procedureStatus];});
}
const RECORD_HEAD=['Date','Time (UK)','Type','Record','Details','Follow-up','Why','Immediate action','Notes','Recorded by','Correction','Photos','Reviewed by','Reviewed at','Limits'];
function printPack(pack:Pack){
 const w=window.open('','_blank');
 if(!w) throw new Error('Your browser blocked the printable pack. Allow pop-ups for HTOS and try again.');
 const rows=packRows(pack);
 const actions=pack.actions.map(a=>`<tr><td>${esc(ukDateTime(a.openedAt))}</td><td>${esc(a.title)}</td><td>${esc(actionStages[actionStage(a)])}</td><td>${esc(a.events.map(e=>`${ukDateTime(e.at)} ${e.byName}: ${e.text}`).join(' | '))}</td></tr>`).join('');
 w.document.write(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>HACCP records ${esc(pack.branchName)} ${esc(pack.month)}</title>
<style>body{font:11px/1.45 system-ui,sans-serif;color:#1d2419;margin:24px}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:24px 0 8px}p{margin:0 0 6px}
.note{background:#fbf6e7;border:1px solid #eadcae;padding:8px 10px;border-radius:6px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cfd6c7;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eef2e8}
tr.flag td{background:#fdf1ef}@media print{body{margin:0}button{display:none}}</style></head><body>
<button onclick="window.print()">Print</button>
<h1>HACCP records: ${esc(pack.branchName)}, ${esc(pack.month)}</h1>
<p>Generated ${esc(ukDateTime(pack.generatedAt))} by ${esc(pack.generatedByName)}. ${pack.records.length} records, ${pack.actions.length} corrective actions.</p>
<p class="note">Every limit shown is a draft (${esc(AWAITING_HACCP)}). This pack lists records as saved. It is not a food safety rating or proof of compliance. Records cannot be edited; corrections appear as their own rows.</p>
${pack.truncated?'<p class="note"><b>This month has more than 5,000 records. Only the first 5,000 are listed.</b></p>':''}
<h2>Records</h2><table><thead><tr>${RECORD_HEAD.slice(0,-1).map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
${rows.map((r,i)=>`<tr${pack.records[i].exception?' class="flag"':''}>${r.slice(0,-1).map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')||'<tr><td colspan="14">No records this month.</td></tr>'}</tbody></table>
<h2>Corrective actions</h2><table><thead><tr><th>Opened</th><th>Action</th><th>Status</th><th>History</th></tr></thead><tbody>${actions||'<tr><td colspan="4">No corrective actions this month.</td></tr>'}</tbody></table>
<h2>Manager sign-off</h2><p>Name: ______________________ Signature: ______________________ Date: __________</p></body></html>`);
 w.document.close(); w.focus();
}
export function InspectionPack({branchId}:{branchId:string}){
 const [month,setMonth]=useState(today().slice(0,7)),[pack,setPack]=useState<Pack|null>(null),load=useAction();
 useEffect(()=>setPack(null),[branchId,month]);
 const get=()=>load.run(async()=>setPack(await ks({action:'ks-export',branchId,month})),'Pack ready.');
 const file=(kind:string)=>`kitchen-safety-${kind}-${(pack?.branchName||'branch').replace(/[^A-Za-z0-9]+/g,'-').toLowerCase()}-${month}.csv`;
 return <Panel title="Monthly inspection pack" subtitle="Every record, corrective action and manager review for one month, ready for an inspector or your HACCP lead.">
  <div className="ks-pad">
   <div className="h-actions ks-month"><Field label="Month"><input type="month" value={month} max={today().slice(0,7)} onChange={e=>e.target.value&&setMonth(e.target.value)}/></Field><Button onClick={()=>void get()} busy={load.busy}>Prepare pack</Button></div>
   {load.feedback}
   {pack&&<>
    <p><strong>{pack.records.length}</strong> records, <strong>{pack.records.filter(r=>r.exception).length}</strong> needing follow-up, <strong>{pack.actions.length}</strong> corrective actions ({pack.actions.filter(a=>a.status==='OPEN').length} still open), <strong>{pack.reviews.length}</strong> manager reviews.</p>
    {pack.truncated&&<div className="h-notice error">This month has more than 5,000 records. Only the first 5,000 are included.</div>}
    <div className="h-actions">
     <Button variant="secondary" onClick={()=>csv(file('records'),[RECORD_HEAD,...packRows(pack)])}>Records spreadsheet</Button>
     <Button variant="secondary" onClick={()=>csv(file('actions'),[['Opened','Action','Status','Closed','History'],...pack.actions.map(a=>[ukDateTime(a.openedAt),a.title,actionStages[actionStage(a)],a.closedAt?ukDateTime(a.closedAt):'',a.events.map(e=>`${ukDateTime(e.at)} ${e.byName}: ${e.text}`).join(' | ')])])}>Corrective actions spreadsheet</Button>
     <Button onClick={()=>{try{printPack(pack);}catch(e){load.setError(e instanceof Error?e.message:'Could not open the printable pack.');}}}>Printable pack</Button>
    </div>
    <p className="h-muted">The download is recorded in the audit log. {AWAITING_HACCP}: limits in this pack are drafts.</p>
   </>}
  </div>
 </Panel>;
}

// ---------- Documents ----------
const OFFLINE_CACHE='htos-kitchen-documents';
const ukDate=(d:string)=>new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
const kb=(n:number)=>n<1024*1024?`${Math.max(1,Math.round(n/1024))} KB`:`${(n/1024/1024).toFixed(1)} MB`;
function toBlob(base64:string,mime:string){const bin=atob(base64),bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return new Blob([bytes],{type:mime});}
async function cachedBlob(id:string){try{const c=await caches.open(OFFLINE_CACHE);const r=await c.match(`/kitchen-documents/${id}`);return r?await r.blob():null;}catch{return null;}}
export function Documents({branchId,branches,canManage}:{branchId:string;branches:Branch[];canManage:boolean}){
 // HACCP documents are the same for every location (owner, 7 Dec 2026): the owner or an all-branches manager can share them group-wide.
 const allAccess=useAllBranchAccess(),canShare=canManage&&allAccess,share=useAction();
 const [docs,setDocs]=useState<KitchenDocument[]|null>(null),[saved,setSaved]=useState<string[]>([]),[upload,setUpload]=useState<KitchenDocument|'new'|null>(null),[version,setVersion]=useState(0),load=useAction(),open=useAction();
 useEffect(()=>{setDocs(null);void load.run(async()=>setDocs((await ks({action:'ks-doc-list',branchId})).documents),'');},[branchId,version]);
 useEffect(()=>{void (async()=>{try{const c=await caches.open(OFFLINE_CACHE);setSaved((await c.keys()).map(k=>k.url.split('/').pop()||''));}catch{/* no cache storage */}})();},[version]);
 const latest=(docs||[]).filter(d=>!d.supersededBy),older=(docs||[]).filter(d=>d.supersededBy);
 const view=(d:KitchenDocument,keep=false)=>open.run(async()=>{
  let blob=await cachedBlob(d.id);
  if(!blob){const r=await ks({action:'ks-doc-download',id:d.id});if(!r.base64)throw new Error('This file is missing.');blob=toBlob(r.base64,d.mime);}
  if(keep){const c=await caches.open(OFFLINE_CACHE);await c.put(`/kitchen-documents/${d.id}`,new Response(blob,{headers:{'Content-Type':d.mime}}));setVersion(v=>v+1);return;}
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener';a.download=d.fileName;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
 },keep?'Saved on this device.':'');
 const now=today(),certs=latest.filter(d=>d.expiresOn).map(d=>({d,state:expiryState(d.expiresOn,now)})),expired=certs.filter(c=>c.state==='EXPIRED'),due=certs.filter(c=>c.state==='DUE');
 const expiryTag=(d:KitchenDocument)=>{const st=expiryState(d.expiresOn,now);return st==='EXPIRED'?<Tag tone="red">Expired {ukDate(d.expiresOn!)}</Tag>:st==='DUE'?<Tag tone="amber">Expires {ukDate(d.expiresOn!)}</Tag>:st==='VALID'?<Tag tone="green">Valid to {ukDate(d.expiresOn!)}</Tag>:null;};
 const [folder,setFolder]=useState('');
 const folders=[...documentCategories,...[...new Set(latest.map(d=>d.category))].filter(c=>!documentCategories.includes(c)).sort()];
 const forget=async(id:string)=>{try{const c=await caches.open(OFFLINE_CACHE);await c.delete(`/kitchen-documents/${id}`);}finally{setVersion(v=>v+1);}};
 const branchOnly=latest.filter(d=>d.branchIds.length>0);
 const makeShared=(d?:KitchenDocument)=>share.run(async()=>{
  await ks({action:'ks-doc-share',...(d?{id:d.id}:{all:true})});setVersion(v=>v+1);
 },d?`“${d.title}” is now shared with every branch.`:'Every document is now shared with every branch.');
 return <Panel title="Documents" subtitle="HACCP plan, policies, risk assessments and certificates, shared across the group. Uploading a document does not approve it." action={canManage&&<Button onClick={()=>setUpload('new')}>Upload</Button>}>
  <div className="ks-pad">{load.feedback}{open.feedback}{share.feedback}
   {canShare&&docs&&branchOnly.length>0&&<div className="ks-share-banner"><p><strong>{branchOnly.length} document{branchOnly.length===1?' is':'s are'} for {branchOnly.length===1?'one branch':'some branches'} only.</strong> HACCP documents are the same at every location. Share {branchOnly.length===1?'it':'them'} so every branch sees the same file.</p><Button busy={share.busy} onClick={()=>void makeShared()}>Share all with every branch</Button></div>}
   {(expired.length>0||due.length>0)&&<div className={`ks-cert-alert ${expired.length?'is-red':'is-amber'}`} role="alert">
    <strong>{[expired.length&&`${expired.length} certificate${expired.length>1?'s have':' has'} expired`,due.length&&`${due.length} certificate${due.length>1?'s expire':' expires'} within ${EXPIRY_WARNING_DAYS} days`].filter(Boolean).join(' and ')}</strong>
    <ul>{[...expired,...due].map(({d,state})=><li key={d.id}>{d.supplierName?`${d.supplierName}: `:''}{d.title} · {state==='EXPIRED'?'expired':'expires'} {ukDate(d.expiresOn!)}</li>)}</ul>
    <small>Ask the supplier for the new certificate, then upload it with "New version". Until then, check whether you can keep buying from them.</small></div>}
   {!docs?!load.error&&<p role="status">Loading documents…</p>:<>
    {!latest.length&&<p className="h-muted">{canManage?'No documents yet. Upload your HACCP plan, cleaning schedule or supplier certificates as PDF, JPG or PNG.':'No documents yet. A manager can upload documents here.'}</p>}
    {/* Leafe-style folders (owner, 5 Dec 2026): standard folders plus any a manager made. Tap a folder to open it. */}
    {!folder?<div className="lf-tiles">{folders.map(c=>{const n=latest.filter(d=>d.category===c).length;return <div key={c} className={`lf-tile ${n?'':'off'}`}><button type="button" className="lf-tile-main" onClick={()=>setFolder(c)}><span className="lf-icon" aria-hidden="true">📁</span><span>{c}<small>{n?`${n} ${n===1?'document':'documents'}`:'Empty'}</small></span></button></div>;})}</div>
    :<div className="ks-subsection"><div className="ks-folder-head"><Button variant="quiet" onClick={()=>setFolder('')}>‹ All folders</Button><h3>{folder}</h3></div>
     {/* Staff training is done in Sideways (owner, 5 Dec 2026). Link only; save exported certificates here for the EHO. */}
     {folder==='Training'&&<div className="ks-sideways"><p>Staff training is done in Sideways. Save the certificates you export from Sideways in this folder so they are ready for an EHO visit.</p><a className="h-button" href={SIDEWAYS_URL} target="_blank" rel="noopener noreferrer">Open Sideways ↗</a></div>}
     {!latest.some(d=>d.category===folder)?<p className="h-muted">Nothing in this folder yet.{canManage?' Use Upload to add a file here.':''}</p>
     :<ul className="ks-list ks-docs">{latest.filter(d=>d.category===folder).map(d=><li key={d.id}>
     <div><strong>{d.title}</strong>{d.supplierName&&<small>Supplier: {d.supplierName}</small>}<small>Version {d.version} · {d.fileName} · {kb(d.bytes)} · uploaded {ukDateTime(d.uploadedAt)} by {d.uploadedByName}{d.branchIds.length?` · ${d.branchIds.map(b=>branches.find(x=>x.id===b)?.name||b).join(', ')}`:' · all branches'}</small>
      {expiryTag(d)}{saved.includes(d.id)&&<Tag tone="green">On this device</Tag>}</div>
     <div className="h-actions"><Button variant="secondary" onClick={()=>void view(d)}>Open</Button>
      {saved.includes(d.id)?<Button variant="quiet" onClick={()=>void forget(d.id)}>Remove from device</Button>:<Button variant="quiet" onClick={()=>void view(d,true)}>Keep on this device</Button>}
      {canManage&&<Button variant="quiet" onClick={()=>setUpload(d)}>New version</Button>}
      {canShare&&d.branchIds.length>0&&<Button variant="quiet" disabled={share.busy} onClick={()=>void makeShared(d)}>Share with every branch</Button>}</div>
    </li>)}</ul>}</div>}
    </>}
   {older.length>0&&<details className="ks-rules ks-subsection"><summary>Earlier versions ({older.length})</summary><ul className="ks-list">{older.map(d=><li key={d.id}><div><strong>{d.title} · version {d.version}</strong><small>{d.fileName} · uploaded {ukDateTime(d.uploadedAt)} by {d.uploadedByName} · replaced</small></div><Button variant="quiet" onClick={()=>void view(d)}>Open</Button></li>)}</ul></details>}
  </div>
  {upload&&<UploadDocument branchId={branchId} branches={branches} folders={folders} folder={folder} replaces={upload==='new'?undefined:upload} onClose={()=>setUpload(null)} onSaved={()=>{setUpload(null);setVersion(v=>v+1);}}/>}
 </Panel>;
}
const SIDEWAYS_URL='https://sideways.training/';

function UploadDocument({branchId,branches,folders=documentCategories,folder='',replaces,onClose,onSaved}:{branchId:string;branches:Branch[];folders?:string[];folder?:string;replaces?:KitchenDocument;onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),[requestId]=useState(newRequestId),global=useAllBranchAccess();
 // New documents go to every branch by default (owner, 7 Dec 2026); "This branch only" is for local papers such as a pest control visit report.
 const [everyBranch,setEveryBranch]=useState(global);
 const [title,setTitle]=useState(replaces?.title||''),[category,setCategory]=useState(replaces?.category||folder||documentCategories[0]),[newFolder,setNewFolder]=useState(''),[scope,setScope]=useState<string[]>(replaces?.branchIds||[branchId]),[file,setFile]=useState<File|null>(null);
 const [supplierName,setSupplier]=useState(replaces?.supplierName||''),[expiresOn,setExpires]=useState(''),cert=category===CERTIFICATE_CATEGORY;
 const save=(e:React.FormEvent)=>{e.preventDefault();void action.run(async()=>{
  if(!file)throw new Error('Choose a file.');
  if(cert&&!expiresOn)throw new Error('Enter the date this certificate expires.');
  if(!['application/pdf','image/jpeg','image/png'].includes(file.type))throw new Error('Choose a PDF, JPG or PNG.');
  if(file.size>700*1024)throw new Error('Files must be 700 KB or smaller. Save a smaller PDF or photo and try again.');
  const base64=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>fail(new Error('Could not read the file.'));r.readAsDataURL(file);});
  if(category==='__new'&&!newFolder.trim())throw new Error('Type a name for the new folder.');
  await ks({action:'ks-doc-upload',requestId,title,category:category==='__new'?newFolder.trim():category,branchIds:replaces?replaces.branchIds:everyBranch?[]:scope,fileName:file.name,mime:file.type,base64,replacesId:replaces?.id,supplierName,expiresOn});
  onSaved();
 },'Uploaded.');};
 return <Modal title={replaces?`New version of ${replaces.title}`:'Upload a document'} onClose={onClose}><form onSubmit={save}>
  <div className="h-form-grid"><Field label="Title"><input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></Field>
   <Field label="Folder"><select value={category} onChange={e=>setCategory(e.target.value)}>{folders.map(c=><option key={c}>{c}</option>)}<option value="__new">+ New folder…</option></select></Field></div>
  {category==='__new'&&<Field label="New folder name"><input autoFocus maxLength={40} value={newFolder} onChange={e=>setNewFolder(e.target.value)} placeholder="e.g. Sushi bar"/></Field>}
  <div className="h-form-grid"><Field label="Supplier (optional)"><input maxLength={120} value={supplierName} onChange={e=>setSupplier(e.target.value)} placeholder="For certificates and specs"/></Field>
   <Field label={cert?'Expiry date':'Expiry date (optional)'}><input type="date" required={cert} value={expiresOn} onChange={e=>setExpires(e.target.value)}/></Field></div>
  {cert&&<p className="h-muted">We warn you {EXPIRY_WARNING_DAYS} days before it expires, and again once it has expired.{replaces?.expiresOn?` The current certificate runs to ${ukDate(replaces.expiresOn)}.`:''}</p>}
  <Field label="File (PDF, JPG or PNG, up to 700 KB)"><input type="file" required accept="application/pdf,image/jpeg,image/png" onChange={e=>setFile(e.target.files?.[0]||null)}/></Field>
  {!replaces&&<fieldset className="ks-section"><legend>Who sees it</legend>
   {global&&<><label className="h-check"><input type="radio" name="doc-scope" checked={everyBranch} onChange={()=>setEveryBranch(true)}/> Every branch (recommended: HACCP documents are the same at every location)</label>
    <label className="h-check"><input type="radio" name="doc-scope" checked={!everyBranch} onChange={()=>setEveryBranch(false)}/> Only some branches, for local papers such as a pest control visit report</label></>}
   {(!global||!everyBranch)&&branches.map(b=><label key={b.id} className="h-check"><input type="checkbox" checked={scope.includes(b.id)} onChange={e=>setScope(s=>e.target.checked?[...s,b.id]:s.filter(x=>x!==b.id))}/> {b.name}</label>)}
   {!global&&<p className="h-muted">Only the owner or an all-branches manager can share a document with every branch.</p>}</fieldset>}
  {replaces&&<p className="h-muted">Version {replaces.version} stays in the history. The new file becomes version {replaces.version+1}.</p>}
  {action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Upload</Button></div>
 </form></Modal>;
}

// ---------- Allergen matrix ----------
interface Dish {id:string;code:string;name:string;category:string;status:'approved'|'draft';allergenStatus:'reviewed'|'not_reviewed';allergenReviewedByName:string;allergenReviewedAt:string;allergens:Record<string,AllergenValue>}
const cell:Record<string,{text:string;tone:string}> = {CONTAINS:{text:'Contains',tone:'red'},MAY_CONTAIN:{text:'May contain',tone:'amber'},FREE:{text:'Free from',tone:'green'},'':{text:'Unknown',tone:''}};
export function Allergens(){
 const [dishes,setDishes]=useState<Dish[]|null>(null),[filter,setFilter]=useState(''),load=useAction();
 useEffect(()=>{void load.run(async()=>setDishes((await ks({action:'ks-allergens'})).dishes),'');},[]);
 const rows=(dishes||[]).filter(d=>!filter||`${d.name} ${d.code} ${d.category}`.toLowerCase().includes(filter.toLowerCase()));
 const download=()=>csv('allergen-matrix.csv',[['Dish','Code','Category','Allergen review',...ALLERGENS],...rows.map(d=>[d.name,d.code,d.category,d.allergenStatus==='reviewed'?`Reviewed by ${d.allergenReviewedByName} ${ukDateTime(d.allergenReviewedAt)}`:'Not reviewed',...ALLERGENS.map(a=>cell[d.allergens[a]||''].text)])]);
 return <Panel title="Allergen matrix" subtitle="The 14 UK allergens for every dish in Menu. Read only: change allergens in Menu." action={<div className="h-actions"><input aria-label="Find a dish" placeholder="Find a dish" value={filter} onChange={e=>setFilter(e.target.value)}/>{dishes&&<Button variant="secondary" onClick={download}>Spreadsheet</Button>}</div>}>
  <p className="ks-safety ks-pad-x">Blank means <b>Unknown</b>, never allergen-free. A dish only shows values after its allergens are reviewed in Menu. Always check the recipe and supplier specifications before answering a customer.</p>
  {!dishes?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading dishes…</p>}</div>:!rows.length?<p className="ks-pad h-muted">{dishes.length?'No dishes match.':'No dishes in Menu yet.'}</p>
   :<div className="h-table-wrap ks-matrix"><table className="h-table"><thead><tr><th>Dish</th>{ALLERGENS.map(a=><th key={a}><span>{a}</span></th>)}</tr></thead><tbody>{rows.map(d=><tr key={d.id}>
    <td><strong>{d.name}</strong><small>{d.category}{d.code?` · ${d.code}`:''}</small>{d.allergenStatus==='reviewed'?<small>Reviewed by {d.allergenReviewedByName} {ukDateTime(d.allergenReviewedAt)}</small>:<Tag tone="amber">Allergens not reviewed</Tag>}</td>
    {ALLERGENS.map(a=>{const c=cell[d.allergens[a]||''];return <td key={a} className={`ks-al ${c.tone}`} title={`${a}: ${c.text}`}>{c.text}</td>;})}
   </tr>)}</tbody></table></div>}
 </Panel>;
}
