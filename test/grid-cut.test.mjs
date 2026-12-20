import test from 'node:test';
import assert from 'node:assert/strict';
import {detectGrid} from '../dist/grid-cut.js';

for(const [rows,cols] of [[3,3],[2,3],[1,4],[4,1],[4,6],[1,1]]){
 test(`detect regular grid ${rows}x${cols}`,()=>{
  const width=401,height=317,data=new Uint8ClampedArray(width*height*4);
  for(let i=0;i<width*height;i++){
   const v=(Math.floor(i%width*cols/width)+Math.floor(Math.floor(i/width)*rows/height))%2*155;
   data.set([v,v,v,255],i*4);
  }
  const g=detectGrid({width,height,data});
  assert.deepEqual([g.rows,g.cols],[rows,cols]);
 });
}
