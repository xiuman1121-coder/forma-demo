// P0 routing contract. taskContext is an explicit P1-A seam, not inferred history.
import {routingTaskCandidates} from './task-context.mjs';
export function buildRoutingContext({project,job,taskContext=null}){
 const taskCandidates=routingTaskCandidates(project,job.selection||[]);
 return {
  currentRequest:job.text,
  selectedIds:[...(job.selection||[])],
  selectedMaterials:(job.selection||[]).map(id=>{
   const upload=project.uploads.find(item=>item.id===id);
   if(upload)return {id,kind:'upload',role:upload.role||'reference',label:upload.label};
   const asset=project.assets.find(item=>item.id===id);
   return asset?{id,kind:'asset',title:asset.title,versionCount:asset.versions.length}:null;
  }).filter(Boolean),
  continuedPlan:job.plan?{version:job.plan.version,mode:job.plan.mode,revisionOf:job.plan.revisionOf||null}:null,
  taskContext,
  taskCandidates
 };
}

function leadingJsonEnd(raw){
 if(!raw.startsWith('{'))return -1;
 let depth=0,quoted=false,escaped=false;
 for(let i=0;i<raw.length;i++){
  const char=raw[i];
  if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;continue}
  if(char==='"'){quoted=true;continue}
  if(char==='{')depth++;
  else if(char==='}'&&--depth===0)return i+1;
 }
 return -1;
}

export function parsePlanningJSON(content,options={}){
 const parsed=decodePlan(content,options);
 const mode=parsed?.mode;
 if(!mode||typeof mode!=='object')return parsed;
 const keys=['items','designMode','designSummary','deliverySpec','styleAnalysis'];
 if(!['generate','edit'].includes(mode.name)||mode.name!==parsed.decision?.operation||
    !Array.isArray(mode.items)||keys.some(k=>Object.hasOwn(parsed,k)&&Object.hasOwn(mode,k))||
    Object.keys(mode).some(k=>k!=='name'&&!keys.includes(k)))return parsed;
 const normalized={...parsed,mode:mode.name};
 for(const key of keys)if(Object.hasOwn(mode,key))normalized[key]=mode[key];
 options.onRecovery?.({kind:'nested_image_plan'});
 return normalized;
}

