import test from 'node:test';
import assert from 'node:assert/strict';
import {place} from '../backend/placement.mjs';

test('moved first card retains 70px gaps without skipping a column',()=>{
 const row=[{x:143.796875,y:160,h:412}];
 assert.deepEqual(place(row,'1:1'),{x:573.796875,y:160});
 place(row,'1:1');place(row,'1:1');
 assert.deepEqual(place(row,'1:1'),{x:143.796875,y:642});
});
test('wrap below tallest card and reject overlapping reservation',()=>{
 const row=[];
 place(row,'9:16');
 for(let i=0;i<3;i++)place(row,'1:1');
 assert.deepEqual(place(row,'1:1',{x:80,y:750}),{x:80,y:921});
});

import {bindTaskProduct} from '../backend/task.mjs';
test('recover only the bound source product on unselected continuation',()=>{
 const project={uploads:[{id:'a',role:'product'},{id:'b',role:'product'}],assets:[{id:'c',source:{referenceIds:['a']}}]};
 const plan={mode:'generate',items:[{referenceIds:[]}]},job={selection:[]};
 for(const id of ['b','a']){
  bindTaskProduct(project,{sourceIds:['c']},job,{relation:'continue',materialRoles:{productIds:[id]}},plan);
  assert.deepEqual(plan.items[0].referenceIds,id==='b'?[]:['a']);
 }
 assert.deepEqual(job.selection,['a']);
});
test('later rows follow the first column despite a shifted middle card',()=>{
 const row=[144,574,1016,1434].map(x=>({x,y:160,h:412}));
 for(let i=0;i<8;i++)assert.deepEqual(place(row,'1:1'),{x:144+i%4*430,y:642+Math.floor(i/4)*482});
});
