import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Button,Empty,Field,Modal,Panel,Tag,today,useAction} from './ui';
import {ks,newRequestId,ukDateTime,type KitchenSetupData} from './kitchenApi';
import {CCP_FIELDS,MANUAL_FORM_LINKS,MANUAL_LIMITS,READ_BY_LABELS,manualFormLinks,manualStatusLabel,mustRead,reviewOverdue,type CcpRow,type ManualBranchNote,type ManualFormLink,type ManualPage,type ManualReadBy,type ManualSettings,type ManualVersion} from '../../shared/haccp-manual';
import {manualHtml} from '../../shared/manual-format';
import {ApproveChapter,BranchSection,CcpEditor,CcpTable,Comments,FormatBar,ManualSettingsModal,ManualText,ReadStatus,Reviews,SignBox} from './KitchenManualExtras';
import {SUGGESTION_LIMITS,applyReplacement,diffChanged,diffText,limitsCheck,openSuggestions,pageSuggestions,suggestedReplacement,type DiffPart,type LimitRow,type ManualSuggestion} from '../../shared/haccp-manual-tools';
import type {Recording} from './KitchenPages';

type Go = (next:Record<string,string>)=>void;
const ukDate = (d:string) => d?new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'';
const escapeHtml = (s:string) => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

/** The company HACCP manual: editable pages, each linked to the HACCP forms that keep its records. */
export function HaccpManual({go,onRecord,canRecord,hasProbe,setup,branchId='',branchName=''}:{go:Go;onRecord:(r:Recording)=>void;canRecord:boolean;hasProbe:boolean;setup?:KitchenSetupData;branchId?:string;branchName?:string}){
 const [data,setData]=useState<{pages:ManualPage[];canEdit:boolean;canApprove:boolean;canComment?:boolean;settings?:ManualSettings;role?:string;signed?:Record<string,number>}|null>(null),[version,setVersion]=useState(0);
 const [branch,setBranch]=useState<{notes:ManualBranchNote[];canEdit:boolean;canApprove:boolean}|null>(null),[branchVersion,setBranchVersion]=useState(0),branchLoad=useAction();
 const [reviews,setReviews]=useState(false),[settingsOpen,setSettingsOpen]=useState(false),[chapterApprove,setChapterApprove]=useState(''),[readStatus,setReadStatus]=useState<ManualPage|null>(null),[toSignOnly,setToSignOnly]=useState(false);
 const [selected,setSelected]=useState(''),[query,setQuery]=useState(''),[editing,setEditing]=useState<ManualPage|'new'|null>(null),[approving,setApproving]=useState<ManualPage|null>(null),[history,setHistory]=useState<ManualPage|null>(null);
 const [printing,setPrinting]=useState(false),[checking,setChecking]=useState(false);
 const load=useAction(),start=useAction();
 useEffect(()=>{void load.run(async()=>setData(await ks({action:'ks-manual-list'})),'');},[version]);
 useEffect(()=>{if(branchId)void branchLoad.run(async()=>setBranch(await ks({action:'ks-manual-branch-notes',branchId})),'');},[branchId,branchVersion]);
 const day=today();
 const needsSign=(p:ManualPage)=>!p.archived&&p.approvedVersion>0&&mustRead(p.readBy,data?.role||'')&&(data?.signed?.[p.id]||0)<p.approvedVersion;
 const pages=useMemo(()=>{
  const q=query.trim().toLowerCase(),all=(data?.pages||[]).filter(p=>!toSignOnly||needsSign(p));
  return q?all.filter(p=>`${p.title}\n${p.chapter}\n${p.body}\n${(p.ccps||[]).map(r=>Object.values(r).join(' ')).join('\n')}`.toLowerCase().includes(q)):all;
 },[data,query,toSignOnly]);
 const live=(data?.pages||[]).filter(p=>!p.archived);
 const page=pages.find(p=>p.id===selected)||pages[0];
 const chapters=[...new Set(pages.map(p=>p.chapter))];
 const approved=live.filter(p=>p.status==='APPROVED').length,due=live.filter(p=>reviewOverdue(p,day)).length;
 const todo=live.reduce((n,p)=>n+openSuggestions(pageSuggestions(p)).length,0),toSign=live.filter(needsSign).length;

 const openLink=(l:ManualFormLink)=>{
  const process:Partial<Record<ManualFormLink,'COOKING'|'REHEATING'|'HOT_HOLDING'|'RICE_PH'|'PROBE_CALIBRATION'|'PH_CALIBRATION'|'PARASITE_FREEZE'>>={cooking:'COOKING',reheating:'REHEATING','hot-holding':'HOT_HOLDING',rice:'RICE_PH',probe:'PROBE_CALIBRATION','ph-meter':'PH_CALIBRATION',parasite:'PARASITE_FREEZE'};
  // Staff do every check on Daily tasks (one-flow change, 9 Dec 2026).
  const tab:Partial<Record<ManualFormLink,string>>={delivery:'deliveries',fridge:'today',cooling:'today',opening:'today',closing:'today',cleaning:'today','self-audit':'today',allergens:'allergens',documents:'documents'};
  const kind=process[l];
  if(kind)onRecord({kind:'PROCESS',mode:{kind}});else go({tab:tab[l]||'today'});
 };
 const linkDisabled=(l:ManualFormLink)=>['cooking','reheating','hot-holding','rice','probe','ph-meter','parasite'].includes(l)&&(!canRecord||l==='probe'&&!hasProbe);

 if(!data)return <Panel title="HACCP manual"><div className="ks-pad">{load.feedback}{!load.error&&<p role="status">Loading the manual…</p>}</div></Panel>;
 if(!data.pages.length)return <Panel title="HACCP manual"><div className="ks-pad">
  <Empty title="No manual pages yet" action={data.canEdit&&<Button busy={start.busy} onClick={()=>void start.run(async()=>{await ks({action:'ks-manual-start'});setVersion(v=>v+1);},'Manual loaded. Every page starts as a draft for you to check and approve.')}>Load the August 2026 manual</Button>}>
   {data.canEdit?'Load the Hare & Tortoise HACCP Food Safety Manual (August 2026). The original wording is kept, and each page shows the suggested updates for you to check.':'The owner or a GM can load the company HACCP manual here.'}
  </Empty>{start.feedback}</div></Panel>;

 const suggestions=page?pageSuggestions(page):[],open=openSuggestions(suggestions);
 return <Panel title="HACCP manual" subtitle={`${approved} of ${live.length} pages approved${due?` · ${due} past their review date`:''}${data.canEdit&&todo?` · ${todo} suggested updates to do`:''}. Approving a page does not approve the limits used by the forms.`}
  action={<div className="h-actions">{data.canEdit&&<Button variant="secondary" onClick={()=>setReviews(true)}>Reviews</Button>}{data.canEdit&&setup&&<Button variant="secondary" onClick={()=>setChecking(true)}>Limits check</Button>}{data.canEdit&&data.settings&&<Button variant="quiet" onClick={()=>setSettingsOpen(true)}>Settings</Button>}<Button variant="secondary" onClick={()=>setPrinting(true)}>Print or save PDF</Button>{data.canEdit&&<Button onClick={()=>setEditing('new')}>Add page</Button>}</div>}>
  <div className="ks-pad">{start.feedback}{load.feedback}
   {(toSign>0||toSignOnly)&&<div className="h-notice ks-sign" role="status"><strong>{toSign} page{toSign===1?'':'s'} to read and sign.</strong> <label className="h-check"><input type="checkbox" checked={toSignOnly} onChange={e=>setToSignOnly(e.target.checked)}/> Show only these</label></div>}
   <Field label="Search the manual"><input type="search" value={query} placeholder="For example pH, salmon, 63°C, allergens" onChange={e=>setQuery(e.target.value)}/></Field>
   {!pages.length?<Empty title="No pages match">Try another word.</Empty>:<div className="ks-manual">
    <nav className="ks-manual-index" aria-label="Manual pages">{chapters.map(c=><div key={c}><h3>{c}</h3><ul>{pages.filter(p=>p.chapter===c).map(p=><li key={p.id}>
     <button className={p.id===page?.id?'active':''} aria-current={p.id===page?.id?'page':undefined} onClick={()=>setSelected(p.id)}>
      <span>{p.title}</span>
      {needsSign(p)?<Tag tone="amber">To sign</Tag>:p.archived?<Tag>Archived</Tag>:p.status==='APPROVED'?(reviewOverdue(p,day)?<Tag tone="amber">Review due</Tag>:<Tag tone="green">Approved</Tag>):<Tag tone="amber">Draft</Tag>}
     </button></li>)}</ul></div>)}</nav>
    {page&&<article className="ks-manual-page">
     <small className="h-muted">{page.chapter}{page.sourcePages.length?` · original manual page ${page.sourcePages.join(', ')}`:''}</small>
     <h2>{page.title}</h2>
     <p className="h-muted">{manualStatusLabel(page)} · changed {ukDateTime(page.updatedAt)} by {page.updatedByName}{page.changeReason?` (${page.changeReason})`:''}
      {page.approvedByName?` · approved ${ukDateTime(page.approvedAt)} by ${page.approvedByName}`:''}{page.reviewDue?` · next review ${ukDate(page.reviewDue)}`:''}</p>
     {page.archived&&<div className="h-notice" role="status">This page is archived. Staff can't see it.</div>}
     {reviewOverdue(page,day)&&<div className="h-notice" role="status">This page is past its review date. Check it and approve it again.</div>}
     {page.links.length>0&&<div className="ks-manual-links"><strong>Records for this page</strong><div className="h-actions">{page.links.map(l=><Button key={l} variant="secondary" disabled={linkDisabled(l)} onClick={()=>openLink(l)}>{MANUAL_FORM_LINKS[l]?.label||l}</Button>)}</div></div>}
     {data.canEdit&&suggestions.length>0&&<details className="ks-manual-notes" open={open.length>0}>
      <summary>Suggested updates: {suggestions.length-open.length} of {suggestions.length} done</summary>
      <ul className="ks-suggest-list">{suggestions.map(s=><li key={s.id} className={s.status.toLowerCase()}>
       <span>{s.text}</span>
       {s.status==='DONE'&&<small>Done{s.byName?` by ${s.byName}`:''}{s.note?`: ${s.note}`:''}</small>}
       {s.status==='SKIPPED'&&<small>Skipped{s.byName?` by ${s.byName}`:''}: {s.note}</small>}
      </li>)}</ul>
      {open.length>0&&<Button variant="secondary" onClick={()=>setEditing(page)}>Work through these</Button>}
     </details>}
     {mustRead(page.readBy,data.role||'')&&!page.archived&&<SignBox page={page} signed={data.signed?.[page.id]||0} onSigned={()=>setVersion(v=>v+1)}/>}
     {page.body?<ManualText text={page.body}/>:<div className="ks-manual-body"><span className="h-muted">This page has no text yet.</span></div>}
     <CcpTable rows={page.ccps||[]} onOpen={openLink} disabled={linkDisabled}/>
     {branchId&&branch&&<BranchSection page={page} branchId={branchId} branchName={branchName} note={branch.notes.find(n=>n.pageId===page.id)} canEdit={branch.canEdit} canApprove={branch.canApprove} onChanged={()=>setBranchVersion(v=>v+1)}/>}
     {branchLoad.error&&branchLoad.feedback}
     <div className="h-actions">
      {data.canEdit&&<Button variant="secondary" onClick={()=>setEditing(page)}>Edit page</Button>}
      {data.canApprove&&data.pages.filter(p=>p.chapter===page.chapter&&p.status!=='APPROVED'&&!p.archived).length>1&&<Button variant="secondary" onClick={()=>setChapterApprove(page.chapter)}>Approve this chapter</Button>}
      {data.canEdit&&page.readBy&&<Button variant="quiet" onClick={()=>setReadStatus(page)}>Who has signed</Button>}
      {data.canApprove&&page.status!=='APPROVED'&&!page.archived&&<Button onClick={()=>setApproving(page)}>Check changes and approve version {page.version}</Button>}
      {data.canApprove&&page.status==='APPROVED'&&reviewOverdue(page,day)&&<Button variant="secondary" onClick={()=>setEditing(page)}>Review and save a new version</Button>}
      <Button variant="quiet" onClick={()=>setHistory(page)}>Version history</Button>
     </div>
     {data.canComment&&<Comments key={page.id} page={page}/>}
    </article>}
   </div>}
  </div>
  {editing&&<EditPage page={editing==='new'?undefined:editing} chapters={[...new Set(data.pages.map(p=>p.chapter))]} onClose={()=>setEditing(null)} onSaved={p=>{setEditing(null);setSelected(p.id);setVersion(v=>v+1);}}/>}
  {approving&&<ApprovePage page={approving} onClose={()=>setApproving(null)} onSaved={()=>{setApproving(null);setVersion(v=>v+1);}}/>}
  {history&&<History page={history} onClose={()=>setHistory(null)}/>}
  {printing&&<PrintManual pages={live} branchName={branchName} branchNotes={branch?.notes||[]} onClose={()=>setPrinting(false)}/>}
  {reviews&&<Reviews pages={live} onClose={()=>setReviews(false)} onOpenPage={id=>{setReviews(false);setQuery('');setSelected(id);}}/>}
  {settingsOpen&&data.settings&&<ManualSettingsModal settings={data.settings} onClose={()=>setSettingsOpen(false)} onSaved={()=>{setSettingsOpen(false);setVersion(v=>v+1);}}/>}
  {chapterApprove&&<ApproveChapter chapter={chapterApprove} pages={data.pages.filter(p=>p.chapter===chapterApprove)} onClose={()=>setChapterApprove('')} onSaved={()=>{setChapterApprove('');setVersion(v=>v+1);}}/>}
  {readStatus&&<ReadStatus page={readStatus} onClose={()=>setReadStatus(null)}/>}
  {checking&&setup&&<LimitsCheck pages={live} setup={setup} branchName={branchName||''} onOpen={id=>{setChecking(false);setQuery('');setSelected(id);}} onClose={()=>setChecking(false)}/>}
 </Panel>;
}

/** Shows two versions of a page with additions highlighted and removals struck through. */
export function DiffView({parts,empty='No changes to the wording.'}:{parts:DiffPart[];empty?:string}){
 if(!diffChanged(parts))return <p className="h-muted">{empty}</p>;
 return <div className="ks-manual-body ks-diff" aria-label="Changes: added words are underlined, removed words are struck through">{parts.map((p,i)=>p.kind==='added'?<ins key={i}>{p.text}</ins>:p.kind==='removed'?<del key={i}>{p.text}</del>:<span key={i}>{p.text}</span>)}</div>;
}

function EditPage({page,chapters,onClose,onSaved}:{page?:ManualPage;chapters:string[];onClose:()=>void;onSaved:(p:ManualPage)=>void}){
 const action=useAction(),[requestId]=useState(newRequestId);
 const [chapter,setChapter]=useState(page?.chapter||chapters[0]||''),[title,setTitle]=useState(page?.title||''),[body,setBody]=useState(page?.body||'');
 const [links,setLinks]=useState<ManualFormLink[]>(page?.links||[]),[reviewDue,setReviewDue]=useState(page?.reviewDue||''),[order,setOrder]=useState(String(page?.order??''));
 const [items,setItems]=useState<ManualSuggestion[]>(()=>page?pageSuggestions(page):[]),[skipping,setSkipping]=useState(''),[skipNote,setSkipNote]=useState(''),[added,setAdded]=useState('');
 const [reason,setReason]=useState(''),[showChanges,setShowChanges]=useState(false),[tip,setTip]=useState('');
 const [ccps,setCcps]=useState<CcpRow[]>(page?.ccps||[]),[readBy,setReadBy]=useState<ManualReadBy>(page?.readBy||''),[confirmClose,setConfirmClose]=useState(false);
 // Autosave on this device, so a lost connection or a closed tab doesn't lose the work.
 const draftKey=`htos-manual-draft-${page?.id||'new'}`;
 const [restore,setRestore]=useState<any>(()=>{try{const d=JSON.parse(localStorage.getItem(draftKey)||'null');return d&&d.baseVersion===(page?.version||0)&&(d.body!==(page?.body||'')||d.title!==(page?.title||''))?d:null;}catch{return null;}});
 const snapshot={chapter,title,body,ccps,items,reason,readBy,links,reviewDue,order};
 const dirty=JSON.stringify(snapshot)!==JSON.stringify({chapter:page?.chapter||chapters[0]||'',title:page?.title||'',body:page?.body||'',ccps:page?.ccps||[],items:page?pageSuggestions(page):[],reason:'',readBy:page?.readBy||'',links:page?.links||[],reviewDue:page?.reviewDue||'',order:String(page?.order??'')});
 useEffect(()=>{if(!dirty||restore)return;const t=setTimeout(()=>{try{localStorage.setItem(draftKey,JSON.stringify({...snapshot,baseVersion:page?.version||0,at:new Date().toISOString()}));}catch{/* storage full or blocked: nothing to do */}},800);return()=>clearTimeout(t);});
 useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 const forget=()=>{try{localStorage.removeItem(draftKey);}catch{/* ignore */}};
 const close=()=>{if(dirty&&!confirmClose){setConfirmClose(true);return;}forget();onClose();};
 const doRestore=()=>{const d=restore;setChapter(d.chapter);setTitle(d.title);setBody(d.body);setCcps(d.ccps||[]);setItems(d.items||[]);setReason(d.reason||'');setReadBy(d.readBy||'');setLinks(d.links||[]);setReviewDue(d.reviewDue||'');setOrder(d.order||'');setRestore(null);};
 const text=useRef<HTMLTextAreaElement>(null),cursorSet=useRef(false);
 const original=page?.body||'',changed=body!==original||title!==(page?.title||'')||chapter!==(page?.chapter||'');
 const setItem=(id:string,patch:Partial<ManualSuggestion>)=>setItems(list=>list.map(s=>s.id===id?{...s,...patch}:s));
 const autoReason=()=>{const done=items.filter(s=>s.status==='DONE'&&pageSuggestions(page||{}).find(o=>o.id===s.id)?.status!=='DONE');return done.length===1?`Suggested update: ${done[0].text}`.slice(0,MANUAL_LIMITS.reason):done.length?`${done.length} suggested updates written in`:'';};
 const insert=(words:string)=>{
  // Before anyone clicks in the page text, a copied suggestion goes at the end.
  const el=text.current,at=el&&cursorSet.current?el.selectionStart:body.length,end=el&&cursorSet.current?el.selectionEnd:body.length;
  const next=body.slice(0,at)+words+body.slice(end);setBody(next);
  requestAnimationFrame(()=>{if(el){el.focus();el.setSelectionRange(at,at+words.length);cursorSet.current=true;}});
 };
 const applySuggestion=(s:ManualSuggestion)=>{
  const r=suggestedReplacement(s.text),next=r&&applyReplacement(body,r);
  if(r&&next!=null){setBody(next);setItem(s.id,{status:'DONE',note:''});setTip(`Changed “${r.from}” to “${r.to}”.`);return;}
  insert(`\n${s.text}\n`);setItem(s.id,{status:'DONE',note:''});
  setTip(`The suggestion was copied into the page ${cursorSet.current?'where your cursor was':'at the end'} and is selected. Rewrite it as the page wording.`);
 };
 const save=(e:React.FormEvent,archived=page?.archived||false)=>{e.preventDefault();void action.run(async()=>{
  const r=await ks({action:'ks-manual-save',requestId,expectedVersion:page?.version||0,page:{id:page?.id,chapter,title,body,links,reviewDue,order,archived,
   suggestions:items.map(({id,text,status,note})=>({id,text,status,note})),ccps,readBy,changeReason:reason.trim()||(archived!==(page?.archived||false)?(archived?'Archived':'Restored'):'')}});
  forget();onSaved(r.page);
 },'Saved.');};
 const skip=(id:string)=>{if(!skipNote.trim())return;setItem(id,{status:'SKIPPED',note:skipNote.trim().slice(0,SUGGESTION_LIMITS.note)});setSkipping('');setSkipNote('');};
 const openCount=openSuggestions(items).length;
 return <Modal wide title={page?`Edit: ${page.title}`:'Add a manual page'} onClose={close}><form onSubmit={save}>
  {restore&&<div className="h-notice" role="status">You have unsaved changes to this page from {ukDateTime(restore.at)} on this device. <span className="h-actions"><Button type="button" variant="secondary" onClick={doRestore}>Restore them</Button><Button type="button" variant="quiet" onClick={()=>{forget();setRestore(null);}}>Discard</Button></span></div>}
  <div className="h-form-grid">
   <Field label="Chapter"><input required list="ks-manual-chapters" maxLength={MANUAL_LIMITS.chapter} value={chapter} onChange={e=>setChapter(e.target.value)}/><datalist id="ks-manual-chapters">{chapters.map(c=><option key={c} value={c}/>)}</datalist></Field>
   <Field label="Title"><input required maxLength={MANUAL_LIMITS.title} value={title} onChange={e=>setTitle(e.target.value)}/></Field>
   <Field label="Position" hint="Lower numbers come first."><input inputMode="numeric" value={order} onChange={e=>setOrder(e.target.value)}/></Field>
   <Field label="Next review date"><input type="date" value={reviewDue} onChange={e=>setReviewDue(e.target.value)}/></Field>
  </div>
  <div className={items.length?'ks-edit-split':''}>
   <div>
    <FormatBar area={text} value={body} onChange={setBody}/>
    <Field label="Page text"><textarea ref={text} rows={20} onSelect={()=>{cursorSet.current=true;}} maxLength={MANUAL_LIMITS.body} value={body} onChange={e=>setBody(e.target.value)}/></Field>
    {tip&&<p className="h-muted" role="status">{tip}</p>}
    {page&&<Button type="button" variant="quiet" onClick={()=>setShowChanges(v=>!v)}>{showChanges?'Hide my changes':'Show my changes'}</Button>}
    {showChanges&&page&&<DiffView parts={diffText(original,body)} empty="You haven't changed the wording yet."/>}
   </div>
   {items.length>0&&<aside className="ks-suggest" aria-label="Suggested updates">
    <h3>Suggested updates <small>{items.length-openCount} of {items.length} done</small></h3>
    <ul className="ks-suggest-list">{items.map(s=>{const r=suggestedReplacement(s.text),canReplace=!!r&&body.includes(r.from);return <li key={s.id} className={s.status.toLowerCase()}>
     <span>{s.text}</span>
     {s.status==='OPEN'?(skipping===s.id
      ?<div className="ks-suggest-skip"><input autoFocus aria-label="Why skip it?" placeholder="Why skip it? For example: not needed at our branches" maxLength={SUGGESTION_LIMITS.note} value={skipNote} onChange={e=>setSkipNote(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();skip(s.id);}}}/><Button type="button" variant="secondary" disabled={!skipNote.trim()} onClick={()=>skip(s.id)} title={skipNote.trim()?undefined:'Write why you are skipping it first'}>Skip</Button><Button type="button" variant="quiet" onClick={()=>setSkipping('')}>Cancel</Button></div>
      :<div className="h-actions">
       <Button type="button" variant="secondary" onClick={()=>applySuggestion(s)}>{canReplace?'Make this change':'Copy into page'}</Button>
       <Button type="button" variant="quiet" onClick={()=>setItem(s.id,{status:'DONE',note:''})}>Mark done</Button>
       <Button type="button" variant="quiet" onClick={()=>{setSkipping(s.id);setSkipNote('');}}>Skip</Button>
      </div>)
     :<small>{s.status==='DONE'?'Done':`Skipped: ${s.note}`} · <button type="button" className="ks-inline-link" onClick={()=>setItem(s.id,{status:'OPEN',note:''})}>Undo</button></small>}
    </li>;})}</ul>
    <div className="ks-suggest-add"><input aria-label="Add a suggested update" placeholder="Add something still to do" maxLength={SUGGESTION_LIMITS.text} value={added} onChange={e=>setAdded(e.target.value)}/>
     <Button type="button" variant="quiet" disabled={!added.trim()||items.length>=SUGGESTION_LIMITS.count} onClick={()=>{setItems(l=>[...l,{id:`n${Date.now().toString(36)}`,text:added.trim(),status:'OPEN',note:'',byName:'',at:''}]);setAdded('');}}>Add</Button></div>
   </aside>}
  </div>
  {!items.length&&<div className="ks-suggest-add"><input aria-label="Add a suggested update" placeholder="Add something still to do on this page (optional)" maxLength={SUGGESTION_LIMITS.text} value={added} onChange={e=>setAdded(e.target.value)}/>
   <Button type="button" variant="quiet" disabled={!added.trim()} onClick={()=>{setItems([{id:`n${Date.now().toString(36)}`,text:added.trim(),status:'OPEN',note:'',byName:'',at:''}]);setAdded('');}}>Add</Button></div>}
  <CcpEditor rows={ccps} onChange={setCcps}/>
  <Field label="Who must read and sign this page" hint="Once approved, these people see it on their reading list and sign it on their phone. They sign again after each new approved version."><select value={readBy} onChange={e=>setReadBy(e.target.value as ManualReadBy)}>{(Object.keys(READ_BY_LABELS) as ManualReadBy[]).map(k=><option key={k} value={k}>{READ_BY_LABELS[k]}</option>)}</select></Field>
  <fieldset className="ks-section"><legend>Records for this page</legend>
   {manualFormLinks.map(l=><label key={l} className="h-check"><input type="checkbox" checked={links.includes(l)} onChange={e=>setLinks(s=>e.target.checked?[...s,l]:s.filter(x=>x!==l))}/> {MANUAL_FORM_LINKS[l].label}</label>)}</fieldset>
  {page&&<Field label="Why did you change this page?" hint="This goes in the change log and is shown to whoever approves it."><input required maxLength={MANUAL_LIMITS.reason} value={reason} placeholder={autoReason()||'For example: hot holding changed to 63°C to match the law'} onFocus={()=>{if(!reason&&autoReason())setReason(autoReason());}} onChange={e=>setReason(e.target.value)}/></Field>}
  <p className="h-muted">Saving creates version {(page?.version||0)+1} as a draft. It needs approval again before it counts as the approved manual.{page&&!changed&&' The wording has not changed.'}</p>
  {action.feedback}
  <div className="h-dialog-foot">
   {page&&<Button type="button" variant="quiet" onClick={e=>save(e as any,!page.archived)}>{page.archived?'Restore page':'Archive page'}</Button>}
   <Button type="button" variant="secondary" onClick={close}>{confirmClose?'Close without saving':'Cancel'}</Button><Button type="submit" busy={action.busy}>Save draft</Button></div>
  {confirmClose&&<p className="h-notice" role="alert">You have changes that are not saved. Press “Close without saving” to lose them, or Save draft to keep them. A copy is kept on this device for now.</p>}
 </form></Modal>;
}

