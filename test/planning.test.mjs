import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server.mjs';

const base=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fixture=readFileSync(path.join(base,'dist/assets/a.png')).toString('base64');
const otherFixture=readFileSync(path.join(base,'dist/assets/b.png')).toString('base64');
const reply=message=>({ok:true,json:async()=>({choices:[{message}],usage:{total_tokens:10}})});
let nextPort=4400;

async function scenario({barrier=0,dependencies,count,requestedCount=count,failAt,transportFailAt,continueRemaining=false,retryOrder,reserveFen,foreignRef=false,preSpendFen=0,imageDelays=[],text,deliverySpec=null,concurrency}){
 const dir=mkdtempSync(path.join(os.tmpdir(),'forma-plan-'));
 if(preSpendFen)writeFileSync(path.join(dir,'budget.json'),JSON.stringify([{id:'old',jobId:'old',fen:preSpendFen,status:'estimated'}]));
 let imageCalls=0,imageInFlight=0,maxImageInFlight=0,foreignId=null;const requests=[];
 let release;const started=new Promise(resolve=>{release=resolve});
 const fetcher=async(url,opt)=>{
  const body=JSON.parse(opt.body);requests.push({url,body});
  if(url.includes('bigmodel')){
   if(!body.tools)return reply({content:JSON.stringify({mode:'images',deliverySpec,items:Array.from({length:count},(_,index)=>({dependsOn:dependencies?.[index],purpose:`第 ${index+1} 张 · ${['主图','卖点','功能','场景'][index%4]}`,sellingPoint:`卖点 ${index+1}`,designIntent:`向买家解释第 ${index+1} 张的用途`,copyDirection:index?'根据可见特征设计短文案':'完整展示商品，可无字',visualDirection:'干净的电商摄影',referenceIds:foreignId?[foreignId]:[]}))})});
   const toolMessages=body.messages.filter(m=>m.role==='tool');
   if(toolMessages.length)return reply({content:'这一张已完成。'});
   const context=JSON.parse(body.messages.findLast(m=>m.role==='user').content[0].text.split('\n用户需求：')[0]);
   return reply({tool_calls:[{id:'image',function:{name:'create_image',arguments:JSON.stringify({title:context.planItem.purpose,prompt:`设计 ${context.planItem.purpose}`,reference_ids:context.selection,text_mode:'none',text_content:[],...(deliverySpec?.aspectRatio?{aspect_ratio:deliverySpec.aspectRatio}:{})})}}]});
  }
  imageCalls++;const callNumber=imageCalls;imageInFlight++;maxImageInFlight=Math.max(maxImageInFlight,imageInFlight);
  if(barrier){if(callNumber===barrier)release();await started}
  if(imageDelays[callNumber-1])await new Promise(resolve=>setTimeout(resolve,imageDelays[callNumber-1]));
  imageInFlight--;
  if(callNumber===transportFailAt)throw new TypeError('fetch failed',{cause:Object.assign(new Error('other side closed'),{code:'UND_ERR_SOCKET'})});
  if(callNumber===failAt)return {ok:false,status:500,json:async()=>({error:{message:'mock image failure'}})};
  return {ok:true,json:async()=>({data:[{b64_json:fixture}]})};
 };
 const port=nextPort++;
 const server=createApp({base,dataDir:dir,port,env:{ZHIPU_API_KEY:'mock-secret',ARK_API_KEY:'mock-secret',ARK_IMAGE_RESERVE_FEN:reserveFen,FORMA_IMAGE_CONCURRENCY:concurrency,FORMA_DEBUG_TRACE:transportFailAt?'1':'0'},fetcher});
 await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const api=async(route,payload)=>{const response=await fetch(origin+'/api/'+route,payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{});return {status:response.status,data:await response.json()}};
 try{
  const upload=(await api('upload',{label:'产品.png',data:'data:image/png;base64,'+fixture})).data;
  const id=upload.uploadedId;
  const roleResult=await api('role',{id,role:'product'});assert.equal(roleResult.status,200,JSON.stringify(roleResult.data));assert.equal(roleResult.data.project.uploads[0].role,'product');
  if(foreignRef)foreignId=(await api('upload',{label:'不应使用的其他素材.png',data:'data:image/png;base64,'+otherFixture})).data.uploadedId;
  const startedAt=Date.now();
  await api('run',{text:text||`请制作 ${requestedCount} 张电商图片`,selection:[id],requestId:'suite'});
  let state;
  for(let i=0;i<100;i++){state=(await api('state')).data;if(state.project.jobs.at(-1)?.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,10))}
  if(continueRemaining||retryOrder){const firstJob=state.project.jobs.at(-1);await api('continue-plan',{jobId:firstJob.id,itemId:retryOrder?firstJob.plan.items[retryOrder-1].id:undefined,requestId:'resume'});for(let i=0;i<100;i++){state=(await api('state')).data;if(state.project.jobs.at(-1)?.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,10))}}
  const trace=transportFailAt?JSON.parse(readFileSync(path.join(dir,'debug-traces',state.project.jobs.at(-1).id+'.json'))):null;
  return {state,imageCalls,maxImageInFlight,requests,id,trace,elapsedMs:Date.now()-startedAt};
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true})}
}