function decodePlan(content,{onRecovery=()=>{}}={}){
 const raw=String(content||'').trim().replace(/^```(?:json)?\s*|\s*```$/g,'').trim();
 try{return JSON.parse(raw)}catch(originalError){
  try{
   const parts=JSON.parse(`[${raw}]`);
   if(parts.length<2||parts.length>3||parts.some(part=>!part||Array.isArray(part)||typeof part!=='object'))throw originalError;
   const merged={};
   for(const part of parts)for(const [key,value] of Object.entries(part)){
    if(Object.hasOwn(merged,key))throw originalError;
    merged[key]=value;
   }
   return merged;
  }catch{
   const end=leadingJsonEnd(raw);
   if(end>0){
    const suffix=raw.slice(end);
    if(/^\s*\n\s*\n[^\s{\[]/.test(suffix)){
     try{
      const parsed=JSON.parse(raw.slice(0,end));
      // Only a read decision may discard extra prose. Never derive write or image permission from a malformed response.
      if(parsed?.decision?.operation==='read'&&parsed.mode==='conversation'){
       onRecovery({kind:'read_json_with_trailing_text',discardedChars:suffix.length});
       return parsed;
      }
     }catch{}
    }
   }
   const error=Error('规划模型返回无效 JSON，未保存方案或调用生图；请重试。');error.code='PLANNING_JSON_INVALID';throw error;
  }
 }
}

export function decisionFromPlanning(message,{onRecovery}={}){
 let parsed=parsePlanningJSON(message?.content,{onRecovery});
 const textOperations=['read','draft','revise','confirm','clarify'];
 if(!parsed.decision&&parsed.mode===undefined&&textOperations.includes(parsed.operation)){
  parsed={decision:parsed,mode:'conversation'};
  onRecovery?.({kind:'text_decision_without_envelope'});
 }else if(parsed.decision&&parsed.mode===undefined&&textOperations.includes(parsed.decision.operation)){
  parsed={...parsed,mode:'conversation'};
  onRecovery?.({kind:'text_decision_without_mode'});
 }
 const proposed=parsed.decision;
 if(!proposed){
  // Existing GLM fixtures and older responses use mode only. Keep them executable,
  // but record the compatibility source so they are not mistaken for P0 decisions.
 const mode=parsed.mode==='images'?(parsed.items?.some(item=>item.targetAssetId)?'edit':'generate'):parsed.mode;
 if(!['conversation','generate','edit'].includes(mode))throw Error('交付计划类型无效');
  return {parsed,decision:authorizeTaskDecision({version:1,goal:'',stage:mode==='conversation'?'discuss':'execute',operation:mode==='conversation'?'read':mode,relation:'new',source:'legacy_plan',reason:'旧版 Planning 仅提供 mode，按操作推导权限'})};
 }
 const {goal='',stage:legacyStage,operation,relation='new',reason,blockingQuestion,taskId,sourceJobId,sourceRevisionId,pendingActionId,confirmPreviousPlan,approval,materialRoles,responseType}=proposed;
 if(!['none','read','draft','revise','confirm','generate','edit','crop_grid','clarify'].includes(operation)||!['new','continue','revise','unresolved'].includes(relation))throw Error('无法确定要执行的操作。请说明是原样放入画布、修改已有图片，还是生成新图。');
 const normalizedOperation=operation==='none'?'read':operation;
 const stage=normalizedOperation==='clarify'?'clarify':['generate','edit','crop_grid'].includes(normalizedOperation)?'execute':['draft','revise','confirm'].includes(normalizedOperation)||responseType==='analysis'||responseType==='plan'||legacyStage==='plan'?'plan':'discuss';
 if(stage==='clarify'&&!String(blockingQuestion||'').trim())throw Error('澄清请求缺少具体问题，未执行图像工具。');
 if(stage==='execute'&&relation==='unresolved')throw Error('任务关联不明确，未执行图像工具。');
 const proposal={version:2,goal:String(goal).slice(0,300),stage,operation:normalizedOperation,relation,source:'planning_glm',reason:typeof reason==='string'?reason.slice(0,300):'',blockingQuestion:stage==='clarify'?String(blockingQuestion).slice(0,300):null,taskId:typeof taskId==='string'?taskId:null,sourceJobId:typeof sourceJobId==='string'?sourceJobId:null,sourceRevisionId:typeof sourceRevisionId==='string'?sourceRevisionId:null,pendingActionId:typeof pendingActionId==='string'?pendingActionId:null,confirmPreviousPlan:confirmPreviousPlan===true,approval:approval&&typeof approval==='object'?{intent:approval.intent,revisionId:approval.revisionId,quote:approval.quote}:null,materialRoles:materialRoles&&typeof materialRoles==='object'?{productIds:materialRoles.productIds,styleIds:materialRoles.styleIds}:null};
 const decision=normalizedOperation==='confirm'?{...proposal,allowedEffects:['read'],authorizationSource:'pending_confirmation'}:authorizeTaskDecision(proposal);
 return {parsed,decision};
}

export const permitsPaidImage=decision=>decision?.stage==='execute'&&decision.allowedEffects?.includes('paid_image')&&['generate','edit'].includes(decision.operation);

// The model proposes an operation and effects. This contract is the sole authority
// for task mutations and tools; stage alone never grants a write capability.
export function authorizeTaskDecision(proposal,{confirmedApproval=false}={}){
 const candidate=proposal?.operation==='none'?'read':proposal?.operation;
 const operation=confirmedApproval?'confirm':candidate;
 const effects=['read'];
 if(operation==='draft'&&proposal.stage==='plan')effects.push('save_draft');
 if(operation==='revise'&&proposal.stage==='plan')effects.push('save_draft','save_brief');
 if(operation==='confirm'&&confirmedApproval&&['plan','discuss','execute'].includes(proposal.stage))effects.push('confirm_revision');
 if(['generate','edit'].includes(operation)&&proposal.stage==='execute')effects.push('paid_image','save_draft','save_brief','asset_write');
 if(operation==='crop_grid'&&proposal.stage==='execute')effects.push('local_image','save_draft');
 const authorized=operation==='confirm'?effects.includes('confirm_revision'):operation==='read'||operation==='clarify'||operation==='draft'||operation==='revise'? !['draft','revise'].includes(operation)||effects.includes('save_draft'):operation==='crop_grid'?effects.includes('local_image'):effects.includes('paid_image');
 return {...proposal,operation:authorized?operation:'read',allowedEffects:authorized?effects:['read'],authorizationSource:authorized?'code_contract':'denied_by_code_contract'};
}

export function permitsEffect(decision,effect){return !!decision?.allowedEffects?.includes(effect)}
export function requireEffect(decision,effect){if(!permitsEffect(decision,effect))throw Error(`当前任务未授权 ${effect}，未修改项目数据或调用工具。`)}

// Only accept complete placement commands. A model proposal alone cannot write assets.
export function originalPlacement(text){
 const input=text.normalize('NFKC').replace(/[\s，,。！!、]/g,'');
 if(input.length>150)return null;
 const verb='(?:放|添加|摆|贴|拖|导入|移|加|展示|显示|铺)(?:进|入|到|在|至)?';
 const target='画布(?:上面|里面|上|里|中)?';
 const images='(?:这些|这|所选的?|上传的?|我上传的?|全部|所有)?(?:(\\d+|[一二两三四五六七八九十])张?)?(?:原图|图片|照片|素材|图)?';
 const keep='(?:原封不动地?|原样|直接|只需|只要|按原图|保持原样|保持不变|(?:其他|其它|什么(?:东西)?)?(?:都|也)?(?:不要|不用|无需|别)(?:做任何|做|进行)?(?:修改|改变|改动|改|处理|生成|重绘))';
 const command=input.replace(/^(?:麻烦|请)?(?:你)?(?:帮我|给我)?/,'');
 const match=command.match(new RegExp('^(?:'+keep+')*(?:把|将)?'+images+'(?:'+keep+')*'+verb+target+'(?:'+keep+'|即可|就好|吧|了)*$'));
 if(!match)return null;
 const n=match[1]?.replace('两','二');
 return {operation:'add_to_canvas',count:n?Number(n)||'零一二三四五六七八九十'.indexOf(n):null};
}

// Resolve explicit entry points before interpreting prose. Only a user request
// may select a local write. Planner output never grants these capabilities.
export function routeRequest(path,request){
 if(path==='/api/white-product')return {operation:'white_product'};
 if(path==='/api/continue-plan')return {operation:'continue_plan'};
 if(path==='/api/split-upload')return {operation:'split_layers',count:1,home:true};
 if(path!=='/api/run'||request.answer)return {operation:'plan'};
 const text=request.text;
 if(typeof text!=='string')return {operation:'plan'};
 const command=text.normalize('NFKC').replace(/[\s，,。！!、]/g,'');
 if(/^(?:请|麻烦)?(?:帮我|给我)?(?:把|将)?(?:这张|这幅|上传的|这张上传的)?(?:图片|照片|图|海报)?(?:的)?(?:拆分|分离)(?:一下|成|为)?(?:这张图的|图片的|这张图片的|可编辑的?)?图层(?:吧)?$/.test(command))
  return {operation:'split_layers',count:1};
 return originalPlacement(text)||{operation:'plan'};
}
