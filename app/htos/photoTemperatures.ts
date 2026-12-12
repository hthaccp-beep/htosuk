import type {PreparedPhoto} from './photoPreparation';

/** T1 (12 Dec 2026): a small colour JPEG of each scanned page (cropped and straightened, ink kept) for the AI to read handwritten temperatures. */
const MAX_BASE64 = 700*1024*4/3 - 64;
export const photoPagesKey=(pages:PreparedPhoto[])=>pages.map(p=>p.plan.documentHash).join('|');
export async function pagesForTemperatureReading(pages:PreparedPhoto[]):Promise<{mime:'image/jpeg';base64:string}[]>{
 const out:{mime:'image/jpeg';base64:string}[]=[];
 for(const page of pages.slice(0,3)){
  const img=new Image();img.src=page.cropSourceUrl||page.originalUrl;await img.decode();
  let side=2000,quality=0.8,base64='';
  for(let i=0;i<6;i++){
   const scale=Math.min(1,side/Math.max(img.naturalWidth,img.naturalHeight));
   const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*scale);c.height=Math.round(img.naturalHeight*scale);
   c.getContext('2d')!.drawImage(img,0,0,c.width,c.height);
   base64=c.toDataURL('image/jpeg',quality).split(',')[1]||'';c.width=0;c.height=0;
   if(base64.length<=MAX_BASE64)break;
   side=Math.round(side*0.8);quality=Math.max(0.55,quality-0.08);
  }
  if(base64&&base64.length<=MAX_BASE64)out.push({mime:'image/jpeg',base64});
 }
 return out;
}
/** A handwritten reading for an item whose storage is not set: below -5 °C is taken as frozen, otherwise chilled. Staff can change it. */
export const storageFromReading=(reading:number)=>reading< -5?'FROZEN' as const:'CHILLED' as const;
