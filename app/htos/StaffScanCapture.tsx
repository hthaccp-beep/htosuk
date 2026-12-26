import React,{forwardRef,useEffect,useImperativeHandle,useRef,useState} from 'react';
import {tr} from './i18n';
import {Camera,Upload,Plus,RotateCcw,Trash2} from 'lucide-react';
import {Button} from './ui';
import {InvoicePhotoPreparation} from './InvoicePhotoPreparation';
import type {PreparedPhoto} from './photoPreparation';
import {needsPhotoShrink,shrinkPhotoForUpload} from './photoShrink';
import {buildScanUpload} from './scanPdf';
import {filePayload} from './InvoiceCaseCommon';
import {useCheckWorkflow} from './CheckWorkflow';
import {uploadInvoicePreparation} from '../../shared/invoice-preparation';
import {validateInvoiceUploadFile} from '../../shared/invoice-upload-preview';
import {scanPdfLimits} from '../../shared/scan-pdf';
import type {InvoiceCase} from '../../shared/invoice-case';

/** What the report needs to know about the scan. */
export interface ScanState {busy:boolean;pending:boolean;message:string;error:string}
export interface StaffScanHandle {
 /** Saves pages not saved yet and waits for every upload. Returns false if something failed. */
 finish:()=>Promise<boolean>;
 /** The scanned PDF whose reading sections are saved, ready for the AI after Submit. */
 readyForReading:()=>string|null;
 /** The report removed this document (Remove/Replace): drop its saved message so it is not read. */
 forget:(documentId:string)=>void;
}
interface Page {key:string;file:File;photo:PreparedPhoto|null}
const kb=(n:number)=>n<1024*1024?Math.max(1,Math.round(n/1024))+' KB':(n/1024/1024).toFixed(1)+' MB';

/**
 * Staff scan (9.85, owner 11 Dec 2026): photos become clean scanned pages straight away (edges found,
 * straightened, shadows removed), more pages can be added, and the pages are saved as one small greyscale PDF.
 * Uploading runs in the background while staff fill in the rest of the report.
 * Reuses InvoicePhotoPreparation (crop and clean-up) and the existing upload and preparation commands.
 */
