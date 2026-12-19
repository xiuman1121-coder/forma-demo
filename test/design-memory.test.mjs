import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Budget,versionAsset} from '../backend/core.mjs';
import {runTask} from '../backend/task.mjs';
import {updateMemory,memoryFor,rememberVisuals} from '../backend/design-memory.mjs';
import {buildContextSnapshot} from '../backend/context-snapshot.mjs';
import {materialCatalog} from '../backend/run-context.mjs';

test('项目内按商品复用，规格须有原话，临时修改、只读与另一商品隔离',()=>{
 const project={uploads:[{id:'a'},{id:'b'}],assets:[]},task={productIds:['a']};
 const save=(id,text,changes,operation='generate')=>updateMemory({project,task,job:{id,text},decision:{operation},seen:new Set(['a']),memory:{visible:'透明瓶身',changes}});
 const rule=(quote,action='set')=>({scope:'task',action,key:'背景',quote});
 save('1','容量500ml，背景用白色',[{scope:'product',key:'容量',action:'set',quote:'容量500ml'},{scope:'product',key:'功能',action:'set',quote:'防漏'},rule('背景用白色')]);
 const old=memoryFor(project,task);
 save('2','背景用蓝色',[rule('背景用蓝色')],'read');
 assert.deepEqual(memoryFor(project,task),old);
 save('3','背景用绿色',[rule('背景用绿色')]);
 assert.equal(memoryFor(project,task).activeRules[0].quote,'背景用绿色');
 assert.deepEqual(memoryFor(project,task,old),old);
 save('4','取消背景要求',[rule('取消背景要求','remove')]);
 save('5','只加七成水',[],'edit');
 assert.deepEqual(memoryFor(project,task).activeRules,[]);
 assert.equal(task.history.length,2);
 const profile=memoryFor(JSON.parse(JSON.stringify(project)),{productIds:['a']}).product;
 assert.deepEqual(profile.facts.map(f=>f.quote),['容量500ml']);
 assert.equal(profile.visible,'透明瓶身');
 assert.equal(memoryFor(project,{productIds:['b']}).product,null);
});
test('只有实际读到的图能写入观察，更换版本不沿用旧描述',()=>{
 const project={assets:[{id:'x',versions:[{image:'a'}]}],uploads:[{id:'a'}]};
 updateMemory({project,task:{productIds:['a']},job:{id:'j'},decision:{operation:'draft'},memory:{visible:'猜测'},seen:new Set()});
 assert.equal(project.productProfiles[0].visible,'');
 const note=[{id:'x',description:'左上标题'}];
 rememberVisuals(project,note,new Set());
 assert.equal(materialCatalog(project).assets[0].visualNote,undefined);
 rememberVisuals(project,note,new Set(['x']));
 assert.equal(materialCatalog(project).assets[0].visualNote,'左上标题');
 versionAsset(project.assets[0],{image:'b'});
 assert.equal(materialCatalog(project).assets[0].visualNote,undefined);
});
test('短对话超过六轮仍可纳入，长对话优先保留最近内容',()=>{
 const project={uploads:[],assets:[],messages:Array.from({length:14},(_,i)=>({jobId:String(i),role:'user',text:'短消息'}))};
 assert.equal(buildContextSnapshot(project,{id:'now'}).recentTurns.length,14);
 const limited=buildContextSnapshot(project,{id:'now'},{charLimit:210}).recentTurns;
 assert.ok(limited.length<14);
 assert.equal(limited.at(-1).sourceJobId,'13');
});
test('规划看到商品原图后，执行 Agent 和生图请求均收到同一商品特征',async t=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'forma-memory-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const image=readFileSync(new URL('../dist/assets/a.png',import.meta.url));
 mkdirSync(path.join(dir,'media'));writeFileSync(path.join(dir,'media/a.png'),image);
 const job={id:'job',text:'做一张水杯主图，容量500ml',selection:['cup'],usage:[],events:[]};
 const project={id:'p',brief:'',messages:[],jobs:[job],assets:[],uploads:[{id:'cup',role:'reference',kind:'image',url:'/media/a.png'}]};
 let sent,context;
 const fetcher=async(url,options)=>{
  const body=JSON.parse(options.body);
  if(url.includes('volces')){sent=body;return {ok:true,json:async()=>({data:[{b64_json:image.toString('base64')}]})}}
  const reply=message=>({ok:true,json:async()=>({choices:[{message}]})});
  if(!body.tools)return reply({content:JSON.stringify({decision:{operation:'generate',relation:'new',materialRoles:{productIds:['cup']}},mode:'generate',items:[{purpose:'白底主图',referenceIds:['cup']}],memory:{visible:'米白提环透明杯身',changes:[{scope:'product',key:'容量',action:'set',quote:'容量500ml'}]}})});
  assert.ok(!body.tools.some(t=>['restore_version','save_brief','edit_text'].includes(t.function.name)));
  context=JSON.parse(body.messages.find(m=>m.role==='user').content[0].text.split('\n用户需求：')[0]);
  return reply({tool_calls:[{id:'call',function:{name:'create_image',arguments:JSON.stringify({title:'白底主图',prompt:'给运动水杯做一张电商白底主图',reference_ids:['cup'],text_mode:'none'})}}]});
 };
 await runTask({project,job,env:{ZHIPU_API_KEY:'mock',ARK_API_KEY:'mock'},budget:new Budget(path.join(dir,'budget.json'),1000),dataDir:dir,fetcher,emit:()=>{},persist:()=>{}});
 assert.equal(context.contextSnapshot.designMemory.product.facts[0].quote,'容量500ml');
 assert.match(sent.prompt,/米白提环透明杯身/);
 assert.equal(project.assets.length,1);
});
