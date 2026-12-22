import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Download,ExternalLink,Maximize2,Minus,Plus,RotateCw,X} from 'lucide-react';

/** Zoom steps for the big invoice viewer: 1 = fit the screen width. */
export const viewerZoomSteps=[0.5,0.75,1,1.25,1.5,2,2.5,3,4];
export function nextZoom(current:number,direction:1|-1){
 if(direction>0)return viewerZoomSteps.find(z=>z>current+0.001)??viewerZoomSteps[viewerZoomSteps.length-1];
 return [...viewerZoomSteps].reverse().find(z=>z<current-0.001)??viewerZoomSteps[0];
}

export interface ViewerDocument {url:string;name:string;mime:string;alt:string}

/**
 * Full-screen invoice viewer (18 Dec 2026): the side preview was too small to read without downloading.
 * Zoom with the buttons, the mouse wheel or + / − keys, drag to move around, rotate a sideways photo,
 * open it in a new tab next to HTOS, or download it. PDFs open in the browser's own PDF viewer at full size.
 */
export function InvoiceViewer({doc,onClose,choices}:{doc:ViewerDocument;onClose:()=>void;choices?:React.ReactNode}){
 const [zoom,setZoom]=useState(1),[turn,setTurn]=useState(0);
 const touch=typeof window!=='undefined'&&!!window.matchMedia?.('(pointer:coarse)').matches;
 const area=useRef<HTMLDivElement>(null),closeButton=useRef<HTMLButtonElement>(null),drag=useRef<{x:number;y:number;left:number;top:number}|null>(null);
 const pdf=doc.mime==='application/pdf';
 const zoomBy=useCallback((direction:1|-1)=>setZoom(z=>nextZoom(z,direction)),[]);
 useEffect(()=>{setZoom(1);setTurn(0);},[doc.url]);
 useEffect(()=>{
  closeButton.current?.focus();
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Escape'){e.preventDefault();onClose();}
   else if(!pdf&&(e.key==='+'||e.key==='=')){e.preventDefault();zoomBy(1);}
   else if(!pdf&&(e.key==='-'||e.key==='_')){e.preventDefault();zoomBy(-1);}
  };
  window.addEventListener('keydown',key);
  const overflow=document.body.style.overflow;document.body.style.overflow='hidden';
  return()=>{window.removeEventListener('keydown',key);document.body.style.overflow=overflow;};
 },[onClose,pdf,zoomBy]);
 useEffect(()=>{
  const el=area.current;if(!el||pdf)return;
  const wheel=(e:WheelEvent)=>{e.preventDefault();zoomBy(e.deltaY<0?1:-1);};
  el.addEventListener('wheel',wheel,{passive:false});
  return()=>el.removeEventListener('wheel',wheel);
 },[pdf,zoomBy]);
 const sideways=turn%180!==0;
 const width=`${Math.round(zoom*100)}%`;
 return createPortal(<div className="ic-viewer" role="dialog" aria-modal="true" aria-label={`Invoice viewer: ${doc.name}`}>
  <div className="ic-viewer-bar">
   <strong className="ic-viewer-name" title={doc.name}>{doc.name}</strong>
   {choices}
   <div className="ic-viewer-tools">
    {!pdf&&<>
     <button type="button" onClick={()=>zoomBy(-1)} disabled={zoom<=viewerZoomSteps[0]} aria-label="Zoom out"><Minus size={16}/></button>
     <button type="button" className="ic-viewer-level" onClick={()=>setZoom(1)} title="Fit to width">{Math.round(zoom*100)}%</button>
     <button type="button" onClick={()=>zoomBy(1)} disabled={zoom>=viewerZoomSteps[viewerZoomSteps.length-1]} aria-label="Zoom in"><Plus size={16}/></button>
     <button type="button" onClick={()=>setTurn(t=>(t+90)%360)} aria-label="Rotate"><RotateCw size={16}/><span>Rotate</span></button>
    </>}
    <a href={doc.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16}/><span>New tab</span></a>
    <a href={doc.url} download={doc.name}><Download size={16}/><span>Download</span></a>
    <button type="button" ref={closeButton} className="ic-viewer-close" onClick={onClose} aria-label="Close viewer"><X size={18}/><span>Close</span></button>
   </div>
  </div>
  {pdf
   ?<iframe className="ic-viewer-pdf" title={doc.name} src={doc.url}/>
   :<div
     ref={area}
     className={`ic-viewer-area${zoom>1?' is-zoomed':''}`}
     onPointerDown={e=>{const el=area.current;if(!el||e.button!==0)return;drag.current={x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop};el.setPointerCapture?.(e.pointerId);}}
     onPointerMove={e=>{const el=area.current,d=drag.current;if(!el||!d)return;el.scrollLeft=d.left-(e.clientX-d.x);el.scrollTop=d.top-(e.clientY-d.y);}}
     onPointerUp={()=>{drag.current=null;}}
     onPointerCancel={()=>{drag.current=null;}}
     onDoubleClick={()=>setZoom(z=>z>1?1:2)}>
    <div className="ic-viewer-page" style={{width}}>
     <img src={doc.url} alt={doc.alt} draggable={false} referrerPolicy="no-referrer" style={{transform:turn?`rotate(${turn}deg)`:undefined,...(sideways?{margin:'12% 0'}:{})}}/>
    </div>
   </div>}
  {!pdf&&<p className="ic-viewer-hint">{touch?'Tap + or − to zoom. Drag with one finger to move. Tap the % to fit the width again.':'Scroll or press + / − to zoom. Drag to move. Double-click to zoom in or back to fit.'}</p>}
 </div>,document.body);
}

/** Small "Enlarge" button used on the side preview. */
export function EnlargeButton({onClick,label='Enlarge'}:{onClick:()=>void;label?:string}){
 return <button type="button" className="ic-simple-doc-btn" onClick={onClick}><Maximize2 size={13} aria-hidden="true"/>{label}</button>;
}
