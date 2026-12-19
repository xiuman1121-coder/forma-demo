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
