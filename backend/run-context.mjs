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
  assets:assets.map(a=>({id:a.id,title:a.title,versionCount:a.versions?.length,text:a.versions?.at(-1)?.layer,source:a.source||null}))
 });
}

export function withSources(catalog, ids) {
 const sources = ids.flatMap(id=>catalog.assets.find(a=>a.id===id)?.source?.referenceIds||[]);
 return [...new Set([...ids,...sources])].filter(id=>catalog.refs.some(r=>r.id===id));
}

export function executionContext(snapshot, job, plan) {
 const revision = job.executionRevision;
 const task = revision ? {...job.taskContext,latestRevision:revision,latestDesignRevision:revision,
  designRevisions:[revision],constraints:[],confirmedRevision:revision.status==='confirmed'?revision:null} : job.taskContext;
 const shared = immutableCopy({task,deliverySpec:plan.deliverySpec,styleAnalysis:plan.styleAnalysis,
  materials:job.routingDecision?.materialRoles,selection:job.selection});
 const base = revision ? {...snapshot,recentTurns:[],taskCandidates:[],confirmedPlans:[]} : snapshot;
 return Object.freeze({snapshot:Object.freeze({...base,deliverySpec:shared.deliverySpec,styleAnalysis:shared.styleAnalysis,
   materialRoles:shared.materials,executionSelection:shared.selection}),task:shared.task});
}
