// Memory is scoped to the open project. Model suggestions are data, not permissions.
const list=x=>Array.isArray(x)?x:[];
const clean=(s,n)=>typeof s==='string'&&s.trim().length<=n?s.trim():'';
const writable=new Set(['draft','revise','generate','edit']);

export const memoryInstructions=`【项目记忆】
productProfiles 是本项目按原图绑定的商品档案。visible 是原图可见外观，facts 是用户提供的规格，不能用生成图改写商品。task.activeRules 是仍有效的任务要求。最近对话只提供语境，不能让已被替代的要求再次生效。用户刚说的要求优先。
仅在 draft、revise、generate、edit 时，可在最外层给 memory 对象，按需填以下内容。
- visible 写一句商品外观，仅根据本次实际看到且列入 materialRoles.productIds 的商品原图。不得从参考海报、生成图或常识猜测规格。更换商品用 relation=new，重新指定 productIds。沿用同一商品时继承其原图。新增商品原图时，只有用户明确说明这是同一商品的另一个角度才继续原任务，并将本轮对应原话逐字填入 memory.sameProductQuote，否则不合并。
- changes 数组，每项 {"scope":"task","key":"背景","action":"set","quote":"背景换成办公室"}。quote 必须从本轮原话逐字摘录一个完整要求。复用旧 key 更新同一属性，取消用 remove。商品明确规格用 scope=product。只有持续适用的要求才保存，单次操作、局部加水、这张的修改不写入记忆。只读、追问不更新。
- visuals 数组，每项 {"id":"画布作品ID","description":"实际可见的构图、文字位置和场景"}。仅记录本次确实看见像素的引用作品。已有 visualNote 可复用，标题或原计划不能证明画面内容。`;

export function relevantProfiles(project,ids){
 return list(project.productProfiles).filter(p=>p.productIds.some(id=>ids.includes(id)))
  .map(({productIds,visible,facts})=>({productIds,visible,facts}));
}

export function findProfile(project,ids){
 if(!ids.length)return null;
 const matches=list(project.productProfiles).filter(p=>ids.every(id=>p.productIds.includes(id)));
 return matches.find(p=>p.productIds.length===ids.length) || (matches.length===1?matches[0]:null);
}

// A rule changes only when the user supplies evidence in this turn. Earlier
// versions stay in the stored history, outside normal model input.
function applyChange(owner,field,change,job){
 const key=clean(change.key,32),quote=clean(change.quote,240);
 if(!key||!quote||!job.text.includes(quote)||!['set','remove'].includes(change.action))return;
 const previous=list(owner[field]).find(r=>r.key===key);
 if((change.action==='set'&&previous?.quote===quote)||(!previous&&change.action==='remove'))return;
 if(previous){
  owner.history??=[];
  owner.history.push({...previous,replacedBy:job.id});
 }
 owner[field]=list(owner[field]).filter(r=>r.key!==key);
 if(change.action==='set')owner[field].push({key,quote,jobId:job.id});
}

export function rememberVisuals(project,observations,seen){
 for(const item of list(observations)){
  if(!item||!seen.has(item.id))continue;
  const version=project.assets.find(a=>a.id===item.id)?.versions.at(-1);
  const note=clean(item.description,200);
  if(version&&note)version.visualNote=note;
 }
}

export function updateMemory({project,task,job,decision,memory,seen,trace=()=>{}}){
 if(!writable.has(decision.operation)||job.plan?.revisionOf||decision.pendingActionId)return;
 const ids=[...new Set(task.productIds)].filter(id=>project.uploads.some(u=>u.id===id&&u.kind!=='document'));
 let profile=findProfile(project,ids);
 const prior=job.previousProductIds?.length&&job.previousProductIds.every(id=>ids.includes(id))
  ?findProfile(project,job.previousProductIds):null;
 if(!profile&&prior&&prior.productIds.every(id=>ids.includes(id))){
  prior.productIds=ids;
  profile=prior;
 }
 if(ids.length&&!profile){
  project.productProfiles??=[];
  profile={productIds:ids,visible:'',facts:[],history:[]};
  project.productProfiles.push(profile);
 }
 const visible=clean(memory?.visible,360);
 if(profile&&visible&&ids.every(id=>seen.has(id))&&!profile.visible){
  profile.visible=visible;
  profile.sourceJobId=job.id;
 }
 if(profile?.visible)task.productIdentity=profile.visible;
 for(const change of list(memory?.changes)){
  if(change?.scope==='task')applyChange(task,'activeRules',change,job);
  if(change?.scope==='product'&&profile)applyChange(profile,'facts',change,job);
 }
 rememberVisuals(project,memory?.visuals,seen);
 trace('memory_update',{taskId:task.id,productIds:ids,activeKeys:list(task.activeRules).map(r=>r.key),factKeys:list(profile?.facts).map(r=>r.key)});
}

// Separate one-shot edits from requirements that apply to future turns.
export function memoryFor(project,task,revision=null){
 const profile=findProfile(project,task?.productIds||[]);
 const activeRules=revision?revision.activeRules||[]:task?.activeRules||[];
 return structuredClone({activeRules,product:profile?{productIds:profile.productIds,visible:profile.visible,facts:profile.facts}:null});
}

export function recentHistory(turns,{turnLimit=Infinity,charLimit=12000}={}){
 const kept=[];
 let remaining=charLimit;
 for(let i=turns.length-1;i>=0&&kept.length<turnLimit;i--){
  const t=turns[i];
  const cost=JSON.stringify(t).length;
  if(cost<=remaining){kept.unshift(t);remaining-=cost;continue}
  // Keep the newest user text ahead of a long assistant answer.
  if(!kept.length&&remaining>0){
   const partial={...t,userText:'',assistantText:''};
   if(JSON.stringify(partial).length>remaining){partial.materials=[];partial.materialIds=[]}
   if(JSON.stringify(partial).length<=remaining){
    for(const key of ['userText','assistantText']){
     let lo=0,hi=t[key].length;
     while(lo<hi){
      const mid=Math.ceil((lo+hi)/2);
      partial[key]=t[key].slice(0,mid);
      if(JSON.stringify(partial).length<=remaining)lo=mid;
      else hi=mid-1;
     }
     partial[key]=t[key].slice(0,lo);
    }
    kept.push(partial);
   }
  }
  return {recentTurns:kept,truncated:true};
 }
 return {recentTurns:kept,truncated:kept.length<turns.length};
}
