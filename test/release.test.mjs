import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blank,projectStore} from '../backend/projects.mjs';
import {bindDesignInputs,offer,resolveChoice} from '../backend/choices.mjs';
import {readReview,reviewer} from '../backend/review.mjs';
import {createApp} from '../server.mjs';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

test('本轮风格引用不查自己的历史，商品和参考图都保留，审批引用不丢弃',()=>{
 const project={uploads:[{id:'cup'},{id:'perfume'}],creativeTasks:[{id:'task',productIds:['cup']}]};
 const job={id:'now',selection:['perfume']};
 const d={operation:'generate',materialRoles:{productIds:['cup'],styleIds:['perfume']},sourceJobId:'now',taskId:'task'};
 bindDesignInputs(project,job,d,()=>{});
 assert.deepEqual(job.selection,['perfume','cup']);assert.equal(d.sourceJobId,null);
 for(const change of [{sourceRevisionId:'rev'},{pendingActionId:'action'},{approval:{intent:'approve'}}]){
  const gated={...d,sourceJobId:'now',...change};
  bindDesignInputs(project,job,gated,()=>{});assert.equal(gated.sourceJobId,'now');
 }
});
test('选择卡只接受最新提问及未改动的图片，不采信客户端标签',()=>{
 const p=blank(),j={id:'job',text:'把它调亮',selection:[]};
 p.jobs.push(j);p.assets.push({id:'a',versions:[{image:'/media/a.jpg',at:'1'}]});
 offer(p,j,'哪张？',[{label:'首图',assetId:'a'},{label:'不存在',assetId:'b'}],'target');
 const answer={id:j.choice.options[0].id,jobId:'job',label:'恶意替换'};
 assert.equal(j.choice.options.length,1);assert.equal(resolveChoice(p,answer).confirmedChoice.label,'首图');
 p.assets[0].versions.push({image:'/media/a.jpg',at:'2'});assert.throws(()=>resolveChoice(p,answer),/变化/);
 p.jobs.push({id:'second'});assert.throws(()=>resolveChoice(p,answer),/更新/);
});
test('质检按序号绑定，缺项不可当成通过，异常不丢图',async()=>{
 assert.throws(()=>readReview('{"results":[]}',[1]));
 const p=blank(),job={id:'j',usage:[],text:'杯子',plan:{items:[]},routingDecision:{materialRoles:{productIds:['cup']}}};
 p.uploads.push({id:'cup',url:'/media/cup.jpg'});
 for(const order of [1,2]){
  p.assets.push({id:order,source:{jobId:'j'},versions:[{image:'/media/'+order+'.jpg'}]});
  job.plan.items.push({order,assetId:order,referenceIds:['cup'],status:'completed'});
 }
 let calls=0;
 const inspect=reviewer({dataDir:'.',env:{ZHIPU_API_KEY:'mock'},budget:{reserve(){},finish(){}},preview:async()=>Buffer.from('mock'),fetcher:async(url,o)=>{
  assert.equal(JSON.parse(o.body).messages[0].content.filter(c=>c.type==='image_url').length,3);
  if(calls++)throw Error('offline');
  return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({results:[{order:2,issues:[{kind:'商品',detail:'缺少提手'}]},{order:1,issues:[]}]})}}]})};
 }});
 await inspect(p,job,()=>{});assert.deepEqual(job.plan.items.map(i=>i.review.status),['ok','warning']);
 await inspect(p,job,()=>{});assert.equal(job.plan.items[0].review.status,'unavailable');assert.equal(p.assets.length,2);
});
test('跨项目迁移与重启只恢复完整落盘的成图，不重发请求',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'forma-restart-'));
 try{
  const p=blank(),b=blank(),trash=blank();
  mkdirSync(path.join(dir,'media'));writeFileSync(path.join(dir,'media/a.png'),Buffer.alloc(140));
  const items=['a','b'].map(id=>({id,status:'running',pendingFile:{size:140,asset:{id,source:{jobId:'j',planItemId:id},versions:[{image:'/media/'+id+'.png'}]}}}));
  p.jobs.push({id:'j',text:'测试',selection:[],status:'running',plan:{items}});
  writeFileSync(path.join(dir,'project.json'),JSON.stringify({...p,archived:[b],trash:[trash]}));
  let store=projectStore(dir);store.open(store.find(b.id));store.close();
  const app=createApp({dataDir:dir,env:{},fetcher:()=>assert.fail()});
  await new Promise(r=>app.listen(0,'127.0.0.1',r));await new Promise(r=>app.close(r));
  store=projectStore(dir);
  assert.equal(store.current.id,b.id);assert.equal(store.find(b.id).assets.length,0);assert.equal(store.find(trash.id),null);
  assert.equal(store.find(p.id).jobs[0].status,'partial');assert.deepEqual(store.find(p.id).assets.map(a=>a.id),['a']);
  store.close();
 }finally{rmSync(dir,{recursive:true,force:true})}
});
