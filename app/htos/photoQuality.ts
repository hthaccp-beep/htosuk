import {photoProblems,type PhotoProblem} from '../../shared/photo-quality';

/** Reads a small copy of the photo in the browser. Returns no problems if the browser cannot decode it. */
export async function checkPhotoQuality(file:File):Promise<PhotoProblem[]>{
 if(!/^image\/(jpeg|png|webp)$/.test(file.type)||typeof createImageBitmap!=='function')return [];
 try{
  const bitmap=await createImageBitmap(file);
  const scale=Math.min(1,320/Math.max(bitmap.width,bitmap.height));
  const width=Math.max(1,Math.round(bitmap.width*scale)),height=Math.max(1,Math.round(bitmap.height*scale));
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');if(!ctx)return [];
  ctx.drawImage(bitmap,0,0,width,height);bitmap.close?.();
  const rgba=ctx.getImageData(0,0,width,height).data,gray=new Uint8ClampedArray(width*height);
  for(let i=0;i<gray.length;i++)gray[i]=Math.round(.299*rgba[i*4]+.587*rgba[i*4+1]+.114*rgba[i*4+2]);
  return photoProblems(gray,width,height);
 }catch{return [];}
}
