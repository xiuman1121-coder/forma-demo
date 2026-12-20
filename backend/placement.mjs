import {height} from '../dist/placement.js';
export {place} from '../dist/placement.js';
import {openSync,readSync,closeSync} from 'node:fs';
import path from 'node:path';
import {imageDimensions} from './image-size.mjs';

export function boxes(project,dir){
 return project.assets.map(a=>{
  const url=a.versions?.at(-1)?.image;
  let size;
  if(dir&&/^\/media\/[\w.-]+$/.test(url)){
   let fd;
   try{
    fd=openSync(path.join(dir,url.slice(1)),'r');
    // JPEG metadata may span several 64 KiB segments before the frame header.
    let b=Buffer.alloc(65536),used=0;
    while(true){
     const n=readSync(fd,b,used,b.length-used);
     if(!n)break;
     used+=n;
     size=imageDimensions(b.subarray(0,used));
     if(size||used>=4194304)break;
     if(used===b.length){const next=Buffer.alloc(used*2);b.copy(next);b=next}
    }
   }catch{}finally{if(fd!==undefined)closeSync(fd)}
  }
  return {x:a.x,y:Math.max(160,a.y),h:height(size)};
 });
}
