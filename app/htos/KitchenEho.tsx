import React,{useEffect,useState} from 'react';
import {Button,Empty,Panel,Tag,csv,useAction} from './ui';
import {ks,ukDateTime} from './kitchenApi';
import {recordTitle} from './KitchenForms';
import {AWAITING_HACCP,actionStage,actionStages,expiryState,type CorrectiveAction,type KitchenRecord} from '../../shared/kitchen-safety';

/** EHO report (owner, 5 Dec 2026, after studying ukfoodsafety.app): one page to show an Environmental Health Officer.
 *  A score only shows when something was recorded. "No records" is never shown as 100%. */
interface Row {key:string;label:string;records:number;flagged:number;withinLimits:number|null;last:string}
interface Report {branchName:string;from:string;to:string;countedFrom:string;period:string;generatedAt:string;generatedByName:string;truncated:boolean;
 scores:{checksDone:number|null;scheduled:number;done:number;withinLimits:number|null;records:number;flagged:number;actionsClosed:number|null;actions:number;openActions:number;avgCloseDays:number|null};
 rows:Row[];corrections:number;issuesByDay:Record<string,number>;missedByDay:Record<string,number>;failures:{record:KitchenRecord;action:CorrectiveAction|null}[];
 certificates:{title:string;supplierName:string;expiresOn:string}[];documents:number;manual:{pages:number;approved:number;nextReview:string}}

const periods:[string,string][]=[['3','Last 3 months'],['6','Last 6 months'],['12','Last 12 months'],['year','This year']];
const ukDate=(d:string)=>d?new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}):'';
const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const show=(n:number|null)=>n==null?'No records':`${n}%`;
const tone=(n:number|null)=>n==null?'':n>=95?'green':n>=80?'amber':'red';