test('规划器多规划一张时在任何付费生图前失败，避免用户要求两张却制作三张',async()=>{
 const {state,imageCalls}=await scenario({count:3,requestedCount:2});
 assert.equal(state.project.jobs.at(-1).status,'failed');
 assert.match(state.project.jobs.at(-1).error,/数量与用户要求不符/);
 assert.equal(imageCalls,0);
});

test('多图交付五张时同轮全部完成，视觉质量仍待验收',async()=>{
 const {state,imageCalls,requests,id}=await scenario({count:5});const job=state.project.jobs.at(-1);
 assert.equal(job.status,'completed');assert.equal(job.plan.version,1);assert.equal(job.plan.items.length,5);
 assert.deepEqual(job.plan.items.map(i=>i.status),Array(5).fill('completed'));
 assert.equal(job.delivery.delivered,5);assert.equal(job.delivery.quality,'not_evaluated');assert.equal(imageCalls,5);
 assert.equal(state.project.assets.length,5);assert.ok(state.project.assets.every(a=>a.source.jobId===job.id&&a.source.referenceIds.includes(id)));
 assert.ok(state.project.assets.every(a=>a.versions[0].image.startsWith('/media/')));
 assert.equal(state.budget.usedFen,90);assert.ok(!JSON.stringify(job.events).includes('mock-secret'));
 assert.ok(!JSON.stringify(job.events).includes('base64'));
 assert.equal(requests.filter(r=>r.url.includes('volces')).length,5);
});

test('用户明确要求八张时不被固定的四张或单轮预算截断',async()=>{
 const {state,imageCalls}=await scenario({count:8});const job=state.project.jobs.at(-1);
 assert.equal(job.status,'completed');assert.equal(job.delivery.delivered,8);assert.equal(imageCalls,8);
});

test('用户明确要求十张时必须规划十张，否则不发送付费请求',async()=>{
 const {state,imageCalls}=await scenario({count:9,requestedCount:10});
 assert.equal(state.project.jobs.at(-1).status,'failed');assert.equal(imageCalls,0);
 assert.match(state.project.jobs.at(-1).error,/要求 10 张，规划了 9 张/);
});

test('五张并发中一张失败后保留在途作品，不启动后续两张或自动重试',async()=>{
 const {state,imageCalls,maxImageInFlight}=await scenario({count:7,barrier:5,failAt:2,imageDelays:[30,5,40,40,40]});const job=state.project.jobs.at(-1);
 assert.equal(job.status,'partial');assert.deepEqual(job.plan.items.map(i=>i.status),['completed','failed','completed','completed','completed','pending','pending']);
 assert.equal(job.delivery.delivered,4);assert.equal(state.project.assets.length,4);assert.equal(imageCalls,5);assert.equal(maxImageInFlight,5);
 assert.match(job.plan.items[1].error,/HTTP 500/);
});

test('五张同时生成，后完成的首图仍按计划顺序放到画布',async()=>{
 const {state,imageCalls,maxImageInFlight}=await scenario({count:5,imageDelays:[35,5,10,5,15]});const job=state.project.jobs.at(-1);
 assert.equal(job.status,'completed');assert.equal(imageCalls,5);assert.equal(maxImageInFlight,5);
 assert.deepEqual(state.project.assets.map(asset=>asset.source.planOrder),[1,2,3,4,5]);
 assert.deepEqual(state.project.assets.map(asset=>asset.x),[80,510,940,1370,80]);
});

