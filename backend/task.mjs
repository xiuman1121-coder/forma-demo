import {boxes,place} from './placement.mjs';
import {offer,revisionOptions,bindDesignInputs} from './choices.mjs';
import {windowUsage,boundRequest,isOverflow,checkVisualFiles} from './context-budget.mjs';
import {memoryInstructions,updateMemory,memoryFor,relevantProfiles} from './design-memory.mjs';
import {deliverySummary} from './delivery-summary.mjs';
import {planningInstructions,executionDirection} from './planning-instructions.mjs';
import {canvasBindings} from './canvas-context.mjs';
import {materialCatalog,executionContext,withSources,validateImageInputs,IMAGE_INPUT_LIMIT} from './run-context.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {existsSync,statSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {nextCanvasSlot} from './core.mjs';
import {runAgent} from './agent.mjs';
import {requestedImageSize,imageSizeForRatio} from './image-size.mjs';
import {imageReserveFen} from './pricing.mjs';
import {buildRoutingContext,decisionFromPlanning,permitsPaidImage,parsePlanningJSON,authorizeTaskDecision,permitsEffect,requireEffect} from './routing.mjs';
import {ensureCreativeTasks,taskSnapshot,resolveCreativeTask,inheritTaskSelection,createCreativeTask,recordTaskRevision,confirmTaskRevision,approvalForRevision,approvalForTextRevision,applyTaskMaterialRoles,syncTaskDelivery,resolveExecutionRevision} from './task-context.mjs';
import {buildContextSnapshot,resolveSnapshotReference} from './context-snapshot.mjs';
import {clarifyPlanReference,revisionLabel,directionOptions} from './plan-reference.mjs';
import {createPendingAction,resolvePendingAction,validatePendingAction,transitionPendingAction} from './pending-action.mjs';

