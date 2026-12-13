import React,{useCallback,useEffect,useRef,useState} from 'react';
import {tr} from './i18n';
import {InvoiceUploadPreview,type UploadPendingChange} from './InvoiceUploadPreview';
import {validateInvoiceUploadFile} from '../../shared/invoice-upload-preview';
import {useBlocker} from 'react-router-dom';
import {useUpdateProtection} from '../../hooks/useUpdateProtection';
import {beginPendingWork} from '../../shared/pending-work';
import {activeDocuments,documentRemoveReasons,type InvoiceCase,type InvoiceDocument,type DocumentKind,type DocumentRemoveReason} from '../../shared/invoice-case';
import {useCheckWorkflow} from './CheckWorkflow';
import {documentDisplayName,documentDownloadName} from '../../shared/invoice-document-name';
import {Button,Modal,RequiredStar} from './ui';
export function InvoiceField({label,children,hint,required}:{label:string;children:React.ReactNode;hint?:string;required?:boolean}){
 return <label className="h-field"><span>{label}{required&&<RequiredStar/>}</span>{React.Children.map(children,child=>React.isValidElement(child)&&['input','select','textarea'].includes(String(child.type))?React.cloneElement(child as React.ReactElement<any>,{'aria-label':label}):child)}{hint&&<small>{hint}</small>}</label>;
}
const Field=InvoiceField;
export function useInvoiceCase(caseId:string){
 const request=useCheckWorkflow(),[record,setRecord]=useState<InvoiceCase|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),running=useRef(false),alive=useRef(true),caseIdRef=useRef(caseId);
 caseIdRef.current=caseId;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{let active=true;setRecord(null);setError('');request({action:'invoice-case-get',caseId}).then(r=>{if(active)setRecord(r.record);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[caseId,request]);
 const run=async(body:any)=>{if(running.current)return null;const targetCaseId=caseIdRef.current;running.current=true;setBusy(true);setError('');const end=beginPendingWork();try{const result=await request({caseId:targetCaseId,...body});if(alive.current&&caseIdRef.current===targetCaseId&&result.record)setRecord(result.record);return result;}catch(e){if(alive.current&&caseIdRef.current===targetCaseId)setError((e as Error).message);return null;}finally{running.current=false;if(alive.current)setBusy(false);end();}};
 // 9.85: the newest record, also when a background upload updated it a moment ago (before React re-rendered).
 const latest=useRef(record);latest.current=record&&latest.current&&latest.current.id===record.id&&latest.current.version>record.version?latest.current:record;
 const keepRecord=useCallback((next:InvoiceCase)=>{latest.current=next;setRecord(next);},[]);
 const command=(kind:string,payload:any={})=>run({action:'invoice-case-command',command:{...payload,kind,expectedVersion:latest.current?.version,requestId:crypto.randomUUID()}});
 return {record,setRecord:keepRecord,error,busy,run,command};
}
export function useInvoiceDraftGuard(dirty:boolean,busy=false){
 useUpdateProtection(dirty||busy);
 const blocker=useBlocker(dirty||busy);
 useEffect(()=>{if(blocker.state==='blocked'){if(!busy&&window.confirm('Discard unsaved invoice changes and leave this screen?'))blocker.proceed();else blocker.reset();}},[blocker,busy]);
 useEffect(()=>{if(!dirty&&!busy)return;const end=beginPendingWork();const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>{end();window.removeEventListener('beforeunload',warn);};},[dirty,busy]);
}
export const filePayload=async(file:File)=>{
 validateInvoiceUploadFile(file);
 const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error(tr('The file could not be read. Please select it again.')));reader.readAsDataURL(file);});return {name:file.name,mime:file.type,base64};
};
export function DocumentUpload({record,run,kind,onUploaded,onUploadedFile,lineId,label,compact=false,onPendingChange,confirmReadable=true}:{record:InvoiceCase;run:(body:any)=>Promise<any>;kind:DocumentKind;onUploaded?:(id:string)=>void;onUploadedFile?:(file:File,id:string)=>void;lineId?:string;label:string;compact?:boolean;onPendingChange?:UploadPendingChange;confirmReadable?:boolean}){
 const uploaded=activeDocuments(record).filter(d=>d.kind===kind&&(!lineId||d.lineId===lineId));
 return <div className="ic-upload-field"><InvoiceUploadPreview label={label} evidence={kind==='EVIDENCE'} confirmReadable={confirmReadable} onPendingChange={onPendingChange} upload={async file=>{const payload=await filePayload(file),result=await run({action:'invoice-case-upload',expectedVersion:record.version,kind,lineId,...payload});if(!result?.documentId)return false;onUploaded?.(result.documentId);onUploadedFile?.(file,result.documentId);return true;}}/>
 {!!uploaded.length&&<p role="status" className="ic-upload-saved">{uploaded.length} {uploaded.length===1?'document':'documents'} uploaded and saved · {uploaded.map(d=>d.name).join(', ')}{['INVOICE','DELIVERY'].includes(kind)&&!record.receipt.submittedAt?' · Submit the delivery report when ready.':''}</p>}</div>;
}
export function CaseDocuments({record,ids,inline=false}:{record:InvoiceCase;ids?:string[];inline?:boolean}){
 const request=useCheckWorkflow(),[preview,setPreview]=useState<{url:string;name:string;mime:string}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),alive=useRef(true),seqRef=useRef(0);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
 const open=async(id:string)=>{const seq=++seqRef.current;setBusy(true);setError('');try{const d=await request({action:'invoice-case-document',caseId:record.id,documentId:id});if(!alive.current||seq!==seqRef.current)return;const bytes=Uint8Array.from(atob(d.base64),(c:string)=>c.charCodeAt(0));{const meta=record.documents.find(x=>x.id===id);setPreview({url:URL.createObjectURL(new Blob([bytes],{type:d.mime})),name:meta?documentDownloadName(record,meta):d.name,mime:d.mime});}}catch(e){if(alive.current&&seq===seqRef.current)setError((e as Error).message);}finally{if(alive.current&&seq===seqRef.current)setBusy(false);}};
 return <><div className="ic-documents">{record.documents.filter(d=>!ids||ids.includes(d.id)).map(d=><Button key={d.id} variant="secondary" busy={busy} onClick={()=>void open(d.id)} title={d.name}>{documentDisplayName(record,d)}</Button>)}</div>{error&&<p role="alert" className="h-notice error">{error}</p>}{preview&&(inline?<div className="ic-inline-document"><div className="ic-row"><strong>{preview.name}</strong><Button variant="quiet" onClick={()=>setPreview(null)}>{tr('Close document')}</Button></div>{preview.mime==='application/pdf'?<iframe title={preview.name} src={preview.url}/>:<img alt={preview.name} src={preview.url}/>}<a href={preview.url} download={preview.name}>{tr('Download original')}</a></div>:<Modal title={preview.name} wide onClose={()=>setPreview(null)}>{preview.mime==='application/pdf'?<iframe className="ic-document-preview" title={preview.name} src={preview.url}/>:<img className="ic-document-preview" alt={preview.name} src={preview.url}/>}<a href={preview.url} download={preview.name}>{tr('Download original')}</a></Modal>)}</>;
}

