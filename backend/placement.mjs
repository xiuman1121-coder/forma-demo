import {openSync,readSync,closeSync} from 'node:fs';
import path from 'node:path';
import {imageDimensions} from './image-size.mjs';

function height(size){return size?54+Math.ceil(358*size.height/size.width):691}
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
export function place(existing,ratio,preferred){
 const [w,h]=(ratio||'').split(':').map(Number);
 const tall=height(w&&h?{width:w,height:h}:null);
 const free=(x,y)=>existing.every(b=>Math.abs(x-b.x)>=430||y>=b.y+b.h+70||b.y>=y+tall+70);
 const add=(x,y)=>{existing.push({x,y,h:tall});return {x,y}};
 if(!existing.length&&!preferred)return add(80,160);
 const first=existing.reduce((a,b)=>!a||b.y<a.y||b.y===a.y&&b.x<a.x?b:a,null);
 const left=first?.x??80;
 // Reservations can complete out of order, including the fourth column first.
 if(preferred&&Number.isFinite(preferred.x)&&preferred.y>=160&&Number.isFinite(preferred.y)&&free(preferred.x,preferred.y))return add(preferred.x,preferred.y);
 const top=Math.max(...existing.map(b=>b.y));
 const row=existing.filter(b=>Math.abs(b.y-top)<1);
 const last=Math.round((Math.max(...row.map(b=>b.x))-left)/430);
 if(row.length<4)for(let col=Math.max(0,last+1);col<4;col++){
  const x=left+col*430;
  if(x<=10000&&free(x,top))return add(x,top);
 }
 return add(left,Math.max(...existing.map(b=>b.y+b.h))+70);
}
