import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverySummary} from '../backend/delivery-summary.mjs';
import {mentionMap} from '../backend/canvas-context.mjs';
import {readableText} from '../dist/reference-names.js';

test('重复标题仍能按附件顺序找到画布作品和上传素材',()=>{
 const project={assets:[{id:'a',title:'杯盖特写'}],uploads:[{id:'b',label:'杯盖特写'}]};
 const entries=mentionMap(['b','a'],project);
 assert.deepEqual(entries.map(e=>[e.name,e.id]),[['「杯盖特写」','b'],['「杯盖特写 · 2」','a']]);
 assert.equal(readableText('参考@图片1 修改@图片2',[...project.uploads,...project.assets]),'参考「杯盖特写」 修改「杯盖特写 · 2」');
});
test('回复使用本轮设计重点，不重复固定交付提示',()=>{
 const plan={mode:'generate',items:[{purpose:'杯身展示'},{purpose:'杯盖特写'}],designSummary:'一张看杯型，另一张放大了杯盖细节。'};
 assert.equal(deliverySummary(plan),plan.designSummary);
 assert.equal(deliverySummary({...plan,designSummary:''}),'做了 2 张图，包括杯身展示、杯盖特写。');
 assert.equal(deliverySummary({...plan,revisionOf:'a'},[{order:2,purpose:'杯盖特写'}]),'第 2 张补好了，这组图已经齐了。');
});
