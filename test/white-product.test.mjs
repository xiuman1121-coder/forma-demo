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