test('并行上限可降回两张，独立作品仍完整交付',async()=>{
 const {state,maxImageInFlight}=await scenario({count:5,concurrency:2,imageDelays:[20,20,20,20,20]});
 assert.equal(state.project.jobs.at(-1).status,'completed');
 assert.equal(maxImageInFlight,2);
});

test('相同的五张独立图片在模拟慢接口下，五并行缩短整轮等待',async t=>{
 const imageDelays=Array(5).fill(180);
 const two=await scenario({count:5,concurrency:2,imageDelays});
 const five=await scenario({count:5,concurrency:5,imageDelays});
 assert.equal(two.state.project.jobs.at(-1).status,'completed');
 assert.equal(five.state.project.jobs.at(-1).status,'completed');
 assert.ok(five.elapsedMs+120<two.elapsedMs,`两并行 ${two.elapsedMs} ms，五并行 ${five.elapsedMs} ms`);
 t.diagnostic(`模拟慢接口：两并行 ${two.elapsedMs} ms，五并行 ${five.elapsedMs} ms`);
});

test('Planning 的整套画幅和逐张设计意图传给执行 Agent，并锁定四张为同一比例',async()=>{
 const {state,requests}=await scenario({count:4,deliverySpec:{platform:'通用中文电商',imageType:'主图套图',aspectRatio:'1:1'}});
 const plan=state.project.jobs.at(-1).plan;
 assert.equal(plan.deliverySpec.aspectRatio,'1:1');
 assert.ok(plan.items.every(item=>item.aspectRatio==='1:1'&&item.designIntent&&item.copyDirection));
 const calls=requests.filter(request=>request.url.includes('bigmodel')&&request.body.tools);
 assert.equal(calls.length,4);
 for(const call of calls){
  const imageTool=call.body.tools.find(tool=>tool.function.name==='create_image');
  assert.deepEqual(imageTool.function.parameters.properties.aspect_ratio.enum,['1:1']);
  assert.ok(imageTool.function.parameters.required.includes('aspect_ratio'));
  const content=call.body.messages.findLast(message=>message.role==='user').content[0].text;
  assert.match(content,/设计意图：向买家解释/);
  assert.match(content,/文字方向：/);
 }
});

test('要求下一张参考上一张结果时仍逐张执行',async()=>{
 const {state,maxImageInFlight}=await scenario({count:3,text:'请制作 3 张电商图片，后一张要参考上一张的生成结果',imageDelays:[20,20,20]});
 assert.equal(state.project.jobs.at(-1).status,'completed');
 assert.equal(maxImageInFlight,1);
});

test('生图连接断开时记录底层错误码，已在途的另一张仍可保存',async()=>{
 const {state,trace}=await scenario({count:2,transportFailAt:1,imageDelays:[5,20]});
 assert.equal(state.project.jobs.at(-1).status,'partial');
 assert.equal(state.project.assets.length,1);
 const failure=trace.events.find(event=>event.stage==='seedream_transport_failure');
 assert.equal(failure.details[0].message,'fetch failed');
 assert.equal(failure.details[1].code,'UND_ERR_SOCKET');
 assert.ok(failure.elapsedMs>=0);
});

test('某张图片失败后用户主动继续，计划升版且已完成作品保留',async()=>{
 const {state,imageCalls}=await scenario({count:5,failAt:2,continueRemaining:true});const [first,second]=state.project.jobs;
 assert.equal(first.status,'partial');assert.equal(second.status,'completed');assert.equal(second.plan.version,2);assert.equal(second.plan.revisionOf,first.id);
 assert.equal(second.plan.items.filter(i=>i.status==='completed').length,5);assert.equal(second.plan.items[0].assetId,first.plan.items[0].assetId);
 assert.equal(state.project.assets.length,5);assert.equal(imageCalls,6);
});

