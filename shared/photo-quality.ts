/** Problems that make an invoice photo hard to read. Advice only: staff can still upload. */
export type PhotoProblem='DARK'|'BLURRY'|'SHADOW';

export const photoProblemText:Record<PhotoProblem,string>={
 DARK:'it is too dark',
 BLURRY:'it looks blurry',
 SHADOW:'a shadow covers part of the page',
};

/**
 * Checks a small greyscale copy of the photo (values 0–255, row by row).
 * Brightness for darkness, Laplacian variance for blur, and the centre 3×3 regions for shadows.
 */
export function photoProblems(gray:ArrayLike<number>,width:number,height:number):PhotoProblem[]{
 if(width<16||height<16||gray.length<width*height)return [];
 const problems:PhotoProblem[]=[];
 let sum=0;for(let i=0;i<width*height;i++)sum+=gray[i];
 const mean=sum/(width*height);
 if(mean<70)problems.push('DARK');
 let lapSum=0,lapSq=0,n=0;
 for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
  const i=y*width+x,v=4*gray[i]-gray[i-1]-gray[i+1]-gray[i-width]-gray[i+width];
  lapSum+=v;lapSq+=v*v;n++;
 }
 const variance=lapSq/n-(lapSum/n)**2;
 if(variance<30)problems.push('BLURRY');
 // Centre 70% only, so the table or counter around the page does not count as a shadow.
 const x0=Math.floor(width*.15),y0=Math.floor(height*.15),cw=Math.floor(width*.7/3),ch=Math.floor(height*.7/3);
 const cells:number[]=[];
 for(let gy=0;gy<3;gy++)for(let gx=0;gx<3;gx++){
  let s=0,c=0;
  for(let y=y0+gy*ch;y<y0+(gy+1)*ch;y++)for(let x=x0+gx*cw;x<x0+(gx+1)*cw;x++){s+=gray[y*width+x];c++;}
  cells.push(c?s/c:0);
 }
 const bright=Math.max(...cells),dark=Math.min(...cells);
 if(bright>=120&&bright-dark>=70&&!problems.includes('DARK'))problems.push('SHADOW');
 return problems;
}
