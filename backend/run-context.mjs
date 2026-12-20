// Ordinary Seedream 5.0 Flash requests include the edit target in the ten inputs.
export const IMAGE_INPUT_LIMIT = 10;
export function validateImageInputs(items) {
 for (const item of items) {
  const count = new Set([item.targetAssetId, ...item.referenceIds].filter(Boolean)).size;
  if (count > IMAGE_INPUT_LIMIT) throw Error(`第 ${item.order} 张需要 ${count} 张图片，当前模型最多接收 ${IMAGE_INPUT_LIMIT} 张（含修改原图）。请精简参考图后继续。`);
 }
}

export function immutableCopy(value) {
 function freeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
   Object.freeze(obj);
   for (const v of Object.values(obj)) freeze(v);
  }
  return obj;
 }
 return freeze(structuredClone(value));
}

// Keep file paths out of the model payload. Capture the version at turn start.
export function materialCatalog(project) {
 const uploads = project.uploads || [], assets = project.assets || [];
 const refs = [...uploads, ...assets.map(a=>({id:a.id,url:a.versions?.at(-1)?.image,label:a.title,source:a.source}))];
 return immutableCopy({
  refs,
  uploads:uploads.map(({id,label,role})=>({id,label,role:role||'reference'})),
  assets:assets.map(a=>({id:a.id,title:a.title,versionCount:a.versions?.length,visualNote:a.versions?.at(-1)?.visualNote,text:a.versions?.at(-1)?.layer,source:a.source||null}))
 });
}

export function withSources(catalog, ids) {
 const found=new Set(ids),queue=[...ids];
 for(let n=0;n<queue.length;n++){
  const source=catalog.assets.find(a=>a.id===queue[n])?.source;
  for(const id of [...(source?.referenceIds||[]),source?.parentAssetId,...(source?.assetIds||[])].filter(Boolean)){
   if(!found.has(id)&&catalog.refs.some(r=>r.id===id)){found.add(id);queue.push(id)}
  }
 }
 return [...found].filter(id=>catalog.refs.some(r=>r.id===id));
}

export function executionContext(snapshot, job, plan) {
 const revision = job.executionRevision;
 const task = revision ? {...job.taskContext,latestRevision:revision,latestDesignRevision:revision,
  designRevisions:[revision],activeRules:revision.activeRules||[],constraints:[],confirmedRevision:revision.status==='confirmed'?revision:null} : job.taskContext;
 const shared = immutableCopy({task,memory:job.designMemory,deliverySpec:plan.deliverySpec,styleAnalysis:plan.styleAnalysis,
  materials:job.routingDecision?.materialRoles,selection:job.selection});
 // The planner has already chosen a task. Do not send competing tasks or stale rules.
 const base = {...snapshot,taskCandidates:[],confirmedPlans:[],pendingActions:[],
  recentTurns:revision?[]:snapshot.recentTurns};
 return Object.freeze({snapshot:Object.freeze({...base,designMemory:shared.memory,deliverySpec:shared.deliverySpec,styleAnalysis:shared.styleAnalysis,
   materialRoles:shared.materials,executionSelection:shared.selection}),task:shared.task});
}
