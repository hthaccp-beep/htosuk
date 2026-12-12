import React,{useCallback,useEffect,useId,useRef,useState} from 'react';
import {tr} from './i18n';
import {Camera,Upload} from 'lucide-react';
import {Button} from './ui';
import {validateInvoiceUploadFile,canUploadInvoicePreview} from '../../shared/invoice-upload-preview';
import {beginPendingWork} from '../../shared/pending-work';
import {needsPhotoShrink,shrinkPhotoForUpload} from './photoShrink';
import {checkPhotoQuality} from './photoQuality';
import {photoProblemText,type PhotoProblem} from '../../shared/photo-quality';

export type UploadPendingChange=(id:string,pending:boolean,busy?:boolean)=>void;
export function useInvoiceUploadPending(){
 const [items,setItems]=useState<Record<string,{pending:boolean;busy:boolean}>>({});
 const onUploadPending=useCallback<UploadPendingChange>((id,pending,busy=false)=>setItems(old=>old[id]?.pending===pending&&old[id]?.busy===busy?old:{...old,[id]:{pending,busy}}),[]);
 return {uploadPending:Object.values(items).some(v=>v.pending),uploadBusy:Object.values(items).some(v=>v.busy),onUploadPending};
}
/** Preview is entirely local. The original is sent only after an explicit upload click. */
/** confirmReadable=false (staff delivery report, 10 Dec 2026): no tick before upload, because staff confirm readability once in the report. */
export function InvoiceUploadPreview({label,evidence=false,upload,onPendingChange,confirmReadable=true}:{label:string;evidence?:boolean;upload:(file:File)=>Promise<boolean>;onPendingChange?:UploadPendingChange;confirmReadable?:boolean}){
 const id=useId(),[file,setFile]=useState<File|null>(null),[url,setUrl]=useState(''),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),running=useRef(false),input=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null),[shrinking,setShrinking]=useState(false),[quality,setQuality]=useState<PhotoProblem[]>([]);
 useEffect(()=>{if(!file){setUrl('');return;}const u=URL.createObjectURL(file);setUrl(u);return()=>URL.revokeObjectURL(u);},[file]);
 useEffect(()=>{onPendingChange?.(id,!!file||busy,busy);return()=>onPendingChange?.(id,false,false);},[id,file,busy,onPendingChange]);
 useEffect(()=>{if(!file)return;const end=beginPendingWork(),warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>{end();window.removeEventListener('beforeunload',warn);};},[file]);
 const select=async(picked:File)=>{if(running.current)return;if(file&&!window.confirm(tr('Replace this unsaved file preview?')))return;setError('');setChecked(false);
  let next=picked;
  if(needsPhotoShrink(picked)){setShrinking(true);try{next=await shrinkPhotoForUpload(picked);}catch(e){setError((e as Error).message);return;}finally{setShrinking(false);}}
  try{validateInvoiceUploadFile(next,evidence);setFile(next);setQuality([]);if(!evidence)void checkPhotoQuality(next).then(setQuality);}catch(e){setError((e as Error).message);}};
 return <div className="ic-upload-preview">
  {/* One upload area (owner, 10 Dec 2026): label, then Take photo and Upload file side by side. The browser's own file box stays hidden. */}
  <div className="h-field ic-upload-pick" role="group" aria-labelledby={`${id}-label`}>
   <span id={`${id}-label`}>{label}</span>
   <div className="ic-upload-buttons">
    <Button type="button" variant="secondary" disabled={busy||shrinking} onClick={()=>camera.current?.click()}><Camera size={17} aria-hidden="true"/> {tr('Take photo')}</Button>
    <Button type="button" variant="secondary" disabled={busy||shrinking} onClick={()=>input.current?.click()}><Upload size={17} aria-hidden="true"/> {tr('Upload file')}</Button>
   </div>
   <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-hidden="true" tabIndex={-1} onChange={e=>{const next=e.target.files?.[0];e.target.value='';if(next)void select(next);}}/>
   <input ref={input} type="file" accept={evidence?'image/*':'image/*,application/pdf'} hidden aria-label={`${label}: choose a file`} onChange={e=>{const next=e.target.files?.[0];e.target.value='';if(next)void select(next);}}/>
   <small>{evidence?'JPEG or PNG':'JPEG, PNG or PDF'} · up to 3 MB · preview before upload</small>
  </div>
  {shrinking&&<p role="status" className="ic-step-note">{tr('Preparing photo…')}</p>}
  {error&&<p className="h-notice error" role="alert">{error}</p>}
  {file&&<section className="ic-upload-selected" aria-label={tr('Preview before upload')}>
   <div className="ic-row"><strong>{file.name}</strong><span className="h-tag">{tr('Not uploaded yet')}</span></div>
   {url&&(file.type==='application/pdf'?<p>{tr('PDF selected.')} <a href={url} target="_blank" rel="noreferrer">{tr('Open every page for checking')}</a></p>:<a href={url} target="_blank" rel="noreferrer" aria-label={tr('Open selected photo full size')}><img src={url} alt={tr('Selected photo before upload')}/></a>)}
   {!!quality.length&&<div className="h-notice warning ic-photo-quality" role="status"><p>This photo may be hard for the AI to read: {quality.map(q=>photoProblemText[q]).join(', ')}. If you can, retake it flat, in good light, with no shadow and the whole page in view.</p><Button type="button" variant="secondary" disabled={busy} onClick={()=>camera.current?.click()}>{tr('Retake photo')}</Button></div>}
   {confirmReadable&&<label className="h-check"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/>{evidence?tr('This photo clearly shows the damage.'):tr('The whole document is visible and every page is readable.')}</label>}
   <div className="ic-row"><Button variant="secondary" disabled={busy} onClick={()=>{setFile(null);setChecked(false);setError('');}}>{tr('Cancel selection')}</Button><Button busy={busy} disabled={!canUploadInvoicePreview(!!file,checked||!confirmReadable,busy)} onClick={async()=>{if(running.current||!canUploadInvoicePreview(!!file,checked||!confirmReadable,busy))return;running.current=true;setBusy(true);setError('');try{if(await upload(file)){setFile(null);setChecked(false);}else setError('Upload was not confirmed. Your selected file is still here; check the message above.');}catch(e){setError((e as Error).message);}finally{running.current=false;setBusy(false);}}}>{tr('Upload original')}</Button></div>
   <p className="ic-step-note" role="status">{busy?tr('Uploading — keep this screen open…'):evidence?tr('Saved as evidence for Accounts.'):confirmReadable?tr('Tick the box after checking the preview, then upload the original.'):tr('Check the preview, then press Upload original.')}</p>
  </section>}
 </div>;
}
