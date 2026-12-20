export async function layerEditor(asset, separate, save){
 const modal=document.createElement('dialog');
 modal.id='layer-editor';
 modal.setAttribute('aria-label','图层编辑');
 modal.innerHTML=`<header><strong>图层分离</strong><span role="status">正在识别主体与文字…</span><button class="close" aria-label="关闭">×</button></header>
 <section hidden><div class="stage"><canvas></canvas></div>
 <div class="panel"><strong>图层</strong><div class="list"></div>
 <div class="controls"><label class="copy">文字<input type="text" maxlength="512"></label>
 <label class="tint">颜色<input type="color"></label>
 <label>大小<input type="range" min="20" max="300"></label>
 <label><input type="checkbox">显示图层</label>
 <button class="reset">还原此层</button></div></div></section>
 <footer hidden><span>拖动图层调整位置</span><button class="save">保存修改</button></footer>`;
 const $=s=>modal.querySelector(s);
 document.body.append(modal);
 let busy=true;
 modal.oncancel=e=>{if(busy)e.preventDefault()};
 modal.onclose=()=>modal.remove();
 $('.close').onclick=()=>modal.close();
 $('.close').disabled=true;
 modal.showModal();
 const status=$('[role=status]');
 function unlock(){busy=false;$('.close').disabled=false}
 try{
  const current=asset.versions.at(-1).layers?asset:await separate();
  const doc=current.versions.at(-1).layers;
  const images=new Map();
  const urls=[doc.background,doc.type,...doc.items.map(i=>i.file)].filter(Boolean);
  status.textContent='正在载入图层 0 / '+urls.length;
  unlock();
  const controller=new AbortController();
  modal.addEventListener('close',()=>controller.abort(),{once:true});
  const timer=setTimeout(()=>controller.abort(),60000);
  try{
   await Promise.all(urls.map(async url=>{
    const response=await fetch(url,{signal:controller.signal});
    if(!response.ok)throw Error();
    const blob=await response.blob();
    const img=new Image();
    img.src=URL.createObjectURL(blob);
    try{await img.decode()}finally{URL.revokeObjectURL(img.src)}
    if(controller.signal.aborted)return;
    images.set(url,img);
    status.textContent='正在载入图层 '+images.size+' / '+urls.length;
   }));
   if(controller.signal.aborted)return;
  }catch{
   controller.abort();
   status.textContent='载入失败，请关闭后从分层作品重新打开';
   return;
  }finally{clearTimeout(timer)}
  const canvas=$('canvas'),ctx=canvas.getContext('2d');
  canvas.width=doc.width;canvas.height=doc.height;
  const items=doc.items.map(i=>({...i,copy:i.copy??i.text,tint:i.tint??i.color}));
  const order=items.slice().sort((a,b)=>Number(a.kind==='text')-Number(b.kind==='text'));
  let selected=order[0],drag=null;
  const copy=$('.copy input'),tint=$('.tint input'),slider=$('[type=range]'),visible=$('[type=checkbox]');
  const buttons=new Map();
  function rect(i){
   return [i.x+i.dx,i.y+i.dy,i.w*i.scale,i.h*i.scale];
  }
  function paint(){
   ctx.drawImage(images.get(doc.background),0,0);
   for(const i of order){
    if(!i.visible)continue;
    const [x,y,w,h]=rect(i);
    if(i.kind==='object')ctx.drawImage(images.get(i.file),x,y,w,h);
    else if(i.copy===i.text&&i.tint===i.color)ctx.drawImage(images.get(doc.type),i.x,i.y,i.w,i.h,x,y,w,h);
    else{
     ctx.fillStyle=i.tint;
     ctx.font=`${i.h>doc.height*.055?650:450} ${h*.72}px "PingFang SC",sans-serif`;
     ctx.textBaseline='middle';
     ctx.fillText(i.copy,x+h*.1,y+h*.52);
    }
   }
   const [x,y,w,h]=rect(selected);
   const frame=$('.frame');
   frame.hidden=!selected.visible;
   Object.assign(frame.style,{left:x/doc.width*100+'%',top:y/doc.height*100+'%',width:w/doc.width*100+'%',height:h/doc.height*100+'%'});
  }
  function select(i){
   selected=i;
   for(const [layer,button] of buttons){
    button.setAttribute('aria-pressed',String(i===layer));
    button.textContent=(layer.visible?'':'已隐藏 · ')+(layer.kind==='text'?'T　'+layer.copy:'◇　主体 '+(order.indexOf(layer)+1));
   }
   $('.copy').hidden=$('.tint').hidden=i.kind!=='text';
   copy.value=i.copy??'';tint.value=i.tint??'#000000';
   slider.value=i.scale*100;visible.checked=i.visible;
   paint();
  }
  const wrap=document.createElement('div');
  wrap.className='sheet';
  canvas.replaceWith(wrap);wrap.append(canvas);
  wrap.insertAdjacentHTML('beforeend','<div class="frame"></div>');
  for(const i of [...order].reverse()){
   const btn=document.createElement('button');
   btn.onclick=()=>select(i);
   buttons.set(i,btn);$('.list').append(btn);
  }
  $('.list').insertAdjacentHTML('beforeend','<small>背景 · 已锁定</small>');
  copy.oninput=()=>{selected.copy=copy.value;buttons.get(selected).textContent='T　'+copy.value;paint()};
  tint.oninput=()=>{selected.tint=tint.value;paint()};
  slider.oninput=()=>{selected.scale=slider.value/100;paint()};
  visible.onchange=()=>{selected.visible=visible.checked;select(selected)};
  $('.reset').onclick=()=>{
   Object.assign(selected,{dx:0,dy:0,visible:true,scale:1,copy:selected.text,tint:selected.color});
   select(selected);
  };
  function point(e){
   const r=canvas.getBoundingClientRect();
   return [(e.clientX-r.left)*doc.width/r.width,(e.clientY-r.top)*doc.height/r.height];
  }
  canvas.onpointerdown=e=>{
   const [x,y]=point(e);
   const hit=[...order].reverse().find(i=>{
    const [a,b,w,h]=rect(i);
    return i.visible&&x>=a&&x<=a+w&&y>=b&&y<=b+h;
   });
   if(!hit)return;
   select(hit);drag=[x-hit.dx,y-hit.dy];
   canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
   if(!drag)return;
   const [x,y]=point(e);
   selected.dx=Math.max(-doc.width,Math.min(doc.width,Math.round(x-drag[0])));
   selected.dy=Math.max(-doc.height,Math.min(doc.height,Math.round(y-drag[1])));
   paint();
  };
  canvas.onlostpointercapture=canvas.onpointerup=canvas.onpointercancel=()=>{drag=null};
  if(!items.some(i=>i.kind==='object'))$('footer span').textContent='仅识别到文字，其他内容保留在背景中';
  $('section').hidden=$('footer').hidden=false;
  select(selected);
  status.textContent=items.length+' 个可编辑图层';
  unlock();
  $('.save').onclick=async()=>{
   busy=true;$('.close').disabled=$('.save').disabled=$('section').inert=true;
   status.textContent='正在保存…';
   try{
    await save(current,items,canvas.toDataURL('image/jpeg',.97));
    modal.close();
   }catch(e){status.textContent=e.message}
   finally{unlock();$('.save').disabled=$('section').inert=false}
  };
 }catch(e){status.textContent=e.message;unlock()}
}
