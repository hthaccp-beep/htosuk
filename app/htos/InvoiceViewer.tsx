import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Download,ExternalLink,Maximize2,Minimize2,Minus,Plus,RotateCw,X} from 'lucide-react';

/** Zoom steps: 1 = the page fits the panel width. */
export const viewerZoomSteps=[0.5,0.75,1,1.25,1.5,2,2.5,3,4];
export function nextZoom(current:number,direction:1|-1){
 if(direction>0)return viewerZoomSteps.find(z=>z>current+0.001)??viewerZoomSteps[viewerZoomSteps.length-1];
 return [...viewerZoomSteps].reverse().find(z=>z<current-0.001)??viewerZoomSteps[0];
}
/** Clicking the picture zooms in one step; at the largest size it goes back to fit. */
export function clickZoom(current:number){return current>=viewerZoomSteps[viewerZoomSteps.length-1]-0.001?1:nextZoom(current,1);}

export interface ViewerDocument {url:string;name:string;mime:string;alt:string}

/** Most PDF pages shown (a scanned invoice has up to 8). */
export const MAX_VIEWER_PAGES=20;

/** Turns each PDF page into a picture, so the browser's own PDF reader (with its Draw/Highlight tools) never appears. */
export async function pdfPages(url:string):Promise<string[]>{
 const [pdfjs,worker]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
 pdfjs.GlobalWorkerOptions.workerSrc=worker.default;
 const data=new Uint8Array(await (await fetch(url)).arrayBuffer());
 const doc=await pdfjs.getDocument({data}).promise;
 const pages:string[]=[];
 try{
  for(let n=1;n<=Math.min(doc.numPages,MAX_VIEWER_PAGES);n++){
   const page=await doc.getPage(n),base=page.getViewport({scale:1}),scale=Math.min(3,1600/base.width),viewport=page.getViewport({scale});
   const canvas=document.createElement('canvas');canvas.width=Math.round(viewport.width);canvas.height=Math.round(viewport.height);
   const ctx=canvas.getContext('2d');if(!ctx)throw new Error('This browser cannot show the PDF.');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
   await page.render({canvasContext:ctx,viewport,canvas} as any).promise;
   pages.push(canvas.toDataURL('image/jpeg',0.88));canvas.width=canvas.height=0;
  }
 }finally{void doc.destroy();}
 return pages;
}

/** A separate window only makes sense on a computer screen; phones and tablets enlarge in place. */
export function canUseInvoiceWindow(w:Window=window){
 return w.innerWidth>=1024&&!w.matchMedia?.('(pointer: coarse)').matches;
}

/**
 * Opens (or reuses) one plain HTOS window for the invoice, with the app's own styles copied in.
 * It is our own viewer, not the browser's PDF reader, so no Draw/Highlight tools appear (owner, 19 Dec 2026).
 * Returns null if the browser blocked the window.
 */
export function openInvoiceWindow(title:string,w:Window=window):Window|null{
 const s=w.screen,width=Math.round(Math.max(700,Math.min(s.availWidth*0.55,1200))),height=s.availHeight;
 const left=((s as any).availLeft??0)+Math.max(0,s.availWidth-width),top=(s as any).availTop??0;
 const win=w.open('','htos-invoice-window',`popup=yes,width=${width},height=${height},left=${left},top=${top}`);
 if(!win)return null;
 const d=win.document;
 d.title=title;
 d.head.querySelectorAll('[data-htos-copied]').forEach(n=>n.remove());
 w.document.querySelectorAll('link[rel="stylesheet"],style').forEach(n=>{
  const copy=n.cloneNode(true) as HTMLElement;
  if(n instanceof HTMLLinkElement)(copy as HTMLLinkElement).href=n.href;
  copy.setAttribute('data-htos-copied','');d.head.appendChild(copy);
 });
 d.body.innerHTML='';d.body.className='ic-window-body';
 return win;
}

/**
 * Invoice pictures in the side panel (owner, 19 and 22 Dec 2026, Dext-style option 2).
 * Zoom with − / + or by clicking the picture, rotate a sideways photo, and Download saves the file.
 * PDF pages are shown as pictures too.
 * Enlarge (owner, 30 Dec 2026): on a computer it opens this same viewer in its own large window, which can
 * sit beside the check or on a second screen. If the browser blocks the window, or on a phone or tablet,
 * Enlarge widens the panel in place as before.
 */