const day=(iso:string)=>new Date(iso).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'});

/**
 * A wrong upload (11 Dec 2026): Replace or Remove it with a reason. Nothing is deleted:
 * the file stays under "Removed documents" with who removed it and why.
 */
export function DocumentRemove({record,doc,command,busy,onRemoved}:{record:InvoiceCase;doc:InvoiceDocument;command:(kind:string,payload?:any)=>Promise<any>;busy:boolean;onRemoved:(id:string,replace:boolean)=>void}){
 const [mode,setMode]=useState<''|'remove'|'replace'>(''),[reason,setReason]=useState<DocumentRemoveReason>('WRONG'),[note,setNote]=useState(''),[problem,setProblem]=useState('');
 if(!mode)return <span className="ic-doc-actions"><Button variant="secondary" disabled={busy} onClick={()=>{setMode('replace');setReason('WRONG');}}>{tr('Replace')}</Button><Button variant="quiet" disabled={busy} onClick={()=>{setMode('remove');setReason('WRONG');}}>{tr('Remove')}</Button></span>;
 const confirm=async()=>{
  if(reason==='OTHER'&&!note.trim()){setProblem('Add a short reason first.');document.getElementById(`ic-remove-note-${doc.id}`)?.focus();return;}
  setProblem('');
  const result=await command('remove-document',{documentId:doc.id,reason,note:note.trim()});
  if(result?.record){setMode('');setNote('');onRemoved(doc.id,mode==='replace');}
 };
 return <div className="ic-doc-remove" role="group" aria-label={`Remove ${documentDisplayName(record,doc)}`}>
  <strong>{mode==='replace'?'Replace':'Remove'} “{documentDisplayName(record,doc)}”</strong>
  <p className="ic-muted">{tr('It is taken out of the report and never read. It stays under “Removed documents” for the record.')}</p>
  <fieldset className="ic-remove-reasons"><legend>{tr('Why?')}</legend>{(Object.keys(documentRemoveReasons) as DocumentRemoveReason[]).map(k=><label key={k} className="h-check"><input type="radio" name={`ic-remove-${doc.id}`} checked={reason===k} onChange={()=>{setReason(k);setProblem('');}}/>{documentRemoveReasons[k]}</label>)}</fieldset>
  <label className="ic-remove-note">Note {reason==='OTHER'?'(needed)':'(optional)'}<input id={`ic-remove-note-${doc.id}`} maxLength={300} value={note} placeholder={tr('e.g. This is the supplier\'s order sheet')} onChange={e=>{setNote(e.target.value);setProblem('');}}/></label>
  {problem&&<p role="alert" className="h-notice error">{problem}</p>}
  <div className="ic-row"><Button variant="secondary" disabled={busy} onClick={()=>{setMode('');setProblem('');}}>{tr('Cancel')}</Button><Button busy={busy} onClick={()=>void confirm()}>{mode==='replace'?'Remove and upload the right one':'Remove document'}</Button></div>
 </div>;
}

