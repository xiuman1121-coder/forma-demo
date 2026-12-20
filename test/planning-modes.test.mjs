import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePlan,revisePlan} from '../backend/task.mjs';
import {planningInstructions,executionDirection} from '../backend/planning-instructions.mjs';
test('规划说明区分做图、讨论、改方案、确认、裁切与修改成品',()=>{
 const instructions=planningInstructions();
 for(const name of ['read','draft','revise','confirm','generate','edit','crop_grid','clarify','pendingActionId','referenceUses','sourceRevisionId'])assert.ok(instructions.includes(name));
 assert.match(instructions,/默认 5 张/);
});
test('局部修改不接收换构图指令，即便输入提及风格延展',()=>{
 const plan=parsePlan({content:JSON.stringify({mode:'edit',designMode:'style_extension',items:[{targetAssetId:'cup',newComposition:'重新构图'}]})},{text:'上次风格延展的图只加水',selection:['cup']},{assets:[{id:'cup'}],uploads:[]});
 assert.equal(plan.designMode,'local_edit');
 assert.doesNotMatch(executionDirection(plan,plan.items[0]),/重新构图/);
});
test('借排版与风格延展按实际计划区分，重试沿用相同路径',()=>{
 const message=designMode=>({content:JSON.stringify({mode:'generate',designMode,items:[{}]})});
 const job={text:'借上次风格延展的版式，换商品',selection:[]},p={uploads:[],assets:[]};
 const plan=parsePlan(message('layout_transfer'),job,p);
 assert.equal(revisePlan(plan).designMode,'layout_transfer');
 assert.match(executionDirection(plan,plan.items[0]),/沿用指定/);
 assert.throws(()=>parsePlan(message('style_extension'),job,p),/风格延展计划/);
});

test('仅在明确生图决策一致时展开嵌套的 mode 对象',async()=>{
 const {parsePlanningJSON}=await import('../backend/routing.mjs');
 const plan={decision:{operation:'generate'},mode:{name:'generate',designMode:'layout_transfer',items:[{purpose:'主图'}]}};
 const normalized=parsePlanningJSON(JSON.stringify(plan));
 assert.equal(normalized.mode,'generate');
 assert.equal(normalized.items[0].purpose,'主图');
 assert.equal(normalized.designMode,'layout_transfer');
 assert.equal(typeof parsePlanningJSON(JSON.stringify({...plan,items:[]})).mode,'object');
 assert.equal(typeof parsePlanningJSON(JSON.stringify({...plan,decision:{operation:'read'}})).mode,'object');
});

test('重排可追溯多次修改之前的原始参考且处理循环来源',async()=>{
 const {materialCatalog,withSources}=await import('../backend/run-context.mjs');
 const project={uploads:[{id:'product'},{id:'style'}],assets:[
  {id:'portrait',source:{referenceIds:['product','style'],parentAssetId:'square'}},
  {id:'square',source:{parentAssetId:'portrait'}},
  {id:'latest',source:{parentAssetId:'square'}}
 ]};
 assert.deepEqual(new Set(withSources(materialCatalog(project),['latest'])),new Set(['latest','square','portrait','product','style']));
 const plan=parsePlan({content:JSON.stringify({mode:'edit',designMode:'layout_transfer',items:[{targetAssetId:'latest',referenceIds:['product','style'],newComposition:'方版重新分配留白'}]})},{text:'重绘为1:1',selection:['latest']},project);
 assert.deepEqual(plan.items[0].referenceIds,['product','style']);
 assert.equal(plan.items[0].aspectRatio,'1:1');
 assert.match(plan.items[0].newComposition,/重新分配/);
});

test('重绘为 1:1，不要 3:4，继承原始版式及商品',()=>{
 const project={jobs:[{id:'old',routingDecision:{materialRoles:{productIds:['cup'],styleIds:['poster']}}}],assets:[{id:'first',source:{jobId:'old',referenceIds:['cup','poster']}}],uploads:[{id:'cup'},{id:'poster'}]};
 const plan=parsePlan({content:JSON.stringify({mode:'edit',designMode:'layout_transfer',deliverySpec:{aspectRatio:'1:1'},items:[{targetAssetId:'first',referenceIds:['cup']}]})},{text:'重绘成 1:1 的，我不要 3:4 的',selection:['first']},project);
 assert.equal(plan.items[0].aspectRatio,'1:1');
 assert.deepEqual(plan.items[0].referenceIds,['cup','poster']);
});
test('拖动首图后下一张避开已占位置',async()=>{
 const {nextCanvasSlot}=await import('../backend/core.mjs');
 assert.equal(nextCanvasSlot({assets:[{x:273.45,y:160}]}),2);
 assert.equal(nextCanvasSlot({assets:[{x:80,y:160}]}),1);
});
