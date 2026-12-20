import test from 'node:test';
import assert from 'node:assert/strict';
import {editLayers,separate} from '../backend/layers.mjs';

const doc={width:8,height:6,background:'/media/a.jpg',items:[{kind:'object',file:'/media/b.png'},{kind:'text',text:'新品上市'}]};
const edits=[{dx:1,dy:2,visible:true,scale:1,file:'/media/evil.png'},{dx:0,dy:0,scale:1,visible:true,tint:'#112233',copy:'夏日上新'}];
const data='data:image/jpeg;base64,'+Buffer.from('ffd8ffc00011080006000803012200021101031101ffd9','hex').toString('base64');
test('layer edits preserve source pixels and immutable file references',()=>{
 const {layers}=editLayers(doc,edits,data);
 assert.equal(layers.items[0].file,doc.items[0].file);
 assert.equal(layers.items[1].copy,'夏日上新');
 assert.equal(layers.items[1].text,'新品上市');
 assert.equal(doc.items[0].dx,undefined);
});
test('reject invalid layers, geometry, image sizes and paths',async()=>{
 assert.throws(()=>editLayers(doc,[],data));
 assert.throws(()=>editLayers(doc,[{...edits[0],dx:Infinity},edits[1]],data));
 assert.throws(()=>editLayers({...doc,width:9},edits,data));
 await assert.rejects(separate('.', '/media/../server.mjs'));
});
