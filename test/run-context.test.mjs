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
