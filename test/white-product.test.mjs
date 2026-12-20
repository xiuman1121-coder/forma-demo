import test from 'node:test';
import assert from 'node:assert/strict';
import {whiteProductPlan} from '../backend/white-product.mjs';
import {revisePlan} from '../backend/task.mjs';

test('white product isolates one upload, with the same reference and size on retry',()=>{
 const photo={id:'original',kind:'image'};
 const plan=whiteProductPlan(photo);
 for(const current of [plan,revisePlan(plan,[],'job')]){
  assert.equal(current.mode,'generate');
  assert.equal(current.items.length,1);
  assert.deepEqual(current.items[0].referenceIds,['original']);
  assert.equal(current.items[0].aspectRatio,'1:1');
  assert.equal(current.items[0].targetAssetId,null);
 }
 assert.notEqual(whiteProductPlan(photo).items[0].id,plan.items[0].id);
});
test('white product rejects documents or missing photos',()=>{
 for(const input of [undefined,{kind:'document',id:'doc'},{kind:'image'}])assert.throws(()=>whiteProductPlan(input));
});

import {reviewer} from '../backend/review.mjs';
test('white product review compares the bound photo without relying on project memory',async()=>{
 const plan=revisePlan(whiteProductPlan({kind:'image',id:'photo'}),[],'previous');
 Object.assign(plan.items[0],{status:'completed',assetId:'result'});
 const job={id:'job',text:'白底图',usage:[],plan};
 const project={uploads:[{id:'photo',url:'/media/in.webp'}],assets:[{id:'result',source:{jobId:'job'},versions:[{image:'/media/out.jpg'}]}]};
 const seen=[];
 let request;
 const review=reviewer({dataDir:'/test',env:{ZHIPU_API_KEY:'test'},budget:{reserve(){},finish(){}},
  preview:async file=>{seen.push(file);return Buffer.from('test')},
  fetcher:async (_,options)=>{
   request=options.body;
   return Response.json({choices:[{message:{content:JSON.stringify({results:[{order:1,issues:[]}]})}}]});
  }});
 await review(project,job,()=>{});
 assert.deepEqual(seen,['/test/media/in.webp','/test/media/out.jpg']);
 assert.match(request,/接触阴影/);
 assert.match(request,/刺绣/);
 assert.equal(plan.items[0].review.status,'ok');
});
