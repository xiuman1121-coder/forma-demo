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