export function InvoicePages({doc,wide,onWide,inWindow=false}:{doc:ViewerDocument;wide:boolean;onWide:(wide:boolean)=>void;inWindow?:boolean}){
 const [zoom,setZoom]=useState(1),[turn,setTurn]=useState(0),[pages,setPages]=useState<string[]|null>(null),[error,setError]=useState('');
 const [win,setWin]=useState<Window|null>(null),[blocked,setBlocked]=useState(false);
 const area=useRef<HTMLDivElement>(null),drag=useRef<{x:number;y:number;left:number;top:number;moved:boolean}|null>(null);
 const pdf=doc.mime==='application/pdf';
 useEffect(()=>{
  setZoom(1);setTurn(0);setError('');
  if(!pdf){setPages([doc.url]);return;}
  let live=true;setPages(null);
  pdfPages(doc.url).then(p=>{if(live)setPages(p);}).catch(()=>{if(live){setPages([]);setError('This PDF could not be shown here. Press Download to open it.');}});
  return()=>{live=false;};
 },[doc.url,pdf]);
 // The window follows this panel: it closes when the panel closes or the page is left, and the panel comes back when it is closed.
 useEffect(()=>{
  if(!win)return;
  const gone=()=>setWin(null),leave=()=>win.close();
  const timer=window.setInterval(()=>{if(win.closed)gone();},700);
  win.addEventListener('pagehide',gone);window.addEventListener('pagehide',leave);
  return()=>{window.clearInterval(timer);win.removeEventListener('pagehide',gone);window.removeEventListener('pagehide',leave);};
 },[win]);
 useEffect(()=>()=>{if(win&&!win.closed)win.close();},[win]);
 useEffect(()=>{if(win&&!win.closed)win.document.title=doc.alt+' – HTOS';},[win,doc.alt]);
 const enlarge=()=>{
  setBlocked(false);
  if(!wide&&canUseInvoiceWindow()){
   const opened=openInvoiceWindow(doc.alt+' – HTOS');
   if(opened){setWin(opened);opened.focus();return;}
   setBlocked(true);
  }
  onWide(!wide);
 };
 if(win)return <div className="ic-pages ic-pages-away">
  <p><ExternalLink size={15} aria-hidden="true"/> The invoice is open in its own window. Move it beside this page or onto a second screen.</p>
  <div className="ic-pages-away-actions">
   <button type="button" className="h-button" onClick={()=>win.focus()}>Show the invoice window</button>
   <button type="button" className="h-button secondary" onClick={()=>{win.close();setWin(null);}}>Show it here instead</button>
  </div>
  {createPortal(<InvoicePages doc={doc} wide={false} onWide={()=>undefined} inWindow/>,win.document.body)}
 </div>;
 const sideways=turn%180!==0;
 return <div className={`ic-pages${inWindow?' in-window':''}`}>
  <div className="ic-pages-tools" role="toolbar" aria-label="Invoice picture">
   <button type="button" onClick={()=>setZoom(z=>nextZoom(z,-1))} disabled={zoom<=viewerZoomSteps[0]} aria-label="Zoom out"><Minus size={15}/></button>
   <button type="button" className="ic-pages-level" onClick={()=>setZoom(1)} title={inWindow?'Fit to the window':'Fit to the panel'}>{Math.round(zoom*100)}%</button>
   <button type="button" onClick={()=>setZoom(z=>nextZoom(z,1))} disabled={zoom>=viewerZoomSteps[viewerZoomSteps.length-1]} aria-label="Zoom in"><Plus size={15}/></button>
   <button type="button" onClick={()=>setTurn(t=>(t+90)%360)} aria-label="Rotate"><RotateCw size={15}/><span>Rotate</span></button>
   {!inWindow&&<button type="button" onClick={enlarge} aria-pressed={wide}>{wide?<Minimize2 size={15}/>:<Maximize2 size={15}/>}<span>{wide?'Smaller':'Enlarge'}</span></button>}
   <a href={doc.url} download={doc.name} className="ic-pages-download"><Download size={15}/><span>Download</span></a>
   {inWindow&&<button type="button" onClick={()=>area.current?.ownerDocument.defaultView?.close()}><X size={15}/><span>Close window</span></button>}
  </div>
  {blocked&&<p role="status" className="h-muted ic-pages-note">Your browser blocked the invoice window, so it is enlarged here instead. To use a separate window, allow pop-ups for HTOS.</p>}
  <div ref={area} className={`ic-pages-area${zoom>1?' is-zoomed':''}`}
   onPointerDown={e=>{const el=area.current;if(!el||e.button!==0||zoom<=1)return;drag.current={x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop,moved:false};}}
   onPointerMove={e=>{const el=area.current,d=drag.current;if(!el||!d)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;if(Math.abs(dx)+Math.abs(dy)>4)d.moved=true;el.scrollLeft=d.left-dx;el.scrollTop=d.top-dy;}}
   onPointerUp={()=>{window.setTimeout(()=>{drag.current=null;},0);}}
   onPointerCancel={()=>{drag.current=null;}}>
   {pages===null&&<p role="status" className="h-muted ic-pages-note">Getting the pages ready…</p>}
   {error&&<p role="alert" className="h-notice error ic-pages-note">{error}</p>}
   {pages?.map((src,i)=><button key={i} type="button" className="ic-pages-page" style={{width:`${zoom*100}%`}}
    aria-label={`${doc.alt}${pages.length>1?`, page ${i+1} of ${pages.length}`:''}. Click to zoom.`}
    onClick={()=>{if(drag.current?.moved)return;setZoom(z=>clickZoom(z));}}>
    <img src={src} alt="" draggable={false} referrerPolicy="no-referrer" style={{transform:turn?`rotate(${turn}deg)`:undefined,...(sideways?{margin:'14% 0'}:{})}}/>
    {pages.length>1&&<span className="ic-pages-number">Page {i+1} of {pages.length}</span>}
   </button>)}
  </div>
  <p className="ic-pages-hint">Click the picture to zoom in. Drag to move around when zoomed.</p>
 </div>;
}
