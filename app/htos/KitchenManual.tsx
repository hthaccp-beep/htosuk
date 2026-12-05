import React,{useEffect,useMemo,useState} from 'react';
import {Button,Empty,Field,Modal,Panel,Tag,today,useAction} from './ui';
import {ks,newRequestId,ukDateTime} from './kitchenApi';
import {MANUAL_FORM_LINKS,MANUAL_LIMITS,manualFormLinks,manualStatusLabel,reviewOverdue,type ManualFormLink,type ManualPage,type ManualVersion} from '../../shared/haccp-manual';
import type {Recording} from './KitchenPages';

type Go = (next:Record<string,string>)=>void;
const ukDate = (d:string) => d?new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'';
const escapeHtml = (s:string) => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

/** The company HACCP manual: editable pages, each linked to the HACCP forms that keep its records. */
export function HaccpManual({go,onRecord,canRecord,hasProbe}:{go:Go;onRecord:(r:Recording)=>void;canRecord:boolean;hasProbe:boolean}){
 const [data,setData]=useState<{pages:ManualPage[];canEdit:boolean;canApprove:boolean}|null>(null),[version,setVersion]=useState(0);
 const [selected,setSelected]=useState(''),[query,setQuery]=useState(''),[editing,setEditing]=useState<ManualPage|'new'|null>(null),[approving,setApproving]=useState<ManualPage|null>(null),[history,setHistory]=useState<ManualPage|null>(null);
 const load=useAction(),start=useAction();
 useEffect(()=>{void load.run(async()=>setData(await ks({action:'ks-manual-list'})),'');},[version]);
 const day=today();
 const pages=useMemo(()=>{
  const q=query.trim().toLowerCase(),all=(data?.pages||[]);
  return q?all.filter(p=>`${p.title}\n${p.chapter}\n${p.body}`.toLowerCase().includes(q)):all;
 },[data,query]);
 const live=(data?.pages||[]).filter(p=>!p.archived);
 const page=pages.find(p=>p.id===selected)||pages[0];
 const chapters=[...new Set(pages.map(p=>p.chapter))];
 const approved=live.filter(p=>p.status==='APPROVED').length,due=live.filter(p=>reviewOverdue(p,day)).length;

 const openLink=(l:ManualFormLink)=>{
  const process:Partial<Record<ManualFormLink,'COOKING'|'REHEATING'|'HOT_HOLDING'|'RICE_PH'|'PROBE_CALIBRATION'|'PH_CALIBRATION'|'PARASITE_FREEZE'>>={cooking:'COOKING',reheating:'REHEATING','hot-holding':'HOT_HOLDING',rice:'RICE_PH',probe:'PROBE_CALIBRATION','ph-meter':'PH_CALIBRATION',parasite:'PARASITE_FREEZE'};
  const tab:Partial<Record<ManualFormLink,string>>={delivery:'deliveries',fridge:'record',cooling:'cooling',opening:'forms',closing:'forms',cleaning:'forms','self-audit':'forms',allergens:'allergens',documents:'documents'};
  const kind=process[l];
  if(kind)onRecord({kind:'PROCESS',mode:{kind}});else go({tab:tab[l]||'forms'});
 };
 const linkDisabled=(l:ManualFormLink)=>['cooking','reheating','hot-holding','rice','probe','ph-meter','parasite'].includes(l)&&(!canRecord||l==='probe'&&!hasProbe);

 const print=()=>{
  const list=live.filter(p=>!query||pages.includes(p));
  const w=window.open('','_blank');if(!w)return;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>HACCP manual</title><style>body{font:12pt/1.45 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20pt}h2{font-size:15pt;margin-top:0}section{page-break-after:always}pre{white-space:pre-wrap;font:inherit}small{color:#555}ol{line-height:1.8}</style></head><body>
   <h1>HACCP Food Safety Manual</h1><p><small>Printed ${escapeHtml(new Date().toLocaleString('en-GB',{timeZone:'Europe/London'}))} from HTOS HACCP · ${approved} of ${live.length} pages approved</small></p>
   <ol>${list.map(p=>`<li>${escapeHtml(p.chapter)}: ${escapeHtml(p.title)}</li>`).join('')}</ol><section></section>
   ${list.map(p=>`<section><small>${escapeHtml(p.chapter)}</small><h2>${escapeHtml(p.title)}</h2><small>${escapeHtml(manualStatusLabel(p))}${p.approvedByName?` · approved by ${escapeHtml(p.approvedByName)} ${escapeHtml(ukDateTime(p.approvedAt))}`:''}${p.reviewDue?` · next review ${escapeHtml(ukDate(p.reviewDue))}`:''}</small><pre>${escapeHtml(p.body)}</pre>${p.links.length?`<p><small>Records kept in HTOS HACCP: ${p.links.map(l=>escapeHtml(MANUAL_FORM_LINKS[l]?.label||l)).join(', ')}</small></p>`:''}</section>`).join('')}
  </body></html>`);
  w.document.close();w.focus();w.print();
 };

 if(!data)return <Panel title="HACCP manual"><div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading the manual…</p>}</div></Panel>;
 if(!data.pages.length)return <Panel title="HACCP manual"><div className="ks-pad">
  <Empty title="No manual pages yet" action={data.canEdit&&<Button busy={start.busy} onClick={()=>void start.run(async()=>{await ks({action:'ks-manual-start'});setVersion(v=>v+1);},'Manual loaded. Every page starts as a draft for you to check and approve.')}>Load the August 2026 manual</Button>}>
   {data.canEdit?'Load the Hare & Tortoise HACCP Food Safety Manual (August 2026). The original wording is kept, and each page shows the suggested updates for you to check.':'The owner or a GM can load the company HACCP manual here.'}
  </Empty>{start.feedback}</div></Panel>;

 return <Panel title="HACCP manual" subtitle={`${approved} of ${live.length} pages approved${due?` · ${due} past their review date`:''}. Approving a page does not approve the limits used by the forms.`}
  action={<div className="h-actions"><Button variant="secondary" onClick={print}>Print or save PDF</Button>{data.canEdit&&<Button onClick={()=>setEditing('new')}>Add page</Button>}</div>}>
  <div className="ks-pad">{start.feedback}{load.feedback}
   <Field label="Search the manual"><input type="search" value={query} placeholder="For example pH, salmon, 63°C, allergens" onChange={e=>setQuery(e.target.value)}/></Field>
   {!pages.length?<Empty title="No pages match">Try another word.</Empty>:<div className="ks-manual">
    <nav className="ks-manual-index" aria-label="Manual pages">{chapters.map(c=><div key={c}><h3>{c}</h3><ul>{pages.filter(p=>p.chapter===c).map(p=><li key={p.id}>
     <button className={p.id===page?.id?'active':''} aria-current={p.id===page?.id?'page':undefined} onClick={()=>setSelected(p.id)}>
      <span>{p.title}</span>
      {p.archived?<Tag>Archived</Tag>:p.status==='APPROVED'?(reviewOverdue(p,day)?<Tag tone="amber">Review due</Tag>:<Tag tone="green">Approved</Tag>):<Tag tone="amber">Draft</Tag>}
     </button></li>)}</ul></div>)}</nav>
    {page&&<article className="ks-manual-page">
     <small className="h-muted">{page.chapter}{page.sourcePages.length?` · original manual page ${page.sourcePages.join(', ')}`:''}</small>
     <h2>{page.title}</h2>
     <p className="h-muted">{manualStatusLabel(page)} · changed {ukDateTime(page.updatedAt)} by {page.updatedByName}
      {page.approvedByName?` · approved ${ukDateTime(page.approvedAt)} by ${page.approvedByName}`:''}{page.reviewDue?` · next review ${ukDate(page.reviewDue)}`:''}</p>
     {page.archived&&<div className="h-notice" role="status">This page is archived. Staff can't see it.</div>}
     {reviewOverdue(page,day)&&<div className="h-notice" role="status">This page is past its review date. Check it and approve it again.</div>}
     {page.links.length>0&&<div className="ks-manual-links"><strong>Records for this page</strong><div className="h-actions">{page.links.map(l=><Button key={l} variant="secondary" disabled={linkDisabled(l)} onClick={()=>openLink(l)}>{MANUAL_FORM_LINKS[l]?.label||l}</Button>)}</div></div>}
     {page.reviewNotes&&<details className="ks-manual-notes" open={data.canEdit}><summary>Suggested updates (not yet in the page)</summary><p>{page.reviewNotes}</p></details>}
     <div className="ks-manual-body">{page.body||<span className="h-muted">This page has no text yet.</span>}</div>
     <div className="h-actions">
      {data.canEdit&&<Button variant="secondary" onClick={()=>setEditing(page)}>Edit page</Button>}
      {data.canApprove&&page.status!=='APPROVED'&&!page.archived&&<Button onClick={()=>setApproving(page)}>Approve version {page.version}</Button>}
      {data.canApprove&&page.status==='APPROVED'&&reviewOverdue(page,day)&&<Button variant="secondary" onClick={()=>setEditing(page)}>Review and save a new version</Button>}
      <Button variant="quiet" onClick={()=>setHistory(page)}>Version history</Button>
     </div>
    </article>}
   </div>}
  </div>
  {editing&&<EditPage page={editing==='new'?undefined:editing} chapters={[...new Set(data.pages.map(p=>p.chapter))]} onClose={()=>setEditing(null)} onSaved={p=>{setEditing(null);setSelected(p.id);setVersion(v=>v+1);}}/>}
  {approving&&<ApprovePage page={approving} onClose={()=>setApproving(null)} onSaved={()=>{setApproving(null);setVersion(v=>v+1);}}/>}
  {history&&<History page={history} onClose={()=>setHistory(null)}/>}
 </Panel>;
}

function EditPage({page,chapters,onClose,onSaved}:{page?:ManualPage;chapters:string[];onClose:()=>void;onSaved:(p:ManualPage)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [chapter,setChapter]=useState(page?.chapter||chapters[0]||''),[title,setTitle]=useState(page?.title||''),[body,setBody]=useState(page?.body||''),[notes,setNotes]=useState(page?.reviewNotes||'');
 const [links,setLinks]=useState<ManualFormLink[]>(page?.links||[]),[reviewDue,setReviewDue]=useState(page?.reviewDue||''),[order,setOrder]=useState(String(page?.order??''));
 const save=(e:React.FormEvent,archived=page?.archived||false)=>{e.preventDefault();void action.run(async()=>{
  const r=await ks({action:'ks-manual-save',requestId,expectedVersion:page?.version||0,page:{id:page?.id,chapter,title,body,reviewNotes:notes,links,reviewDue,order,archived}});
  onSaved(r.page);
 },'Saved.');};
 return <Modal wide title={page?`Edit: ${page.title}`:'Add a manual page'} onClose={onClose}><form onSubmit={save}>
  <div className="h-form-grid">
   <Field label="Chapter"><input required list="ks-manual-chapters" maxLength={MANUAL_LIMITS.chapter} value={chapter} onChange={e=>setChapter(e.target.value)}/><datalist id="ks-manual-chapters">{chapters.map(c=><option key={c} value={c}/>)}</datalist></Field>
   <Field label="Title"><input required maxLength={MANUAL_LIMITS.title} value={title} onChange={e=>setTitle(e.target.value)}/></Field>
   <Field label="Position" hint="Lower numbers come first."><input inputMode="numeric" value={order} onChange={e=>setOrder(e.target.value)}/></Field>
   <Field label="Next review date"><input type="date" value={reviewDue} onChange={e=>setReviewDue(e.target.value)}/></Field>
  </div>
  <Field label="Page text"><textarea rows={18} maxLength={MANUAL_LIMITS.body} value={body} onChange={e=>setBody(e.target.value)}/></Field>
  <Field label="Suggested updates still to do" hint="Clear an item once it is written into the page."><textarea rows={4} maxLength={MANUAL_LIMITS.notes} value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
  <fieldset className="ks-section"><legend>Records for this page</legend>
   {manualFormLinks.map(l=><label key={l} className="h-check"><input type="checkbox" checked={links.includes(l)} onChange={e=>setLinks(s=>e.target.checked?[...s,l]:s.filter(x=>x!==l))}/> {MANUAL_FORM_LINKS[l].label}</label>)}</fieldset>
  <p className="h-muted">Saving creates version {(page?.version||0)+1} as a draft. It needs approval again before it counts as the approved manual.</p>
  {action.feedback}
  <div className="h-dialog-foot">
   {page&&<Button type="button" variant="quiet" onClick={e=>save(e as any,!page.archived)}>{page.archived?'Restore page':'Archive page'}</Button>}
   <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save draft</Button></div>
 </form></Modal>;
}

function ApprovePage({page,onClose,onSaved}:{page:ManualPage;onClose:()=>void;onSaved:()=>void}){
 const action=useAction();
 const next=new Date();next.setFullYear(next.getFullYear()+1);
 const [reviewDue,setReviewDue]=useState(page.reviewDue&&page.reviewDue>today()?page.reviewDue:next.toLocaleDateString('en-CA',{timeZone:'Europe/London'}));
 return <Modal title={`Approve: ${page.title}`} onClose={onClose}><form onSubmit={e=>{e.preventDefault();void action.run(async()=>{await ks({action:'ks-manual-approve',id:page.id,expectedVersion:page.version,reviewDue});onSaved();},'Approved.');}}>
  <p>You are approving version {page.version} of this page as part of the company HACCP manual.</p>
  {page.reviewNotes&&<div className="h-notice" role="status">This page still lists suggested updates. Approve only if you are happy with the page as it is.</div>}
  <p className="h-muted">Approving the page does not set or approve the limits used by the record forms. Set those in Branch settings.</p>
  <Field label="Next review date"><input type="date" required value={reviewDue} onChange={e=>setReviewDue(e.target.value)}/></Field>
  {action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Approve</Button></div>
 </form></Modal>;
}

function History({page,onClose}:{page:ManualPage;onClose:()=>void}){
 const [versions,setVersions]=useState<ManualVersion[]|null>(null),[open,setOpen]=useState(0),load=useAction();
 useEffect(()=>{void load.run(async()=>setVersions((await ks({action:'ks-manual-versions',id:page.id})).versions),'');},[page.id]);
 const shown=versions?.find(v=>v.version===open);
 return <Modal wide title={`Version history: ${page.title}`} onClose={onClose}>
  {load.feedback}{!versions?!load.error&&<p role="status">Loading…</p>:<ul className="ks-list">{versions.map(v=><li key={v.version}>
   <div><strong>Version {v.version}{v.version===page.approvedVersion?' · approved':''}</strong><small>Saved {ukDateTime(v.updatedAt)} by {v.updatedByName}{v.archived?' · archived':''}</small></div>
   <Button variant="quiet" onClick={()=>setOpen(open===v.version?0:v.version)}>{open===v.version?'Hide':'Show text'}</Button></li>)}</ul>}
  {shown&&<div className="ks-manual-body">{shown.body}</div>}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Close</Button></div>
 </Modal>;
}
