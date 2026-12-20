import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {imageDimensions} from './image-size.mjs';
import {boxes,place} from './placement.mjs';

export function layeredCopy(project,dataDir,asset,layers){
 const v=asset.versions.at(-1);
 return {id:randomUUID(),title:asset.title+' · 分层',...place(boxes(project,dataDir),layers.width+':'+layers.height),
  source:{operation:'separate',parentAssetId:asset.id,assetIds:[asset.id],referenceIds:asset.source?.referenceIds||[]},
  versions:[{image:v.image,layer:v.layer,layers,at:new Date().toISOString()}]};
}

export function startCanvasTask({state,dataDir,route,selection,requestId,text,access,split,live}){
 const {persist,rememberCanvas}=access;
 const splitting=route.operation==='split_layers';
 // Resolve only a direct follow-up. Unsent uploads and earlier projects
 // must never supply implicit inputs to a canvas write.
 if(route.operation==='add_to_canvas'&&!selection.length){
  const previous=state.messages.findLast(m=>m.role==='user');
  const job=previous&&state.jobs.find(j=>j.id===previous.jobId);
  const attachments=previous?.attachments||[];
  if(job?.status==='completed'&&job.routingDecision?.operation!=='add_to_canvas'&&
     job.routingDecision?.operation!=='split_layers'&&!job.plan?.items?.length){
   const images=attachments.map(a=>state.uploads.find(u=>u.id===a.id));
   if(images.every(Boolean))selection=[...new Set(images.filter(u=>u.kind==='image').map(u=>u.id))];
  }
 }
 const uploads=selection.map(id=>state.uploads.find(u=>u.id===id&&u.kind==='image'));
 const existing=splitting&&!route.home&&selection.length===1&&state.assets.find(a=>a.id===selection[0]);
 if(!selection.length||route.count!=null&&route.count!==selection.length||!existing&&uploads.some(u=>!u))
  throw Error(splitting?'请选择一张图片再拆分图层。':'请附上要原样放入画布的图片，并确认张数与指令一致。');
 if(route.home&&(state.assets.length||state.jobs.length||state.messages.length||state.uploads.length!==1))throw Error('请在新项目中拆分一张图片');
 if(existing&&(existing.versions.at(-1).layers||existing.versions.at(-1).layer?.text))throw Error('这张作品已有图层，请直接点击画布中的作品编辑。');
 const occupied=boxes(state,dataDir);
 let size;
 const added=existing?[]:uploads.map(u=>{
  size=imageDimensions(readFileSync(path.join(dataDir,u.url.slice(1))));
  return {id:randomUUID(),title:u.label||'原图',...place(occupied,size?size.width+':'+size.height:null),
   source:{operation:'add_to_canvas',referenceIds:[u.id]},versions:[{image:u.url,layer:{text:'',x:8,y:12,size:56,color:'#ffffff'},at:new Date().toISOString()}]};
 });
 const source=existing||added[0];
 if(existing)size=imageDimensions(readFileSync(path.join(dataDir,existing.versions.at(-1).image.slice(1))));
 const startedAt=new Date().toISOString();
 const job={id:randomUUID(),requestId,startedAt,selection,text,status:splitting?'running':'completed',events:[],usage:[],
  routingDecision:{operation:route.operation,source:route.home?'home':'local',allowedEffects:['read','asset_write']}};
 state.assets.push(...added);
 if(added.length)rememberCanvas({ids:added.map(a=>a.id)});
 state.title ||= splitting?'拆分图层 · '+source.title.replace(/\.[^.]+$/,'').slice(0,42):text.slice(0,24);
 state.messages.push({role:'user',jobId:job.id,text,attachments:existing?[{id:source.id,label:source.title,url:source.versions.at(-1).image}]:uploads});
 state.jobs.push(job);
 function finish(message,error){
  job.status=job.technicalStatus=error?'failed':'completed';
  job.finishedAt=new Date().toISOString();
  if(error)job.error=error;
  state.messages.push({role:'assistant',jobId:job.id,text:message});
  persist();
 }
 if(!splitting)return finish('已将 '+added.length+' 张原图放到画布，图片内容保持不变。');
 job.originalId=source.id;
 const image=source.versions.at(-1).image;

 job.slot={...place(boxes(state,dataDir),size?size.width+':'+size.height:null),ratio:size?size.width/size.height:1};
 persist();
 void (async()=>{
  let layers;
  try{layers=await split(dataDir,image)}
  catch(e){if(live()&&!job.cancelled)finish('原图已保留。'+e.message,e.message);return}
  if(!live()||job.cancelled)return;
  if(!layers||!state.assets.includes(source)||source.versions.at(-1).image!==image){
   const reason=layers?'原图已变化，请重新选择。':'未识别到独立主体或文字，请换一张更清晰的图片。';
   return finish('未能拆分图层。'+reason,reason);
  }
  const result=layeredCopy(state,dataDir,source,layers);
  state.assets.push(result);
  rememberCanvas({ids:[result.id]});
  job.resultId=result.id;
  const objects=layers.items.filter(i=>i.kind==='object').length;
  const labels=[objects&&objects+' 个主体',layers.items.length-objects&&(layers.items.length-objects)+' 个文字图层'].filter(Boolean);
  finish('已保留原图，并创建了可编辑副本。拆分出'+labels.join('和')+'，背景单独保留。'+(objects?'可拖动主体调整位置。':'')+(layers.items.length>objects?'双击文字即可修改。':''));
 })();
}
