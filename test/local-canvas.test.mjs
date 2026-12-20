import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server.mjs';
import {routeRequest} from '../backend/routing.mjs';

test('入口优先于文字，含额外修改的命令交给规划',()=>{
 for(const [path,b,expected] of [
  ['split-upload',{text:'把图放到画布'},'split_layers'],
  ['run',{text:'请帮我把这张图拆分成图层'},'split_layers'],
  ['run',{text:'帮我把这 3 张图放在画布上，什么东西也不要改。'},'add_to_canvas'],
  ['run',{text:'如何拆分图层？'},'plan'],
  ['run',{text:'拆分图层，再把杯子改成蓝色'},'plan'],
  ['run',{text:'拆分图层',answer:{}},'plan'],
  ['continue-plan',{text:'拆分图层'},'continue_plan'],
  ['white-product',{text:'拆分图层'},'white_product']
 ])assert.equal(routeRequest('/api/'+path,b).operation,expected);
});
async function setup(t,port,history=[]){
 const dir=mkdtempSync(path.join(tmpdir(),'forma-route-'));
 const source={id:'u',url:'/media/a.png',label:'海报.png',kind:'image'};
 const state={id:'p',title:'',jobs:history.map((_,i)=>({id:String(i),status:'completed',routingDecision:{operation:'read'}})),
  messages:history.flatMap((attachments,i)=>[{role:'user',jobId:String(i),text:'看看素材',attachments},{role:'assistant',text:'看完了'}]),
  assets:[],uploads:history.length?[source,{...source,id:'v',label:'第二张.png'}]:[source]};
 writeFileSync(path.join(dir,'project.json'),JSON.stringify({...state,archived:[{...state,id:'q',title:'旧项目'}]}));
 let done;
 const server=createApp({dataDir:dir,env:{},port,split:()=>new Promise(resolve=>{done=resolve})});
 writeFileSync(path.join(dir,'media/a.png'),Buffer.from('89504e470d0a1a0a0000000d494844520000000800000006','hex'));
 await new Promise(r=>server.listen(port,'127.0.0.1',r));
 t.after(()=>{server.closeAllConnections();server.close();rmSync(dir,{recursive:true,force:true})});
 const api=async(route='state?project=p',body)=>{
  const r=await fetch('http://127.0.0.1:'+port+'/api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:'p',...body})}:{});
  return {status:r.status,...await r.json()};
 };
 return {api,finish:layers=>done(layers)};
}
const req={photoId:'u',requestId:'split-1'};
test('首页拆分只保留一个任务，按实际图层回复，紧凑保存不回传整个项目',async t=>{
 const {api,finish}=await setup(t,4951);
 const start=await api('split-upload',req);
 assert.equal(start.status,202);
 assert.equal(start.project.assets.length,1);
 assert.match(start.project.messages[0].text,/拆分图层/);
 assert.equal((await api('split-upload',req)).project.jobs.length,1);
 finish({width:8,height:6,items:[{kind:'object'},{kind:'text',text:'夏天'}]});
 const {project}=await api();
 assert.equal(project.assets.length,2);
 assert.equal(project.assets[1].x,project.jobs[0].slot.x);
 assert.match(project.messages.at(-1).text,/1 个主体和1 个文字图层/);
 const edit={dx:0,dy:0,scale:1,visible:true};
 const data='data:image/jpeg;base64,'+Buffer.from('ffd8ffc00011080006000803012200021101031101ffd9','hex').toString('base64');
 const saved=await api('save-layers',{compact:true,expectedVersion:project.version,id:project.assets[1].id,data,edits:[edit,{...edit,tint:'#111111',copy:'秋天'}]});
 assert.equal(saved.saved.layers.items[1].copy,'秋天');
 assert.equal(saved.project,undefined);
 assert.equal((await api()).project.assets[0].versions[0].image,'/media/a.png');
});
test('未识别图层保留原图，重命名其他项目不切换项目并防止旧名称覆盖',async t=>{
 const {api,finish}=await setup(t,4952);
 await api('split-upload',req);finish(null);
 const {project}=await api();
 assert.equal(project.assets.length,1);
 assert.equal(project.jobs[0].status,'failed');
 assert.match(project.messages.at(-1).text,/未能拆分/);
 const rename={id:'q',title:'  秋季新品  ',previousTitle:'旧项目'};
 const result=await api('rename',rename);
 assert.equal(result.project.id,'p');
 assert.equal(result.projects.find(p=>p.id==='q').title,'秋季新品');
 assert.equal((await api('rename',rename)).status,409);
 assert.equal((await api('rename',{...rename,title:' '})).status,400);
});
test('取消拆分后即使识别结果迟到，也不生成副本或写入成功回复',async t=>{
 const {api,finish}=await setup(t,4953);
 const {project}=await api('split-upload',req);
 await api('cancel',{jobId:project.jobs[0].id});
 finish({width:8,height:6,items:[{kind:'object'}]});
 const result=await api();
 assert.equal(result.project.assets.length,1);
 assert.equal(result.project.jobs[0].status,'cancelled');
 assert.match(result.project.messages.at(-1).text,/已停止拆分/);
});

test('素材分析后空选区放图只沿用本项目上一轮发出的图片',async t=>{
 const {api}=await setup(t,4954,[[{id:'u'}]]);
 const body={text:'帮我放到画布上。',selection:[],requestId:'place'};
 const result=await api('run',body);
 assert.equal(result.status,200);
 assert.deepEqual(result.project.assets.map(a=>a.title),['海报.png']);
 assert.equal((await api('run',body)).project.assets.length,1);
 const explicit=await api('run',{...body,requestId:'other',selection:['v']});
 assert.equal(explicit.project.assets.at(-1).title,'第二张.png');
});
test('上一轮多图保持发送顺序，数量不符不写入',async t=>{
 const {api}=await setup(t,4955,[[{id:'v'},{id:'u'}]]);
 const result=await api('run',{text:'把一张图放到画布',requestId:'one'});
 assert.equal(result.status,400);
 const all=await api('run',{text:'放到画布上',requestId:'all'});
 assert.deepEqual(all.project.assets.map(a=>a.title),['第二张.png','海报.png']);
});
test('不越过无附件的上一轮查找旧上传',async t=>{
 const {api}=await setup(t,4956,[[{id:'u'}],[]]);
 assert.equal((await api('run',{text:'放到画布上',requestId:'none'})).status,400);
});
