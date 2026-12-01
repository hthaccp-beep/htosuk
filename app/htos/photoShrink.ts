/** Phone cameras often save photos over the 3 MB upload limit, or as HEIC on iPhones.
 * Turn such photos into a JPEG that fits, keeping enough detail for the AI to read. */
export const uploadLimitBytes=3*1024*1024;
export function needsPhotoShrink(file:{type:string;size:number}){
 if(!file.type.startsWith('image/'))return false;
 return !['image/jpeg','image/png'].includes(file.type)||file.size>uploadLimitBytes;
}
export async function shrinkPhotoForUpload(file:File):Promise<File>{
 if(!needsPhotoShrink(file))return file;
 let bitmap:ImageBitmap;
 try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});}
 catch{throw new Error('This photo format cannot be opened here. Take the photo again, or save it as JPEG.');}
 try{
  for(const [side,quality] of [[3000,.86],[2600,.82],[2200,.8],[1800,.78]] as const){
   const scale=Math.min(1,side/Math.max(bitmap.width,bitmap.height));
   const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
   try{
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Unable to prepare photo in this browser.');
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
    if(blob&&blob.size>0&&blob.size<=uploadLimitBytes)return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.jpg',{type:'image/jpeg',lastModified:file.lastModified});
   }finally{canvas.width=0;canvas.height=0;}
  }
 }finally{bitmap.close();}
 throw new Error('This photo is too large even after resizing. Take it again a little further from the page.');
}