test('提高供应商预留价后仍遵守总额度，不再使用单轮 ¥0.80 上限',async()=>{
 const {state,imageCalls}=await scenario({count:4,reserveFen:25,preSpendFen:7910});const job=state.project.jobs.at(-1);
 assert.equal(job.status,'partial');assert.equal(job.delivery.delivered,2);assert.equal(imageCalls,2);
 assert.ok(state.budget.usedFen<=8000);assert.deepEqual(job.plan.items.map(i=>i.status),['completed','completed','pending','pending']);
});

test('规划器返回本轮未选的项目图片 ID 时，执行层剔除该素材',async()=>{
 const {state,requests,id}=await scenario({count:1,foreignRef:true});const item=state.project.jobs.at(-1).plan.items[0];
 assert.deepEqual(item.referenceIds,[id]);assert.equal(requests.find(r=>r.url.includes('volces')).body.image.length,1);
});

test('总预算不足且尚未调用生图时，计划保持待执行而非失败',async()=>{
	 const {state,imageCalls}=await scenario({count:2,preSpendFen:7995});const job=state.project.jobs.at(-1);
 assert.equal(job.status,'pending');assert.equal(job.delivery.delivered,0);assert.equal(imageCalls,0);
 assert.deepEqual(job.plan.items.map(i=>i.status),['pending','pending']);
});

test('服务重启后保留已结束的待执行计划，并将中断中的计划项恢复为待执行',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'forma-restart-'));
 const item=id=>({id,purpose:id,status:'pending',assetId:null});
 const completedPending={id:'deferred',status:'pending',finishedAt:'2026-10-09T00:00:00Z',plan:{version:1,items:[item('a')]}};
 const interrupted={id:'interrupted',status:'running',plan:{version:1,items:[{...item('b'),status:'running'}]}};
 writeFileSync(path.join(dir,'project.json'),JSON.stringify({id:'project',brief:'',messages:[],uploads:[],assets:[],jobs:[completedPending,interrupted]}));
 const server=createApp({base,dataDir:dir,port:4197,env:{}});await new Promise(resolve=>server.listen(4197,'127.0.0.1',resolve));
 try{const state=await (await fetch('http://127.0.0.1:4197/api/state')).json();assert.equal(state.project.jobs[0].status,'pending');assert.equal(state.project.jobs[1].status,'failed');assert.equal(state.project.jobs[1].plan.items[0].status,'pending')}
 finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true})}
});

test('只重试指定的失败卡片，同一计划的其余未制作图片不自动扣费',async()=>{
 const {state,imageCalls}=await scenario({count:3,concurrency:1,failAt:2,retryOrder:2});
 const [first,retry]=state.project.jobs;
 assert.equal(imageCalls,3);
 assert.deepEqual(retry.plan.items.map(i=>i.status),['completed','completed','pending']);
 assert.equal(retry.plan.items[0].assetId,first.plan.items[0].assetId);
 assert.equal(state.project.assets[1].x,510);
});

test('五张作品分批执行期间共用开工时的上下文，不将刚生成的兄弟作品引入后续输入',async()=>{
 const {requests,state}=await scenario({count:5,concurrency:2});
 const inputs=requests.filter(r=>r.body.tools&&!r.body.messages.some(m=>m.role==='tool')).map(r=>
  JSON.parse(r.body.messages.findLast(m=>m.role==='user').content[0].text.split('\n用户需求：')[0]));
 assert.equal(inputs.length,5);
 assert.equal(state.project.assets.length,5);
 for(const input of inputs){
  assert.deepEqual(input.assets,[]);
  assert.deepEqual(input.contextSnapshot,inputs[0].contextSnapshot);
  assert.deepEqual(input.taskContext,inputs[0].taskContext);
  assert.equal(input.contextSnapshot.current.text,'请制作 5 张电商图片');
 }
 assert.equal(new Set(inputs.map(input=>input.planItem.id)).size,5);
});

test('同批依赖成图的任务等待真实文件，独立项可先执行',async()=>{
 const {state,maxImageInFlight,requests}=await scenario({count:3,dependencies:[[],[1],[]],imageDelays:[40,10,10]});
 const job=state.project.jobs.at(-1);
 assert.equal(job.status,'completed');
 assert.equal(maxImageInFlight,2);
 assert.ok(job.plan.items[1].referenceIds.includes(job.plan.items[0].assetId));
 assert.equal(requests.filter(r=>r.url.includes('volces')).at(-1).body.image.length,2);
});
