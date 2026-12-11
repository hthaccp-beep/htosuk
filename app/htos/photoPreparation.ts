import {encodePreparedCanvas} from './preparedImageEncoding';
import {type InvoiceRaster,type PhotoPoint} from '../../shared/invoice-photo';
import {prepareInvoiceScan,defaultScanOptions,type ScanOptions,type ScanFlag} from '../../shared/invoice-scan';
import type {PreparedInvoiceJob,PreparedInvoiceSection} from '../../server/invoice-section-jobs';
export interface PreparedPhoto {bands:{top:number;bottom:number}[];plan:PreparedInvoiceJob;previewUrl:string;scanUrl:string;cropSourceUrl:string;sourceWidth:number;sourceHeight:number;originalUrl:string;originalBase64:string;warnings:string[];flags:ScanFlag[];corners:PhotoPoint[];rotation:number}
const digest=async(value:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value as BufferSource)),v=>v.toString(16).padStart(2,'0')).join('');
function canvas(r:InvoiceRaster){const c=document.createElement('canvas');c.width=r.width;c.height=r.height;const ctx=c.getContext('2d');if(!ctx)throw new Error('Unable to prepare photo in this browser.');ctx.putImageData(new ImageData(new Uint8ClampedArray(r.data),r.width,r.height),0,0);return c;}
function releaseCanvas(c:HTMLCanvasElement){c.width=0;c.height=0;}
/** Browser decoding applies EXIF orientation. Originals and prepared pixels remain separate. */
export async function prepareInvoicePhoto(file:File,quarterTurns=0,retainWhole=false,adjustments?:ScanOptions):Promise<PreparedPhoto>{
 if(!['image/jpeg','image/png'].includes(file.type)||file.size>3*1024*1024||file.size===0)throw new Error('Choose a JPEG or PNG up to 3 MB. PDF preparation is separate.');
 const originalBytes=new Uint8Array(await file.arrayBuffer()),documentHash=await digest(originalBytes),bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
 let raster:InvoiceRaster;
 try{if(bitmap.width*bitmap.height>20000000||bitmap.width<32||bitmap.height<32)throw new Error('Use a photo between 32 pixels and 20 megapixels.');const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;try{const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Unable to prepare photo in this browser.');ctx.drawImage(bitmap,0,0);raster={width:c.width,height:c.height,data:ctx.getImageData(0,0,c.width,c.height).data};}finally{releaseCanvas(c);}}finally{bitmap.close();}
 const options=adjustments||{...defaultScanOptions,quarterTurns,crop:retainWhole?'whole':'auto'};
 const prepared=prepareInvoiceScan(raster,options);
 const page=canvas(prepared.image),sections:PreparedInvoiceSection[]=[];
 try{
  const encode=async(id:string,kind:PreparedInvoiceSection['kind'],top:number,bottom:number)=>{
   const c=document.createElement('canvas');c.width=page.width;c.height=Math.max(1,bottom-top);
   try{
    const ctx=c.getContext('2d');if(!ctx)throw new Error('Unable to prepare photo in this browser.');
    ctx.drawImage(page,0,top,page.width,bottom-top,0,0,c.width,c.height);
    const limit=Math.min(3*1024*1024,Math.floor(12*1024*1024/(prepared.bands.length+2)));
    const {base64,bytes:data}=encodePreparedCanvas(c,limit);
    sections.push({id,kind,page:1,sha256:await digest(data),base64,width:c.width,height:c.height,reservePence:60});
   }finally{releaseCanvas(c);}
  };
  await encode('header','header',0,page.height);
  for(const [i,band] of prepared.bands.entries())await encode('rows-'+(i+1),'rows',band.top,band.bottom);
  await encode('totals','totals',0,page.height);
  const overlay=canvas(prepared.image),sourceCanvas=canvas(prepared.source);
  try{
   const ctx=overlay.getContext('2d');if(!ctx)throw new Error('Unable to prepare photo in this browser.');
   ctx.strokeStyle='#b65b12';ctx.lineWidth=Math.max(1,page.width/450);ctx.setLineDash([8,5]);for(const band of prepared.bands.slice(0,-1)){ctx.beginPath();ctx.moveTo(0,band.bottom);ctx.lineTo(page.width,band.bottom);ctx.stroke();}
   let binary='';for(let i=0;i<originalBytes.length;i+=8192)binary+=String.fromCharCode(...originalBytes.subarray(i,i+8192));
   const previewUrl=overlay.toDataURL('image/png'),scanUrl=page.toDataURL('image/png'),cropSourceUrl=sourceCanvas.toDataURL('image/png');
   return {bands:prepared.bands.map(b=>({top:b.top,bottom:b.bottom})),plan:{documentHash,revision:'photo-sections-v1',sections,confirmed:false},previewUrl,scanUrl,cropSourceUrl,sourceWidth:prepared.source.width,sourceHeight:prepared.source.height,originalUrl:URL.createObjectURL(file),originalBase64:btoa(binary),warnings:prepared.flags.map(f=>f.title+': '+f.action),flags:prepared.flags,corners:prepared.corners,rotation:((options.quarterTurns%4)+4)%4};
  }finally{releaseCanvas(overlay);releaseCanvas(sourceCanvas);}
 }finally{releaseCanvas(page);}
}