// Independent images share a bounded pool. Keep sequential edits at one worker.
const IMAGE_CONCURRENCY=5;
const trim=(value,max=160)=>String(value||'').trim().slice(0,max);
function requestedImageCount(text){
 const match=String(text||'').match(/(?:生成|制作|设计|延展|拓展|衍生|做|出|要|需要|多|再).{0,18}?([1-9]\d*|[一二两三四五六七八九十]{1,3})\s*张/);
 if(!match)return null;
 if(/^\d+$/.test(match[1]))return Number(match[1]);
 const digits={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
 const [tens,ones]=match[1].split('十');
 return ones===undefined?digits[tens]||null:(digits[tens]||1)*10+(digits[ones]||0);
}
function tracePlanValidation(trace,message,job,plan,retry=false){
 try{
  const raw=String(message?.content||'').replace(/^```(?:json)?\s*|\s*```$/g,'').trim();
  const parsed=parsePlanningJSON(raw),limits={purpose:100,sellingPoint:200,visualDirection:300,newComposition:300,newScene:160,newCamera:160,referenceIds:IMAGE_INPUT_LIMIT};
  trace('validation_result',{retry,rawPlan:message?.content||null,processedPlan:plan,modeOverride:null,fieldLimits:limits,fieldTruncation:plan.items.map((item,index)=>({planItemId:item.id,sourceIndex:index,fields:Object.keys(limits).filter(key=>key!=='referenceIds'&&String(parsed.items?.[index]?.[key]||'').length>String(item[key]||'').length),referenceIds:(parsed.items?.[index]?.referenceIds?.length||0)>(item.referenceIds?.length||0)}))});
 }catch{/* Trace inspection must not affect validation. */}
}
const styleExtension=text=>/(风格|视觉特征|视觉语言)/.test(text||'')&&/(延展|拓展|衍生)/.test(text||'');
const imageExists=(dataDir,url)=>typeof url==='string'&&/^\/media\/[a-f0-9-]+\.(png|jpg|webp)$/.test(url)&&existsSync(path.join(dataDir,url.slice(1)))&&statSync(path.join(dataDir,url.slice(1))).size>100;
const imageHash=(dataDir,url)=>imageExists(dataDir,url)?createHash('sha256').update(readFileSync(path.join(dataDir,url.slice(1)))).digest('hex'):null;
function exactDuplicateFlags(project,item,asset,dataDir){
 const hash=imageHash(dataDir,asset.versions.at(-1)?.image);if(!hash)return [];
 const flags=[];
 for(const id of item.referenceIds||[]){const source=project.uploads.find(u=>u.id===id)||project.assets.find(a=>a.id===id);if(source&&imageHash(dataDir,source.url||source.versions?.at(-1)?.image)===hash){flags.push('exact_copy_of_reference');break}}
 for(const other of project.assets){if(other.id!==asset.id&&imageHash(dataDir,other.versions.at(-1)?.image)===hash){flags.push('exact_duplicate_of_existing_work');break}}
 return flags;
}
class TargetRequiredError extends Error{constructor(){super('请在画布中选择要修改的作品，再说明想改哪里。');this.code='TARGET_REQUIRED'}}

export function deliveryStatus(job){
 const items=job.plan?.items||[];
 const delivered=items.filter(item=>item.status==='completed'&&item.assetId).length;
 return {planned:items.length,delivered,pending:items.filter(item=>item.status==='pending').length,failed:items.filter(item=>item.status==='failed').length,quality:'not_evaluated'};
}

export function bindTaskProduct(project,task,job,decision,plan){
 if(plan.mode!=='generate'||!task||job.explicitSelection?.length||decision.relation!=='continue')return;
 const roles=decision.materialRoles;
 const ids=roles?.productIds||[];
 if(ids.length!==1||roles.styleIds?.includes(ids[0]))return;
 const id=ids[0];
 const sources=withSources(materialCatalog(project),[...(task.sourceIds||[]),...(task.productIds||[])]);
 if(!sources.includes(id)||!project.uploads.some(u=>u.id===id&&u.kind!=='document'&&(u.role==='product'||task.productIds?.includes(id))))return;
 for(const item of plan.items){
  if(item.status==='completed'||item.referenceIds.length||item.dependsOn?.length)continue;
  item.referenceIds=[id];
  if(!job.selection.includes(id))job.selection.push(id);
 }
}

export function parsePlan(message,job,project){
 const parsed=parsePlanningJSON(message?.content);
 if(!['conversation','images','generate','edit'].includes(parsed.mode))throw Error('交付计划类型无效');
 const mode=parsed.decision?.operation&&parsed.decision.operation!=='none'?parsed.decision.operation:(parsed.mode==='images'?(parsed.items?.some(i=>i.targetAssetId)?'edit':'generate'):parsed.mode);
 if(mode==='conversation')return {version:1,revisionOf:null,createdAt:new Date().toISOString(),mode,items:[]};
 if(!Array.isArray(parsed.items)||!parsed.items.length||parsed.items.length>24)throw Error('交付计划数量无效');
 const selected=new Set(job.selection||[]);
 for(const id of withSources(materialCatalog(project),[...selected]))selected.add(id);
 const available=new Set([...selected].filter(id=>project.uploads.some(u=>u.id===id)||project.assets.some(a=>a.id===id)));
 const roles=parsed.decision?.materialRoles;
 const assigned=Array.isArray(roles?.productIds)?roles.productIds:[];
 const styles=Array.isArray(roles?.styleIds)?roles.styleIds:[];
 const productIds=(project.uploads||[]).filter(u=>u.kind!=='document'&&
  (u.role==='product'||assigned.includes(u.id)||job.taskContext?.productIds?.includes(u.id))&&
  !styles.includes(u.id)&&(job.selection||[]).includes(u.id)).map(u=>u.id);
 const selectedAssets=project.assets.filter(a=>selected.has(a.id));
 const resolveTarget=item=>{
  if(mode!=='edit')return null;
  const id=job.confirmedChoice?.kind==='target'&&job.confirmedChoice.assetId||item.targetAssetId;
  if(id){
   const inTask=job.taskContext?.delivered?.some(entry=>entry.assetId===id);
   if((selected.has(id)||inTask)&&project.assets.some(a=>a.id===id))return id;
   throw new TargetRequiredError();
  }
  // Retain legacy plans without a decision object, never reinterpret an explicit ID.
  if(!parsed.decision&&selectedAssets.length===1)return selectedAssets[0].id;
  throw new TargetRequiredError();
 };
 const styleAnalysis=parsed.styleAnalysis&&typeof parsed.styleAnalysis==='object'?Object.fromEntries(['palette','lighting','mood','material','composition','preserve','avoidCopy','sourceScene','productIdentity'].map(key=>[key,trim(parsed.styleAnalysis[key],360)])):null;
 const requestedRatio=requestedImageSize(job.text)?.ratio||null;
 const plannedRatio=trim(parsed.deliverySpec?.aspectRatio,8);
 if(plannedRatio&&!imageSizeForRatio(plannedRatio))throw Error('交付计划中的画幅比例无效');
 const aspectRatio=plannedRatio||requestedRatio||null;
 const items=parsed.items.map((item,index)=>({id:randomUUID(),order:index+1,purpose:trim(item.purpose,100)||`作品 ${index+1}`,sellingPoint:trim(item.sellingPoint,200),designIntent:trim(item.designIntent,300),copyDirection:trim(item.copyDirection,300),visualDirection:trim(item.visualDirection,300),newComposition:trim(item.newComposition,300),newScene:trim(item.newScene,160),newCamera:trim(item.newCamera,160),aspectRatio,referenceIds:[...new Set([...productIds,...(Array.isArray(item.referenceIds)?item.referenceIds:job.selection||[])].filter(id=>available.has(id)))],targetAssetId:resolveTarget(item),status:'pending',assetId:null,error:null}));
 for(const [index,item] of items.entries()){
  if(mode==='edit'&&parsed.designMode!=='layout_transfer')item.newComposition=item.newCamera=item.newScene='';
  const deps=parsed.items[index].dependsOn;
  if(deps!=null){
   if(!Array.isArray(deps)||deps.some(n=>!Number.isInteger(n)||n<1||n>=item.order)||deps.length&&mode!=='generate')throw Error('依赖只能填写本轮已经排在前面的新图序号');
   item.dependsOn=[...new Set(deps)];
   if(item.referenceIds.length+item.dependsOn.length>IMAGE_INPUT_LIMIT)throw Error('依赖与参考图总数超过模型限制');
  }
  let uses=parsed.items[index].referenceUses;
  if(mode==='edit'&&parsed.designMode==='layout_transfer'){
   const seen=new Set();
   let asset=project.assets.find(a=>a.id===item.targetAssetId);
   while(asset&&!seen.has(asset.id)){
    seen.add(asset.id);
    const source=asset.source;
    const prior=project.jobs?.find(j=>j.id===source?.jobId)?.routingDecision?.materialRoles;
    if(prior?.styleIds?.length){
     const original=prior.styleIds.filter(id=>source.referenceIds?.includes(id)&&project.uploads.some(u=>u.id===id));
     if(!styles.length&&original.length===1&&(!assigned.length||assigned.some(id=>prior.productIds?.includes(id)))){
      item.referenceIds=[...new Set([...item.referenceIds,...original])];
      item.originalStyleIds=original;
      uses=Array.isArray(uses)?[...uses]:[];
      if(!uses.some(u=>u?.id===original[0]))uses.push({id:original[0],use:'最初版式参考，核对模块数量和内容，以本轮修改为准'});
     }
     break;
    }
    asset=source?.parentAssetId&&project.assets.find(a=>a.id===source.parentAssetId);
   }
  }
  if(mode==='generate'&&roles){
   const required=[...styles.filter(id=>styles.length===1||item.referenceIds.includes(id)),...(Array.isArray(uses)?uses.map(u=>u?.id):[])].filter(id=>job.selection.includes(id)&&available.has(id));
   item.referenceIds=[...new Set([...item.referenceIds,...required])];
  }
  item.referenceIds=item.referenceIds.filter(id=>id!==item.targetAssetId);
  item.referenceUses=Array.isArray(uses)?uses.filter(r=>item.referenceIds.includes(r?.id)&&typeof r.use==='string').map(r=>({id:r.id,use:trim(r.use,200)})):[];
 }
 const designMode=mode==='edit'?(parsed.designMode==='layout_transfer'?'layout_transfer':'local_edit'):
  ['original','style_extension','layout_transfer'].includes(parsed.designMode)?parsed.designMode:
  styleExtension(job.text)?'style_extension':'original'; // legacy plans
 if(designMode==='style_extension'){
  const weak=items.some(item=>!item.newComposition||!item.newScene||!item.newCamera);
  const sameScene=items.some(item=>styleAnalysis?.sourceScene&&item.newScene===styleAnalysis.sourceScene);
  const samePlan=new Set(items.map(item=>`${item.newScene}|${item.newCamera}|${item.newComposition}`)).size!==items.length;
  const wrongPurpose=/(主图)/.test(job.text)&&items.some(item=>/(细节|特写)/.test(item.purpose)&&!/(整体|全貌)/.test(item.purpose));
  if(!styleAnalysis?.palette||!styleAnalysis?.lighting||!styleAnalysis?.mood||!styleAnalysis?.productIdentity||!styleAnalysis?.sourceScene||weak||sameScene||samePlan||wrongPurpose){const error=Error('风格延展计划未明确保留的产品结构，或只是微调原场景；已停止，未调用生图模型。');error.code='STYLE_PLAN_INVALID';throw error}
 }
 const count=requestedImageCount(job.text);
 if(count&&items.length!==count)throw Error(`交付计划数量与用户要求不符：要求 ${count} 张，规划了 ${items.length} 张。未调用生图模型。`);
 return {version:1,revisionOf:null,createdAt:new Date().toISOString(),mode,designMode,styleAnalysis,designSummary:typeof parsed.designSummary==='string'?parsed.designSummary.trim():'',deliverySpec:{platform:trim(parsed.deliverySpec?.platform,80),imageType:trim(parsed.deliverySpec?.imageType,80),aspectRatio},items};
}

// A continuation may reuse a plan created after an earlier upload was selected.
// Recover only the upload IDs explicitly bound by that plan's routing decision,
// and verify them against the source turn rather than trusting arbitrary model IDs.
export function bindSourceUploads(project,job,decision,plan,trace=()=>{}){
 const jobs=project.jobs||[];
 let sourceId=decision?.sourceJobId||plan?.revisionOf||null;
 let source=null;
 const visited=new Set();
 const sourceSelection=new Set();
 while(sourceId&&!visited.has(sourceId)){
  visited.add(sourceId);
  const candidate=jobs.find(entry=>entry.id===sourceId);
  if(!candidate)break;
  for(const id of candidate.selection||[])sourceSelection.add(id);
  if(!source&&candidate.routingDecision?.materialRoles?.productIds?.length)source=candidate;
  sourceId=candidate.routingDecision?.sourceJobId||candidate.plan?.revisionOf||null;
 }
 if(decision?.relation==='new'&&job.selection?.some(id=>project.uploads.some(u=>u.id===id)))return;
 const roleIds=decision?.materialRoles?.productIds?.length?decision.materialRoles.productIds:source?.routingDecision?.materialRoles?.productIds||[];
 const sourceTurn=jobs.find(entry=>entry.id===decision?.sourceJobId);
 const bound=roleIds.filter(id=>sourceSelection.has(id)&&project.uploads.some(upload=>upload.id===id));
 if(!bound.length)return;
 job.selection=[...new Set([...(job.selection||[]),...bound])];
 if(plan?.items)for(const item of plan.items)if(!item.referenceIds?.length)item.referenceIds=[...bound];
 trace('source_uploads_bound',{sourceJobId:source?.id||sourceTurn?.id||null,ids:bound,continuedPlan:!!plan});
}

function imageReferenceExists(project,dataDir,id){
 const upload=project.uploads.find(entry=>entry.id===id);
 const asset=project.assets.find(entry=>entry.id===id);
 if(upload?.kind==='document'||!upload&&!asset)return false;
 const url=upload?.url||asset?.versions?.at(-1)?.image;
 if(typeof url!=='string'||!/^\/(media|assets)\/[a-zA-Z0-9.-]+$/.test(url))return false;
 const file=url.startsWith('/media/')?path.join(dataDir,url.slice(1)):path.join(dataDir,'..','dist',url.slice(1));
 return existsSync(file)&&statSync(file).size>100;
}

export function validateImageExecutionContext(project,child,item,dataDir){
 const selected=new Set(child.selection||[]);
 const required=[...(item.referenceIds||[]),...(item.targetAssetId?[item.targetAssetId]:[])];
 for(const id of required){
  if(!selected.has(id))throw Error('交付计划引用的素材未进入最终执行素材，图片未生成。');
  if(!imageReferenceExists(project,dataDir,id))throw Error('交付计划引用的图片文件不存在或不可读取，图片未生成。');
 }
 for(const id of selected){
  const upload=project.uploads.find(entry=>entry.id===id);
  if(upload?.kind==='document')continue;
  if(!imageReferenceExists(project,dataDir,id))throw Error('最终执行素材中的图片文件不存在或不可读取，图片未生成。');
 }
}

export function revisePlan(previous,changes=[],revisionOf=null){
 if(!previous||!Array.isArray(previous.items))throw Error('没有可修订的计划');
 const updates=new Map(changes.map(change=>[change.id,change]));
 return {version:(previous.version||1)+1,revisionOf,batchId:previous.batchId||revisionOf,createdAt:new Date().toISOString(),mode:previous.mode,designMode:previous.designMode,deliverySpec:previous.deliverySpec,sourceRevisionId:previous.sourceRevisionId,sourceId:previous.sourceId,styleAnalysis:previous.styleAnalysis||null,items:previous.items.map(item=>{
  if(item.status==='completed')return structuredClone(item);
  const change=updates.get(item.id)||{};
  return {...item,purpose:trim(change.purpose??item.purpose,100),sellingPoint:trim(change.sellingPoint??item.sellingPoint,200),visualDirection:trim(change.visualDirection??item.visualDirection,300),referenceIds:Array.isArray(change.referenceIds)?change.referenceIds:item.referenceIds,status:'pending',review:undefined,error:null,startedAt:null};
 })};
}

export function buildPlanningInput({project,job,dataDir,repairReason='',catalog=materialCatalog(project),contextSnapshot=buildContextSnapshot(project,job)}){
 const related=resolveCreativeTask(project,{selection:job.selection,relation:'continue'});
 const inherited=related.task?inheritTaskSelection(project,job,related.task):{selection:job.selection||[],source:'none'};
 const selected=new Set(withSources(catalog,inherited.selection));
 // Candidate details already live in the snapshot. Keep older selection matches
 // that fall outside its task window without sending the entire set twice.
 const candidateContext=buildRoutingContext({project,job});
 const known=new Set(contextSnapshot.taskCandidates.map(t=>t.id));
 const candidates=candidateContext.taskCandidates.candidates;
 candidateContext.taskCandidates.candidateIds=candidates.map(t=>t.id);
 candidateContext.taskCandidates.candidates=candidates.filter(t=>!known.has(t.id));
 const brief=taskSnapshot(related.task)?.latestDesignRevision?.content||(!ensureCreativeTasks(project).length?project.brief||'':'');
 const current={confirmedChoice:job.confirmedChoice,contextSnapshot,productProfiles:relevantProfiles(project,[...selected]),brief,selection:[...selected],selectionSource:inherited.source,relatedTask:taskSnapshot(related.task),planChoices:(related.task?.revisions||[]).filter(r=>['analysis','design'].includes(r.kind)).slice(-20).map(r=>({revisionId:r.id,label:revisionLabel(r),sourceJobId:r.jobId,status:r.status})),directionChoices:directionOptions(related.task),uploads:catalog.uploads,assets:catalog.assets,routingContext:candidateContext};
 const seen=new Set();
 const sole=!selected.size&&catalog.assets.length===1?catalog.assets[0].id:null;
 if(sole)current.soleCanvasAssetId=sole;
 const visualIds=[...new Set([...selected,...contextSnapshot.historicalVisualIds,...(sole?[sole]:[])])];
 checkVisualFiles(visualIds.map(id=>catalog.refs.find(r=>r.id===id)),dataDir);
 const imageContent=visualIds.flatMap(id=>{const upload=catalog.refs.find(u=>u.id===id);if(upload?.kind==='document')return [{type:'text',text:`参考文件 ID=${id}，${upload.label}\n${String(upload.text||'')}`}];const url=upload?.previewUrl||upload?.url;if(!url)return [];const file=path.join(dataDir,url.slice(1));if(!existsSync(file))return [];seen.add(id);const ext=path.extname(file);return [{type:'text',text:`${selected.has(id)?'本轮素材':id===sole?'唯一画布作品（仅供识别指代）':'历史视觉参考（不可当作本轮产品或生图素材）'} ID=${id}，角色=${upload?.role||'reference'}`},{type:'image_url',image_url:{url:`data:image/${ext==='.jpg'?'jpeg':ext.slice(1)};base64,${readFileSync(file).toString('base64')}`}}]});
 return {seen,messages:[{role:'system',content:planningInstructions(memoryInstructions)},{role:'user',content:[{type:'text',text:JSON.stringify(current)+'\n用户需求：'+job.text+(repairReason?'\n上一版计划被执行门禁拒绝，必须修正：'+repairReason:'')},...imageContent]}],selectedIds:[...selected],relatedTaskId:related.task?.id||null,selectionSource:inherited.source,briefSource:related.task?.revisions?.length?'task_revision':brief?'legacy_project':'none',historyCount:contextSnapshot.recentTurns.length};
}

async function requestPlan({project,job,env,budget,dataDir,fetcher,emit,signal,repairReason='',catalog=materialCatalog(project),contextSnapshot=buildContextSnapshot(project,job),trace=()=>{}}){
 const input=buildPlanningInput({project,job,dataDir,repairReason,catalog,contextSnapshot});
 const {messages,relatedTaskId,selectionSource,briefSource,historyCount=0}=input;
 if(repairReason&&!messages.some(message=>typeof message.content==='string'&&message.content.includes(repairReason)))messages.push({role:'user',content:`上一版输出需要修正：${repairReason}。只返回一个完整、合法的 JSON 对象，不要附加正文。`});
 boundRequest(messages,[],trace,env);
 const payload={model:'glm-5.3-flash',messages,max_tokens:8192,reasoning_effort:'low',thinking:{type:'enabled',clear_thinking:false},stream:false};
 trace('planning_input',{purpose:'delivery_plan',retry:!!repairReason,repairReason,model:payload.model,parameters:{max_tokens:payload.max_tokens,reasoning_effort:payload.reasoning_effort,thinking:payload.thinking,stream:payload.stream},messages,contextSources:{briefSource,currentUserText:true,historyMessages:historyCount||contextSnapshot.recentTurns.length,sourceJobIds:contextSnapshot.recentTurns.map(t=>t.sourceJobId),selectedIds:job.selection||[],relatedTaskId,selectionSource,uploadMetadataCount:project.uploads?.length||0,assetMetadataCount:project.assets?.length||0}});
 const started=Date.now();const request=()=>fetcher('https://open.bigmodel.cn/api/paas/v4/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${env.ZHIPU_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(90000)]):AbortSignal.timeout(90000)});
 let response;
 for(let attempt=1;attempt<=2;attempt++){
  const reservation=budget.reserve(job.id,5);
  try{response=await request();budget.finish(reservation,response.ok?'estimated':'uncertain');break}
  catch(error){budget.finish(reservation,error.unsent?'released':'uncertain');if(signal?.aborted)throw error;const timedOut=error?.name==='TimeoutError'||error?.name==='AbortError';trace('planning_request_failed',{attempt,timedOut,error:String(error?.message||error).slice(0,200)});if(!timedOut||attempt===2)throw Error(timedOut?'规划服务连续超时，本轮没有调用生图。请稍后重试。':error.message);emit('planning','规划服务响应超时，正在重试一次')}
 }
 if(!response.ok){const error=await response.json().catch(()=>({}));trace('planning_provider_error',{model:payload.model,status:response.status,error});if(isOverflow(error.error))throw Error('本轮内容超过模型窗口，请减少参考资料后再试。');throw Error(`规划服务请求失败（HTTP ${response.status}）`)}
 let data;
 try{data=await response.json()}catch{throw Error('规划服务响应不是合法 JSON，本轮未保存方案或调用生图。')}
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('规划服务响应结构无效，本轮未保存方案或调用生图。');
 trace('planning_output',{elapsedMs:Date.now()-started,model:payload.model,rawMessage:data.choices?.[0]?.message||null,usage:data.usage||null});job.usage.push({model:payload.model,...data.usage,...windowUsage(data.usage,env),phase:'planning',elapsedMs:Date.now()-started});return {...data.choices?.[0]?.message,seen:input.seen};
}

export async function runTask({project,job,env,budget,dataDir,emit,persist,fetcher=fetch,signal,audit=()=>{},trace=()=>{}}){
 const check=()=>{if(job.cancelled||signal?.aborted)throw Error('任务已停止，已完成的结果已保存。')};
 ensureCreativeTasks(project);
 const catalog=materialCatalog(project);
 const contextSnapshot=buildContextSnapshot(project,job);
 trace('context_snapshot',{projectId:contextSnapshot.projectId,jobId:job.id,sourceJobIds:contextSnapshot.recentTurns.map(t=>t.sourceJobId),taskIds:contextSnapshot.taskCandidates.map(t=>t.id),selectedIds:contextSnapshot.current.selectedIds,truncated:contextSnapshot.truncated});
 const routingContext=buildRoutingContext({project,job});
 let decision=null;
 let plan=job.plan;
 let pendingExecution=null;
 let memory=null,seen=new Set(),choice=null;
 const remember=task=>{
  const observed={...memory,visible:memory?.visible||plan?.styleAnalysis?.productIdentity};
  updateMemory({project,task,job,decision,memory:observed,seen,trace});
  job.designMemory=memoryFor(project,task,job.executionRevision);
 };
 if(plan)bindSourceUploads(project,job,null,plan,trace);
 trace('routing',{rules:{continuedPlan:!!job.plan},candidateMode:plan?.mode||'planning_glm',selection:job.selection||[],context:routingContext});
 if(plan)trace('validation_reused_plan',{source:'continue_plan',version:plan.version,revisionOf:plan.revisionOf||null,processedPlan:plan});
 if(plan)decision={version:1,goal:trim(job.text,300),stage:'execute',operation:plan.mode==='edit'?'edit':plan.mode==='crop_grid'?'crop_grid':'generate',relation:'continue',allowedEffects:plan.mode==='crop_grid'?['read','local_image']:['read','paid_image'],source:'continued_plan',reason:'显式继续已有交付计划'};
 if(!plan){
  emit('planning','整理交付计划');
  let planMessage=await requestPlan({project,job,catalog,env,budget,dataDir,fetcher,emit,signal,contextSnapshot,trace});check();
  try{
   let result;
   try{result=decisionFromPlanning(planMessage,{onRecovery:details=>trace('planning_output_format_recovered',details)})}
   catch(error){
    if(error.code!=='PLANNING_JSON_INVALID')throw error;
    trace('validation_failed',{rawPlan:planMessage?.content||null,code:error.code,error:error.message,retryEligible:true});
    emit('planning','规划格式有误，正在重新整理');
    planMessage=await requestPlan({project,job,catalog,env,budget,dataDir,fetcher,emit,signal,repairReason:'上一版不是合法 JSON。请检查所有字符串中的英文双引号是否已转义，特别是商品名称或文案中的引号；保持原本的用户意图和操作，不得新增生图授权',contextSnapshot,trace});check();
    result=decisionFromPlanning(planMessage,{onRecovery:details=>trace('planning_output_format_recovered',details)});
    trace('planning_json_retry_succeeded',{operation:result.decision.operation});
   }
   decision=result.decision;
   choice=result.parsed.choice;
   const pick=job.confirmedChoice;
   if(pick?.revisionId&&['generate','revise','confirm'].includes(decision.operation)){
    Object.assign(decision,{taskId:pick.taskId,relation:'continue',sourceJobId:pick.sourceJobId,sourceRevisionId:pick.revisionId});
   }
   if(pick?.kind==='product'&&pick.assetId&&decision.stage==='execute'){
    const styles=decision.materialRoles?.styleIds;
    decision.materialRoles={productIds:[pick.assetId],styleIds:Array.isArray(styles)?styles.filter(id=>id!==pick.assetId):[]};
    result.parsed.decision.materialRoles=decision.materialRoles;
    planMessage.content=JSON.stringify(result.parsed);
   }
   bindDesignInputs(project,job,decision,trace);
   memory=result.parsed.memory;seen=planMessage.seen;
   const canvasIds=canvasBindings(contextSnapshot,result.parsed);
   if(!canvasIds)return '找不到这次引用的画布作品，请用 @ 重新指定图片。';
   if(canvasIds.length && decision.stage!=='clarify'){
    job.selection=[...new Set([...(job.selection||[]),...canvasIds])];
    trace('canvas_bindings',{canvasIds,mentions:contextSnapshot.current.mentions});
   }
   if(decision.pendingActionId){
    const resolved=resolvePendingAction(project,decision.pendingActionId);
    if(pick?.pendingActionId===decision.pendingActionId&&resolved.action?.direction_options?.includes(pick.label)&&resolved.action.status==='pending'){
     resolved.action.direction_content=pick.label;resolved.action.direction_options=[];
    }
    const invalid=validatePendingAction(project,resolved.task,resolved.action);
    if(invalid==='direction_unresolved'){const question=offer(project,job,'选择重做方向',resolved.action.direction_options.map(label=>({label})));job.choice.pendingActionId=decision.pendingActionId;return question}
    if(invalid)return '上一轮待执行提议已失效或已经处理，本轮没有生成图片。请重新说明要修改哪张作品。';
    if(decision.operation!=='edit'||decision.taskId!==resolved.task.id||decision.sourceRevisionId!==resolved.action.source_revision_id||decision.sourceJobId!==resolved.action.source_job_id)return '待执行提议与本轮操作或来源不一致，本轮没有生成图片。';
    pendingExecution=resolved;
   }
   if(['generate','edit','confirm'].includes(decision.operation)){
    const target=resolveCreativeTask(project,{selection:job.selection,taskId:decision.taskId,relation:'continue'}).task;
    const ambiguity=clarifyPlanReference(target,job.text);
    if(ambiguity&&!job.confirmedChoice){trace('plan_reference_ambiguous',{taskId:target.id,sourceRevisionId:decision.sourceRevisionId||null,reason:ambiguity.reason});const directions=directionOptions(target).filter(o=>ambiguity.question.includes('「'+o.label+'」'));
     const answer=offer(project,job,ambiguity.question,directions.length>=2?directions:revisionOptions(target),'revision');
     job.choice.question='想用哪一版？';return answer;}
   }
   const sourceReference=resolveSnapshotReference(contextSnapshot,decision);
   if(!sourceReference.ok){choice={options:revisionOptions(project.creativeTasks?.find(t=>t.id===decision.taskId)),kind:'revision'};decision={...decision,stage:'clarify',operation:'read',allowedEffects:['read'],blockingQuestion:'我找不到你指的那一轮方案。请指出对应消息或重新发来方案。',reason:sourceReference.reason};}
   trace('context_reference',{sourceJobId:decision.sourceJobId||null,found:!!sourceReference.turn,relatedTaskId:decision.taskId||null});
   if(['continue','revise'].includes(decision.relation)&&decision.stage!=='clarify'){
    const resolved=resolveCreativeTask(project,{selection:job.selection,taskId:decision.taskId,relation:decision.relation});
    const incoming=decision.materialRoles?.productIds;
    if(resolved.task?.productIds?.length&&Array.isArray(incoming)&&incoming.some(id=>
      job.selection.includes(id)&&project.uploads.some(u=>u.id===id)&&!resolved.task.productIds.includes(id))){
     const quote=typeof memory?.sameProductQuote==='string'?memory.sameProductQuote.trim():'';
     if(pick?.label!=='同一商品的另一个角度'&&(!quote||!job.text.includes(quote)))return offer(project,job,'这张图是什么用途？',[{label:'换一个新商品'},{label:'同一商品的另一个角度'},{label:'只参考风格'}]);
     job.previousProductIds=[...resolved.task.productIds];
    }
    trace('task_relation',{relation:decision.relation,taskId:resolved.task?.id||null,source:resolved.reason,candidates:routingContext.taskCandidates});
    // A standalone canvas asset can be edited without a draft or task history.
    const standalone=decision.operation==='edit'&&decision.stage==='execute'&&!decision.taskId&&!decision.sourceRevisionId&&!decision.sourceJobId&&!decision.pendingActionId&&
     result.parsed.items?.length===1&&['no_task','new_selected_material'].includes(resolved.reason);
    const candidate=standalone&&result.parsed.items[0]?.targetAssetId;
    const selectedWorks=project.assets.filter(a=>job.selection?.includes(a.id));
    const direct=candidate&&((selectedWorks.length===1&&selectedWorks[0].id===candidate)||
     (!job.selection?.length&&project.assets.length===1&&project.assets[0].id===candidate));
    if(direct){
     if(!job.selection?.length)job.selection=[candidate];
     trace('standalone_canvas_edit',{targetAssetId:candidate});
    }
    if(!direct&&!resolved.task&&!job.plan&&!sourceReference.turn){decision={...decision,stage:'clarify',operation:'none',allowedEffects:['read'],blockingQuestion:'你想继续哪个创作任务或哪张作品？请用 @ 引用对应的画布作品。',reason:`无法唯一关联创作任务：${resolved.reason}`};}
    else if(resolved.task){job.creativeTaskId=resolved.task.id;job.taskContext=taskSnapshot(resolved.task);const inherited=inheritTaskSelection(project,job,resolved.task);job.selection=[...new Set([...(job.reuseProductOnly?job.selection:inherited.selection),...(resolved.task.productIds||[])])];trace('task_context_bound',{taskId:resolved.task.id,source:resolved.reason,selectionSource:inherited.source,selectedIds:job.selection,revisionVersion:job.taskContext.latestRevision?.version||null,confirmedRevisionId:job.taskContext.confirmedRevisionId});}
   }
   if(decision.stage==='execute')bindSourceUploads(project,job,decision,null,trace);
   if(decision.stage==='execute'){
    if(decision.operation==='crop_grid'&&decision.allowedEffects.includes('local_image'))plan={version:1,revisionOf:null,createdAt:new Date().toISOString(),mode:'crop_grid',items:[]};
    else{if(!permitsPaidImage(decision))throw Error('本轮没有付费生图权限，未发送生图请求。');if(pendingExecution){const action=pendingExecution.action;const referenceIds=[...new Set([...(pendingExecution.task.productIds||[]),...(pendingExecution.task.referenceIds||[])])].filter(id=>project.uploads.some(upload=>upload.id===id));plan={version:1,revisionOf:null,createdAt:new Date().toISOString(),mode:'edit',sourceRevisionId:action.source_revision_id,pendingActionId:action.id,items:[{id:randomUUID(),order:1,purpose:'按已确认方向重做作品',sellingPoint:'',visualDirection:action.direction_content,newComposition:action.direction_content,newScene:'',newCamera:'',referenceIds,targetAssetId:action.target_asset_id,aspectRatio:action.aspect_ratio,status:'pending',assetId:null,error:null}]};trace('pending_action_plan_bound',{id:action.id,targetAssetId:action.target_asset_id,sourceRevisionId:action.source_revision_id})}else{plan=parsePlan(planMessage,job,project);tracePlanValidation(trace,planMessage,job,plan)}if(plan.mode!==decision.operation)throw Error('Routing 决策与交付计划类型冲突，未发送生图请求。')}
   }else plan={version:1,revisionOf:null,createdAt:new Date().toISOString(),mode:'conversation',items:[]};
  }catch(error){
   trace('validation_failed',{rawPlan:planMessage?.content||null,code:error.code||null,error:error.message,retryEligible:error.code==='STYLE_PLAN_INVALID'});
   if(error.code==='STYLE_PLAN_INVALID'){
    audit('plan_rejected',{reason:error.message,phase:'before_image_request'});
    emit('planning','延展计划只微调原图，正在要求重新规划');
    const repaired=await requestPlan({project,job,catalog,env,budget,dataDir,fetcher,emit,signal,repairReason:error.message,contextSnapshot,trace});check();
    try{plan=parsePlan(repaired,job,project);tracePlanValidation(trace,repaired,job,plan,true)}catch(retryError){trace('validation_failed',{retry:true,rawPlan:repaired?.content||null,code:retryError.code||null,error:retryError.message});throw retryError}
   }
   else {
   if(error.code==='TARGET_REQUIRED'){
    const boundTask=job.creativeTaskId?ensureCreativeTasks(project).find(task=>task.id===job.creativeTaskId):null;
    const hasDesign=boundTask?.revisions?.some(revision=>['analysis','design'].includes(revision.kind));
    if(hasDesign&&!boundTask.delivered?.length){
     emit('planning','没有可编辑作品，正在核对是否要修改方案');
     const retry=await requestPlan({project,job,catalog,env,budget,dataDir,fetcher,emit,signal,contextSnapshot,trace,repairReason:`上一判断为 edit，但当前创作任务 ${boundTask.id} 只有方案修订，没有已生成的画布作品，无法执行 edit。重新依据本轮原话判断：若要修改方案，返回 revise 和 mode=conversation；若只是讨论，返回 read；若仍需明确用户是改方案还是要新做图，返回 clarify。不得再次返回 edit 或自行授予生图权限。`});check();
     try{
      const retried=decisionFromPlanning(retry,{onRecovery:details=>trace('planning_output_format_recovered',details)});
      const reconsidered=retried.decision;
      memory=retried.parsed.memory;seen=retry.seen;
      const reference=resolveSnapshotReference(contextSnapshot,reconsidered);
      if(reference.ok&&['read','revise'].includes(reconsidered.operation)&&['continue','revise'].includes(reconsidered.relation)&&(!reconsidered.taskId||reconsidered.taskId===boundTask.id)){
       decision={...reconsidered,taskId:boundTask.id};plan={version:1,revisionOf:null,createdAt:new Date().toISOString(),mode:'conversation',items:[]};trace('operation_reconsidered',{reason:'edit_target_missing',taskId:boundTask.id,operation:decision.operation});
      }else{trace('operation_reconsidered',{reason:'edit_target_missing',taskId:boundTask.id,operation:reconsidered.operation,result:'clarify'});return '当前只有已保存的方案，没有可编辑的画布作品。你是想修改方案，还是现在生成新图？方案状态未改变。'}
     }catch(retryError){trace('operation_reconsidered',{reason:'edit_target_missing',taskId:boundTask.id,result:'invalid',error:retryError.message});return '当前只有已保存的方案，没有可编辑的画布作品。请说明是修改方案，还是现在生成新图；方案状态未改变。'}
    }else{job.taskType='edit';job.needsInput='target_asset';job.technicalStatus='pending';audit('target_ambiguous',{taskType:'edit',selectedIds:job.selection||[],availableAssetIds:project.assets.map(a=>a.id)});persist();return offer(project,job,error.message,project.assets.slice(-4).map((a,i)=>({assetId:a.id,label:(i+1)+' · '+a.title})),'target')}
   }
   else throw error;
   }
  }
 }
 if(decision.operation==='confirm'&&decision.stage!=='execute'){
  const resolved=resolveCreativeTask(project,{selection:job.selection,taskId:decision.taskId,relation:'continue'});
  if(!resolved.task)return '无法唯一确定要确认的创作任务。请选中对应素材或作品；方案状态未改变。';
  const approval=approvalForTextRevision(decision,job.text,resolved.task);
  trace('task_approval_check',{taskId:resolved.task.id,...approval,source:decision.source});
  if(!approval.approved)return '没有确认到针对现有方案草案的明确批准；方案状态未改变。';
  const authorized=authorizeTaskDecision(decision,{confirmedApproval:true});requireEffect(authorized,'confirm_revision');
  confirmTaskRevision(resolved.task,approval.revisionId);resolved.task.lastJobId=job.id;project.activeCreativeTaskId=resolved.task.id;
  job.creativeTaskId=resolved.task.id;job.taskContext=taskSnapshot(resolved.task);job.routingDecision=authorized;
  job.plan={version:1,revisionOf:null,createdAt:new Date().toISOString(),mode:'conversation',items:[]};job.taskType='conversation';job.technicalStatus='not_applicable';job.delivery=deliveryStatus(job);
  trace('routing_decision',{decision:authorized});trace('task_revision_confirmed',{taskId:resolved.task.id,revisionId:approval.revisionId,source:'verified_text_approval'});persist();
  return `已将当前方案 v${job.taskContext.confirmedRevision.version} 确认为最终版本。本轮没有生成图片。`;
 }
 if(decision.stage==='clarify'){
  job.routingDecision=decision;job.plan={version:1,revisionOf:null,createdAt:new Date().toISOString(),mode:'conversation',items:[]};
  job.taskType='conversation';job.technicalStatus='not_applicable';job.clarificationQuestion=decision.blockingQuestion;
  const options=Array.isArray(choice?.options)?choice.options:[];
  if(!options.length&&choice?.kind==='target')options.push(...project.assets.slice(-4).map(a=>({assetId:a.id,label:a.title})));
  offer(project,job,decision.blockingQuestion,options,choice?.kind);
  if(choice?.kind==='revision'&&job.choice.options.length)job.choice.question='要沿用哪一版？';
  trace('clarification_delivered',{source:'planning',question:decision.blockingQuestion});persist();
  return decision.blockingQuestion;
 }
 validateImageInputs(plan.items);
 let creativeTask=job.creativeTaskId?ensureCreativeTasks(project).find(task=>task.id===job.creativeTaskId):null;
 if(!creativeTask&&job.plan?.revisionOf){const old=project.jobs?.find(previous=>previous.id===job.plan.revisionOf);creativeTask=ensureCreativeTasks(project).find(task=>task.id===old?.creativeTaskId)||null;}
 if(plan?.revisionOf){
  const prior=project.jobs?.find(j=>j.id===plan.revisionOf&&j.creativeTaskId===creativeTask?.id);
  if(prior?.routingDecision?.materialRoles)decision.materialRoles=prior.routingDecision.materialRoles;
 }
 decision=authorizeTaskDecision(decision);
 if(decision.authorizationSource==='denied_by_code_contract')return '本轮意图或执行权限不明确，请说明是查询、修改方案、确认方案，还是生成图片；当前没有修改任务或调用图像工具。';
 if(decision.operation==='draft'&&creativeTask)return '已找到现有创作任务；如要改动已有方案，请说明要修改的内容。本轮没有创建新方案。';
 if(creativeTask&&decision.operation==='generate'&&!job.reuseProductOnly){
  const source=resolveExecutionRevision(creativeTask,{sourceRevisionId:decision.sourceRevisionId||plan?.sourceRevisionId,sourceJobId:decision.sourceJobId});
  if(!source.revision&&source.reason!=='no_design_revision'){
   trace('execution_revision_rejected',{taskId:creativeTask.id,sourceRevisionId:decision.sourceRevisionId||plan?.sourceRevisionId||null,reason:source.reason});
   return offer(project,job,'有多个方案版本，要用哪一版？',revisionOptions(creativeTask),'revision');
  }
  if(source.revision){job.executionRevision=structuredClone(source.revision);job.executionRevisionId=source.revision.id;plan.sourceRevisionId=source.revision.id;trace('execution_revision_bound',{taskId:creativeTask.id,revisionId:source.revision.id,version:source.revision.version,status:source.revision.status,source:source.reason});}
 }
 if(!creativeTask&&decision.operation!=='draft'&&decision.stage!=='clarify'&&(permitsEffect(decision,'save_draft')||permitsEffect(decision,'paid_image')||permitsEffect(decision,'local_image'))){requireEffect(decision,permitsEffect(decision,'save_draft')?'save_draft':'paid_image');creativeTask=createCreativeTask(project,job);trace('task_created',{taskId:creativeTask.id,sourceIds:creativeTask.sourceIds});}
 if(plan?.items?.length&&permitsPaidImage(decision))bindTaskProduct(project,creativeTask,job,decision,plan);
 if(creativeTask&&(permitsEffect(decision,'save_draft')||permitsEffect(decision,'paid_image')||permitsEffect(decision,'local_image'))){requireEffect(decision,'save_draft');job.creativeTaskId=creativeTask.id;job.taskContext=taskSnapshot(creativeTask);project.activeCreativeTaskId=creativeTask.id;creativeTask.lastJobId=job.id;creativeTask.updatedAt=new Date().toISOString();creativeTask.sourceIds=[...new Set([...creativeTask.sourceIds,...job.selection])];const materialBinding=applyTaskMaterialRoles(project,creativeTask,job.selection,decision.materialRoles);trace('task_material_roles',{taskId:creativeTask.id,...materialBinding});if(!creativeTask.productIdentity&&plan?.styleAnalysis?.productIdentity)creativeTask.productIdentity=plan.styleAnalysis.productIdentity;
 if(plan.items.length)remember(creativeTask);
 job.taskContext=taskSnapshot(creativeTask);trace('task_state',{taskId:creativeTask.id,status:creativeTask.status,sourceIds:creativeTask.sourceIds,revisionVersion:creativeTask.revisions?.at(-1)?.version||null});persist();}
 if(pendingExecution){const {action,task}=pendingExecution;if(!transitionPendingAction(action,'executing',job.id))return '待执行提议已被其他任务处理，本轮没有生成图片。';job.pendingActionId=action.id;job.executionRevision=structuredClone(task.revisions.find(revision=>revision.id===action.source_revision_id));job.executionRevision.content=action.direction_content;job.executionRevisionId=action.source_revision_id;persist();trace('pending_action_executing',{id:action.id,jobId:job.id})}
 job.routingDecision=decision;job.imageExecutionProhibited=!permitsPaidImage(decision);trace('routing_decision',{decision});job.plan=plan;job.taskType=plan.mode|| (plan.items.some(i=>i.targetAssetId)?'edit':plan.items.length?'generate':'conversation');trace('routing_final',{mode:job.taskType,decisionStage:decision.stage,allowedEffects:decision.allowedEffects,source:decision.source,planItemIds:plan.items.map(item=>item.id)});job.delivery=deliveryStatus(job);job.technicalStatus=plan.items.length?'pending':'not_applicable';audit('plan_saved',{taskType:job.taskType,version:plan.version,styleAnalysis:plan.styleAnalysis||null,items:plan.items.map(({id,order,purpose,sellingPoint,visualDirection,newComposition,referenceIds,targetAssetId})=>({id,order,purpose,sellingPoint,visualDirection,newComposition,referenceIds,targetAssetId}))});persist();emit('plan','交付计划已保存',{version:plan.version,items:plan.items.map(({id,order,purpose,sellingPoint,visualDirection,newComposition,referenceIds,targetAssetId})=>({id,order,purpose,sellingPoint,visualDirection,newComposition,referenceIds,targetAssetId}))});
 if(creativeTask&&plan.items.length){requireEffect(decision,'save_draft');const approval=approvalForRevision(decision,job.text,creativeTask);trace('task_approval_check',{taskId:creativeTask.id,...approval,modelFlag:decision.confirmPreviousPlan||false});if(approval.approved){const confirmation=authorizeTaskDecision(decision,{confirmedApproval:true});requireEffect(confirmation,'confirm_revision');confirmTaskRevision(creativeTask,approval.revisionId);const confirmed=creativeTask.revisions.find(item=>item.id===approval.revisionId);trace('task_revision_confirmed',{taskId:creativeTask.id,revisionId:confirmed.id,version:confirmed.version,source:'verified_user_quote'})}const revision=recordTaskRevision(creativeTask,{job,text:plan.items.map(item=>`${item.order}. ${item.purpose}：${item.visualDirection}`).join('\n'),kind:'execution_plan',plan});trace('task_revision',{taskId:creativeTask.id,revisionId:revision.id,version:revision.version,status:revision.status,kind:revision.kind});persist()}
 if(!plan.items.length){job.textDeliverable=decision.stage!=='clarify'&&decision.stage==='plan';job.clarificationQuestion=decision.stage==='clarify'?decision.blockingQuestion:null;trace('text_delivery_contract',{stage:decision.stage,required:job.textDeliverable,clarificationQuestion:job.clarificationQuestion});const designMemory=memoryFor(project,creativeTask);
 const answer=await runAgent({project,job,catalog,contextSnapshot:{...contextSnapshot,designMemory},env,budget,dataDir,emit,persist,fetcher,signal,audit,trace});if(plan.mode==='crop_grid'){job.delivery=deliveryStatus(job);if(!job.delivery.delivered)throw Error('模型未调用 crop_image，图片未裁切。');job.technicalStatus='completed';if(creativeTask)syncTaskDelivery(creativeTask,job);persist();return `已将原图等分裁成 ${job.delivery.delivered} 张独立图片并保存到画布。未调用生图模型。`}if(decision.operation==='draft'){requireEffect(decision,'save_draft');check();creativeTask=createCreativeTask(project,job);trace('task_created',{taskId:creativeTask.id,sourceIds:creativeTask.sourceIds});const materialBinding=applyTaskMaterialRoles(project,creativeTask,job.selection,decision.materialRoles);trace('task_material_roles',{taskId:creativeTask.id,...materialBinding});job.taskContext=taskSnapshot(creativeTask)}if(creativeTask&&permitsEffect(decision,'save_draft')){requireEffect(decision,'save_draft');remember(creativeTask);const revision=recordTaskRevision(creativeTask,{job,text:answer,kind:decision.stage==='plan'?'design':'analysis'});if(job.pendingActionProposal){const pending=createPendingAction(project,creativeTask,job,revision,job.pendingActionProposal);job.pendingActionId=pending.id;trace('pending_action_created',{id:pending.id,taskId:creativeTask.id,targetAssetId:pending.target_asset_id,sourceRevisionId:revision.id})}job.taskContext=taskSnapshot(creativeTask);trace('task_revision',{taskId:creativeTask.id,revisionId:revision.id,version:revision.version,status:revision.status,kind:revision.kind});persist()}return answer}
 if(!job.designMemory||pendingExecution)job.designMemory=memoryFor(project,creativeTask,job.executionRevision);
 const shared=executionContext(contextSnapshot,job,plan);
 let note='';let attempts=0;
 plan.batchId ||= job.id;
 const occupied=boxes(project,dataDir);
 for(const item of plan.items)if(item.status!=='completed')item.position=place(occupied,item.aspectRatio);
 const canvasStart=nextCanvasSlot(project);
 for(const [index,item] of plan.items.entries())item.canvasSlot ??=canvasStart+index;
 const dependsOnPriorImage=/(上一张|前一张|前一幅|前一版|上一幅|刚生成的图|先生成.{0,8}再)/;
 const explicit=plan.items.every(i=>Array.isArray(i.dependsOn))&&plan.items.some(i=>i.dependsOn.length);
 const independent=plan.mode==='generate'&&!dependsOnPriorImage.test(job.text)&&plan.items.every(item=>!item.targetAssetId&&!dependsOnPriorImage.test([item.purpose,item.sellingPoint,item.visualDirection,item.newComposition,item.newScene,item.newCamera].join(' '))&&item.referenceIds.every(id=>project.uploads.some(upload=>upload.id===id)||project.assets.some(asset=>asset.id===id)));
 const configuredConcurrency=Number(env.FORMA_IMAGE_CONCURRENCY);
 const maxConcurrency=Number.isInteger(configuredConcurrency)&&configuredConcurrency>=1?Math.min(IMAGE_CONCURRENCY,configuredConcurrency):IMAGE_CONCURRENCY;
 const pending=plan.items.filter(item=>item.status!=='completed'&&(!job.retryItemId||item.id===job.retryItemId));
 const concurrency=independent||explicit?Math.min(maxConcurrency,pending.length):1;
 trace('execution_schedule',{concurrency,independent,planned:plan.items.length});
 const imageReserved=new Set();
 const runItem=async item=>{
  check();
  const linked=(item.dependsOn||[]).map(n=>plan.items[n-1].assetId);
  if(linked.length){
   item.referenceIds=[...new Set([...item.referenceIds,...linked])];
   item.referenceUses=[...(item.referenceUses||[]).filter(r=>!linked.includes(r.id)),...linked.map((id,k)=>({id,use:'本轮第 '+item.dependsOn[k]+' 张成图，按要求延续'}))];
   validateImageInputs([item]);
  }
  item.status='running';item.startedAt=new Date().toISOString();audit('plan_item_running',{planItemId:item.id,targetAssetId:item.targetAssetId,referenceIds:item.referenceIds});persist();emit('plan_item',`正在制作 ${item.order}/${plan.items.length}：${item.purpose}`,{itemId:item.id,status:'running'});
  const style=plan.designMode==='style_extension'&&plan.styleAnalysis?`\n风格分析（只迁移抽象特征）：${JSON.stringify(plan.styleAnalysis)}`:'';
  const child={...job,originalText:item.aspectRatio?`最终画幅 ${item.aspectRatio}`:job.text,text:`用户原始需求：${job.text}\n本张作品用途：${item.purpose}\n核心卖点：${item.sellingPoint||'按真实产品信息呈现'}\n设计意图：${item.designIntent||'按本张用途决定信息层级'}\n文字方向：${item.copyDirection||'根据本张用途与已知事实判断是否需要文字'}\n整套交付规格：${JSON.stringify(plan.deliverySpec||{})}\n视觉方向：${item.visualDirection}${style}\n本张调整范围：${executionDirection(plan,item)}\n${item.aspectRatio?`最终画幅比例：${item.aspectRatio}。` : ''}请只处理这一张图片，保留用户明确指定的画面和文字要求。`,selection:[...(item.targetAssetId?[item.targetAssetId]:[]),...(item.referenceIds.length?item.referenceIds:job.selection)],planItem:{id:item.id,order:item.order,originalStyleIds:item.originalStyleIds,referenceUses:item.referenceUses,referenceIds:item.referenceIds,purpose:item.purpose,sellingPoint:item.sellingPoint,designIntent:item.designIntent,copyDirection:item.copyDirection,visualDirection:item.visualDirection,newComposition:item.newComposition,newScene:item.newScene,newCamera:item.newCamera,styleAnalysis:plan.styleAnalysis,designMode:plan.designMode,styleExtension:plan.designMode==='style_extension',targetAssetId:item.targetAssetId},position:item.position,canvasSlot:item.canvasSlot,batchId:plan.batchId,usage:job.usage};
  child.taskContext=shared.task;
  child.requiredReferences=plan.mode==='generate'||plan.designMode==='layout_transfer'?item.referenceIds.filter(id=>creativeTask?.productIds?.includes(id)||decision.materialRoles?.styleIds?.includes(id)||item.referenceUses?.some(r=>r.id===id)):[];
  const itemEmit=(type,text,detail={})=>{if(type==='generating')imageReserved.add(item.id);emit(type,text,{...detail,planItemId:item.id})};
  try{
   validateImageExecutionContext(project,child,item,dataDir);
   const executionSnapshot=shared.snapshot;
   trace('execution_context_ready',{snapshotId:executionSnapshot.jobId,planItemId:item.id,selectedIds:child.selection,explicitIds:executionSnapshot.current.selectedIds,referenceIds:item.referenceIds,targetAssetId:item.targetAssetId||null,sourceRevisionId:job.executionRevisionId||null});
   const inputs=linked.length?materialCatalog({...project,assets:project.assets.filter(a=>linked.includes(a.id)||catalog.assets.some(old=>old.id===a.id))}):catalog;
   await runAgent({project,catalog:inputs,stageAsset:(asset,size)=>{item.pendingFile={asset,size};persist()},job:child,contextSnapshot:executionSnapshot,env,budget,dataDir,emit:itemEmit,persist,fetcher,signal,audit,trace});check();
   delete item.pendingFile;
   const asset=project.assets.find(a=>a.source?.jobId===job.id&&a.source?.planItemId===item.id&&(!item.targetAssetId||a.source?.parentAssetId===item.targetAssetId));
   if(!asset||!imageExists(dataDir,asset.versions.at(-1)?.image))throw Error('本张未交付可读取的图片文件');
   item.assetId=asset.id;item.status='completed';item.completedAt=new Date().toISOString();item.technicalCheck='file_present';item.quality='not_evaluated';item.qualityFlags=exactDuplicateFlags(project,item,asset,dataDir);trace('file_check',{planItemId:item.id,assetId:asset.id,image:asset.versions.at(-1)?.image,result:'file_present',qualityFlags:item.qualityFlags});
   if(item.qualityFlags.length){job.qualityStatus='review_required';audit('quality_review_required',{planItemId:item.id,flags:item.qualityFlags})}
   audit('plan_item_completed',{planItemId:item.id,assetId:asset.id,version:asset.versions.length,image:asset.versions.at(-1)?.image,quality:'not_evaluated',qualityFlags:item.qualityFlags});emit('plan_item',`已保存：${item.purpose}`,{itemId:item.id,status:'completed',assetId:asset.id,qualityFlags:item.qualityFlags});
  }catch(error){
   check();const saved=project.assets.find(a=>a.source?.jobId===job.id&&a.source?.planItemId===item.id&&(!item.targetAssetId||a.source?.parentAssetId===item.targetAssetId));
   const validSaved=!!saved&&imageExists(dataDir,saved.versions.at(-1)?.image);
   if(validSaved){trace('file_check',{planItemId:item.id,assetId:saved.id,image:saved.versions.at(-1)?.image,result:'file_present_after_later_error',error:error.message});item.assetId=saved.id;item.status='completed';item.technicalCheck='file_present';item.quality='not_evaluated';item.warning=trim(error.message,300);emit('plan_item',`图片已保存，后续步骤中断：${item.purpose}`,{itemId:item.id,status:'completed',assetId:saved.id,warning:item.warning})}
   else{trace('file_check',{planItemId:item.id,assetId:saved?.id||null,image:saved?.versions.at(-1)?.image||null,result:'failed',error:error.message});if(saved&&!imageExists(dataDir,saved.versions.at(-1)?.image))project.assets.splice(project.assets.indexOf(saved),1);item.status='failed';item.error=trim(error.message,300);audit('plan_item_failed',{planItemId:item.id,error:item.error});emit('plan_item',`未完成：${item.purpose}`,{itemId:item.id,status:'failed',reason:item.error})}
   stopped=true;
   persist();return {failed:true,note:`第 ${item.order} 张${validSaved?'已保存但后续步骤中断':'未完成'}：${trim(error.message,300)}`};
  }
  job.delivery=deliveryStatus(job);persist();return {failed:false};
 };
 const active=new Set();let next=0,stopped=false,abortError=null;
 while(next<pending.length||active.size){
  while(!stopped&&active.size<concurrency&&next<pending.length){
   check();
   const required=5+imageReserveFen(env);
   const capacity=required+imageReserveFen(env)*[...active].filter(running=>!imageReserved.has(running.itemId)).length;
   if(budget.snapshot().remainingFen<capacity){note='当前总额度不足，剩余计划已保留。';stopped=true;break}
   const ready=pending.findIndex((i,k)=>k>=next&&(i.dependsOn||[]).every(n=>{
    const dep=plan.items[n-1];return dep?.status==='completed'&&project.assets.some(a=>a.id===dep.assetId);
   }));
   if(ready<0){if(!active.size)note='请先完成所依赖的图片。';break}
   [pending[next],pending[ready]]=[pending[ready],pending[next]];
   const item=pending[next++];attempts++;
   const running=runItem(item).then(result=>({running,item,result}),error=>{stopped=true;return {running,item,error}});running.itemId=item.id;
   active.add(running);
  }
  if(!active.size)break;
  const settled=await Promise.race(active);active.delete(settled.running);
  if(settled.error){stopped=true;abortError||=settled.error}
  else if(settled.result.failed){stopped=true;note=settled.result.note}
 }
 if(abortError)throw abortError;
 job.delivery=deliveryStatus(job);job.technicalStatus=job.delivery.delivered===job.delivery.planned?'completed':job.delivery.delivered?'partial':attempts===0?'pending':'failed';persist();
 if(job.pendingActionId){const {action}=resolvePendingAction(project,job.pendingActionId);if(action){const resultAssetId=plan.items.find(item=>item.status==='completed')?.assetId||null;transitionPendingAction(action,resultAssetId?'completed':'failed',job.id,{resultAssetId,reason:resultAssetId?null:note||'image_not_delivered'});persist()}}
 if(creativeTask){syncTaskDelivery(creativeTask,job);trace('task_state',{taskId:creativeTask.id,status:creativeTask.status,delivered:creativeTask.delivered});persist()}
 const {delivered,planned}=job.delivery;
 if(delivered===planned){
  const made=plan.items.filter(item=>pending.includes(item)&&item.status==='completed');
  const summary=deliverySummary(plan,made.length?made:plan.items);
  return summary+(note||'');
 }
 if(!delivered&&/生图服务|智谱服务/.test(note))return note;
 if(!delivered)return `这次还没有图片放到画布。${note||''}你可以稍后继续。`;
 return `${delivered} 张图片已放到画布。${note||''}还有 ${planned-delivered} 张未完成，可以稍后继续。`;
}
