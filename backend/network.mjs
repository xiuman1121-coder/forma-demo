import dns from 'node:dns';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

export function configureNetwork(){
 dns.setDefaultResultOrder('ipv4first');
 net.setDefaultAutoSelectFamilyAttemptTimeout(2500);
}

const transient=new Set(['ETIMEDOUT','ECONNREFUSED','EHOSTUNREACH','ENETUNREACH']);
function beforeSend(error){
 if(!error)return false;
 if(Array.isArray(error.errors))return error.errors.length>0&&error.errors.every(beforeSend);
 if(error.cause)return beforeSend(error.cause);
 return error.code==='UND_ERR_CONNECT_TIMEOUT'||
  (error.syscall==='getaddrinfo'&&error.code==='EAI_AGAIN')||
  (error.syscall==='connect'&&transient.has(error.code));
}

export function diagnostics(error){
 const details=[];
 function visit(e){
  if(!e||details.length>=12)return;
  details.push({name:e.name,code:e.code,syscall:e.syscall,family:net.isIP(e.address||'')||undefined});
  if(e.cause)visit(e.cause);
  if(Array.isArray(e.errors))for(const child of e.errors)visit(child);
 }
 visit(error);
 return details;
}

export function providerFetch(send,trace,phase,wait=delay){
 return async (url,options)=>{
  const image=new URL(url).hostname==='ark.cn-beijing.volces.com';
  const service=image?'生图服务':'智谱服务';
  const start=Date.now();
  for(let attempt=1;attempt<=3;attempt++){
   options.signal?.throwIfAborted();
   const began=Date.now();
   try{
    const response=await send(url,options);
    if(attempt>1||!response.ok)trace('provider_response',{phase,service,attempt,status:response.status,elapsedMs:Date.now()-start});
    return response;
   }catch(error){
    const unsent=beforeSend(error);
    const retry=unsent&&attempt<3&&!options.signal?.aborted;
    trace('provider_connection',{phase,service,attempt,retry,unsent,elapsedMs:Date.now()-began,details:diagnostics(error)});
    if(options.signal?.aborted)throw options.signal.reason;
    if(retry){
     await wait(350*attempt,undefined,{signal:options.signal});
     continue;
    }
    if(unsent)throw Object.assign(Error(service+'暂时连不上，已尝试连接三次，请稍后重试。',{cause:error}),{unsent:true});
    if(error.message==='fetch failed'||error.code==='ECONNRESET'){
     const message=image?'与生图服务的连接中断，提交结果待确认。请先核对生成记录再重试。':'智谱服务连接中断，请稍后重试。';
     throw Error(message,{cause:error});
    }
    throw error;
   }
  }
 };
}
