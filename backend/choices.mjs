import {randomUUID} from 'node:crypto';
import {revisionLabel} from './plan-reference.mjs';

export function revisionOptions(task){
 return (task?.revisions||[]).filter(r=>['design','analysis'].includes(r.kind)).slice(-4).map(r=>({
  label:'v'+r.version+' · '+revisionLabel(r),revisionId:r.id,taskId:task.id
 }));
}
export function offer(project,job,question,options=[],kind='direction'){
 const candidates=[],seen=new Set();
 for(const option of options){
  const label=String(option?.label||'').trim().slice(0,64);
  const key=option?.assetId||label;
  if(!label||seen.has(key))continue;
  if(kind==='target'&&!project.assets.some(a=>a.id===option.assetId))continue;
  if(kind==='product'&&!project.uploads.some(u=>u.id===option.assetId))continue;
  if(kind==='revision'&&!option.revisionId)continue;
  const image=option.assetId&&[...project.assets,...project.uploads].find(a=>a.id===option.assetId&&a.kind!=='document');
  if(option.assetId&&!image)continue;
  const task=project.creativeTasks?.find(t=>t.id===option.taskId||(!option.taskId&&t.revisions?.some(r=>r.id===option.revisionId)));
  const revision=task?.revisions?.find(r=>r.id===option.revisionId);
  if(option.revisionId&&!revision)continue;
  const version=image?.versions?.at(-1);
  candidates.push({id:randomUUID(),label,assetId:image?.id,url:version?.image||image?.previewUrl||image?.url,at:version?.at,revisionId:revision?.id,taskId:task?.id});
  seen.add(key);
  if(candidates.length===4)break;
 }
 job.choice={kind,question,options:candidates};
 return question;
}
export function resolveChoice(project,answer){
 const prior=project.jobs.at(-1),card=prior?.choice;
 const selected=card?.options.find(o=>o.id===answer?.id);
 if(!selected||prior.id!==answer.jobId||prior.status==='running')throw Error('这组选项已更新，请查看最新消息');
 const ids=prior.explicitSelection||prior.selection||[];
 const selection=[...ids];
 if(selected.assetId){
  const source=[...project.assets,...project.uploads].find(a=>a.id===selected.assetId);
  const v=source?.versions?.at(-1);
  if(!source||selected.url!==(v?.image||source.previewUrl||source.url)||v?.at!==selected.at)throw Error('这张图已变化，请重新选择');
  selection.push(source.id);
 }
 const task=project.creativeTasks?.find(t=>t.id===selected.taskId);
 const revision=task?.revisions?.find(r=>r.id===selected.revisionId);
 if(selected.revisionId&&!revision)throw Error('该方案已更新，请重新选择');
 return {selection:[...new Set(selection)],text:prior.text+'\n本次选择：'+selected.label,
  confirmedChoice:{pendingActionId:card.pendingActionId,kind:card.kind,label:selected.label,assetId:selected.assetId,taskId:task?.id,revisionId:revision?.id,sourceJobId:revision?.jobId}};
}

// A reference to the current request is not an earlier approval. Drop it only
// for fresh generation with no dependency on an existing design revision.
export function bindDesignInputs(project,job,decision,trace){
 if(decision.operation!=='generate'||decision.pendingActionId||decision.sourceRevisionId||decision.approval?.intent||decision.confirmPreviousPlan)return;
 const roles=decision.materialRoles;
 const products=Array.isArray(roles?.productIds)?roles.productIds:[];
 const styles=Array.isArray(roles?.styleIds)?roles.styleIds:[];
 const task=project.creativeTasks?.find(t=>t.id===decision.taskId);
 const known=task&&products.length&&products.every(id=>task.productIds?.includes(id)&&project.uploads.some(u=>u.id===id&&u.kind!=='document'));
 const onlyStyle=job.selection.length&&job.selection.every(id=>styles.includes(id)||products.includes(id));
 if(known&&onlyStyle&&styles.some(id=>job.selection.includes(id))&&!products.some(id=>styles.includes(id))){
  job.selection=[...new Set([...job.selection,...products])];
  decision.relation='continue';
  job.reuseProductOnly=true;
 }
 if(decision.sourceJobId===job.id&&(decision.relation==='new'||job.reuseProductOnly||task&&decision.relation==='continue')){
  decision.sourceJobId=null;
  trace('self_reference_removed',{jobId:job.id,productIds:products,styleIds:styles});
 }
}
