import {recentHistory} from './design-memory.mjs';
import {canvasIndex,mentionMap} from './canvas-context.mjs';
import {immutableCopy} from './run-context.mjs';
import {routingTaskCandidates,taskSnapshot} from './task-context.mjs';

const short=(value,limit=3000)=>String(value||'').slice(0,limit);

// One immutable set of facts for both model calls in a job. No image bytes are stored here.
export function buildContextSnapshot(project,job,{turnLimit=Infinity,charLimit=12000}={}){
 const selectedIds=(job.selection||[]).filter(id=>project.uploads?.some(u=>u.id===id)||project.assets?.some(a=>a.id===id));
 const selectedMaterials=selectedIds.map(id=>{
  const upload=project.uploads?.find(u=>u.id===id);
  if(upload)return {id,kind:'upload',role:upload.role||'reference',label:upload.label||''};
  const asset=project.assets?.find(a=>a.id===id);
  return {id,kind:'asset',role:'work',label:asset?.title||'',sourceJobId:asset?.source?.jobId||null};
 });
 const internal=new Set((project.jobs||[]).filter(j=>/^(initial-verification|verification-schema-fixed)/.test(j.requestId||'')).map(j=>j.id));
 const groups=new Map();
 for(const message of project.messages||[]){
  if(!message.jobId||message.jobId===job.id||internal.has(message.jobId))continue;
  if(!groups.has(message.jobId))groups.set(message.jobId,{sourceJobId:message.jobId,userText:'',assistantText:'',materialIds:[],materials:[]});
  const turn=groups.get(message.jobId);
  if(message.role==='user'){
   turn.userText=short(message.text);
   turn.materialIds=[...new Set((message.attachments||[]).map(a=>a.id).filter(Boolean))];
   turn.materials=turn.materialIds.map(id=>{
    const upload=project.uploads?.find(item=>item.id===id);
    if(upload)return {id,kind:'upload',role:upload.role||'reference',label:upload.label||''};
    const asset=project.assets?.find(item=>item.id===id);
    return asset?{id,kind:'asset',role:'work',label:asset.title||''}:null;
   }).filter(Boolean);
  }else if(message.role==='assistant')turn.assistantText=short(message.text);
 }
 const {recentTurns,truncated}=recentHistory([...groups.values()].filter(t=>t.userText||t.assistantText),{turnLimit,charLimit});
 // Rebuild from source turns so summaries never recursively summarize each other.
 const recentIds=new Set(recentTurns.map(t=>t.sourceJobId));
 const jobs=new Map((project.jobs||[]).map(j=>[j.id,j]));
 const historySummary=[];
 const selected=new Set(selectedIds);
 for(const turn of groups.values()){
  const past=jobs.get(turn.sourceJobId);
  if(!past||recentIds.has(past.id))continue;
  const outputs=past.plan?.items?.filter(i=>i.assetId)||[];
  const relevant=outputs.some(i=>selected.has(i.assetId))||turn.materialIds.some(id=>selected.has(id));
  if(!relevant&&past.creativeTaskId!==project.activeCreativeTaskId)continue;
  const request=turn.userText;
  historySummary.push({sourceJobId:past.id,taskId:past.creativeTaskId,
   request:request.length>240?request.slice(0,120)+'…'+request.slice(-120):request,
   outcome:short(past.plan?.designSummary||turn.assistantText,100),
   works:outputs.slice(0,5).map(i=>({id:i.assetId,order:i.order})),relevant});
 }
 const priorNotes=historySummary.filter(n=>n.relevant);
 const other=historySummary.filter(n=>!n.relevant);
 const summary=[...new Set([...other.slice(0,2),...other.slice(-8),...priorNotes.slice(-10)])];
 const tasks=routingTaskCandidates(project,selectedIds);
 const taskCandidates=(project.creativeTasks||[]).slice(-8).map(taskSnapshot);
 const historicalVisualIds=recentTurns.slice().reverse().flatMap(t=>t.materials||[]).filter(m=>m.kind==='upload'&&!selectedIds.includes(m.id)&&project.uploads?.some(u=>u.id===m.id&&u.kind!=='document')).slice(0,1).map(m=>m.id);
 const designReferences=(project.creativeTasks||[]).flatMap(task=>(task.revisions||[]).filter(revision=>['analysis','design'].includes(revision.kind)).map(revision=>({taskId:task.id,revisionId:revision.id,sourceJobId:revision.jobId,version:revision.version,status:revision.status})));
 const pendingActions=taskCandidates.flatMap(task=>(task.pendingActions||[]).map(action=>({...action,task_id:task.id}))).filter(action=>action.status==='pending');
 const snapshot={schemaVersion:1,historySummary:summary,canvasBatches:canvasIndex(project),projectId:project.id||null,jobId:job.id,current:{text:short(job.text,6000),selectedIds,selectedMaterials,mentions:mentionMap(job.explicitSelection||selectedIds,project)},recentTurns,historicalVisualIds,taskCandidates,designReferences,pendingActions,activeTaskId:project.activeCreativeTaskId||null,selectedTaskCandidates:tasks.selectionMatches,confirmedPlans:taskCandidates.filter(t=>t.confirmedRevision).map(t=>({taskId:t.id,revision:t.confirmedRevision})),truncated};
 return immutableCopy(snapshot);
}

export function resolveSnapshotReference(snapshot,decision){
 const sourceJobId=decision?.sourceJobId;
 if(!sourceJobId)return {ok:true,turn:null};
 const turn=snapshot.recentTurns.find(t=>t.sourceJobId===sourceJobId);
 if(turn)return {ok:true,turn};
 const note=snapshot.historySummary?.find(n=>n.sourceJobId===sourceJobId&&n.taskId&&n.taskId===decision.taskId);
 if(note)return {ok:true,turn:note};
 // A saved design revision outlives the short recentTurns window. Validate both
 // IDs against the same task instead of rejecting a correct older reference.
 const revision=snapshot.designReferences?.find(item=>item.taskId===decision.taskId&&item.revisionId===decision.sourceRevisionId&&item.sourceJobId===sourceJobId);
 return revision?{ok:true,turn:null,revision}:{ok:false,reason:'unknown_source_job_id'};
}
