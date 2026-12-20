import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadAssets} from '../dist/download.js';

test('original downloads bypass export and batch failures are visible',async t=>{
  const links=[];
  globalThis.location={origin:'https://forma.test'};
  globalThis.document={createElement:()=>({click(){links.push([this.href,this.download])},remove(){}}),body:{append(){}}};
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>new Response('',{status:401}));
  const asset={title:'杯/子',versions:[{image:'/media/abcd.jpg?thumb=1'}]};
  await downloadAssets([asset],()=>assert.fail());
  assert.deepEqual(links,[['/media/abcd.jpg','杯_子.jpg']]);
  assert.equal(fetchMock.mock.callCount(),0);
  await assert.rejects(downloadAssets([asset,asset],()=>{}),/重新登录/);
  assert.equal(links.length,1);
  delete globalThis.document;
  delete globalThis.location;
});
