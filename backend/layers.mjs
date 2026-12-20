import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,rename} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {imageDimensions} from './image-size.mjs';

const run=promisify(execFile);
const root=fileURLToPath(new URL('../',import.meta.url));
let working=false;
export async function separate(dir,image){
 if(!/^\/media\/[a-f0-9-]+\.(png|jpg|webp)$/.test(image))throw Error('请先选择已保存的图片');
 if(working)throw Error('正在处理另一张图片，请稍后重试');
 working=true;
 let temp;
 try{
  temp=await mkdtemp(path.resolve(dir,'layers-'));
  const {stdout}=await run(path.join(root,'.layers/bin/python'),[path.join(root,'backend/layers.py'),path.resolve(dir,image.slice(1)),temp],
   {timeout:90000,env:{...process.env,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',PYTHONDONTWRITEBYTECODE:'1'}});
  const doc=JSON.parse(stdout);
  if(!doc.items.length)return null;
  async function publish(file){
   const url='/media/'+randomUUID()+path.extname(file);
   await rename(path.join(temp,file),path.join(dir,url.slice(1)));
   return url;
  }
  doc.background=await publish('base.jpg');
  if(doc.items.some(i=>i.kind==='text'))doc.type=await publish('type.png');
  for(const i of doc.items){
   if(i.file)i.file=await publish(i.file);
   i.dx=i.dy=0;
   i.scale=1;
   i.visible=true;
  }
  return doc;
 }catch(e){
  console.error('Layer worker',e.code,e.stderr?.slice(-300));
  throw Error('图层分离失败，请稍后重试');
 }finally{
  working=false;
  if(temp)await rm(temp,{recursive:true,force:true});
 }
}

export function editLayers(doc,edits,data){
 if(!doc||!Array.isArray(edits)||edits.length!==doc.items.length)throw Error('图层数量不匹配');
 const items=doc.items.map((item,index)=>{
  const {dx,dy,scale,visible,copy,tint}=edits[index]||{};
  if(![dx,dy,scale].every(Number.isFinite)||Math.abs(dx)>doc.width||Math.abs(dy)>doc.height||scale<.2||scale>3||typeof visible!=='boolean')throw Error('图层位置无效');
  const next={...item,dx,dy,scale,visible};
  if(item.kind==='text'){
   if(typeof copy!=='string'||copy.length>512||!/^#[a-f0-9]{6}$/i.test(tint))throw Error('文字内容无效');
   const {font='sans-serif',weight=0,align='left'}=edits[index];
   if(!['sans-serif','serif','monospace'].includes(font)||![0,400,500,700].includes(weight)||!['left','center','right'].includes(align))throw Error('字体设置无效');
   Object.assign(next,{copy,tint,font,weight,align});
  }
  return next;
 });
 if(typeof data!=='string'||!data.startsWith('data:image/jpeg;base64,'))throw Error('合成图无效');
 const bytes=Buffer.from(data.slice(23),'base64');
 const size=imageDimensions(bytes);
 if(bytes[0]!==255||bytes[1]!==216||size?.width!==doc.width||size.height!==doc.height)throw Error('合成图尺寸不匹配');
 return {layers:{...doc,items},bytes};
}
