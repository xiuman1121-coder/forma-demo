import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,copyFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {reviewer} from '../backend/review.mjs';
import {buildContextSnapshot} from '../backend/context-snapshot.mjs';
import {windowUsage} from '../backend/context-budget.mjs';

for(const scenario of ['better','worse','changed','offline','uncertain']){
 test('一次修复与版本保护 '+scenario,async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(path.join(dir,'media'));
  const file=path.join(dir,'media/a.png');
  copyFileSync(new URL('../dist/assets/a.png',import.meta.url),file);
  const item={status:'completed',order:1,assetId:'a'};
  const job={id:'j',text:'模特',usage:[],plan:{items:[item]}};
  const asset={id:'a',source:{jobId:'j'},versions:[{image:'/media/a.png'}]};
  const project={assets:[asset],uploads:[],jobs:[job]};
  let calls=0,reviews=0;
  const fetcher=async url=>{
   if(url.includes('volces')){
    calls++;
    if(scenario==='offline')throw Error('offline');
    if(scenario==='changed')asset.versions.push({image:'/media/b.png'});
    return {ok:true,json:async()=>({data:[{b64_json:Buffer.concat([readFileSync(file),Buffer.from('candidate')]).toString('base64')}]})};
   }
   const issues=reviews++?[]:[{kind:'人体',detail:'多余右臂',severity:'high',confidence:scenario==='uncertain'?0.6:0.99}];
   const content=JSON.stringify({results:[{order:1,issues,improved:scenario==='better'}]});
   return {ok:true,json:async()=>({choices:[{message:{content}}]})};
  };
  const run=reviewer({dataDir:dir,env:{ARK_API_KEY:'mock',ZHIPU_API_KEY:'mock'},budget:{reserve(){},finish(){}},fetcher,preview:async()=>Buffer.from('mock')});
  await run(project,job,()=>{});
  assert.equal(calls,scenario==='uncertain'?0:1);
  assert.equal(item.review.status,scenario==='better'?'ok':'warning');
  assert.equal(asset.versions.length,['better','changed'].includes(scenario)?2:1);
  if(scenario==='changed')assert.equal(asset.versions.at(-1).image,'/media/b.png');
 });
}
test('历史压缩仍可定位首轮作品并保留最新原话',()=>{
 const jobs=Array.from({length:30},(_,id)=>({id:String(id),creativeTaskId:'task'}));
 const project={jobs,activeCreativeTaskId:'task',uploads:[],assets:[],messages:jobs.map(j=>({role:'user',jobId:j.id,text:'第'+j.id+'轮'+'杯'.repeat(800)}))};
 const ctx=buildContextSnapshot(project,{id:'now',text:'继续'});
 assert.equal(ctx.historySummary[0].sourceJobId,'0');
 assert.equal(ctx.recentTurns.at(-1).sourceJobId,'29');
 assert.equal(windowUsage({prompt_tokens:300000}).inputPercent,30);
});

test('质检启用模型支持的低档推理并保留供应商错误',async()=>{
 const events=[];
 const item={status:'completed',order:1,assetId:'a'};
 const job={id:'j',text:'检查商品',usage:[],plan:{items:[item]}};
 const project={assets:[{id:'a',source:{jobId:'j'},versions:[{image:'/media/a.png'}]}],uploads:[],jobs:[job]};
 const run=reviewer({dataDir:'.',env:{ZHIPU_API_KEY:'mock'},budget:{reserve(){},finish(){}},preview:async()=>Buffer.from('mock'),fetcher:async(url,options)=>{
  const body=JSON.parse(options.body);
  assert.equal(body.reasoning_effort,'low');
  assert.equal(body.thinking.type,'enabled');
  return new Response(JSON.stringify({error:{code:'1210',message:'模型参数错误'}}),{status:400});
 }});
 await run(project,job,()=>{},(stage,data)=>events.push({stage,...data}));
 assert.equal(item.review.status,'unavailable');
 assert.ok(events.some(e=>e.stage==='review_provider_error'&&e.code==='1210'&&e.message==='模型参数错误'));
});
