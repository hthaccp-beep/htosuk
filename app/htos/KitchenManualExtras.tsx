import React,{useEffect,useMemo,useState} from 'react';
import {Button,Empty,Field,Modal,StillToDo,Tag,today,useAction} from './ui';
import {ks,newRequestId,ukDateTime} from './kitchenApi';
import {BRANCH_NOTE_LIMIT,CCP_FIELDS,CCP_LIMITS,COMMENT_LIMIT,MANUAL_FORM_LINKS,READ_BY_LABELS,REVIEW_LIMITS,REVIEW_QUESTIONS,REVIEW_TRIGGERS,STARTER_CCPS,manualFormLinks,
  type CcpRow,type ManualBranchNote,type ManualComment,type ManualFormLink,type ManualPage,type ManualReview,type ManualSettings,type ReviewActionItem,type ReviewAnswer,type ReviewTrigger} from '../../shared/haccp-manual';
import {parseManual,type Inline} from '../../shared/manual-format';
import {diffText,openSuggestions,pageSuggestions} from '../../shared/haccp-manual-tools';
import {DiffView} from './KitchenManual';

const ukDate = (d:string) => d?new Date(`${d.slice(0,10)}T12:00:00Z`).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'';
const rid = (p:string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2,6)}`;

// ---------- D. formatted page text ----------
const Inl = ({parts}:{parts:Inline[]}) => <>{parts.map((p,i)=>p.bold?<strong key={i}>{p.text}</strong>:<React.Fragment key={i}>{p.text}</React.Fragment>)}</>;
export function ManualText({text}:{text:string}){
 const blocks=useMemo(()=>parseManual(text),[text]);
 return <div className="ks-manual-body ks-formatted">{blocks.map((b,i)=>b.type==='heading'?(b.level===1?<h3 key={i}><Inl parts={b.text}/></h3>:<h4 key={i}><Inl parts={b.text}/></h4>)
  :b.type==='line'?<p key={i}><Inl parts={b.text}/></p>:b.type==='gap'?<div key={i} className="ks-gap"/>
  :b.type==='list'?<ul key={i}>{b.items.map((it,j)=><li key={j}><Inl parts={it}/></li>)}</ul>
  :<div key={i} className="ks-table-wrap"><table className="ks-limits">{b.header&&<thead><tr>{b.header.map((c,j)=><th key={j}><Inl parts={c}/></th>)}</tr></thead>}<tbody>{b.rows.map((r,j)=><tr key={j}>{r.map((c,k)=><td key={k}><Inl parts={c}/></td>)}</tr>)}</tbody></table></div>)}</div>;
}

/** Buttons that add formatting to the page text box. */
export function FormatBar({area,value,onChange}:{area:React.RefObject<HTMLTextAreaElement|null>;value:string;onChange:(v:string)=>void}){
 const edit=(fn:(sel:string,start:number,end:number)=>{text:string;select?:[number,number]})=>{
  const el=area.current,start=el?.selectionStart??value.length,end=el?.selectionEnd??value.length;
  const {text,select}=fn(value.slice(start,end),start,end);
  onChange(text);
  requestAnimationFrame(()=>{if(el){el.focus();if(select)el.setSelectionRange(select[0],select[1]);}});
 };
 const lineStart=(i:number)=>value.lastIndexOf('\n',i-1)+1;
 const prefix=(p:string)=>edit((_s,start,end)=>{const a=lineStart(start),block=value.slice(a,end),next=block.split('\n').map(l=>l.replace(/^(#{1,2}\s+|[-*•]\s+)/,'')).map(l=>p+l).join('\n');return {text:value.slice(0,a)+next+value.slice(end),select:[a,a+next.length]};});
 return <div className="ks-format-bar" role="toolbar" aria-label="Formatting">
  <Button type="button" variant="quiet" onClick={()=>prefix('# ')}>Heading</Button>
  <Button type="button" variant="quiet" onClick={()=>prefix('## ')}>Sub-heading</Button>
  <Button type="button" variant="quiet" onClick={()=>prefix('- ')}>Bullet list</Button>
  <Button type="button" variant="quiet" onClick={()=>edit((sel,start,end)=>{const w=sel||'bold words';const t=`**${w}**`;return {text:value.slice(0,start)+t+value.slice(end),select:[start+2,start+2+w.length]};})}>Bold</Button>
  <Button type="button" variant="quiet" onClick={()=>edit((_s,start,end)=>{const t=`${start&&value[start-1]!=='\n'?'\n':''}| Column 1 | Column 2 |\n| --- | --- |\n| | |\n`;return {text:value.slice(0,start)+t+value.slice(end),select:[start,start+t.length]};})}>Table</Button>
  <small className="h-muted">Plain text with simple marks, so every version can still be compared word by word.</small>
 </div>;
}

// ---------- E. CCP table ----------
export function CcpTable({rows,onOpen,disabled}:{rows:CcpRow[];onOpen?:(l:ManualFormLink)=>void;disabled?:(l:ManualFormLink)=>boolean}){
 if(!rows.length)return null;
 return <div className="ks-table-wrap ks-ccp"><table className="ks-limits">
  <caption>Critical control points</caption>
  <thead><tr>{CCP_FIELDS.map(f=><th key={f.key}>{f.label}</th>)}<th>Record</th></tr></thead>
  <tbody>{rows.map(r=><tr key={r.id}>{CCP_FIELDS.map(f=><td key={f.key}>{r[f.key]||(f.key==='limit'?<Tag tone="amber">Not written yet</Tag>:'—')}</td>)}
   <td>{r.record?(onOpen?<Button variant="secondary" disabled={disabled?.(r.record)} onClick={()=>onOpen(r.record as ManualFormLink)}>{MANUAL_FORM_LINKS[r.record].label}</Button>:MANUAL_FORM_LINKS[r.record].label):'—'}</td></tr>)}</tbody>
 </table></div>;
}
export function CcpEditor({rows,onChange}:{rows:CcpRow[];onChange:(r:CcpRow[])=>void}){
 const [open,setOpen]=useState(rows.length>0);
 const set=(id:string,patch:Partial<CcpRow>)=>onChange(rows.map(r=>r.id===id?{...r,...patch}:r));
 const blank=():CcpRow=>({id:rid('c'),step:'',hazard:'',limit:'',monitoring:'',frequency:'',who:'',action:'',verification:'',record:''});
 if(!open)return <div className="ks-section"><Button type="button" variant="quiet" onClick={()=>setOpen(true)}>Add a CCP table to this page</Button></div>;
 return <fieldset className="ks-section ks-ccp-edit"><legend>Critical control points table</legend>
  <p className="h-muted">One row per critical control point. Write the critical limit yourself; it does not change the limits the forms use.</p>
  {!rows.length&&<Button type="button" variant="secondary" onClick={()=>onChange(STARTER_CCPS.map(r=>({...r,id:rid('c')})))}>Start with the usual six (limits left blank)</Button>}
  {rows.map((r,i)=><div key={r.id} className="ks-ccp-row">
   <div className="ks-ccp-row-head"><strong>Row {i+1}</strong><span className="h-actions">
    <Button type="button" variant="quiet" disabled={i===0} onClick={()=>{const n=[...rows];[n[i-1],n[i]]=[n[i],n[i-1]];onChange(n);}}>Up</Button>
    <Button type="button" variant="quiet" onClick={()=>onChange(rows.filter(x=>x.id!==r.id))}>Remove</Button></span></div>
   <div className="h-form-grid">{CCP_FIELDS.map(f=><Field key={f.key} label={f.label}><input required={f.key==='step'} maxLength={CCP_LIMITS.field} value={r[f.key]} onChange={e=>set(r.id,{[f.key]:e.target.value} as any)}/></Field>)}
    <Field label="Record kept in"><select value={r.record} onChange={e=>set(r.id,{record:e.target.value as ManualFormLink|''})}><option value="">None</option>{manualFormLinks.map(l=><option key={l} value={l}>{MANUAL_FORM_LINKS[l].label}</option>)}</select></Field></div>
  </div>)}
  {rows.length<CCP_LIMITS.rows&&<Button type="button" variant="quiet" onClick={()=>onChange([...rows,blank()])}>Add a row</Button>}
 </fieldset>;
}

// ---------- H. read and sign ----------
export function SignBox({page,signed,onSigned}:{page:ManualPage;signed:number;onSigned:()=>void}){
 const action=useAction(),[reading,setReading]=useState(false);
 if(!page.approvedVersion)return null;
 if(signed>=page.approvedVersion)return <div className="h-notice success" role="status">You signed version {page.approvedVersion} of this page.</div>;
 return <div className="h-notice ks-sign" role="status">
  <strong>Please read this page and sign that you understand it.</strong>{signed?` It changed since you signed version ${signed}.`:''}
  <div className="h-actions"><Button onClick={()=>setReading(true)}>Read approved version {page.approvedVersion}</Button></div>
  {reading&&<Modal wide title={`Read and sign: ${page.approvedTitle||page.title}`} onClose={()=>setReading(false)}>
   <ManualText text={page.approvedBody||page.body}/>
   {action.feedback}
   <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={()=>setReading(false)}>Not now</Button>
    <Button busy={action.busy} onClick={()=>void action.run(async()=>{await ks({action:'ks-manual-sign',id:page.id,version:page.approvedVersion});setReading(false);onSigned();},'Signed.')}>I have read and understood this page</Button></div>
  </Modal>}
 </div>;
}
export function ReadStatus({page,onClose}:{page:ManualPage;onClose:()=>void}){
 const load=useAction(),[data,setData]=useState<{people:{name:string;role:string;signedVersion:number;signedAt:string}[];approvedVersion:number}|null>(null);
 useEffect(()=>{void load.run(async()=>setData(await ks({action:'ks-manual-read-status',id:page.id})),'');},[page.id]);
 const current=data?.people.filter(p=>p.signedVersion>=data.approvedVersion)||[];
 return <Modal wide title={`Who has signed: ${page.title}`} onClose={onClose}>
  <p className="h-muted">Must read: {READ_BY_LABELS[page.readBy||'']}. {page.approvedVersion?`Signatures count for approved version ${page.approvedVersion}.`:'Nobody can sign until the page is approved.'}</p>
  {load.feedback}{!data?!load.error&&<p role="status">Loading…</p>:!data.people.length?<Empty title="Nobody needs to sign this page">Choose who must read it in Edit page.</Empty>:<>
   <p><strong>{current.length} of {data.people.length}</strong> have signed the current version.</p>
   <ul className="ks-list">{data.people.map(p=><li key={p.name+p.role}><div><strong>{p.name}</strong><small>{p.role.replace(/_/g,' ')}</small></div>
    {p.signedVersion>=data.approvedVersion&&data.approvedVersion?<Tag tone="green">Signed {ukDateTime(p.signedAt)}</Tag>:p.signedVersion?<Tag tone="amber">Signed version {p.signedVersion}, needs to sign again</Tag>:<Tag tone="amber">Not signed</Tag>}</li>)}</ul></>}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Close</Button></div>
 </Modal>;
}

// ---------- J. branch section ----------
export function BranchSection({page,branchId,branchName,note,canEdit,canApprove,onChanged}:{page:ManualPage;branchId:string;branchName:string;note?:ManualBranchNote;canEdit:boolean;canApprove:boolean;onChanged:()=>void}){
 const [editing,setEditing]=useState(false),[text,setText]=useState(note?.text||''),save=useAction(),approve=useAction();
 useEffect(()=>{setText(note?.text||'');setEditing(false);},[note?.id,note?.version,page.id]);
 if(!branchId||(!note&&!canEdit))return null;
 return <section className="ks-branch-section" aria-label={`${branchName} section`}>
  <h3>{branchName}: branch section {note&&(note.status==='APPROVED'?<Tag tone="green">Approved</Tag>:<Tag tone="amber">Draft</Tag>)}</h3>
  {editing?<form onSubmit={e=>{e.preventDefault();void save.run(async()=>{await ks({action:'ks-manual-branch-save',branchId,pageId:page.id,expectedVersion:note?.version||0,text});setEditing(false);onChanged();},'Saved as a draft.');}}>
   <Field label={`Only for ${branchName}`} hint="For example the branch team, its equipment or local contacts. The owner or a GM approves it."><textarea rows={6} maxLength={BRANCH_NOTE_LIMIT} value={text} onChange={e=>setText(e.target.value)}/></Field>
   {save.feedback}<div className="h-actions"><Button type="button" variant="secondary" onClick={()=>setEditing(false)}>Cancel</Button><Button type="submit" busy={save.busy}>Save draft</Button></div>
  </form>:<>
   {note?.text?<ManualText text={note.text}/>:<p className="h-muted">Nothing extra for this branch yet.</p>}
   {note&&<small className="h-muted">Changed {ukDateTime(note.updatedAt)} by {note.updatedByName}{note.approvedByName?` · approved ${ukDateTime(note.approvedAt)} by ${note.approvedByName}`:''}</small>}
   {note&&note.status!=='APPROVED'&&note.approvedText&&<details><summary>What changed since it was approved</summary><DiffView parts={diffText(note.approvedText,note.text)}/></details>}
   {approve.feedback}
   <div className="h-actions">{canEdit&&<Button variant="quiet" onClick={()=>setEditing(true)}>{note?'Edit branch section':`Add a section for ${branchName}`}</Button>}
    {canApprove&&note&&note.status!=='APPROVED'&&<Button variant="secondary" busy={approve.busy} onClick={()=>void approve.run(async()=>{await ks({action:'ks-manual-branch-approve',branchId,pageId:page.id,expectedVersion:note.version});onChanged();},'Approved.')}>Approve branch section</Button>}</div>
  </>}
 </section>;
}

// ---------- L. comments ----------
export function Comments({page}:{page:ManualPage}){
 const [list,setList]=useState<ManualComment[]|null>(null),[text,setText]=useState(''),[requestId,setRequestId]=useState(newRequestId),[showResolved,setShowResolved]=useState(false);
 const load=useAction(),add=useAction(),resolve=useAction();
 const refresh=()=>void load.run(async()=>setList((await ks({action:'ks-manual-comments',pageId:page.id})).comments),'');
 useEffect(refresh,[page.id]);
 const open=(list||[]).filter(c=>!c.resolved),resolved=(list||[]).filter(c=>c.resolved);
 return <details className="ks-comments" open={open.length>0}>
  <summary>Questions and comments{list?` (${open.length} open)`:''}</summary>
  {load.feedback}
  <ul className="ks-comment-list">{[...open,...(showResolved?resolved:[])].map(c=><li key={c.id} className={c.resolved?'resolved':''}>
   <p>{c.text}</p><small>{c.byName}, {ukDateTime(c.at)}{c.resolved?` · resolved by ${c.resolvedByName}`:''}</small>
   {!c.resolved&&<Button variant="quiet" busy={resolve.busy} onClick={()=>void resolve.run(async()=>{await ks({action:'ks-manual-comment-resolve',id:c.id});refresh();},'Resolved.')}>Resolve</Button>}</li>)}</ul>
  {resolved.length>0&&<Button variant="quiet" onClick={()=>setShowResolved(v=>!v)}>{showResolved?'Hide':'Show'} {resolved.length} resolved</Button>}
  {resolve.feedback}
  <form className="ks-suggest-add" onSubmit={e=>{e.preventDefault();void add.run(async()=>{await ks({action:'ks-manual-comment',pageId:page.id,requestId,text});setText('');setRequestId(newRequestId());refresh();},'Comment added.');}}>
   <input aria-label="Add a question or comment" placeholder="Ask a question about this page" maxLength={COMMENT_LIMIT} value={text} onChange={e=>setText(e.target.value)}/>
   <Button type="submit" variant="secondary" busy={add.busy} disabled={!text.trim()}>Add</Button></form>
  {add.feedback}
 </details>;
}

// ---------- I. approve a whole chapter ----------
export function ApproveChapter({chapter,pages,onClose,onSaved}:{chapter:string;pages:ManualPage[];onClose:()=>void;onSaved:()=>void}){
 const drafts=pages.filter(p=>p.status!=='APPROVED'&&!p.archived);
 const [checked,setChecked]=useState<string[]>([]),[open,setOpen]=useState(''),action=useAction();
 const next=new Date();next.setFullYear(next.getFullYear()+1);
 const [reviewDue,setReviewDue]=useState(next.toLocaleDateString('en-CA',{timeZone:'Europe/London'}));
 return <Modal wide title={`Approve chapter: ${chapter}`} onClose={onClose}><form onSubmit={e=>{e.preventDefault();void action.run(async()=>{
   await ks({action:'ks-manual-approve-many',reviewDue,items:drafts.filter(p=>checked.includes(p.id)).map(p=>({id:p.id,expectedVersion:p.version}))});onSaved();},'Approved.');}}>
  <p>Read each page, tick it once you are happy with it, then approve the ticked pages together. Each page keeps its own version and change log entry.</p>
  {!drafts.length?<Empty title="Nothing to approve">Every page in this chapter is approved.</Empty>:<ul className="ks-chapter-list">{drafts.map(p=>{const todo=openSuggestions(pageSuggestions(p)).length;return <li key={p.id}>
   <label className="h-check"><input type="checkbox" checked={checked.includes(p.id)} onChange={e=>setChecked(s=>e.target.checked?[...s,p.id]:s.filter(x=>x!==p.id))}/> <strong>{p.title}</strong> · version {p.version}{p.changeReason?` · ${p.changeReason}`:''}</label>
   {todo>0&&<Tag tone="amber">{todo} suggested update{todo===1?'':'s'} still to do</Tag>}
   <Button type="button" variant="quiet" onClick={()=>setOpen(open===p.id?'':p.id)}>{open===p.id?'Hide':p.approvedVersion?'Show what changed':'Read page'}</Button>
   {open===p.id&&(p.approvedVersion&&p.approvedBody!=null?<DiffView parts={diffText(p.approvedBody,p.body)}/>:<ManualText text={p.body}/>)}
   {open===p.id&&<CcpTable rows={p.ccps||[]}/>}
  </li>;})}</ul>}
  <p className="h-muted">Approving pages does not set or approve the limits used by the record forms.</p>
  <Field label="Next review date for these pages"><input type="date" required value={reviewDue} onChange={e=>setReviewDue(e.target.value)}/></Field>
  {action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy} disabled={!checked.length}>Approve {checked.length||''} page{checked.length===1?'':'s'}</Button></div>
  <StillToDo items={[!checked.length&&'tick the pages to approve']}/>
 </form></Modal>;
}

// ---------- L. settings ----------
export function ManualSettingsModal({settings,onClose,onSaved}:{settings:ManualSettings;onClose:()=>void;onSaved:()=>void}){
 const [two,setTwo]=useState(settings.twoPerson),action=useAction();
 return <Modal title="Manual settings" onClose={onClose}><form onSubmit={e=>{e.preventDefault();void action.run(async()=>{await ks({action:'ks-manual-settings-save',expectedVersion:settings.version,twoPerson:two});onSaved();},'Saved.');}}>
  <label className="h-check"><input type="checkbox" checked={two} onChange={e=>setTwo(e.target.checked)}/> Someone else must approve a change: whoever saved the latest version of a page can't approve it</label>
  <p className="h-muted">Needs both the owner and at least one GM. Pages loaded from the August 2026 manual can be approved by either.</p>
  {settings.updatedByName&&<p className="h-muted">Last changed {ukDateTime(settings.updatedAt)} by {settings.updatedByName}.</p>}
  {action.feedback}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={action.busy}>Save</Button></div>
 </form></Modal>;
}

// ---------- G. reviews ----------
export function lastYearlyReview(reviews:ManualReview[]){return reviews.filter(r=>r.trigger==='YEARLY'&&r.status==='CLOSED').sort((a,b)=>b.closedAt.localeCompare(a.closedAt))[0];}
export function yearlyReviewDue(reviews:ManualReview[], day:string){
 const last=lastYearlyReview(reviews);
 if(!last)return {due:true,date:''};
 const d=new Date(last.closedAt);d.setFullYear(d.getFullYear()+1);const date=d.toISOString().slice(0,10);
 return {due:date<=day,date};
}
export function Reviews({pages,onClose,onOpenPage}:{pages:ManualPage[];onClose:()=>void;onOpenPage:(id:string)=>void}){
 const [list,setList]=useState<ManualReview[]|null>(null),[editing,setEditing]=useState<ManualReview|'new'|null>(null),[version,setVersion]=useState(0);
 const load=useAction();
 useEffect(()=>{void load.run(async()=>setList((await ks({action:'ks-manual-reviews'})).reviews),'');},[version]);
 const day=today(),yearly=list?yearlyReviewDue(list,day):null;
 if(editing)return <ReviewForm review={editing==='new'?undefined:editing} pages={pages} onOpenPage={onOpenPage} onClose={()=>setEditing(null)} onSaved={()=>{setEditing(null);setVersion(v=>v+1);}}/>;
 return <Modal wide title="Manual reviews" onClose={onClose}>
  <p className="h-muted">Review the whole manual once a year, and start a review whenever something changes: a new supplier, dish or piece of equipment, a problem that keeps happening, a complaint, or a change in the law.</p>
  {yearly&&<div className={`h-notice ${yearly.due?'':'success'}`} role="status">{yearly.due?(yearly.date?`The yearly review was due on ${ukDate(yearly.date)}.`:'No yearly review has been recorded yet.'):`Next yearly review due ${ukDate(yearly.date)}.`}</div>}
  <div className="h-actions"><Button onClick={()=>setEditing('new')}>Start a review</Button></div>
  {load.feedback}{!list?!load.error&&<p role="status">Loading…</p>:!list.length?<Empty title="No reviews yet">Start the first one above.</Empty>:<ul className="ks-list">{list.map(r=>{const open=r.actions.filter(a=>!a.done).length;return <li key={r.id}>
   <div><strong>{r.title}</strong><small>{REVIEW_TRIGGERS[r.trigger].label} · started {ukDateTime(r.createdAt)} by {r.createdByName}{r.status==='CLOSED'?` · closed ${ukDateTime(r.closedAt)} by ${r.closedByName}`:''}</small></div>
   <span className="h-actions">{r.status==='CLOSED'?<Tag tone="green">Closed</Tag>:<Tag tone="amber">Open{open?` · ${open} action${open===1?'':'s'}`:''}</Tag>}<Button variant="quiet" onClick={()=>setEditing(r)}>{r.status==='CLOSED'?'View':'Continue'}</Button></span></li>;})}</ul>}
  <div className="h-dialog-foot"><Button variant="secondary" onClick={onClose}>Close</Button></div>
 </Modal>;
}

function affectedPages(trigger:ReviewTrigger, pages:ManualPage[]){
 const links=REVIEW_TRIGGERS[trigger].links;
 return links==='all'?pages.map(p=>p.id):pages.filter(p=>p.links.some(l=>links.includes(l))||(p.ccps||[]).some(r=>r.record&&links.includes(r.record))).map(p=>p.id);
}
function ReviewForm({review,pages,onClose,onSaved,onOpenPage}:{review?:ManualReview;pages:ManualPage[];onClose:()=>void;onSaved:()=>void;onOpenPage:(id:string)=>void}){
 const closed=review?.status==='CLOSED';
 const [trigger,setTrigger]=useState<ReviewTrigger>(review?.trigger||'YEARLY'),[title,setTitle]=useState(review?.title||''),[details,setDetails]=useState(review?.details||'');
 const [pageIds,setPageIds]=useState<string[]>(review?.pageIds||affectedPages('YEARLY',pages)),[answers,setAnswers]=useState<Record<string,ReviewAnswer>>(review?.answers||{});
 const [people,setPeople]=useState(review?.people||''),[findings,setFindings]=useState(review?.findings||''),[actions,setActions]=useState<ReviewActionItem[]>(review?.actions||[]);
 const [closeNote,setCloseNote]=useState(''),[requestId]=useState(newRequestId),save=useAction(),close=useAction();
 const payload=()=>({id:review?.id,trigger,title:title||REVIEW_TRIGGERS[trigger].label,details,pageIds,answers,people,findings,actions});
 const setAction=(id:string,patch:Partial<ReviewActionItem>)=>setActions(a=>a.map(x=>x.id===id?{...x,...patch}:x));
 return <Modal wide title={review?review.title:'Start a manual review'} onClose={onClose}><form onSubmit={e=>{e.preventDefault();void save.run(async()=>{await ks({action:'ks-manual-review-save',requestId,expectedVersion:review?.version||0,review:payload()});onSaved();},'Saved.');}}>
  <fieldset disabled={closed} className="ks-plain-fieldset">
  <div className="h-form-grid">
   <Field label="Why are you reviewing the manual?"><select value={trigger} onChange={e=>{const t=e.target.value as ReviewTrigger;setTrigger(t);if(!review)setPageIds(affectedPages(t,pages));}}>{(Object.keys(REVIEW_TRIGGERS) as ReviewTrigger[]).map(t=><option key={t} value={t}>{REVIEW_TRIGGERS[t].label}</option>)}</select></Field>
   <Field label="Title"><input maxLength={REVIEW_LIMITS.title} value={title} placeholder={REVIEW_TRIGGERS[trigger].label} onChange={e=>setTitle(e.target.value)}/></Field>
  </div>
  {trigger!=='YEARLY'&&<Field label="What changed?"><textarea rows={3} maxLength={REVIEW_LIMITS.details} value={details} placeholder="For example: new fish supplier from January" onChange={e=>setDetails(e.target.value)}/></Field>}
  <details className="ks-section" open={!review}><summary>Pages to check ({pageIds.length})</summary>
   <p className="h-muted">Picked from the records each page links to. Add or remove pages as needed.</p>
   <div className="ks-review-pages">{pages.map(p=><label key={p.id} className="h-check"><input type="checkbox" checked={pageIds.includes(p.id)} onChange={e=>setPageIds(s=>e.target.checked?[...s,p.id]:s.filter(x=>x!==p.id))}/> {p.title} <button type="button" className="ks-inline-link" onClick={()=>onOpenPage(p.id)}>open</button></label>)}</div>
  </details>
  <fieldset className="ks-section"><legend>Questions</legend>
   {REVIEW_QUESTIONS.map(q=><div key={q.id} className="ks-review-q"><span>{q.text}</span><select aria-label={q.text} className="ks-answer" value={answers[q.id]||''} onChange={e=>setAnswers(s=>{const n={...s};if(e.target.value)n[q.id]=e.target.value as ReviewAnswer;else delete n[q.id];return n;})}><option value="">Not answered</option><option value="YES">Yes</option><option value="NO">No</option><option value="NA">Not applicable</option></select></div>)}
  </fieldset>
  <Field label="Who took part"><input maxLength={REVIEW_LIMITS.people} value={people} placeholder="Names and roles" onChange={e=>setPeople(e.target.value)}/></Field>
  <Field label="What the review found"><textarea rows={4} maxLength={REVIEW_LIMITS.findings} value={findings} onChange={e=>setFindings(e.target.value)}/></Field>
  <fieldset className="ks-section"><legend>Actions</legend>
   {actions.map(a=><div key={a.id} className="ks-review-action">
    <label className="h-check"><input type="checkbox" aria-label="Done" checked={a.done} onChange={e=>setAction(a.id,{done:e.target.checked})}/></label>
    <input aria-label="Action" required maxLength={REVIEW_LIMITS.action} value={a.text} placeholder="What needs doing" onChange={e=>setAction(a.id,{text:e.target.value})}/>
    <input aria-label="Who" required maxLength={REVIEW_LIMITS.owner} value={a.owner} placeholder="Who" onChange={e=>setAction(a.id,{owner:e.target.value})}/>
    <input aria-label="Due" type="date" value={a.due} onChange={e=>setAction(a.id,{due:e.target.value})}/>
    {a.done&&a.doneByName?<small>Done by {a.doneByName}</small>:<Button type="button" variant="quiet" onClick={()=>setActions(s=>s.filter(x=>x.id!==a.id))}>Remove</Button>}
   </div>)}
   {actions.length<REVIEW_LIMITS.actions&&<Button type="button" variant="quiet" onClick={()=>setActions(s=>[...s,{id:rid('a'),text:'',owner:'',due:'',done:false,doneAt:'',doneByName:''}])}>Add an action</Button>}
  </fieldset>
  </fieldset>
  {closed&&<div className="h-notice success">Closed {ukDateTime(review!.closedAt)} by {review!.closedByName}{review!.closeNote?`: ${review!.closeNote}`:''}</div>}
  {save.feedback}{close.feedback}
  {review&&!closed&&<Field label="Closing note" hint="Needed if any action is not done yet."><input maxLength={REVIEW_LIMITS.closeNote} value={closeNote} onChange={e=>setCloseNote(e.target.value)}/></Field>}
  <div className="h-dialog-foot"><Button type="button" variant="secondary" onClick={onClose}>{closed?'Back':'Cancel'}</Button>
   {review&&!closed&&<Button type="button" variant="secondary" busy={close.busy} onClick={()=>void close.run(async()=>{const r=await ks({action:'ks-manual-review-save',requestId,expectedVersion:review.version,review:payload()});await ks({action:'ks-manual-review-close',id:review.id,expectedVersion:r.review.version,closeNote});onSaved();},'Review closed.')}>Close the review</Button>}
   {!closed&&<Button type="submit" busy={save.busy}>Save</Button>}</div>
 </form></Modal>;
}
