import React,{useEffect,useRef,useState} from 'react';
import {tr} from './i18n';
import {Button} from './ui';
import {prepareInvoicePhoto,type PreparedPhoto} from './photoPreparation';
import {canSaveInvoiceScan,defaultScanOptions,wholePageCorners,type ScanOptions} from '../../shared/invoice-scan';
import './invoice-scan.css';

const cornerNames=['Top left','Top right','Bottom right','Bottom left'];
export function InvoicePhotoPreparation({sampleFile,sourceLabel='Prepare sample photo',disabled=false,onConfirmed,onDirty,autoStart=false,saveLabel='Save checked scan',saveNote='Saving does not start AI reading or approve the invoice.',savedNote='Scan saved. AI reading is a separate step.',onPrepared,title='Preview your document',intro}:{title?:string;intro?:string;sampleFile?:()=>Promise<File>;sourceLabel?:string;disabled?:boolean;onConfirmed?:(photo:PreparedPhoto)=>void|boolean|Promise<void|boolean>;onDirty?:(dirty:boolean)=>void;autoStart?:boolean;saveLabel?:string;saveNote?:string;savedNote?:string;
 /** Staff mode (10 Dec 2026): no readability questions or save button here. The latest prepared scan is handed up and saved when staff submit; they confirm readability once in their report. */
 onPrepared?:(photo:PreparedPhoto)=>void}){
 const simple=!!onPrepared;
 // Staff scan (9.85): scanner look, white paper and greyscale, and a more forgiving page-edge finder.
 const baseOptions:ScanOptions=simple?{...defaultScanOptions,documentLook:true}:defaultScanOptions;
 const running=useRef(false),loading=useRef(false),svg=useRef<SVGSVGElement>(null),drag=useRef<number|null>(null);
 const [loadingOriginal,setLoadingOriginal]=useState(false),[file,setFile]=useState<File|null>(null),[photo,setPhoto]=useState<PreparedPhoto|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [options,setOptions]=useState<ScanOptions>({...baseOptions}),[changed,setChanged]=useState(false),[confirmed,setConfirmed]=useState(false),[checked,setChecked]=useState(false),[readability,setReadability]=useState(''),[selected,setSelected]=useState(0),[sectionLines,setSectionLines]=useState(false),[view,setView]=useState<'photo'|'scan'>('scan');
 useEffect(()=>()=>{if(photo)URL.revokeObjectURL(photo.originalUrl);},[photo]);
 useEffect(()=>{onDirty?.(busy||loadingOriginal||!simple&&!!photo&&!confirmed);return()=>onDirty?.(false);},[photo,confirmed,busy,loadingOriginal,onDirty,simple]);
 useEffect(()=>{if(simple&&photo)onPrepared!({...photo,plan:{...photo.plan,confirmed:true}});
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[photo,simple]);
 const locked=disabled||busy||loadingOriginal||confirmed;
 // Staff see only warnings that need action (9.85): a page found with confidence needs no "check the crop" note.
 const pageFound=!!photo?.flags.some(f=>f.code==='crop'&&f.title==='Check the suggested crop');
 // When the page was found, the dark line round it is the table showing through the safety margin, not cut-off text.
 const staffFlags=(photo?.flags||[]).filter(f=>f.code!=='sections'&&!(pageFound&&(f.code==='crop'||f.code==='edge')));
 const edit=(next:ScanOptions)=>{if(locked)return;setOptions(next);setChanged(true);setChecked(false);setReadability('');setError('');};
 const prepare=async(next:File,settings:ScanOptions={...baseOptions})=>{
  if(running.current)return;running.current=true;setBusy(true);setError('');setConfirmed(false);setChecked(false);setReadability('');
  try{await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));const result=await prepareInvoicePhoto(next,0,false,settings);setFile(next);setPhoto(result);setOptions({...settings,corners:result.corners});setChanged(false);setView('scan');}
  catch(e){setError((e as Error).message);setChanged(true);}
  finally{running.current=false;setBusy(false);}
 };
 const moveCorner=(index:number,x:number,y:number)=>{const points=(options.corners||wholePageCorners()).map(p=>({...p}));points[index]={x:Math.max(0,Math.min(1,x)),y:Math.max(0,Math.min(1,y))};edit({...options,crop:'manual',corners:points});};
 const points=options.corners||wholePageCorners();
 const allowSave=canSaveInvoiceScan({busy:busy||loadingOriginal,disabled,changed,confirmed,readable:readability==='yes',checked,hasPreview:!!photo});
 const load=async()=>{if(!sampleFile||loading.current||running.current)return;loading.current=true;setLoadingOriginal(true);setError('');try{await prepare(await sampleFile());}catch(e){setError((e as Error).message);}finally{loading.current=false;setLoadingOriginal(false);}};
 const autoStarted=useRef(false);
 // Staff upload: crop and enhance start straight away, without another button.
 useEffect(()=>{if(autoStart&&sampleFile&&!autoStarted.current&&!disabled){autoStarted.current=true;void load();}
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[autoStart,disabled]);
 return <section className="ic-section ic-scan" aria-label={tr('Document scan preview')}>
  <div className="ic-scan-heading"><div>{title&&<h3>{title}</h3>}<p>{intro??(simple?tr('Cropped and cleaned up automatically for the AI. Your original stays unchanged. Adjust it only if part of the page is cut off.'):tr('Prepared automatically. Check that the whole page is clear. Your original stays unchanged.'))}</p></div>
   {sampleFile?!simple&&<Button busy={busy||loadingOriginal} disabled={disabled||confirmed||!!photo} onClick={load}>{sourceLabel}</Button>:<label className="h-field"><span>{tr('Choose photo · JPEG or PNG, up to 3 MB')}</span><input type="file" accept="image/jpeg,image/png" disabled={locked} onChange={e=>{const f=e.target.files?.[0];if(f)void prepare(f);}}/></label>}
  </div>
  {(busy||loadingOriginal)&&<p role="status">{loadingOriginal&&!busy?tr('Opening saved photo…'):tr('Preparing scan…')}</p>}
  {error&&<p role="alert" className="h-notice error">{error}</p>}
  {photo&&<>
   <div className="ic-scan-view-switch" aria-label={tr('Preview view')}><Button variant={view==='photo'?'':'secondary'} aria-pressed={view==='photo'} onClick={()=>setView('photo')}>{tr('Photo & crop')}</Button><Button variant={view==='scan'?'':'secondary'} aria-pressed={view==='scan'} onClick={()=>setView('scan')}>{tr('Prepared scan')}</Button></div><div className={"ic-scan-images view-"+view}>
    <figure className="ic-scan-source"><figcaption><strong>{tr('Photo & crop')}</strong><a href={photo.originalUrl} target="_blank" rel="noreferrer">{tr('Open original')}</a></figcaption>
     <div className="ic-crop-frame" style={{maxWidth:420*photo.sourceWidth/photo.sourceHeight}}><svg ref={svg} className="ic-crop-editor" viewBox={`0 0 1000 ${1000*photo.sourceHeight/photo.sourceWidth}`} aria-label={tr('Page crop. Drag a corner or use the position controls below.')}
      onPointerMove={e=>{if(drag.current===null||locked)return;const box=svg.current!.getBoundingClientRect();moveCorner(drag.current,(e.clientX-box.left)/box.width,(e.clientY-box.top)/box.height);}}
      onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
      <image href={photo.cropSourceUrl} width="1000" height={1000*photo.sourceHeight/photo.sourceWidth}/>
      <polygon points={points.map(p=>`${p.x*1000},${p.y*1000*photo.sourceHeight/photo.sourceWidth}`).join(' ')} fill="rgba(61,90,48,.06)" stroke="#c06610" strokeWidth="3" vectorEffect="non-scaling-stroke"/>
      {points.map((p,i)=><circle key={i} cx={p.x*1000} cy={p.y*1000*photo.sourceHeight/photo.sourceWidth} r="25" role="button" tabIndex={locked?-1:0} aria-label={`${cornerNames[i]} crop corner. Use arrow keys to move.`} aria-disabled={locked}
       className={selected===i?'selected':''} onFocus={()=>setSelected(i)} onPointerDown={e=>{if(locked)return;e.preventDefault();setSelected(i);drag.current=i;e.currentTarget.setPointerCapture(e.pointerId);}}
       onKeyDown={e=>{if(locked)return;const step=e.shiftKey?.01:.002;const directions:Record<string,[number,number]>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};const delta=directions[e.key];if(delta){e.preventDefault();moveCorner(i,p.x+delta[0],p.y+delta[1]);}}}/>)}
     </svg></div>
    </figure>
    <figure className="ic-scan-result"><figcaption><strong>{changed?tr('Previous preview — apply changes'):tr('Prepared scan')}</strong><a href={photo.scanUrl} target="_blank" rel="noreferrer">{tr('Open full size')}</a></figcaption><img className={changed?'ic-scan-stale':''} src={sectionLines?photo.previewUrl:photo.scanUrl} alt={tr('Prepared document scan for readability review')}/></figure>
   </div>
   <details className="ic-scan-fine"><summary>Adjust photo (optional)</summary><fieldset disabled={locked} className="ic-scan-controls"><legend>{tr('Crop, rotate & light')}</legend>
    <div className="ic-scan-tools">
     <Button variant="secondary" onClick={()=>file&&void prepare(file,{...options,quarterTurns:options.quarterTurns+1,crop:'auto',corners:undefined})}>{tr('Rotate 90°')}</Button>
     <Button variant="secondary" onClick={()=>edit({...options,crop:'whole',corners:wholePageCorners()})}>{tr('Whole photo')}</Button>
     <Button variant="secondary" onClick={()=>file&&void prepare(file,{...options,crop:'auto',corners:undefined})}>{tr('Find page edges')}</Button>
     <label className="ic-scan-toggle"><input type="checkbox" checked={options.shadowReduction} onChange={e=>edit({...options,shadowReduction:e.target.checked})}/>{tr('Reduce shadows')}</label>
    </div>
    <details className="ic-scan-fine"><summary>{tr('Fine crop & straightening')}</summary><div className="ic-scan-fields">
     <label>{tr('Corner')}<select value={selected} onChange={e=>setSelected(Number(e.target.value))}>{cornerNames.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>
     <label>Across (%)<input type="number" min="0" max="100" step="1" value={Math.round(points[selected].x*100)} onChange={e=>{if(e.target.value!=='')moveCorner(selected,Number(e.target.value)/100,points[selected].y);}}/></label>
     <label>Down (%)<input type="number" min="0" max="100" step="1" value={Math.round(points[selected].y*100)} onChange={e=>{if(e.target.value!=='')moveCorner(selected,points[selected].x,Number(e.target.value)/100);}}/></label>
     <label>Straighten ({options.angle}°)<input type="range" min="-10" max="10" step="0.5" value={options.angle} onChange={e=>edit({...options,angle:Number(e.target.value)})}/></label>
     </div></details><Button disabled={!changed} onClick={()=>file&&void prepare(file,options)}>{tr('Apply adjustments')}</Button><p className="ic-scan-help">{tr('Include the heading and totals. Use Photo & crop to adjust the corners. Rotation finds the edges again.')}</p>
   <label className="ic-scan-toggle"><input type="checkbox" checked={sectionLines} onChange={e=>setSectionLines(e.target.checked)}/>{tr('Show reading section lines')}</label>{photo.flags.some(f=>f.code==='sections')&&<small>Check section breaks; the full page is also kept for reading.</small>}</fieldset></details>
   {simple?<div className="ic-scan-review" aria-live="polite">{changed?<p><strong>{tr('Press Apply adjustments')}</strong> to use your changes.</p>:staffFlags.length>0?<ul>{staffFlags.map(f=><li key={f.code}><strong>{f.title}.</strong> {f.action}</li>)}</ul>:<p>{tr('The page looks complete. The AI reads this cleaned-up scan after you submit.')}</p>}</div>:<>
   <div className="ic-scan-review" aria-live="polite"><h4>{changed?tr('Apply changes before checking'):tr('Check before saving')}</h4>
    {!changed&&photo.flags.length>0&&<ul>{photo.flags.filter(f=>f.code!=='sections').map(f=><li key={f.code}><strong>{f.title}.</strong> {f.action}</li>)}</ul>}
    {!changed&&!photo.flags.length&&<p>{tr('No obvious image warning detected. This does not confirm that every figure is readable.')}</p>}
    <p>{tr('Check names, branch, reference, date, quantities, units, prices and totals. Shadow reduction cannot recover hidden text.')}</p>
    
    <fieldset disabled={locked||changed} className="ic-scan-readability"><legend>{tr('Can you read every item and figure?')}</legend>
     <label><input type="radio" name={'readability-'+photo.plan.documentHash} checked={readability==='yes'} onChange={()=>setReadability('yes')}/>{tr('Yes, clearly')}</label>
     <label><input type="radio" name={'readability-'+photo.plan.documentHash} checked={readability==='no'} onChange={()=>{setReadability('no');setChecked(false);}}/>{tr('No — needs a clearer photo')}</label>
    </fieldset>
    {readability==='no'&&<p role="alert">Retake in even light, with the phone steady and the whole page visible. Upload the clearer photo to this review; keep the original as evidence.</p>}
    <label className="ic-scan-toggle"><input type="checkbox" disabled={locked||changed||readability!=='yes'} checked={checked} onChange={e=>setChecked(e.target.checked)}/>{tr('I checked the warnings and the full page is included, upright and readable.')}</label>
   </div>
   <div className="ic-scan-save"><Button busy={busy} disabled={!allowSave} onClick={async()=>{
    if(!allowSave||running.current)return;running.current=true;setBusy(true);setError('');try{const result=await onConfirmed?.({...photo,plan:{...photo.plan,confirmed:true}});if(result!==false)setConfirmed(true);else setError(tr('The scan was not saved. Check the message above before trying again.'));}catch(e){setError((e as Error).message);}finally{running.current=false;setBusy(false);}
   }}>{saveLabel}</Button><span>{confirmed?savedNote:saveNote}</span></div>
   {confirmed&&<p role="status">{tr('The original and prepared scan are kept separately. Accounts must still check the extracted details.')}</p>}
  </>}
  </>}
 </section>;
}
