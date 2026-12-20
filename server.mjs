import {cropGrid} from './backend/crop.mjs';
import {boxes,place} from './backend/placement.mjs';
import {unlinkSync} from 'node:fs';
import {routeRequest} from './backend/routing.mjs';
import {startCanvasTask,layeredCopy} from './backend/local-canvas.mjs';
import {separate,editLayers} from './backend/layers.mjs';

import {whiteProductPlan} from './backend/white-product.mjs';
import {gzip} from 'node:zlib';
import {configureNetwork,providerFetch} from './backend/network.mjs';
import {resolveChoice} from './backend/choices.mjs';
import {reviewer} from './backend/review.mjs';
import {projectStore,blank} from './backend/projects.mjs';
import {thumbnail} from './backend/thumbnail.mjs';
import {readFile} from 'node:fs/promises';
import http from 'node:http';
import {readFileSync,writeFileSync,mkdirSync,statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {Budget,readEnv,readJSON,writeJSON,validateLayer,versionAsset} from './backend/core.mjs';
import {runTask,deliveryStatus,revisePlan} from './backend/task.mjs';
import {createDebugTrace} from './backend/debug-trace.mjs';
import {ensureCreativeTasks} from './backend/task-context.mjs';
import {resolvePendingAction,transitionPendingAction} from './backend/pending-action.mjs';
import {zipFiles} from './backend/zip.mjs';
import {createAuth,loginPage,escapeHtml} from './backend/auth.mjs';
const defaultBase=path.dirname(fileURLToPath(import.meta.url));
export function createApp({base=defaultBase,dataDir=path.join(base,'.private'),env=readEnv(path.join(base,'.env.local')),port=4173,fetcher=fetch,split=separate}={}){
const root=path.join(base,'dist'),controllers=new Map();
mkdirSync(path.join(dataDir,'media'),{recursive:true});
const budget=new Budget(path.join(dataDir,'budget.json'),8000);
const review=reviewer({dataDir,env,budget,fetcher});
const auth=createAuth(env),publicOrigin=String(env.FORMA_PUBLIC_ORIGIN||'').replace(/\/$/,'');
if(publicOrigin&&(!publicOrigin.startsWith('https://')||!auth.enabled))throw Error('公网访问必须配置 HTTPS 地址、固定账号、密码哈希和会话密钥');
const loginAttempts=new Map();
const store=projectStore(dataDir);
let revision=randomUUID();
for(const state of store.live()){
 const before=JSON.stringify(state);
 state.version ||= randomUUID();
 ensureCreativeTasks(state);
for(const job of state.jobs)if(job.status==='running'||job.status==='pending'&&!job.finishedAt){for(const item of job.plan?.items||[])if(item.status==='running')item.status='pending';job.delivery=deliveryStatus(job);job.status=job.delivery.delivered?'partial':'failed';job.error='服务重启，任务已停止。不会自动重试。';const task=state.creativeTasks.find(item=>item.id===job.creativeTaskId);if(task)task.status=job.status;if(job.pendingActionId){const {action}=resolvePendingAction(state,job.pendingActionId);if(action)transitionPendingAction(action,'failed',job.id,{reason:'server_restarted'})}}
  state.removedAssets ||= [];
 // Migrate deletes saved before generation undo was added.
 state.canvasUndo ??= [...new Set(state.removedAssets.map(entry=>entry.group))].map(group=>({group}));
 state.canvasRedo ||= [];
 for(const j of state.jobs){
  for(const i of j.plan?.items||[]){
   if(i.pendingFile){
    const {asset,size}=i.pendingFile;
    const url=asset.versions[0].image;
    if(j.error?.startsWith('服务重启')&&asset.source.jobId===j.id&&asset.source.planItemId===i.id&&!state.assets.some(a=>a.id===asset.id)&&/^\/media\/[a-f0-9-]+\.(png|jpg)$/.test(url)&&statSync(path.join(dataDir,url.slice(1)),{throwIfNoEntry:false})?.size===size)state.assets.push(asset);
    delete i.pendingFile;
   }
   if(i.repair?.status==='running')i.repair.status='failed';
   if(i.review?.status==='checking')i.review={status:'unavailable',summary:'服务重启，检查未完成'};
   const saved=state.assets.find(a=>a.source?.jobId===j.id&&a.source.planItemId===i.id);
   if(saved&&i.status!=='completed'&&j.error?.startsWith('服务重启')){i.status='completed';i.assetId=saved.id}
  }
  if(j.error?.startsWith('服务重启')){
   if(j.routingDecision?.operation==='split_layers'&&!state.messages.some(m=>m.jobId===j.id&&m.role==='assistant'))state.messages.push({role:'assistant',jobId:j.id,text:'拆分因服务重启中断，原图已保留。请在画布上重新拆分。'});
   j.delivery=deliveryStatus(j);
   if(j.delivery.delivered){
    j.status=j.delivery.planned===j.delivery.delivered?'completed':'partial';
    j.technicalStatus=j.status;
    if(!state.messages.some(m=>m.role==='assistant'&&m.jobId===j.id))state.messages.push({role:'assistant',jobId:j.id,text:'服务重启后已恢复 '+j.delivery.delivered+' 张作品，未自动重试。'});
   }
  }
 }
 if(before!==JSON.stringify(state))store.save(state);
}
const timestamp=value=>{const parsed=Date.parse(value||'');return Number.isFinite(parsed)?parsed:0};
const lastConversationAt=project=>(project.jobs||[]).reduce((latest,job)=>Math.max(latest,timestamp(job.startedAt)),timestamp(project.createdAt));
const orderedProjects=()=>store.live().filter(p=>p.messages?.length||p.uploads?.length||p.assets?.length).sort((a,b)=>lastConversationAt(b)-lastConversationAt(a)||a.id.localeCompare(b.id));
function access(state){
const persist=()=>{state.version=randomUUID();store.save(state);revision=randomUUID()};
function rememberCanvas(entry){
 state.canvasUndo.push(entry);
 state.canvasRedo=[];
}
function recordGeneration(job){
 const ids=state.assets.filter(asset=>asset.source?.jobId===job.id).map(asset=>asset.id);
 if(ids.length)rememberCanvas({ids});
}
// A history entry describes the next action. Its inverse goes on the opposite stack.
function applyCanvas({ids,group,positions}){
 if(positions){
  if(!Array.isArray(positions)||!positions.length||positions.length>state.assets.length)throw Error('位置无效');
  const assets=new Map(state.assets.map(a=>[a.id,a])),seen=new Set();
  const inverse=positions.map(({id,x,y})=>{
   const a=assets.get(id);
   if(!a||seen.has(id)||![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=100000))throw Error('位置无效');
   seen.add(id);
   return {id,x:a.x,y:a.y};
  });
  for(const {id,x,y} of positions)Object.assign(assets.get(id),{x,y});
  return {positions:inverse};
 }
 if(ids){
  const chosen=new Set(ids);
  if(!Array.isArray(ids)||!ids.length||chosen.size!==ids.length||ids.some(id=>typeof id!=='string'||!state.assets.some(asset=>asset.id===id)))throw Error('所选作品无效');
  const removedGroup=randomUUID();
  for(const [index,asset] of state.assets.entries())if(chosen.has(asset.id))state.removedAssets.push({group:removedGroup,index,asset});
  state.assets=state.assets.filter(asset=>!chosen.has(asset.id));
  return {group:removedGroup};
 }
 const restored=state.removedAssets.filter(entry=>entry.group===group).sort((a,b)=>a.index-b.index);
 if(!restored.length)throw Error('找不到要恢复的作品');
 for(const entry of restored)state.assets.splice(entry.index,0,entry.asset);
 state.removedAssets=state.removedAssets.filter(entry=>entry.group!==group);
 return {ids:restored.map(entry=>entry.asset.id)};
}
const snapshot=(current=state)=>({revision,readOnly:current!==state,ownerId:state.id,backgroundBusy:state.jobs.some(j=>j.status==='running'),project:Object.fromEntries(Object.entries(current).filter(([k])=>!['archived','trash','removedAssets','canvasUndo','canvasRedo'].includes(k))),projects:orderedProjects().map(p=>({id:p.id,running:p.jobs.some(j=>j.status==='running'),title:p.title||'未命名项目',cover:p.assets?.at(-1)?.versions.at(-1)?.image||p.uploads?.find(u=>u.previewUrl||u.url)?.previewUrl||p.uploads?.find(u=>u.url)?.url,createdAt:p.createdAt||p.jobs?.[0]?.startedAt||p.assets?.[0]?.versions?.[0]?.at||null})),undoAssetsAvailable:!!state.canvasUndo.at(-1)?.group,canUndoCanvas:!!state.canvasUndo.length,canRedoCanvas:!!state.canvasRedo.length,budget:budget.snapshot(),configured:{brain:!!env.ZHIPU_API_KEY,image:!!env.ARK_API_KEY}});
return {persist,rememberCanvas,applyCanvas,recordGeneration,snapshot};
}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.zip':'application/zip'};
async function body(req){let data='';for await(const chunk of req){data+=chunk;if(data.length>32*1024*1024)throw Error('文件过大，图片请小于 8 MB')}let parsed;try{parsed=JSON.parse(data||'{}')}catch{throw Error('请求 JSON 格式无效')}if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('请求 JSON 必须是对象');return parsed}
async function rawBody(req,limit){const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>limit)throw Error('图片请小于 8 MB');chunks.push(chunk)}return Buffer.concat(chunks,length)}
function validImage(bytes,type){return type==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):type==='image/jpeg'?bytes[0]===255&&bytes[1]===216:type==='image/webp'&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'}
const server=http.createServer(async(req,res)=>{
 const json=(status,obj)=>{
  const body=JSON.stringify(obj);
  const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',Vary:'Accept-Encoding'};
  if(body.length>8192&&/(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding']||'')){
   gzip(body,{level:2},(error,data)=>{
    if(res.destroyed)return;
    if(!error)headers['Content-Encoding']='gzip';
    res.writeHead(status,headers);res.end(error?body:data);
   });
   return;
  }
  res.writeHead(status,headers);res.end(body);
 };
 try{
  const allowedOrigins=[`http://127.0.0.1:${port}`,`http://localhost:${port}`,...(publicOrigin?[publicOrigin]:[])];
  if(!allowedOrigins.some(origin=>new URL(origin).host===req.headers.host))return json(403,{error:'访问域名不允许'});
  if(req.headers.origin&&!allowedOrigins.includes(req.headers.origin))return json(403,{error:'来源不允许'});
  const url=new URL(req.url,'http://localhost'),p=decodeURIComponent(url.pathname);
  const secure=Boolean(publicOrigin&&req.headers.host===new URL(publicOrigin).host);
  if(auth.enabled){
   if(p==='/login'&&req.method==='GET'){
    if(auth.verify(req)){res.writeHead(303,{Location:'/studio','Cache-Control':'no-store'});return res.end()}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(loginPage(url.searchParams.has('expired')?'登录已过期，请重新登录':''));
   }
   if(p==='/login'&&req.method==='POST'){
    if(req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded')return json(415,{error:'表单格式无效'});
    let input='';for await(const chunk of req){input+=chunk;if(input.length>4096)return json(413,{error:'请求过大'})}
    const key=req.socket.remoteAddress||'unknown',now=Date.now();let attempts=(loginAttempts.get(key)||[]).filter(time=>now-time<15*60*1000);
    if(attempts.length>=8)return json(429,{error:'尝试次数过多，请稍后再试'});
    const form=new URLSearchParams(input);
    if(auth.checkPassword(form.get('email')||'',form.get('password')||'')){loginAttempts.delete(key);res.writeHead(303,{Location:'/studio','Set-Cookie':auth.issue(secure),'Cache-Control':'no-store'});return res.end()}
    attempts.push(now);loginAttempts.set(key,attempts);res.writeHead(401,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(loginPage('邮箱或密码不正确'));
   }
   if(!auth.verify(req)){
    if(p.startsWith('/api/')||p.startsWith('/media/'))return json(401,{error:'请先登录'});
    res.writeHead(303,{Location:'/login','Cache-Control':'no-store'});return res.end();
   }
   if(p==='/logout'&&req.method==='POST'){res.writeHead(303,{Location:'/login','Set-Cookie':auth.clear(secure),'Cache-Control':'no-store'});return res.end()}
  }
  if(p==='/api/image-prompt'&&req.method==='GET'){
   const owner=store.find(url.searchParams.get('project'));
   const job=owner?.jobs?.find(j=>j.id===url.searchParams.get('job'));
   const item=job?.plan?.items?.find(i=>i.id===url.searchParams.get('item'));
   if(!item||!/^[a-f0-9-]+$/i.test(job.id))return json(404,{error:'找不到对应作品'});
   const record=readJSON(path.join(dataDir,'audit',job.id+'.json'),null);
   const entry=record?.jobId===job.id&&record.projectId===owner.id&&record.entries?.find(e=>e.type==='image_request'&&e.planItemId===item.id);
   if(!entry?.prompt)return json(404,{error:'本张没有可用的提示词记录'});
   return json(200,{prompt:entry.prompt});
  }
  if(p==='/api/state'&&req.method==='GET'){
   const view=url.searchParams.get('view');
   const state=url.searchParams.has('project')?store.find(url.searchParams.get('project')):store.current;
   if(!state)return json(404,{error:'项目不存在'});
   const {snapshot}=access(state);
   const current=view?store.find(view):state;
   if(!current)return json(404,{error:'项目不存在'});
   if(url.searchParams.get('since')===revision){res.writeHead(204,{'Cache-Control':'no-store'});return res.end()}
   return json(200,snapshot(current));
  }
  if(p==='/api/upload-image'&&req.method==='POST'){
   const state=store.find(req.headers['x-forma-project-id']);
   if(!state)return json(409,{error:'项目已变化'});
   const {persist,snapshot}=access(state);
   if(req.headers['content-type']!=='application/octet-stream')return json(415,{error:'图片上传格式无效'});
   if(state.jobs.some(j=>j.status==='running'))return json(409,{error:'任务执行中，请稍后添加图片'});
   if(req.headers['x-forma-project-id']!==state.id)return json(409,{error:'项目已切换，请刷新后重试'});
   const type=req.headers['x-forma-image-type'],previewLength=Number(req.headers['x-forma-preview-bytes']);
   if(!['image/png','image/jpeg','image/webp'].includes(type)||!Number.isSafeInteger(previewLength)||previewLength<0||previewLength>1024*1024)return json(400,{error:'图片格式无效'});
   const raw=await rawBody(req,9*1024*1024),bytes=raw.subarray(previewLength);
   if(store.find(state.id)!==state||state.jobs.some(j=>j.status==='running'))return json(409,{error:'项目状态已变化，请重新上传'});
   const uploaded=u=>json(200,req.headers['x-forma-compact']==='1'?{upload:u,uploadedId:u.id,version:state.version,uploadCount:state.uploads.length}:{...snapshot(),uploadedId:u.id});
   if(bytes.length<12||bytes.length>8*1024*1024||!validImage(bytes,type))return json(400,{error:'图片大小或格式无效'});
   const preview=raw.subarray(0,previewLength);
   if(previewLength&&!(preview[0]===255&&preview[1]===216))return json(400,{error:'预览图片格式无效'});
   const hash=createHash('sha256').update(bytes).digest('hex'),existing=state.uploads.find(u=>u.hash===hash);
   if(existing)return uploaded(existing);
   const label=decodeURIComponent(String(req.headers['x-forma-file-name']||'参考图')).slice(0,120);
   const name=randomUUID()+'.'+({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[type]);
   writeFileSync(path.join(dataDir,'media',name),bytes,{mode:0o600});
   const upload={id:randomUUID(),kind:'image',hash,label,role:'reference',url:'/media/'+name};
   if(previewLength){const previewName=randomUUID()+'.jpg';writeFileSync(path.join(dataDir,'media',previewName),preview,{mode:0o600});upload.previewUrl='/media/'+previewName}
   state.uploads.push(upload);persist();return uploaded(upload);
  }
  if(p.startsWith('/api/')&&req.method==='POST'){
   if(!req.headers['content-type']?.startsWith('application/json'))return json(415,{error:'需要 JSON'});
   const b=await body(req);
   if(publicOrigin&&!b.projectId&&p!=='/api/open')return json(409,{error:'请刷新后再操作当前项目'});
   const state=b.projectId?store.find(b.projectId):store.current;
   if(!state)return json(409,{error:'项目已变化，请刷新后重试'});
   const {persist,rememberCanvas,applyCanvas,recordGeneration,snapshot}=access(state);
   const active=state.jobs.find(j=>j.status==='running');
   if(b.expectedVersion&&b.expectedVersion!==state.version&&!['/api/cancel','/api/open','/api/new'].includes(p))return json(409,{error:'项目有新变化，已保留你的输入，请更新后再试'});
   if(p==='/api/cancel'){
    if(active?.routingDecision?.operation==='split_layers'&&(!b.jobId||b.jobId===active.id)){
     active.cancelled=true;active.status='cancelled';active.finishedAt=new Date().toISOString();
     state.messages.push({role:'assistant',jobId:active.id,text:'已停止拆分，原图保留在画布上。'});
     persist();return json(200,snapshot());
    }
    if(active&&(!b.jobId||b.jobId===active.id)){active.cancelled=true;recordGeneration(active);for(const item of active.plan?.items||[])if(item.status==='running')item.status='pending';active.delivery=deliveryStatus(active);active.status=active.delivery.delivered?'partial':'cancelled';active.finishedAt=new Date().toISOString();const task=state.creativeTasks.find(item=>item.id===active.creativeTaskId);if(task)task.status=active.status;controllers.get(active.id)?.abort();if(active.pendingActionId){const {action}=resolvePendingAction(state,active.pendingActionId);if(action)transitionPendingAction(action,'failed',active.id,{reason:'cancelled'})}state.messages.push({role:'assistant',text:active.delivery.delivered?`已停止，已保存 ${active.delivery.delivered}/${active.delivery.planned} 张作品。`:'已停止。你可以修改需求后继续。',jobId:active.id});persist()}
    return json(200,snapshot());
   }
   if(p==='/api/new'||p==='/api/open'){
    const target=p==='/api/new'?blank():store.find(b.id);
    if(!target)return json(404,{error:'项目不存在'});
    store.open(target);revision=randomUUID();return json(200,access(target).snapshot());
   }
   if(p==='/api/rename'){
    const target=store.find(b.id);
    if(!target)return json(404,{error:'项目不存在'});
    const title=typeof b.title==='string'?b.title.trim():'';
    if(!title||title.length>80||/[\x00-\x1f]/.test(title))return json(400,{error:'请输入 1 至 80 个字符的项目名'});
    if((target.title||'')!==b.previousTitle)return json(409,{error:'项目名已被更新，请重新打开重命名窗口'});
    target.title=title;
    access(target).persist();
    return json(200,snapshot());
   }
   if(p==='/api/delete'){
    const target=store.find(b.id);
    if(!target)return json(404,{error:'项目不存在'});
    if(target.jobs.some(j=>j.status==='running'||j.plan?.items?.some(i=>i.review?.status==='checking')))return json(409,{error:'这个项目仍在创作，请先停止任务'});
    store.remove(target);revision=randomUUID();
    return json(200,{...access(target===state?store.current:state).snapshot(),deletedProjectId:b.id});
   }
   if(p==='/api/restore'){
    const target=store.projects.get(b.id);if(!target?.deletedAt)return json(404,{error:'待恢复项目不存在'});
    store.restore(target);revision=randomUUID();return json(200,snapshot());
   }
   if(['/api/move-assets','/api/remove-assets','/api/undo-assets','/api/undo-canvas','/api/redo-canvas'].includes(p)){
    if(active)return json(409,{error:'请等待当前创作完成后再操作画布'});
    if(b.projectId!==state.id)return json(409,{error:'请刷新当前项目后再操作'});
    if(p==='/api/move-assets'){
     if(!Array.isArray(b.positions))throw Error('位置无效');
     rememberCanvas(applyCanvas({positions:b.positions}));
    }else if(p==='/api/remove-assets'){
     if(!Array.isArray(b.ids))throw Error('所选作品无效');
     rememberCanvas(applyCanvas({ids:b.ids}));
    }else{
     const redo=p==='/api/redo-canvas';
     const from=redo?state.canvasRedo:state.canvasUndo,to=redo?state.canvasUndo:state.canvasRedo;
     const entry=from.at(-1);
     if(!entry||p==='/api/undo-assets'&&!entry.group)return json(409,{error:'没有可恢复的操作'});
     to.push(applyCanvas(entry));from.pop();
    }
    persist();return json(200,snapshot());
   }
   if(p==='/api/run'||p==='/api/continue-plan'||p==='/api/white-product'||p==='/api/split-upload'){
    const route=routeRequest(p,b);
    if(route.home){
     b.text='请保留上传的原图，拆分图层并创建一张可编辑副本。';
     b.selection=[b.photoId];delete b.answer;
    }
    let productPhoto;
    if(route.operation==='white_product'){
     if(!b.requestId||typeof b.requestId!=='string')return json(400,{error:'缺少请求编号'});
     if(state.jobs.some(j=>j.requestId===b.requestId))return json(200,snapshot());
     productPhoto=state.uploads.find(u=>u.id===b.photoId&&u.kind==='image');
     if(!productPhoto||state.uploads.length!==1||state.jobs.length||state.assets.length||state.messages.length)return json(400,{error:'请在独立项目中选择一张商品照片'});
     b.text='将随手拍的商品精修为一张 1:1 电商白底图，去除手部和杂物，保留商品原貌。';
     b.selection=[productPhoto.id];delete b.answer;
    }
    const previousPlan=route.operation==='continue_plan'?state.jobs.find(j=>j.id===b.jobId&&j.plan?.items?.some(i=>i.status!=='completed')):null;
    if(p==='/api/continue-plan'&&!previousPlan)throw Error('没有待继续的交付计划');
    if(previousPlan&&b.requestId&&state.jobs.some(job=>job.requestId===b.requestId))return json(200,snapshot());
    if(previousPlan&&state.jobs.some(j=>j.plan?.revisionOf===previousPlan.id))return json(409,{error:'该计划已继续，请刷新后查看最新进度'});
    if(previousPlan&&b.itemId!==undefined&&(!b.itemId||!previousPlan.plan.items.some(item=>item.id===b.itemId&&item.status!=='completed')))throw Error('这张图无需重试');
    if(previousPlan){b.text=previousPlan.text;b.selection=previousPlan.selection;b.requestId=b.requestId||randomUUID()}
    const previous=state.jobs.find(j=>j.requestId===b.requestId);if(previous)return json(200,snapshot());
    if(active)return json(409,{error:'请等待当前任务结束'});
    const verified=b.answer&&!previousPlan?resolveChoice(state,b.answer):null;
    if(verified)Object.assign(b,verified);
    if(typeof b.text!=='string'||!b.text.trim()||b.text.length>6000||typeof b.requestId!=='string')throw Error('需求格式无效');
    const supplied=Array.isArray(b.selection)?[...new Set(b.selection)]:[];
    if(supplied.some(id=>!state.uploads.some(u=>u.id===id)&&!state.assets.some(a=>a.id===id)))throw Error('参考素材不存在，请重新添加');
    if(!previousPlan&&[...b.text.matchAll(/@图片(\d+)/g)].some(([,n])=>!supplied[Number(n)-1]))return json(400,{error:'引用的图片编号不存在，请用 @ 重新选择。'});
    const selection=supplied;
    if(['add_to_canvas','split_layers'].includes(route.operation)){
     startCanvasTask({state,dataDir,route,selection,text:b.text,requestId:b.requestId,split,
      access:{persist,rememberCanvas},live:()=>server.listening&&store.find(state.id)===state});
     return json(route.operation==='split_layers'?202:200,snapshot());
    }
    if(!env.ZHIPU_API_KEY)return json(400,{error:'尚未配置智谱 API Key'});

    const job={startedAt:new Date().toISOString(),id:randomUUID(),requestId:b.requestId,text:b.text,explicitSelection:[...(previousPlan?.explicitSelection||selection)],selection,status:'pending',events:[],usage:[],technicalStatus:'pending',qualityStatus:'not_evaluated'};
    if(verified){job.confirmedChoice=verified.confirmedChoice;state.jobs.at(-1).choice.picked=b.answer.id}
    if(productPhoto){
     productPhoto.role='product';
     state.title='商品白底图 · '+productPhoto.label.replace(/\.[^.]+$/,'').slice(0,30);
     job.plan=whiteProductPlan(productPhoto);
    }
    if(previousPlan){job.plan=revisePlan(previousPlan.plan,[],previousPlan.id);
     if(b.itemId){
      job.retryItemId=b.itemId;
      job.plan.items=job.plan.items.map((item,i)=>item.id===b.itemId?item:structuredClone(previousPlan.plan.items[i]));
     }
     job.creativeTaskId=previousPlan.creativeTaskId||null;}
    state.title ||= b.text.slice(0,24);state.messages.push({role:'user',text:previousPlan?(job.retryItemId?'重试第 '+job.plan.items.find(i=>i.id===job.retryItemId).order+' 张':'继续完成交付计划'):verified?.confirmedChoice.label||b.text,jobId:job.id,attachments:previousPlan?[]:supplied.map(id=>state.uploads.find(u=>u.id===id)||{id,url:state.assets.find(a=>a.id===id).versions.at(-1).image,label:state.assets.find(a=>a.id===id).title})});state.jobs.push(job);persist();
    const auditFile=path.join(dataDir,'audit',`${job.id}.json`);
    mkdirSync(path.dirname(auditFile),{recursive:true,mode:0o700});
    const auditRecord={jobId:job.id,projectId:state.id,taskType:null,selectedIds:selection,startedAt:job.startedAt,entries:[]};
    const scrub=value=>{if(typeof value==='string')return value.replaceAll(env.ZHIPU_API_KEY||'__NO_ZHIPU_KEY__','[已隐藏]').replaceAll(env.ARK_API_KEY||'__NO_ARK_KEY__','[已隐藏]').replace(/data:image\/[^;\s]+;base64,[A-Za-z0-9+/=]+/g,'[图片数据已隐藏]');if(Array.isArray(value))return value.map(scrub);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!/(authorization|api.?key|b64_json)/i.test(key)).map(([key,item])=>[key,scrub(item)]));return value};
    const audit=(type,detail={})=>{auditRecord.entries.push({type,at:new Date().toISOString(),...scrub(detail)});writeJSON(auditFile,auditRecord)};
    const trace=createDebugTrace({dataDir,jobId:job.id,projectId:state.id,env});
    audit('task_started',{requestId:job.requestId});
    trace('task_started',{requestId:job.requestId,selection:job.selection,text:job.text,continuedPlanId:previousPlan?.id||null});
    const emit=(type,text,detail={})=>{job.events.push({type,text,...detail,at:new Date().toISOString()});persist()};
    const controller=new AbortController();controllers.set(job.id,controller);
    job.status='running';persist();
    runTask({project:state,job,env,budget,dataDir,emit,persist,fetcher:providerFetch(fetcher,trace,'creation'),signal:controller.signal,audit,trace}).then(text=>{if(job.cancelled)return;job.delivery=deliveryStatus(job);state.messages.push({role:'assistant',text,jobId:job.id});job.status=job.needsInput?'pending':job.plan?.items.length?job.technicalStatus:'completed'}).catch(e=>{if(job.cancelled)return;job.delivery=deliveryStatus(job);const imageSaved=job.delivery.delivered||state.assets.some(asset=>asset.source?.jobId===job.id&&asset.versions.some(version=>typeof version.image==='string'&&version.image.startsWith('/media/')));job.status=imageSaved?'partial':'failed';job.technicalStatus=job.status;job.error=e.message;const task=state.creativeTasks.find(item=>item.id===job.creativeTaskId);if(task)task.status=job.status;if(job.pendingActionId){const {action}=resolvePendingAction(state,job.pendingActionId);if(action)transitionPendingAction(action,imageSaved?'completed':'failed',job.id,{resultAssetId:state.assets.find(asset=>asset.source?.jobId===job.id)?.id||null,reason:imageSaved?null:e.message})}state.messages.push({role:'assistant',text:imageSaved?job.delivery.planned?`部分作品已保存到画布，后续处理暂时中断。${job.delivery.delivered}/${job.delivery.planned} 张已交付。`:'图片已生成并保存，后续处理暂时中断。你可以在画布上查看或导出作品。':e.name==='TimeoutError'?'处理时间较长，本次已暂停。你可以稍后继续。':e.message,jobId:job.id})}).finally(()=>{if(!job.cancelled)recordGeneration(job);job.finishedAt=new Date().toISOString();controllers.delete(job.id);audit('task_finished',{taskType:job.taskType||null,status:job.status,technicalStatus:job.technicalStatus,delivery:job.delivery,error:job.error||null});trace('task_finished',{status:job.status,technicalStatus:job.technicalStatus,creativeTaskId:job.creativeTaskId||null,delivery:job.delivery,error:job.error||null,usage:job.usage});
     if(fetcher===fetch||env.FORMA_VISUAL_REVIEW==='1')review(state,job,()=>{if(server.listening&&store.find(state.id)===state){if(job.plan.items.some(i=>i.repair?.status==='accepted'))state.version=randomUUID();store.save(state);revision=randomUUID()}},trace);
     persist()});
    return json(202,snapshot());
   }
   if(p==='/api/crop-grid'){
    if(active||b.expectedVersion!==state.version||b.projectId!==state.id)return json(409,{error:'请等待画布更新后重试'});
    const asset=state.assets.find(a=>a.id===b.id),v=asset?.versions.at(-1);
    if(!v||v.layer?.text)return json(400,{error:'请选择已合成的图片'});
    const {rows,cols}=b;
    if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||cols<1||rows*cols<2||rows*cols>24)return json(400,{error:'每次可切 2 至 24 张'});
    const tiles=await cropGrid({dataDir,url:v.image,rows,cols,signal:AbortSignal.timeout(60000)});
    if(store.find(state.id)!==state||state.version!==b.expectedVersion){
     for(const tile of tiles)try{unlinkSync(path.join(dataDir,tile.url.slice(1)))}catch{}
     return json(409,{error:'画布已变化，请重新切图'});
    }
    const occupied=boxes(state,dataDir);
    const added=tiles.map(t=>({
     id:randomUUID(),title:`第 ${t.row} 行 · 第 ${t.col} 列`,...place(occupied,t.width+':'+t.height),
     source:{operation:'crop_grid',row:t.row,col:t.col,assetIds:[asset.id],parentAssetId:asset.id,referenceIds:asset.source?.referenceIds||[]},
     versions:[{image:t.url,layer:{text:'',x:8,y:12,size:56,color:'#ffffff'},at:new Date().toISOString()}]
    }));
    const ids=added.map(a=>a.id);
    state.assets.push(...added);
    rememberCanvas({ids});persist();
    return json(200,{...snapshot(),croppedIds:ids});
   }
   if(p==='/api/separate'||p==='/api/save-layers'){
    if(active||b.expectedVersion!==state.version||b.projectId!==state.id)return json(409,{error:'请等待画布更新后重试'});
    const asset=state.assets.find(a=>a.id===b.id);
    const v=asset?.versions.at(-1);
    if(!v)throw Error('作品不存在');
    let result=asset;
    if(p==='/api/separate'){
     if(v.layers||v.layer?.text)throw Error('该作品已有编辑图层');
     const layers=await split(dataDir,v.image);
     if(!layers)throw Error('未识别到独立主体或文字，请选择主体更清晰的作品');
     if(store.find(state.id)!==state||state.version!==b.expectedVersion)return json(409,{error:'画布已变化，请重新分离'});
     result=layeredCopy(state,dataDir,asset,layers);
     state.assets.push(result);
     rememberCanvas({ids:[result.id]});
    }else{
     const {layers,bytes}=editLayers(v.layers,b.edits,b.data);
     const image='/media/'+randomUUID()+'.jpg';
     writeFileSync(path.join(dataDir,image.slice(1)),bytes,{mode:0o600});
     versionAsset(asset,{layers,image});
    }
    const previousRevision=revision;
    persist();
    if(p==='/api/save-layers'&&b.compact===true)return json(200,{previousRevision,revision,version:state.version,saved:asset.versions.at(-1)});
    return json(200,{...snapshot(),layerAssetId:result.id});
   }
   if(p==='/api/export'){
    const asset=state.assets.find(a=>a.id===b.id);if(!asset)throw Error('作品不存在');
    if(typeof b.data!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(b.data))throw Error('导出格式无效');
    const bytes=Buffer.from(b.data.split(',')[1],'base64');if(bytes.length>24*1024*1024||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('导出文件无效');
    const name=randomUUID()+'.png';writeFileSync(path.join(dataDir,'media',name),bytes,{mode:0o600});return json(200,{url:'/media/'+name+'?download=1'});
   }
   if(p==='/api/export-selection'){
    if(!Array.isArray(b.files)||b.files.length<2||b.files.length>30)throw Error('请选择 2 至 30 张作品下载');
    const seen=new Set(),files=[];let totalBytes=0;
    for(const item of b.files){
     if(!item||!state.assets.some(a=>a.id===item.id)||seen.has(item.id))throw Error('所选作品无效');seen.add(item.id);
     const match=typeof item.url==='string'&&item.url.match(/^\/media\/([a-f0-9-]+\.png)\?download=1$/);if(!match)throw Error('导出图片无效');
     const name=String(item.name||'').slice(0,120);if(!name.endsWith('.png')||/[\\/\0]/.test(name))throw Error('下载文件名无效');
     const data=readFileSync(path.join(dataDir,'media',match[1]));totalBytes+=data.length;if(totalBytes>120*1024*1024)throw Error('所选图片过大，请分批下载');files.push({name,data});
    }
    const bytes=Buffer.from(await zipFiles(files).arrayBuffer()),name=randomUUID()+'.zip';writeFileSync(path.join(dataDir,'media',name),bytes,{mode:0o600});return json(200,{url:'/media/'+name+'?download=1'});
   }
   if(active)return json(409,{error:'任务执行中，请稍后编辑'});
   if(p==='/api/upload'&&b.kind==='document'){
    if(typeof b.text!=='string'||b.text.length>30000||!b.text.trim())throw Error('文字文件需在 3 万字以内');
    if(!/\.(txt|md)$/i.test(b.label||''))throw Error('支持 TXT、Markdown 文字文件');
    const hash=createHash('sha256').update(b.text).digest('hex');const existing=state.uploads.find(u=>u.hash===hash);
    const upload=existing||{id:randomUUID(),kind:'document',label:String(b.label).slice(0,120),text:b.text,hash};if(!existing)state.uploads.push(upload);persist();return json(200,{...snapshot(),uploadedId:upload.id});
   }else if(p==='/api/role'){
    const upload=state.uploads.find(u=>u.id===b.id&&u.kind==='image');if(!upload)throw Error('图片素材不存在');
    if(!['product','style','reference'].includes(b.role))throw Error('素材角色无效');
    upload.role=b.role;persist();return json(200,snapshot());
   }else if(p==='/api/upload'){
    const m=typeof b.data==='string'&&b.data.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);if(!m)throw Error('只支持 PNG、JPG、WebP');
    const bytes=Buffer.from(m[2],'base64');if(bytes.length>8*1024*1024||bytes.length<12)throw Error('图片大小无效');
    const valid=m[1]==='png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):m[1]==='jpeg'?bytes[0]===255&&bytes[1]===216:bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';if(!valid)throw Error('图片格式无效');
    const hash=createHash('sha256').update(bytes).digest('hex');const existing=state.uploads.find(u=>u.hash===hash||u.url&&createHash('sha256').update(readFileSync(path.join(dataDir,u.url.slice(1)))).digest('hex')===hash);if(existing){persist();return json(200,{...snapshot(),uploadedId:existing.id})}
    const name=randomUUID()+'.'+(m[1]==='jpeg'?'jpg':m[1]);writeFileSync(path.join(dataDir,'media',name),bytes,{mode:0o600});const upload={id:randomUUID(),kind:'image',hash,label:String(b.label||'参考图').slice(0,120),role:['product','style','reference'].includes(b.role)?b.role:'reference',url:'/media/'+name};
    if(typeof b.preview==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.preview)){const previewBytes=Buffer.from(b.preview.split(',')[1],'base64');if(previewBytes.length<1024*1024&&previewBytes[0]===255&&previewBytes[1]===216){const previewName=randomUUID()+'.jpg';writeFileSync(path.join(dataDir,'media',previewName),previewBytes,{mode:0o600});upload.previewUrl='/media/'+previewName}}
    state.uploads.push(upload);persist();return json(200,{...snapshot(),uploadedId:upload.id});
   }else if(p==='/api/edit'){
    const a=state.assets.find(a=>a.id===b.id);if(!a)throw Error('作品不存在');
    if(b.layer)versionAsset(a,{layer:validateLayer(b.layer)});
    if(b.position){if(!Number.isFinite(b.position.x)||!Number.isFinite(b.position.y))throw Error('位置无效');a.x=Math.max(0,Math.min(10000,b.position.x));a.y=Math.max(0,Math.min(10000,b.position.y))}
    if(Number.isInteger(b.restore)){if(!a.versions[b.restore])throw Error('版本不存在');versionAsset(a,a.versions[b.restore])}
   }else return json(404,{error:'接口不存在'});
   persist();return json(200,snapshot());
  }
  if(req.method!=='GET')return json(405,{error:'不支持的方法'});
  let target;
  if(/^\/media\/[a-f0-9-]+\.(png|jpg|webp|zip)$/.test(p))target=path.join(dataDir,p.slice(1));
  else {target=path.resolve(root,'.'+p);if(!target.startsWith(root+path.sep)&&target!==root)return json(403,{error:'路径不允许'});if(p.split('/').some(s=>s.startsWith('.')))return json(403,{error:'路径不允许'});if(p==='/studio'||p==='/')target=path.join(root,'studio.html');else if(!path.extname(p))target=path.join(root,'index.html')}
  const media=p.startsWith('/media/'),download=url.searchParams.has('download');
  if(media&&!download&&url.searchParams.has('thumb')&&/\.(jpg|png|webp)$/.test(target)){
   try{
    const jpeg=await thumbnail(target);
    res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=86400, immutable','X-Content-Type-Options':'nosniff'});
    return res.end(jpeg);
   }catch{ /* Fall back to the original if the platform codec is unavailable. */ }
  }
  let bytes=await readFile(target);
  if(target===path.join(root,'studio.html')){
   // Render the sidebar with the authenticated page, before the full project loads.
   const rows=orderedProjects().slice(0,8).map(p=>{
    const title=escapeHtml(p.title||'未命名项目');
    return `<button data-project="${escapeHtml(p.id)}" title="${title}">${title}</button>`;
   }).join('');
   bytes=bytes.toString().replace('<div id="recent"></div>',()=>`<div id="recent">${rows}</div>`);
  }
  res.writeHead(200,{'Content-Type':types[path.extname(target)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':media&&!download?'private, max-age=86400, immutable':'no-store',...(download?{'Content-Disposition':`attachment; filename=forma-design${path.extname(target)}`}:{})});res.end(bytes);
 }catch(e){json(400,{error:e.code==='ENOENT'?'文件不存在':e.message})}
});
server.once('close',()=>{for(const c of controllers.values())c.abort();if(!controllers.size)store.close()});
return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 configureNetwork();
 const env=readEnv(path.join(defaultBase,'.env.local'));
 createApp({env}).listen(4173,'127.0.0.1',()=>console.log('Forma: http://127.0.0.1:4173/studio'));
}
