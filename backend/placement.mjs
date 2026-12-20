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
    const b=Buffer.alloc(65536);
    size=imageDimensions(b.subarray(0,readSync(fd,b)));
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
 if(preferred&&free(preferred.x,preferred.y))return add(preferred.x,preferred.y);
 if(!existing.length)return add(80,160);
 const top=Math.max(...existing.map(b=>b.y));
 const row=existing.filter(b=>Math.abs(b.y-top)<1);
 const right=Math.max(...row.map(b=>b.x))+430;
 if(row.length<4&&right<=10000&&free(right,top))return add(right,top);
 return add(Math.min(...existing.map(b=>b.x)),Math.max(...existing.map(b=>b.y+b.h))+70);
}
