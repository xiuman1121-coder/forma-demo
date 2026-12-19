import {statSync} from 'node:fs';
import path from 'node:path';

// Check the selected files before allocating their base64 copies.
export function checkVisualFiles(refs,dataDir){
 let bytes=0;
 for(const r of refs){
  if(!r||r.kind==='document')continue;
  const url=r.previewUrl||r.url;
  if(!/^\/(?:media|assets)\/[a-zA-Z0-9.-]+$/.test(url||''))continue;
  const file=path.join(dataDir,url.startsWith('/assets/')?'../dist':'.',url.slice(1));
  bytes+=4*Math.ceil((statSync(file,{throwIfNoEntry:false})?.size||0)/3);
  if(bytes>64*1024*1024)throw Error('本轮图片过大，请减少引用图片后再试。原项目仍保留。');
 }
}

// A local screening estimate, never a replacement for provider usage.
// Ignore encoded image bytes for token estimates, but track transport separately.
export function assessRequest(messages,tools=[]){
 let images=0,encoded=0;
 const json=JSON.stringify({messages,tools},(key,value)=>{
  if(value?.type==='image_url'&&value.image_url?.url){
   images++;
   encoded+=value.image_url.url.length;
   return '[image]';
  }
  return value;
 });
 const textBytes=Buffer.byteLength(json);
 const estimate=textBytes+4096*images;
 return {images,textBytes,estimate,transportBytes:encoded+textBytes,outputReserve:8192};
}

export function boundRequest(messages,tools=[],trace=()=>{}){
 let stats=assessRequest(messages,tools);
 const before=stats.estimate;
 // Drop only redundant detail. Preserve the current instruction, references,
 // user evidence, task/revision identifiers and tool call/result pairs.
 if(before>200000){
  const part=messages.find(m=>m.role==='user'&&Array.isArray(m.content))?.content[0];
  const index=part?.text?.indexOf('\n用户需求：')??-1;
  if(index>0){
   const ctx=JSON.parse(part.text.slice(0,index)),snapshot=ctx.contextSnapshot;
   if(snapshot){
    const keep=new Set([ctx.relatedTask?.id,ctx.taskContext?.id,snapshot.activeTaskId,...(snapshot.selectedTaskCandidates||[])]);
    snapshot.taskCandidates=snapshot.taskCandidates?.map(t=>keep.has(t.id)?t:{
     id:t.id,status:t.status,productIds:t.productIds,productIdentity:t.productIdentity,
     confirmedRevisionId:t.confirmedRevisionId,lastJobId:t.lastJobId
    });
    snapshot.recentTurns=snapshot.recentTurns?.map((t,i,all)=>i>=all.length-2?t:{...t,assistantText:t.assistantText?.slice(0,240)});
    snapshot.truncated=true;
    const selected=new Set(ctx.selection);
    ctx.assets=ctx.assets?.map(a=>selected.has(a.id)?a:{id:a.id,title:a.title,versionCount:a.versionCount,visualNote:a.visualNote});
    part.text=JSON.stringify(ctx)+part.text.slice(index);
    stats=assessRequest(messages,tools);
   }
  }
 }
 trace('context_budget',{before,...stats});
 if(stats.estimate+stats.outputReserve>800000||stats.transportBytes>64*1024*1024)
  throw Error('本轮资料过大，请减少引用图片或拆分文档后再试。原项目仍保留。');
 return stats;
}
export function isOverflow(error){
 return /context_length_exceeded|maximum context length|context window|too many tokens|上下文.{0,8}(超出|过长)|超出.{0,8}上下文|超出.{0,6}token.{0,4}限制/i.test([error?.code,error?.message].join(' '));
}