/** Files in use, each with View, Replace and Remove. */
export function DocumentManager({record,kinds,command,busy,onRemoved,canRemove=true}:{record:InvoiceCase;kinds:DocumentKind[];command:(kind:string,payload?:any)=>Promise<any>;busy:boolean;onRemoved:(id:string,replace:boolean)=>void;canRemove?:boolean}){
 const docs=activeDocuments(record).filter(d=>kinds.includes(d.kind));
 if(!docs.length)return null;
 return <ul className="ic-doc-manager">{docs.map(d=><li key={d.id}><CaseDocuments record={record} ids={[d.id]}/>{canRemove&&<DocumentRemove record={record} doc={d} command={command} busy={busy} onRemoved={onRemoved}/>}</li>)}</ul>;
}

/** Removed uploads stay visible for the record: name, reason, who and when. */
export function RemovedDocuments({record}:{record:InvoiceCase}){
 const removed=record.documents.filter(d=>d.removed);
 if(!removed.length)return null;
 return <details className="ic-removed-docs"><summary>Removed documents ({removed.length})</summary><ul>{removed.map(d=><li key={d.id}><CaseDocuments record={record} ids={[d.id]}/><small>{documentRemoveReasons[d.removed!.reason]}{d.removed!.note?` · ${d.removed!.note}`:''} · removed by {d.removed!.byName||'a team member'}, {day(d.removed!.at)}</small></li>)}</ul></details>;
}
