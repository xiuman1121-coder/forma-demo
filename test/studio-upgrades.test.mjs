import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapMove} from '../dist/alignment.js';
import {boundRequest,isOverflow} from '../backend/context-budget.mjs';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server.mjs';

test('多选以整体边缘或中心吸附，阈值按屏幕像素计算，Alt 关闭',()=>{
 const a={left:10,right:110,top:160,bottom:300},b={...a,left:120,right:220},c={left:320,right:520,top:260,bottom:400};
 const m=snapMove([a,b],[c],96,103,1);
 assert.deepEqual([m.x,m.y,m.guides.length],[100,100,2]);
 assert.equal(snapMove([a,b],[c],96,103,2).x,96);
 assert.equal(snapMove([a,b],[c],96,103,1,true).x,96);
 assert.equal(snapMove([a],[c],358,0,1).x,360);
 assert.equal(snapMove([a],[c],-12,-10,1).y,0);
});
test('整包检查保留原话、绑定图和工具结果，过大时中止',()=>{
 const ctx={contextSnapshot:{taskCandidates:[{id:'other',history:'a'.repeat(210000)}]},selection:['a'],assets:[{id:'a',source:{test:1}}]};
 const part={type:'text',text:JSON.stringify(ctx)+'\n用户需求：修改背景'};
 const messages=[{role:'user',content:[part,{type:'image_url',image_url:{url:'data:image/png;base64,a'}}]},{role:'tool',content:'complete'}];
 const stats=boundRequest(messages);
 assert.equal(stats.images,1);assert.ok(stats.estimate<10000);
 assert.match(part.text,/修改背景$/);assert.match(part.text,/"test":1/);assert.equal(messages.at(-1).content,'complete');
 assert.throws(()=>boundRequest([{role:'user',content:'x'.repeat(800000)}]),/资料过大/);
 assert.ok(isOverflow({code:'context_length_exceeded'}));assert.ok(!isOverflow({message:'Bad request'}));
});
test('预览不改变工作项目，批量移动全成或全退，一次撤销与重做',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'forma-move-')),port=4931;
 const project={id:'a',jobs:[],uploads:[],messages:[],assets:['x','y'].map((id,i)=>({id,x:10+i,y:160,versions:[{}]}))};
 writeFileSync(path.join(dir,'project.json'),JSON.stringify({...project,archived:[{...project,id:'b'}]}));
 const server=createApp({dataDir:dir,env:{},port});await new Promise(r=>server.listen(port,'127.0.0.1',r));
 t.after(()=>{server.closeAllConnections();server.close();rmSync(dir,{recursive:true,force:true})});
 const api=(route,data)=>fetch('http://127.0.0.1:'+port+'/api/'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:'a',...data})}:{});
 const preview=await (await api('state?view=b')).json();
 assert.equal(preview.readOnly,true);assert.equal(preview.project.id,'b');
 assert.equal((await api('state?since='+preview.revision)).status,204);
 const positions=[{id:'x',x:50,y:270},{id:'y',x:51,y:270}];
 assert.equal((await api('move-assets',{positions:[positions[0],{id:'bad'}]})).status,400);
 const current=await (await api('state')).json();
 assert.equal(current.project.id,'a');assert.equal(current.project.assets[0].x,10);
 for(const [route,want] of [['move-assets',50],['undo-canvas',10],['redo-canvas',50]]){
  const result=await (await api(route,{positions})).json();
  assert.deepEqual(result.project.assets.map(a=>a.x),[want,want+1]);
 }
});

test('封面生成共用同一份缩略图，原图不变，批量下载可解包',async t=>{
 const {thumbnail}=await import('../backend/thumbnail.mjs');
 const {zipFiles}=await import('../backend/zip.mjs');
 const {mkdirSync,readFileSync}=await import('node:fs');
 const {execFileSync}=await import('node:child_process');
 const dir=mkdtempSync(path.join(tmpdir(),'forma-cover-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'media','a.png');
 mkdirSync(path.dirname(file));
 const original=readFileSync(new URL('../dist/assets/a.png',import.meta.url));
 writeFileSync(file,original);
 const job=thumbnail(file);
 assert.equal(job,thumbnail(file));
 const result=await job;
 assert.deepEqual(result.subarray(0,2),Buffer.from([255,216]));
 assert.ok(result.length<original.length);
 assert.deepEqual(await thumbnail(file),result);
 assert.deepEqual(readFileSync(file),original);
 const zip=zipFiles([{name:'a.png',data:original},{name:'b.jpg',data:result}]);
 const bytes=Buffer.from(await zip.arrayBuffer());
 assert.equal(bytes.readUInt16LE(bytes.length-12),2);
 if(process.platform==='darwin'){
  writeFileSync(path.join(dir,'images.zip'),bytes);
  execFileSync('unzip',['-t','images.zip'],{cwd:dir});
 }
});

test('规划保留文件尾部规格，大图在读取并编码前先检查体积',async()=>{
 const {buildPlanningInput}=await import('../backend/task.mjs');
 const {checkVisualFiles}=await import('../backend/context-budget.mjs');
 const {truncateSync,mkdirSync}=await import('node:fs');
 const dir=mkdtempSync(path.join(tmpdir(),'forma-long-'));
 try{
  const project={id:'p',uploads:[{id:'doc',kind:'document',text:'示例'.repeat(4800)+'最后规格500ml'}],assets:[],messages:[],jobs:[]};
  const input=buildPlanningInput({project,job:{id:'j',text:'参考附件',selection:['doc']},dataDir:dir});
  assert.match(input.messages[1].content.at(-1).text,/最后规格500ml$/);
  mkdirSync(path.join(dir,'media'));
  const file=path.join(dir,'media/a.png');
  writeFileSync(file,'');truncateSync(file,49*1024*1024);
  assert.throws(()=>checkVisualFiles([{url:'/media/a.png'}],dir),/图片过大/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

import {originalPlacement} from '../backend/routing.mjs';
test('原样放图不吞掉修改、否定、提问或混合指令',()=>{
 for(const s of ['不要把原图放到画布上','可以帮我放到画布吗？','把图片放在画布上再换背景','把图放在画布上，生成两版'])assert.equal(originalPlacement(s),null);
 assert.equal(originalPlacement('请把这三张照片原样放到画布上').count,3);
});
test('三张原图按选择顺序直接上画布，不调用模型，可整组撤销并防重复',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'forma-place-')),port=4984;
 const uploads=['1','2','3'].map(id=>({kind:'image',id,url:'/media/'+id+'.png'}));
 writeFileSync(path.join(dir,'project.json'),JSON.stringify({id:'a',jobs:[],uploads,messages:[],assets:[]}));
 const server=createApp({dataDir:dir,env:{},port,fetcher:()=>assert.fail()});
 await new Promise(r=>server.listen(port,'127.0.0.1',r));
 t.after(()=>{server.closeAllConnections();server.close();rmSync(dir,{recursive:true,force:true})});
 for(const u of uploads)writeFileSync(path.join(dir,u.url),Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001','hex'));
 const post=(route,selection)=>fetch('http://127.0.0.1:'+port+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:'a',requestId:'place',selection,text:'帮我把这 3 张图放在画布上，什么东西也不要改。'})});
 assert.equal((await post('run',['1'])).status,400);
 for(let i=0;i<2;i++){
  const result=await (await post('run',['3','1','2'])).json();
  assert.deepEqual(result.project.assets.map(a=>a.versions[0].image),[uploads[2].url,uploads[0].url,uploads[1].url]);
 }
 assert.equal((await (await post('undo-canvas')).json()).project.assets.length,0);
});
