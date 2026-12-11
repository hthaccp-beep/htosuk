import type {PreparedPhoto} from './photoPreparation';
import type {PreparedInvoiceJob,PreparedInvoiceSection} from '../../server/invoice-section-jobs';
import {scanPdfLimits} from '../../shared/scan-pdf';

/**
 * 9.85 (owner, 11 Dec 2026): staff scan pages like a scanner app. Everything sent is small:
 * one greyscale PDF for people, greyscale JPEG sections for the AI, and a small colour copy of each photo.
 */
const digest=async(value:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value as BufferSource)),v=>v.toString(16).padStart(2,'0')).join('');
const bytesOf=(base64:string)=>Uint8Array.from(atob(base64),v=>v.charCodeAt(0));
function loadImage(url:string){return new Promise<HTMLImageElement>((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('The scanned page could not be opened. Take the photo again.'));img.src=url;});}
function release(c:HTMLCanvasElement){c.width=0;c.height=0;}
/** Draw the image (or part of it) at most maxWidth wide, in greyscale. */
function grey(source:CanvasImageSource&{width:number;height:number},maxWidth:number,top=0,bottom=source.height){
 const scale=Math.min(1,maxWidth/source.width),c=document.createElement('canvas');
 c.width=Math.max(1,Math.round(source.width*scale));c.height=Math.max(1,Math.round((bottom-top)*scale));
 const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Unable to prepare the scan in this browser.');
 ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
 ctx.drawImage(source,0,top,source.width,bottom-top,0,0,c.width,c.height);
 const data=ctx.getImageData(0,0,c.width,c.height),px=data.data;
 for(let i=0;i<px.length;i+=4){const v=Math.round(px[i]*.299+px[i+1]*.587+px[i+2]*.114);px[i]=px[i+1]=px[i+2]=v;}
 ctx.putImageData(data,0,0);return c;
}
/** JPEG at the first quality that fits; returns base64 without the data: prefix. */
export function jpegUnder(c:Pick<HTMLCanvasElement,'toDataURL'>,maxBytes:number,qualities:number[]){
 for(const q of qualities){const url=c.toDataURL('image/jpeg',q);if(!url.startsWith('data:image/jpeg;base64,'))continue;const base64=url.slice(23),bytes=bytesOf(base64);if(bytes.length<=maxBytes)return {base64,bytes};}
 throw new Error('This page is still too large. Take the photo a little further from the page.');
}
export interface ScanUpload {pdf:File;plan:PreparedInvoiceJob;colourCopies:File[]}
/** Build one PDF and the AI reading sections from the cleaned pages, in page order. */
export async function buildScanUpload(pages:PreparedPhoto[],name:string):Promise<ScanUpload>{
 if(!pages.length)throw new Error('Take a photo of the first page.');
 if(pages.length>scanPdfLimits.pages)throw new Error(`Up to ${scanPdfLimits.pages} pages at a time. Upload the rest as a separate document.`);
 const {jsPDF}=await import('jspdf');
 let pdf:InstanceType<typeof jsPDF>|null=null;
 const sections:PreparedInvoiceSection[]=[],colourCopies:File[]=[];
 const add=async(id:string,kind:PreparedInvoiceSection['kind'],page:number,c:HTMLCanvasElement)=>{
  const {base64,bytes}=jpegUnder(c,scanPdfLimits.sectionBytes,[.85,.78,.7,.6]);
  sections.push({id,kind,page,sha256:await digest(bytes),base64,width:c.width,height:c.height,reservePence:60});
 };
 for(const [index,page] of pages.entries()){
  const img=await loadImage(page.scanUrl),n=index+1;
  // People: one small greyscale page in the PDF.
  const small=grey(img,scanPdfLimits.pdfWidth);
  try{
   const {base64}=jpegUnder(small,scanPdfLimits.pdfPageBytes,[.62,.55,.48,.4]);
   const w=595,h=Math.round(595*small.height/small.width);
   if(!pdf)pdf=new jsPDF({unit:'pt',format:[w,h],orientation:w>h?'landscape':'portrait',compress:true});else pdf.addPage([w,h],w>h?'landscape':'portrait');
   pdf.addImage('data:image/jpeg;base64,'+base64,'JPEG',0,0,w,h,undefined,'NONE');
  }finally{release(small);}
  // AI: full-resolution greyscale sections, the same cuts the scan preview showed.
  if(index===0){const c=grey(img,scanPdfLimits.aiWidth);try{await add('header','header',1,c);}finally{release(c);}}
  const bands=page.bands.length?page.bands:[{top:0,bottom:img.height}];
  for(const [b,band] of bands.entries()){const c=grey(img,scanPdfLimits.aiWidth,band.top,band.bottom);try{if(c.height>=16)await add(`p${n}-rows-${b+1}`,'rows',n,c);}finally{release(c);}}
  if(index===pages.length-1){const c=grey(img,scanPdfLimits.aiWidth);try{await add('totals','totals',n,c);}finally{release(c);}}
  // Evidence: a small colour copy of the original photo.
  const original=await loadImage(page.originalUrl),cc=document.createElement('canvas'),s=Math.min(1,scanPdfLimits.colourWidth/Math.max(original.width,original.height));
  cc.width=Math.round(original.width*s);cc.height=Math.round(original.height*s);
  try{const ctx=cc.getContext('2d');if(!ctx)throw new Error('Unable to prepare the scan in this browser.');ctx.drawImage(original,0,0,cc.width,cc.height);const {bytes}=jpegUnder(cc,scanPdfLimits.colourBytes,[.72,.62,.52]);colourCopies.push(new File([bytes],`${name} original page ${n}.jpg`,{type:'image/jpeg'}));}finally{release(cc);}
 }
 if(sections.length>40)throw new Error('These pages are too long to read in one go. Upload fewer pages at a time.');
 const pdfBytes=new Uint8Array(pdf!.output('arraybuffer'));
 const file=new File([pdfBytes],name+'.pdf',{type:'application/pdf'});
 return {pdf:file,plan:{documentHash:await digest(pdfBytes),revision:'photo-sections-v1',sections,confirmed:true},colourCopies};
}
