import {namedRefs} from '../dist/reference-names.js';
// Batch positions are plan slots, never completion order or screen coordinates.
export function canvasIndex(project) {
 const live=new Map((project.assets||[]).map((a,i)=>[a.id,i+1]));
 const batches=new Map(), placed=new Set();
 function add(batchId,assetId,order){
  if(!live.has(assetId)||placed.has(assetId))return;
  if(!batches.has(batchId))batches.set(batchId,{batchId,works:[]});
  const group=batches.get(batchId);
  group.works.push({assetId,order:order||group.works.length+1,canvasOrder:live.get(assetId)});
  placed.add(assetId);
 }
 for(const job of project.jobs||[]){
  for(const item of job.plan?.items||[])add(job.plan.batchId||job.id,item.assetId,item.order);
 }
 for(const a of project.assets||[]){
  const source=a.source||{};
  add(source.batchId||source.jobId||a.id,a.id,source.planOrder);
 }
 for(const group of batches.values())group.works.sort((a,b)=>a.order-b.order);
 return [...batches.values()];
}

export function canvasBindings(snapshot, parsed) {
 const ids=parsed.decision?.canvasIds??[];
 if(!Array.isArray(ids))return null;
 const live=new Set(snapshot.canvasBatches.flatMap(b=>b.works.map(w=>w.assetId)));
 if(ids.some(id=>!live.has(id)))return null;
 return [...new Set(ids)];
}

export function mentionMap(selectedIds,project){
 const names=namedRefs(selectedIds.map(id=>project.uploads?.find(u=>u.id===id)||project.assets?.find(a=>a.id===id)));
 return selectedIds.map((id,i)=>({mention:'@图片'+(i+1),name:names[i],id}));
}

export const canvasInstructions = `
画布引用协议
soleCanvasAssetId 是唯一画布作品。明确要求在此基础上另做一张、只改指定区域并保留其余画面时，用 edit、local_edit，canvasIds 和 targetAssetId 指向该作品。没有关联任务或历史方案时相关 ID 留 null，无需 @。新建无关任务不引用它。
- current.mentions 中的 name 是用户在原话中引用的「作品名」，用它或旧版 @图片编号定位真实 ID，优先按原话分清商品、排版、风格和实际修改目标。同一个编号在不同轮次含义可能不同。附件并不自动表示要改它。
- 未使用 @ 时，依据 contextSnapshot.canvasBatches（从早到晚）、作品标题与近期对话定位用户提到的作品。order 是批次内原序号，canvasOrder 是全画布序号。最近一组三张中的第三张看该组 order=3，不能取全画布第三张。删除留下的空号不可顶替。没有唯一答案要 clarify。
- 在 decision.canvasIds 返回本轮用户指代的画布作品 ID 数组，未指代时用 []。它们可补充到 selection，供分析、编辑、生成或裁切使用。不要随意挑选其他作品。只有目录没有画面的图，不能声称已看过。
- 编辑任务必须明确 targetAssetId，referenceIds 放其他实际参考图。每个 item 可用 referenceUses 数组 [{id,use}] 说明各参考素材仅借鉴什么。局部修改任务只改变指定内容；换画幅重排用 layout_transfer，允许重新安排位置、字号与留白，保持商品自然比例和信息内容。
`;
