import test from 'node:test';
import assert from 'node:assert/strict';
import {materialCatalog,withSources,validateImageInputs} from '../backend/run-context.mjs';
import {parsePlan} from '../backend/task.mjs';

test('同一轮冻结作品版本和引用来源，保留显式引用顺序',()=>{
 const asset={id:'poster',versions:[{image:'first'}],source:{referenceIds:['a']}};
 const catalog=materialCatalog({assets:[asset],uploads:[{id:'a'},{id:'b'}]});
 asset.versions[0].image='second';
 asset.source.referenceIds.length=0;
 assert.equal(catalog.refs.at(-1).url,'first');
 assert.deepEqual(withSources(catalog,['b','poster']),['b','poster','a']);
});
test('规划不再静默裁掉第4至10张，编辑原图也计入总量',()=>{
 const ids=Array.from({length:11},(_,i)=>'u'+i);
 const project={uploads:ids.map(id=>({id})),assets:[]};
 const items=parsePlan({content:JSON.stringify({mode:'generate',items:[{referenceIds:ids.slice(0,10)}]})},{text:'做一张',selection:ids},project).items;
 assert.deepEqual(items[0].referenceIds,ids.slice(0,10));
 validateImageInputs(items);
 assert.throws(()=>validateImageInputs([{...items[0],targetAssetId:'target'}]),/最多接收 10/);
 assert.throws(()=>validateImageInputs([{order:1,referenceIds:ids}]),/11 张/);
});

import {canvasIndex,canvasBindings} from '../backend/canvas-context.mjs';
test('水杯四张主图与三张延展区分批内第三和全局第三，重试与删除不改原序号',()=>{
 const group=(batchId,items)=>({id:batchId,plan:{batchId,items:items.map((assetId,i)=>({assetId,order:i+1}))}});
 const project={assets:'1234578'.split('').map(id=>({id})),jobs:[group('A','1234'.split('')),group('B',['5',null,'7']),group('C',['8']),group('B',['5','6','7'])]};
 const batches=canvasIndex(project);
 assert.equal(batches.length,3);
 assert.deepEqual(batches[1].works.at(-1),{assetId:'7',order:3,canvasOrder:6});
 assert.equal(batches[0].works[2].assetId,'3');
 assert.equal(canvasBindings({canvasBatches:batches},{decision:{canvasIds:['6']}}),null);
});
test('编辑不能把唯一的排版参考强行当作目标',()=>{
 const project={uploads:[],assets:[{id:'poster'},{id:'cup'}]};
 const job={text:'参考海报修改水杯',selection:['poster'],taskContext:{delivered:[{assetId:'cup'}]}};
 const parse=targetAssetId=>parsePlan({content:JSON.stringify({decision:{operation:'edit'},mode:'edit',items:[{referenceIds:['poster'],targetAssetId}]})},job,project);
 assert.equal(parse('cup').items[0].targetAssetId,'cup');
 assert.throws(()=>parse('missing'),/选择要修改的作品/);
 assert.throws(()=>parse(null),/选择要修改的作品/);
});