export function EhoReport({branchId,onOpen}:{branchId:string;onOpen:(id:string)=>void}){
 const [period,setPeriod]=useState('3'),[rep,setRep]=useState<Report|null>(null),load=useAction();
 useEffect(()=>{setRep(null);void load.run(async()=>setRep(await ks({action:'ks-eho',branchId,period})),'');},[branchId,period]);
 const today=new Date().toISOString().slice(0,10);
 return <div className="ks-page ks-eho">
  <Panel title="EHO report" subtitle="Everything an Environmental Health Officer asks to see, for one branch." action={<div className="h-actions">
   <select aria-label="Period" value={period} onChange={e=>setPeriod(e.target.value)}>{periods.map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
   {rep&&<><Button variant="secondary" onClick={()=>exportCsv(rep)}>Export CSV</Button><Button onClick={()=>{try{printReport(rep);}catch(e){load.setError(e instanceof Error?e.message:'Could not open the printable report.');}}}>Print or save PDF</Button></>}</div>}>
   {!rep?<div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Preparing the report…</p>}</div>:<div className="ks-pad">
    <p className="h-muted">{rep.branchName} · {ukDate(rep.from)} to {ukDate(rep.to)}. Limits are drafts ({AWAITING_HACCP}). This report lists what was recorded. It is not a food hygiene rating.</p>
    {rep.truncated&&<div className="h-notice error">A month in this period has more than 5,000 records. Only the first 5,000 of that month are counted.</div>}
    <div className="ks-eho-scores">
     <Score label="Scheduled checks done" value={rep.scores.checksDone} detail={rep.scores.scheduled?`${rep.scores.done} of ${rep.scores.scheduled}${rep.countedFrom&&rep.countedFrom>rep.from?` since ${ukDate(rep.countedFrom)}`:''}`:'Nothing scheduled'}/>
     <Score label="Readings within limits" value={rep.scores.withinLimits} detail={rep.scores.records?`${rep.scores.records-rep.scores.flagged} of ${rep.scores.records}`:'No records'}/>
     <Score label="Corrective actions closed" value={rep.scores.actionsClosed} detail={rep.scores.actions?`${rep.scores.actions-rep.scores.openActions} of ${rep.scores.actions}${rep.scores.avgCloseDays!=null?` · ${rep.scores.avgCloseDays} days on average`:''}`:'None opened'}/>
     <Score label="HACCP manual approved" value={rep.manual.pages?Math.round(rep.manual.approved/rep.manual.pages*100):null} detail={rep.manual.pages?`${rep.manual.approved} of ${rep.manual.pages} pages${rep.manual.nextReview?` · next review ${ukDate(rep.manual.nextReview)}`:''}`:'Not loaded'}/>
    </div>
   </div>}
  </Panel>
  {rep&&<>
   <Panel title="Records kept" subtitle="How many records of each kind were saved in this period, and how many needed follow-up.">
    <div className="h-table-wrap"><table className="h-table"><thead><tr><th>Record</th><th>Saved</th><th>Follow-up</th><th>Within limits</th><th>Last saved</th></tr></thead><tbody>
     {rep.rows.map(r=><tr key={r.key}><td>{r.label}</td><td>{r.records}</td><td>{r.flagged||''}</td><td>{r.withinLimits==null?<span className="h-muted">No records</span>:<Tag tone={tone(r.withinLimits) as any}>{r.withinLimits}%</Tag>}</td><td>{r.last?ukDateTime(r.last):''}</td></tr>)}
     <tr><td>Corrections to earlier records</td><td>{rep.corrections}</td><td/><td/><td/></tr>
     <tr><td>Documents on file</td><td>{rep.documents}</td><td/><td/><td/></tr>
    </tbody></table></div>
   </Panel>
   <Panel title="Issues calendar" subtitle="Red: a reading or check needed follow-up. Grey dot: a scheduled check was missed.">
    <div className="ks-pad ks-eho-cal">{months(rep.from,rep.to).map(m=><Month key={m} month={m} from={rep.from} to={rep.to} issues={rep.issuesByDay} missed={rep.missedByDay}/>)}</div>
    <p className="ks-pad h-muted ks-eho-legend"><span className="d i1"/> 1 to 2 issues <span className="d i3"/> 3 or more <span className="d m"/> checks missed</p>
   </Panel>
   <Panel title={`Every failure and what was done (${rep.failures.length})`} subtitle="Newest first. Tap a row to open the full record.">
    {!rep.failures.length?<Empty title="No failures recorded">No reading or check needed follow-up in this period.</Empty>
     :<div className="h-table-wrap"><table className="h-table h-click-table"><thead><tr><th>When</th><th>Record</th><th>Why</th><th>Action taken</th><th>Status</th></tr></thead><tbody>
      {rep.failures.map(({record:r,action:a})=><tr key={r.id} onClick={()=>onOpen(r.id)}><td>{ukDateTime(r.observedAt)}</td><td>{recordTitle(r)}<small>{r.recordedByName}</small></td><td>{r.exceptionReasons.join(' ')}</td><td>{r.immediateAction}</td>
       <td>{a?<Tag tone={a.status==='CLOSED'?'green':'red'}>{a.status==='CLOSED'?`Closed ${ukDate(a.closedAt.slice(0,10))}`:actionStages[actionStage(a)]}</Tag>:<Tag>No action</Tag>}</td></tr>)}
     </tbody></table></div>}
   </Panel>
   <Panel title="Supplier certificates" subtitle="From Documents. Expired or due certificates should be chased before the visit.">
    {!rep.certificates.length?<p className="ks-pad h-muted">No certificates with an expiry date on file.</p>
     :<ul className="ks-list ks-pad-x">{rep.certificates.map((c,i)=>{const st=expiryState(c.expiresOn,today);return <li key={i}><div><strong>{c.supplierName?`${c.supplierName}: `:''}{c.title}</strong><small>Expires {ukDate(c.expiresOn)}</small></div><Tag tone={st==='EXPIRED'?'red':st==='DUE'?'amber':'green'}>{st==='EXPIRED'?'Expired':st==='DUE'?'Due soon':'Valid'}</Tag></li>;})}</ul>}
   </Panel>
  </>}
 </div>;
}
function Score({label,value,detail}:{label:string;value:number|null;detail:string}){
 return <div className={`ks-eho-score ${tone(value)}`}><strong>{show(value)}</strong><span>{label}</span><small>{detail}</small></div>;
}
function months(from:string,to:string){const out:string[]=[];for(let m=from.slice(0,7);m<=to.slice(0,7);){out.push(m);const d=new Date(`${m}-15T12:00:00Z`);d.setUTCMonth(d.getUTCMonth()+1);m=d.toISOString().slice(0,7);}return out;}
function Month({month,from,to,issues,missed}:{month:string;from:string;to:string;issues:Record<string,number>;missed:Record<string,number>}){
 const first=new Date(`${month}-01T12:00:00Z`),days=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate(),lead=(first.getUTCDay()+6)%7;
 return <div className="ks-eho-month"><strong>{first.toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})}</strong>
  <div className="ks-eho-grid">{['M','T','W','T','F','S','S'].map((d,i)=><small key={i}>{d}</small>)}{Array.from({length:lead},(_,i)=><span key={'b'+i}/>)}
   {Array.from({length:days},(_,i)=>{const d=`${month}-${String(i+1).padStart(2,'0')}`,n=issues[d]||0,out=d<from||d>to;
    return <span key={d} title={out?'':`${d}: ${n} issue${n===1?'':'s'}${missed[d]?`, ${missed[d]} missed`:''}`} className={`c ${out?'out':''} ${n>=3?'i3':n?'i1':''} ${missed[d]?'m':''}`}>{i+1}</span>;})}</div></div>;
}
function exportCsv(rep:Report){
 const name=`eho-report-${rep.branchName.replace(/[^A-Za-z0-9]+/g,'-').toLowerCase()}-${rep.from}-to-${rep.to}.csv`;
 csv(name,[['EHO report',rep.branchName,`${rep.from} to ${rep.to}`],[],['Score','Value','Detail'],
  ['Scheduled checks done',show(rep.scores.checksDone),`${rep.scores.done} of ${rep.scores.scheduled}`],['Readings within limits',show(rep.scores.withinLimits),`${rep.scores.records-rep.scores.flagged} of ${rep.scores.records}`],
  ['Corrective actions closed',show(rep.scores.actionsClosed),`${rep.scores.actions-rep.scores.openActions} of ${rep.scores.actions}`],[],
  ['Record','Saved','Follow-up','Within limits','Last saved'],...rep.rows.map(r=>[r.label,r.records,r.flagged,show(r.withinLimits),r.last?ukDateTime(r.last):'']),[],
  ['When','Record','Why','Action taken','Status'],...rep.failures.map(({record:r,action:a})=>[ukDateTime(r.observedAt),recordTitle(r),r.exceptionReasons.join(' '),r.immediateAction,a?(a.status==='CLOSED'?`Closed ${a.closedAt.slice(0,10)}`:actionStages[actionStage(a)]):'No action'])]);
}
function printReport(rep:Report){
 const w=window.open('','_blank');
 if(!w)throw new Error('Your browser blocked the printable report. Allow pop-ups for HTOS and try again.');
 const sc=(l:string,v:number|null,d:string)=>`<div class="s"><b>${esc(show(v))}</b><span>${esc(l)}</span><small>${esc(d)}</small></div>`;
 w.document.write(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>EHO report ${esc(rep.branchName)} ${esc(rep.from)} to ${esc(rep.to)}</title>
<style>body{font:11px/1.45 system-ui,sans-serif;color:#1d2419;margin:24px}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:22px 0 8px}.note{background:#fbf6e7;border:1px solid #eadcae;padding:8px 10px;border-radius:6px}
.sc{display:flex;gap:10px}.s{flex:1;border:1px solid #cfd6c7;border-radius:8px;padding:8px}.s b{display:block;font-size:20px}.s small{display:block;color:#5b6555}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #cfd6c7;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eef2e8}@media print{button{display:none}body{margin:0}}</style></head><body>
<button onclick="window.print()">Print or save as PDF</button>
<h1>EHO report: ${esc(rep.branchName)}</h1><p>${esc(ukDate(rep.from))} to ${esc(ukDate(rep.to))}. Prepared ${esc(ukDateTime(rep.generatedAt))} by ${esc(rep.generatedByName)}.</p>
<p class="note">Limits are drafts (${esc(AWAITING_HACCP)}). This report lists what was recorded. It is not a food hygiene rating or proof of compliance.</p>
<h2>Summary</h2><div class="sc">${sc('Scheduled checks done',rep.scores.checksDone,`${rep.scores.done} of ${rep.scores.scheduled}`)}${sc('Readings within limits',rep.scores.withinLimits,`${rep.scores.records-rep.scores.flagged} of ${rep.scores.records}`)}${sc('Corrective actions closed',rep.scores.actionsClosed,`${rep.scores.actions-rep.scores.openActions} of ${rep.scores.actions}`)}</div>
<h2>Records kept</h2><table><thead><tr><th>Record</th><th>Saved</th><th>Follow-up</th><th>Within limits</th><th>Last saved</th></tr></thead><tbody>${rep.rows.map(r=>`<tr><td>${esc(r.label)}</td><td>${r.records}</td><td>${r.flagged||''}</td><td>${esc(show(r.withinLimits))}</td><td>${esc(r.last?ukDateTime(r.last):'')}</td></tr>`).join('')}</tbody></table>
<h2>Failures and actions taken</h2><table><thead><tr><th>When</th><th>Record</th><th>Why</th><th>Action taken</th><th>Status</th></tr></thead><tbody>${rep.failures.map(({record:r,action:a})=>`<tr><td>${esc(ukDateTime(r.observedAt))}</td><td>${esc(recordTitle(r))}</td><td>${esc(r.exceptionReasons.join(' '))}</td><td>${esc(r.immediateAction)}</td><td>${esc(a?(a.status==='CLOSED'?`Closed ${ukDate(a.closedAt.slice(0,10))}`:actionStages[actionStage(a)]):'No action')}</td></tr>`).join('')||'<tr><td colspan="5">No failures recorded in this period.</td></tr>'}</tbody></table>
<h2>Supplier certificates</h2><table><thead><tr><th>Certificate</th><th>Expires</th></tr></thead><tbody>${rep.certificates.map(c=>`<tr><td>${esc((c.supplierName?c.supplierName+': ':'')+c.title)}</td><td>${esc(ukDate(c.expiresOn))}</td></tr>`).join('')||'<tr><td colspan="2">None on file.</td></tr>'}</tbody></table>
<h2>Manager sign-off</h2><p>Name: ______________________ Signature: ______________________ Date: __________</p></body></html>`);
 w.document.close();w.focus();
}
