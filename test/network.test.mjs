import test from 'node:test';
import assert from 'node:assert/strict';
import {providerFetch} from '../backend/network.mjs';
const url='https://ark.cn-beijing.volces.com/api/v3/images/generations';
const fail=(...errors)=>new TypeError('fetch failed',{cause:new AggregateError(errors)});
const timeout={syscall:'connect',code:'ETIMEDOUT'};
const offline={syscall:'connect',code:'ENETUNREACH'};
const noop=()=>{};
test('IPv4 超时和 IPv6 不可达均发生在发送前，重连后只提交一次',async()=>{
 let calls=0;
 const request=providerFetch(async()=>{
  if(++calls<3)throw fail(timeout,offline);
  return {ok:true,status:200};
 },noop,'creation',noop);
 assert.equal((await request(url,{})).status,200);
 assert.equal(calls,3);
});
test('混合断线、超时阶段不明、HTTP 拒绝均不重发',async()=>{
 for(const error of [fail(timeout,{code:'ECONNRESET'}),fail({code:'ETIMEDOUT'}),null]){
  let calls=0;
  const request=providerFetch(async()=>{
   calls++;
   if(error)throw error;
   return {ok:false,status:429};
  },noop,'creation',noop);
  if(error)await assert.rejects(request(url,{}),/提交结果待确认/);
  else assert.equal((await request(url,{})).status,429);
  assert.equal(calls,1);
 }
});
test('三次均未连接时标记未提交，等待时取消会停止重连',async()=>{
 for(const cancel of [false,true]){
  const controller=new AbortController();
  let calls=0;
  const request=providerFetch(async()=>{calls++;throw fail(timeout)},noop,'review',()=>{if(cancel)controller.abort()});
  await assert.rejects(request(url,{signal:controller.signal}),cancel?{name:'AbortError'}:{unsent:true});
  assert.equal(calls,cancel?1:3);
 }
});
