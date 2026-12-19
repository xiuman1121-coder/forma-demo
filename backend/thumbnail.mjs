import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,rename,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';

const run=promisify(execFile);
const pending=new Map(),waiters=[];
let running=0;
async function render(source,target){
 try{return await readFile(target)}catch(e){if(e.code!=='ENOENT')throw e}
 if(running>=2)await new Promise(resolve=>waiters.push(resolve));
 else running++;
 const temp=target+'.'+randomUUID()+'.jpg';
 try{
  await mkdir(path.dirname(target),{recursive:true,mode:0o700});
  const options={timeout:15000};
  if(process.platform==='darwin'){
   await run('/usr/bin/sips',['-Z','480','-s','format','jpeg','-s','formatOptions','78',source,'--out',temp],options);
  }else{
   await run('python3',['-c',`from PIL import Image, ImageOps
import sys
with Image.open(sys.argv[1]) as im:
 im.thumbnail((480,480))
 im=ImageOps.exif_transpose(im).convert('RGBA')
 out=Image.new('RGB', im.size, 'white')
 out.paste(im,mask=im.getchannel('A'))
 out.save(sys.argv[2],quality=78)`,source,temp],options);
  }
  await rename(temp,target);
  return await readFile(target);
 }finally{
  if(waiters.length)waiters.shift()();else running--;
  await rm(temp,{force:true}).catch(()=>{});
 }
}
export function thumbnail(source){
 const target=path.join(path.dirname(source),'..','thumbnails',path.basename(source)+'.jpg');
 if(!pending.has(target))pending.set(target,render(source,target).finally(()=>pending.delete(target)));
 return pending.get(target);
}