export const StaffScanCapture=forwardRef<StaffScanHandle,{record:InvoiceCase;kind:'INVOICE'|'DELIVERY';label:string;disabled?:boolean;onRecord:(record:InvoiceCase)=>void;onDocument:(documentId:string)=>void;onState:(state:ScanState)=>void;onPages?:(photos:PreparedPhoto[])=>void;initialPhoto?:File}>(function StaffScanCapture({record,kind,label,disabled=false,onRecord,onDocument,onState,onPages,initialPhoto},ref){
 const request=useCheckWorkflow();
 const [pages,setPages]=useState<Page[]>([]),[message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[opening,setOpening]=useState(false);
 const [saved,setSaved]=useState<{documentId:string;pages:number;bytes:number;prepared:boolean}|null>(null);
 const savedRef=useRef<typeof saved>(null);
 const retaking=useRef(''),camera=useRef<HTMLInputElement>(null),picker=useRef<HTMLInputElement>(null),version=useRef(record.version),running=useRef<Promise<boolean>|null>(null),pagesRef=useRef(pages);
 // Send saves the pages through a handle made on the first render, so the document type is read from here, never from that old render.
 const kindRef=useRef(kind);kindRef.current=kind;
 version.current=Math.max(version.current,record.version);pagesRef.current=pages;
 const pending=pages.length>0;
 useEffect(()=>{onState({busy:busy||opening,pending,message,error});},[busy,opening,pending,message,error,onState]);
 // T1 (12 Dec 2026): the scanned pages also go to the delivery check, which reads handwritten temperatures from them.
 // After Save pages the list empties; the report keeps the last pages it was given.
 useEffect(()=>{const ready=pages.filter(p=>p.photo).map(p=>p.photo!);if(ready.length&&ready.length===pages.length)onPages?.(ready);},[pages,onPages]);

 const addPhoto=async(picked:File)=>{
  setError('');
  if(pagesRef.current.length>=scanPdfLimits.pages){setError(`Up to ${scanPdfLimits.pages} pages in one document. Save these pages first.`);return;}
  let file=picked;
  if(needsPhotoShrink(picked)){setOpening(true);try{file=await shrinkPhotoForUpload(picked);}catch(e){setError((e as Error).message);return;}finally{setOpening(false);}}
  setSaved(null);savedRef.current=null;
  // Retake (owner, 23 Dec 2026): the new photo takes the bad page's place instead of being added at the end.
  const replace=retaking.current;retaking.current='';
  setPages(old=>replace&&old.some(x=>x.key===replace)?old.map(x=>x.key===replace?{key:crypto.randomUUID(),file,photo:null}:x):[...old,{key:crypto.randomUUID(),file,photo:null}]);
 };
 /** One request at a time, always with the newest record version. */
 const send=async(body:any)=>{const result=await request({caseId:record.id,...body});if(result?.record){version.current=result.record.version;onRecord(result.record);}return result;};
 const upload=async(file:File,docKind:string)=>{validateInvoiceUploadFile(file,docKind==='ORIGINAL');const r=await send({action:'invoice-case-upload',expectedVersion:version.current,kind:docKind,...await filePayload(file)});if(!r?.documentId)throw new Error(tr('The upload was not confirmed. Press Try again.'));return r.documentId as string;};
 const addPdf=async(file:File)=>{
  setError('');setBusy(true);setMessage(tr('Uploading {file}…',{file:file.name}));
  try{const id=await upload(file,kind);onDocument(id);setMessage(`Saved ${file.name} (${kb(file.size)}). Accounts will read this PDF.`);}
  catch(e){setError((e as Error).message);setMessage('');}
  finally{setBusy(false);}
 };
 const save=async():Promise<boolean>=>{
  const current=pagesRef.current;
  if(!current.length)return true;
  if(current.some(p=>!p.photo)){setError(tr('Wait for every page to finish scanning, then try again.'));return false;}
  const docKind=kindRef.current;
  setBusy(true);setError('');
  try{
   setMessage(tr('Making the PDF…'));
   const name=`${docKind==='INVOICE'?'Invoice':'Delivery note'} ${new Date().toLocaleDateString('en-GB').replace(/\//g,'-')}`;
   const scan=await buildScanUpload(current.map(p=>p.photo!),name);
   setMessage(`Uploading the scanned PDF (${current.length} ${current.length===1?'page':'pages'}, ${kb(scan.pdf.size)})… you can carry on below.`);
   const documentId=await upload(scan.pdf,docKind);onDocument(documentId);
   // Then the AI's reading pictures, an optional extra: the PDF above is already saved for Accounts.
   // 9.111 (owner, 22 Dec 2026): one file per invoice, so no colour copy of the photo is saved any more.
   let prepared=false;
   try{
    await uploadInvoicePreparation(send,{caseId:record.id,documentId,expectedVersion:version.current},scan.plan,(done,total)=>setMessage(`Getting the scan ready for the AI: ${done} of ${total}…`));
    prepared=true;
   }catch{/* Accounts can still read the saved PDF themselves. */}
   const done={documentId,pages:current.length,bytes:scan.pdf.size,prepared};savedRef.current=done;setSaved(done);setPages([]);pagesRef.current=[];
   setMessage(`Saved: ${current.length} ${current.length===1?'page':'pages'} as one PDF (${kb(scan.pdf.size)}).${prepared?' The AI will read it after you submit.':' Accounts will start the AI reading.'}`);
   return true;
  }catch(e){setError((e as Error).message+' Your pages are still here. Press Try again.');setMessage('');return false;}
  finally{setBusy(false);}
 };
 // Snap first (22 Dec 2026): the photo staff took before choosing the order becomes page 1, once.
 const startedWith=useRef<File|null>(null);
 useEffect(()=>{if(initialPhoto&&startedWith.current!==initialPhoto&&!record.receipt.submittedAt){startedWith.current=initialPhoto;void addPhoto(initialPhoto);}},[initialPhoto]);// eslint-disable-line react-hooks/exhaustive-deps
 const run=()=>{if(!running.current)running.current=save().finally(()=>{running.current=null;});return running.current;};
 useImperativeHandle(ref,()=>({
  finish:async()=>{if(running.current&&!await running.current)return false;return pagesRef.current.length?run():true;},
  readyForReading:()=>savedRef.current?.prepared?savedRef.current.documentId:null,
  forget:(documentId:string)=>{if(savedRef.current?.documentId===documentId){savedRef.current=null;setSaved(null);}if(!running.current)setMessage('');},
 }),[]);

 const locked=disabled||busy;
 return <div className="ic-scan-capture">
  <div className="h-field ic-upload-pick" role="group" aria-label={label}>
   <span>{label}</span>
   <div className="ic-upload-buttons">
    <Button type="button" variant={pages.length?'secondary':''} disabled={locked||opening} onClick={()=>camera.current?.click()}>{pages.length?<><Plus size={17} aria-hidden="true"/> {tr('Add page')}</>:<><Camera size={17} aria-hidden="true"/> {tr('Take photo')}</>}</Button>
    {!pages.length&&<Button type="button" variant="secondary" disabled={locked||opening} onClick={()=>picker.current?.click()}><Upload size={17} aria-hidden="true"/> {tr('Upload file')}</Button>}
   </div>
   <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-hidden="true" tabIndex={-1} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void addPhoto(f);}}/>
   <input ref={picker} type="file" accept="image/*,application/pdf" hidden aria-label={label+': choose a file'} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;if(f.type==='application/pdf')void addPdf(f);else void addPhoto(f);}}/>
   <small>{pages.length?tr('Each page is cropped, straightened and cleaned up automatically. Add every page, then press Save pages.'):tr('Take a photo of each page. HTOS turns it into a clean scan and saves all pages as one small PDF.')}</small>
  </div>
  {opening&&<p role="status" className="ic-step-note">{tr('Opening photo…')}</p>}
  {pages.map((p,i)=>{const poor=!!p.photo?.flags.some(f=>['blur','shadow','contrast','small'].includes(f.code));return <div key={p.key} className="ic-staff-scan ic-scan-page">
   {/* Retake and Remove sit right above the photo, big enough for a thumb (owner, 23 Dec 2026). */}
   <div className={'ic-page-bar'+(poor?' is-poor':'')}><strong>{tr('Page {n}',{n:i+1})}</strong>{poor&&<span role="alert">{tr('This photo may be hard to read.')}</span>}
    <Button type="button" variant={poor?'':'secondary'} disabled={locked||opening} onClick={()=>{retaking.current=p.key;camera.current?.click();}}><RotateCcw size={17} aria-hidden="true"/> {tr('Retake')}</Button>
    <Button type="button" variant="secondary" disabled={locked} onClick={()=>setPages(old=>old.filter(x=>x.key!==p.key))}><Trash2 size={17} aria-hidden="true"/> {tr('Remove')}</Button></div>
   <InvoicePhotoPreparation autoStart sampleFile={()=>Promise.resolve(p.file)} disabled={locked} title=""
    intro={tr('Scanned automatically. Drag the corners under Adjust photo only if part of the page is cut off.')}
    onPrepared={photo=>setPages(old=>old.map(x=>x.key===p.key?{...x,photo}:x))}/>
  </div>;})}
  {pages.length>0&&<div className="ic-scan-actions">
   <Button disabled={locked||pages.some(p=>!p.photo)} busy={busy} onClick={()=>void run()}>{error?tr('Try again'):`Save ${pages.length} ${pages.length===1?'page':'pages'}`}</Button>
   <Button variant="secondary" disabled={locked||opening} onClick={()=>camera.current?.click()}><Plus size={17} aria-hidden="true"/> {tr('Add page')}</Button>
   {pages.some(p=>!p.photo)&&<small>{tr('Scanning…')}</small>}
  </div>}
  {error&&<p role="alert" className="h-notice error">{error}</p>}
  {message&&<p role="status" className={busy?'ic-step-note':'h-notice'}>{busy&&'⏳ '}{message}</p>}
 </div>;
});