function ApprovePage({page,onClose,onSaved}:{page:ManualPage;onClose:()=>void;onSaved:()=>void}){
 const action=useAction(),load=useAction();
 const next=new Date();next.setFullYear(next.getFullYear()+1);
 const [reviewDue,setReviewDue]=useState(page.reviewDue&&page.reviewDue>today()?page.reviewDue:next.toLocaleDateString('en-CA',{timeZone:'Europe/London'}));
 const [versions,setVersions]=useState<ManualVersion[]|null>(null);
 useEffect(()=>{void load.run(async()=>setVersions((await ks({action:'ks-manual-versions',id:page.id})).versions),'');},[page.id]);
 const before=page.approvedVersion?(page.approvedBody??versions?.find(v=>v.version===page.approvedVersion)?.body):undefined;
 const reasons=(versions||[]).filter(v=>v.version>page.approvedVersion&&v.version<=page.version).sort((a,b)=>a.version-b.version).filter(v=>v.changeReason);
 const open=openSuggestions(pageSuggestions(page));
 return <Modal wide title={`Approve: ${page.title}`} onClose={onClose}><form onSubmit={e=>{e.preventDefault();void action.run(async()=>{await ks({action:'ks-manual-approve',id:page.id,expectedVersion:page.version,reviewDue});onSaved();},'Approved.');}}>
  <p>You are approving version {page.version} of this page as part of the company HACCP manual.</p>
  {reasons.length>0&&<div className="ks-manual-links"><strong>Changes since {page.approvedVersion?`approved version ${page.approvedVersion}`:'it was loaded'}</strong><ul className="ks-reasons">{reasons.map(v=><li key={v.version}>Version {v.version}, {v.updatedByName}: {v.changeReason}</li>)}</ul></div>}
  <h3 className="ks-subhead">{page.approvedVersion?`What changed since approved version ${page.approvedVersion}`:'Page wording'}</h3>
  {page.approvedVersion?(before==null?(load.error?load.feedback:<p role="status">Loading the approved wording…</p>)
   :<>{(page.approvedTitle&&page.approvedTitle!==page.title)&&<p>Title: <del>{page.approvedTitle}</del> <ins>{page.title}</ins></p>}<DiffView parts={diffText(before,page.body)}/><p className="h-muted">Added words are underlined in green. Removed words are struck through in red.</p></>)
   :<><p className="h-muted">This page has never been approved, so all of it is new. Read the whole page below.</p><div className="ks-approve-body"><ManualText text={page.body}/></div></>}
  <CcpTable rows={page.ccps||[]}/>
  {open.length>0&&<div className="h-notice" role="status">{open.length} suggested update{open.length===1?' is':'s are'} still to do on this page. Approve only if you are happy with the page as it is.</div>}
  <p className="h-muted">Approving the page does not set or approve the limits used by the record forms. Set those in HACCP setup › Rules and alerts, and use Limits check to compare them.</p>
  <Field label="Next review date"><input type="date" required value={reviewDue} onChange={e=>setReviewDue(e.target.value)}/></Field>
  {action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Approve version {page.version}</Button></div>
 </form></Modal>;
}

function History({page,onClose}:{page:ManualPage;onClose:()=>void}){
 const [versions,setVersions]=useState<ManualVersion[]|null>(null),[open,setOpen]=useState(0),[compare,setCompare]=useState(true),load=useAction();
 useEffect(()=>{void load.run(async()=>setVersions((await ks({action:'ks-manual-versions',id:page.id})).versions),'');},[page.id]);
 const shown=versions?.find(v=>v.version===open),previous=versions?.find(v=>v.version===open-1);
 return <Modal wide title={`Version history: ${page.title}`} onClose={onClose}>
  {load.feedback}{!versions?!load.error&&<p role="status">Loading…</p>:<ul className="ks-list">{versions.map(v=><li key={v.version}>
   <div><strong>Version {v.version}{v.version===page.approvedVersion?' · approved':''}{(page.changeLog||[]).some(c=>c.version===v.version&&v.version!==page.approvedVersion)?' · was approved':''}</strong><small>Saved {ukDateTime(v.updatedAt)} by {v.updatedByName}{v.changeReason?` · ${v.changeReason}`:''}{v.archived?' · archived':''}</small></div>
   <Button variant="quiet" onClick={()=>setOpen(open===v.version?0:v.version)}>{open===v.version?'Hide':'Show'}</Button></li>)}</ul>}
  {shown&&<>{previous&&<label className="h-check"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/> Show what changed from version {previous.version}</label>}
   {previous&&compare?<DiffView parts={diffText(previous.body,shown.body)}/>:<div className="ks-manual-body">{shown.body}</div>}</>}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Close</Button></div>
 </Modal>;
}

/** Builds the printable manual: cover, contents, one numbered section per page with its document control details, and the change log. */
export function manualPrintHtml(pages:ManualPage[], mode:'approved'|'all', printedAt:Date, branch?:{name:string;notes:ManualBranchNote[]}){
 const when=(iso:string)=>new Date(iso).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
 const printed=printedAt.toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
 const list=pages.map(p=>{
  if(mode==='all')return {p,chapter:p.chapter,title:p.title,body:p.body,draft:p.status!=='APPROVED',version:p.version};
  if(!p.approvedVersion)return null;
  const same=p.status==='APPROVED';
  return {p,chapter:same?p.chapter:p.approvedChapter||p.chapter,title:same?p.title:p.approvedTitle||p.title,body:same?p.body:p.approvedBody??'',draft:false,version:p.approvedVersion};
 }).filter((x):x is NonNullable<typeof x>=>!!x&&(mode==='all'||!!x.body));
 const left=mode==='approved'?pages.filter(p=>!list.some(x=>x.p.id===p.id)):[];
 const n=list.length,approvedCount=pages.filter(p=>p.approvedVersion>0).length;
 const changes=pages.flatMap(p=>(p.changeLog||[]).map(c=>({...c,title:p.title}))).sort((a,b)=>b.approvedAt.localeCompare(a.approvedAt));
 const ccpHtml=(rows:CcpRow[])=>rows.length?`<table class="tbl"><caption>Critical control points</caption><tr>${CCP_FIELDS.map(f=>`<th>${escapeHtml(f.label)}</th>`).join('')}<th>Record</th></tr>${rows.map(r=>`<tr>${CCP_FIELDS.map(f=>`<td>${escapeHtml(r[f.key]||'—')}</td>`).join('')}<td>${r.record?escapeHtml(MANUAL_FORM_LINKS[r.record].label):'—'}</td></tr>`).join('')}</table>`:'';
 const branchHtml=(id:string)=>{const n=branch?.notes.find(b=>b.pageId===id),t=mode==='approved'?n?.approvedText:n?.text;return n&&t?`<div class="branch"><h3>${escapeHtml(branch!.name)} only${mode==='all'&&n.status!=='APPROVED'?' (draft)':''}</h3>${manualHtml(t)}</div>`:'';};
 const meta=(x:typeof list[number])=>{const p=x.p;return `<table class="ctl"><tr><th>Section</th><td>${list.indexOf(x)+1} of ${n}</td><th>Version</th><td>${x.version}${x.draft?' (draft, not approved)':''}</td></tr>
  <tr><th>Approved by</th><td>${x.draft?'Not approved yet':escapeHtml(p.approvedByName||'')}</td><th>Approved on</th><td>${x.draft||!p.approvedAt?'—':escapeHtml(when(p.approvedAt))}</td></tr>
  <tr><th>Next review</th><td>${p.reviewDue?escapeHtml(ukDate(p.reviewDue)):'—'}</td><th>Records in HTOS</th><td>${p.links.length?p.links.map(l=>escapeHtml(MANUAL_FORM_LINKS[l]?.label||l)).join(', '):'—'}</td></tr></table>`;};
 return `<!doctype html><html><head><meta charset="utf-8"><title>HACCP Food Safety Manual</title><style>
  body{font:11pt/1.45 system-ui,sans-serif;margin:0 24px 40px;color:#111}h1{font-size:26pt;margin:30vh 0 8px}h2{font-size:15pt;margin:4px 0 10px}
  section{page-break-before:always;position:relative}pre{white-space:pre-wrap;font:inherit}small,.muted{color:#555}
  .toc{columns:2;font-size:10pt;line-height:1.7;padding-left:22px}.ctl{width:100%;border-collapse:collapse;font-size:9pt;margin:14px 0}.ctl th,.ctl td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}.ctl th{background:#f2f2f2;width:16%}
  .draft-mark{position:absolute;top:140px;left:0;right:0;text-align:center;font-size:80pt;font-weight:800;color:rgba(200,0,0,.12);transform:rotate(-24deg);pointer-events:none}
  .draft-banner{border:2px solid #c00;color:#c00;padding:4px 8px;font-weight:700;display:inline-block;margin-bottom:6px}
  .foot{position:fixed;bottom:0;left:0;right:0;font-size:8pt;color:#555;text-align:center;padding:4px;background:#fff}
  .body p.ln{margin:0}.body .gap{height:.7em}.body h3{font-size:13pt;margin:12px 0 4px}.body h4{font-size:11.5pt;margin:10px 0 4px}
  .tbl{width:100%;border-collapse:collapse;font-size:9pt;margin:10px 0}.tbl th,.tbl td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}.tbl th{background:#f2f2f2}.tbl caption{text-align:left;font-weight:700;padding:4px 0}
  .branch{border:1px solid #bbb;border-radius:6px;padding:6px 10px;margin-top:12px}.branch h3{font-size:11pt;margin:2px 0 6px}
  .log{width:100%;border-collapse:collapse;font-size:9pt}.log th,.log td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}</style></head><body>
  <div class="foot">HACCP Food Safety Manual · printed ${escapeHtml(printed)} from HTOS HACCP · Uncontrolled when printed: the current version is always the one in HTOS</div>
  <div class="cover"><h1>HACCP Food Safety Manual</h1><p>${mode==='approved'?'Approved wording only':'All pages, including drafts that are not approved yet'}</p>
   <p class="muted">${approvedCount} of ${pages.length} pages have an approved version · printed ${escapeHtml(printed)}</p>
   ${left.length?`<p class="muted">Left out because they have no approved version yet: ${left.map(p=>escapeHtml(p.title)).join(', ')}.</p>`:''}</div>
  <section><h2>Contents</h2><ol class="toc">${list.map(x=>`<li>${escapeHtml(x.chapter)}: ${escapeHtml(x.title)}${x.draft?' (draft)':''}</li>`).join('')}</ol></section>
  ${list.map((x,i)=>`<section>${x.draft?'<div class="draft-mark" aria-hidden="true">DRAFT</div><div class="draft-banner">DRAFT: not approved</div>':''}<small>Section ${i+1} of ${n} · ${escapeHtml(x.chapter)}</small><h2>${escapeHtml(x.title)}</h2>${meta(x)}<div class="body">${manualHtml(x.body)}</div>${ccpHtml(x.p.ccps||[])}${branchHtml(x.p.id)}</section>`).join('')}
  <section><h2>Change log</h2>${changes.length?`<table class="log"><tr><th>Approved</th><th>Page</th><th>Version</th><th>Approved by</th><th>What changed</th></tr>${changes.map(c=>`<tr><td>${escapeHtml(when(c.approvedAt))}</td><td>${escapeHtml(c.title)}</td><td>${c.version}</td><td>${escapeHtml(c.approvedByName)}</td><td>${c.reasons.map(escapeHtml).join('<br>')||'—'}</td></tr>`).join('')}</table>`:'<p class="muted">No pages have been approved yet.</p>'}</section>
  </body></html>`;
}

function PrintManual({pages,branchName,branchNotes,onClose}:{pages:ManualPage[];branchName:string;branchNotes:ManualBranchNote[];onClose:()=>void}){
 const [withBranch,setWithBranch]=useState(false);
 const anyApproved=pages.some(p=>p.approvedVersion>0);
 const [mode,setMode]=useState<'approved'|'all'>(anyApproved?'approved':'all');
 const print=()=>{const w=window.open('','_blank');if(!w)return;w.document.write(manualPrintHtml(pages,mode,new Date(),withBranch?{name:branchName,notes:branchNotes}:undefined));w.document.close();w.focus();w.print();onClose();};
 return <Modal title="Print or save the manual" onClose={onClose}>
  <fieldset className="ks-section"><legend>What to print</legend>
   <label className="h-check"><input type="radio" name="ks-print" disabled={!anyApproved} checked={mode==='approved'} onChange={()=>setMode('approved')}/> Approved manual: the last approved wording of each page{!anyApproved&&' (no pages approved yet)'}</label>
   <label className="h-check"><input type="radio" name="ks-print" checked={mode==='all'} onChange={()=>setMode('all')}/> Everything, with unapproved pages marked DRAFT</label>
  </fieldset>
  {branchName&&branchNotes.length>0&&<label className="h-check"><input type="checkbox" checked={withBranch} onChange={e=>setWithBranch(e.target.checked)}/> Include the {branchName} branch sections</label>}
  <p className="h-muted">Includes a cover, contents, version and approval details on every section, and a change log. Every printed page says it is uncontrolled when printed. Choose “Save as PDF” in the print window to keep a copy.</p>
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="button" onClick={print}>Print</Button></div>
 </Modal>;
}

const LIMIT_TONE:Record<LimitRow['state'],[string,string]>={MATCH:['green','Matches'],DIFFERENT:['red','Different'],NOT_SET:['amber','Not set in forms'],NOT_IN_MANUAL:['','Not in the manual']};
const show=(v:number|null,unit:string)=>v==null?'Not set':unit==='minutes'?`${v} min`:unit==='pH'?`pH ${v}`:`${v}${unit}`;

function LimitsCheck({pages,setup,branchName,onOpen,onClose}:{pages:ManualPage[];setup:KitchenSetupData;branchName:string;onOpen:(id:string)=>void;onClose:()=>void}){
 const rows=useMemo(()=>limitsCheck(pages,{process:setup.processLimits,delivery:setup.limits,equipment:setup.equipment}),[pages,setup]);
 const [open,setOpen]=useState('');
 const problems=rows.filter(r=>r.state==='DIFFERENT'||r.state==='NOT_SET'||r.manualDisagrees).length;
 return <Modal wide title="Limits check: manual against forms" onClose={onClose}>
  <p>This puts the numbers written in the manual next to the draft limits the HACCP forms use{branchName?` at ${branchName}`:''}. It never changes a limit. {problems?`${problems} of ${rows.length} need a look.`:'Nothing to fix.'}</p>
  <div className="ks-table-wrap"><table className="ks-limits">
   <thead><tr><th>Limit</th><th>The manual says</th><th>The forms use</th><th>Result</th><th/></tr></thead>
   <tbody>{rows.map(r=><React.Fragment key={r.key}><tr>
    <td>{r.label}</td>
    <td>{r.manualValues.length?r.manualValues.map(v=>show(v,r.unit)).join(', '):'—'}{r.manualDisagrees&&<div><Tag tone="amber">Manual gives {r.manualValues.length} different values</Tag></div>}</td>
    <td>{r.formValues.length?r.formValues.map(f=><div key={f.source}>{f.source}: {show(f.value,r.unit)}</div>):<span className="h-muted">No equipment of this kind</span>}</td>
    <td><Tag tone={LIMIT_TONE[r.state][0]}>{LIMIT_TONE[r.state][1]}</Tag></td>
    <td>{r.mentions.length>0&&<Button variant="quiet" onClick={()=>setOpen(open===r.key?'':r.key)}>{open===r.key?'Hide':'Where'}</Button>}</td>
   </tr>
   {open===r.key&&<tr className="ks-limits-where"><td colSpan={5}><ul>{r.mentions.map((m,i)=><li key={i}><strong>{show(m.value,r.unit)}</strong> on <button type="button" className="ks-inline-link" onClick={()=>onOpen(m.pageId)}>{m.pageTitle}</button>: “{m.snippet}”</li>)}</ul></td></tr>}
   </React.Fragment>)}</tbody>
  </table></div>
  <p className="h-muted">Numbers are found by reading the page text, so check each one. Change the manual with Edit page, and the form limits in HACCP setup. Both still need approval.</p>
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Close</Button></div>
 </Modal>;
}
