import {snapMove,gaps} from './alignment.js';

export function measures(root,lines,ratio=1){
 for(const {vertical,start,at,length} of lines){
  const line=document.createElement('i');
  line.className='gap-line '+(vertical?'vertical':'horizontal');
  line.style[vertical?'top':'left']=start*ratio+'px';
  line.style[vertical?'left':'top']=at*ratio+'px';
  line.style[vertical?'height':'width']=length*ratio+'px';
  const label=document.createElement('b');
  label.textContent=Math.round(length);
  line.append(label);root.append(line);
 }
}

export async function layerEditor(current,host,save,exit){
 const bar=document.createElement('div');
 bar.id='layer-bar';
 bar.innerHTML=`<span role="status"></span>
 <div class="tools" hidden>

 <div class="type-tools">
 <input type="color" title="文字颜色">
 <select aria-label="字体" class="font"><option value="sans-serif">黑体</option><option value="serif">宋体</option><option value="monospace">等宽</option></select>
 <select aria-label="字重" class="weight"><option value="0">原字重</option><option value="400">常规</option><option value="500">中等</option><option value="700">粗体</option></select>
 <div class="align-group">${['left','center','right'].map((key,n)=>`<button data-align="${key}" title="${['左对齐','居中','右对齐'][n]}" aria-label="${['左对齐','居中','右对齐'][n]}"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.6"><path d="M2 4h16M${2+n*3} 8h10M2 12h16M${2+n*3} 16h10"/></svg></button>`).join('')}</div></div>
 <input type="number" step="any" class="size">
 <button class="visibility" title="隐藏图层" aria-label="隐藏图层"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 12q10-16 20 0-10 16-20 0Z"/><circle cx="12" cy="12" r="3"/></svg></button>
 <button class="reset" title="还原当前图层" aria-label="还原当前图层">↺</button><button class="reveal" hidden>显示隐藏层</button></div><button class="close" aria-label="退出图层编辑">×</button>`;
 document.body.append(bar);
 const $=s=>bar.querySelector(s);
 const status=$('[role=status]');
 const stage=document.createElement('div');
 stage.className='layer-stage';
 stage.innerHTML='<canvas></canvas><div class="frame" hidden></div><div class="guides"></div><input class="inline-copy" maxlength="512" hidden>';
 host.append(stage);
 const canvas=stage.querySelector('canvas'),frame=stage.querySelector('.frame'),copy=stage.querySelector('input'),guides=stage.querySelector('.guides');
 const viewport=document.querySelector('#viewport');
 const controller=new AbortController(),signal=controller.signal;
 let dirty=false,closed=false;
 function locate(){
  const r=host.getBoundingClientRect(),v=viewport.getBoundingClientRect();
  const anchor=frame.hidden?r:frame.getBoundingClientRect();
  bar.style.maxWidth=Math.max(100,v.width-16)+'px';
  bar.style.left=Math.max(v.left+8,Math.min(v.right-bar.offsetWidth-8,anchor.left+anchor.width/2-bar.offsetWidth/2))+'px';
  bar.style.top=Math.min(v.bottom-bar.offsetHeight-8,Math.max(v.top+8,r.top-bar.offsetHeight-12))+'px';
 }
 function close(){
  if(closed)return;
  closed=true;controller.abort();observer.disconnect();stage.remove();bar.remove();exit();
 }
 let leave=close;
 const observer=new ResizeObserver(locate);
 observer.observe(bar);observer.observe(host);
 viewport.addEventListener('scroll',locate,{signal});
 window.addEventListener('resize',locate,{signal});
 $('.close').onclick=leave;

 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!e.isComposing){if(!copy.hidden)copy.blur();else leave()}
 },{signal});
 for(const event of ['pointerdown','click','dblclick'])stage.addEventListener(event,e=>e.stopPropagation());
 locate();
 try{
  const doc=current.versions.at(-1).layers;
  const images=new Map();
  const urls=[doc.background,doc.type,...doc.items.map(i=>i.file)].filter(Boolean);
  status.textContent='正在载入图层 0 / '+urls.length;

  const loading=new AbortController();
  signal.addEventListener('abort',()=>loading.abort(),{once:true});
  const timer=setTimeout(()=>loading.abort(),60000);
  try{
   await Promise.all(urls.map(async url=>{
    const response=await fetch(url,{signal:loading.signal});
    if(!response.ok)throw Error();
    const blob=await response.blob();
    const img=new Image();
    img.src=URL.createObjectURL(blob);
    try{await img.decode()}finally{URL.revokeObjectURL(img.src)}
    if(loading.signal.aborted)return;
    images.set(url,img);
    status.textContent='正在载入图层 '+images.size+' / '+urls.length;
   }));
   if(loading.signal.aborted)return;
  }catch{
   loading.abort();
   status.textContent='载入失败，请关闭后从分层作品重新打开';
   return;
  }finally{clearTimeout(timer)}
  const ctx=canvas.getContext('2d');
  canvas.width=doc.width;canvas.height=doc.height;
  const items=doc.items.map(i=>({font:'sans-serif',weight:0,align:'left',...i,copy:i.copy??i.text,tint:i.tint??i.color}));
  const order=items.slice().sort((a,b)=>Number(a.kind==='text')-Number(b.kind==='text'));
  const size=$('.size'),tint=$('[type=color]');
  let selected=order[0],drag;
  const original=i=>i.copy===i.text&&i.tint===i.color&&!i.weight&&i.font==='sans-serif'&&i.align==='left';
  function style(i){
   return (i.weight||(i.h>doc.height*.055?650:450))+' '+i.h*.72*i.scale+'px '+(i.font==='sans-serif'?'"PingFang SC",sans-serif':i.font);
  }
  function box(i){
   const left=i.x+i.dx,top=i.y+i.dy;
   return {left,top,right:left+i.w*i.scale,bottom:top+i.h*i.scale};
  }
  function paint(exporting=false){
   ctx.drawImage(images.get(doc.background),0,0);
   for(const i of order){
    if(!i.visible||!exporting&&i===selected&&!copy.hidden)continue;
    const {left:x,top:y}=box(i),w=i.w*i.scale,h=i.h*i.scale;
    if(i.kind==='object')ctx.drawImage(images.get(i.file),x,y,w,h);
    else if(original(i))ctx.drawImage(images.get(doc.type),i.x,i.y,i.w,i.h,x,y,w,h);
    else{
     ctx.fillStyle=i.tint;ctx.font=style(i);ctx.textBaseline='middle';ctx.textAlign=i.align;
     ctx.fillText(i.copy,x+(i.align==='center'?w/2:i.align==='right'?w-h*.1:h*.1),y+h*.52);
    }
   }
   const i=selected,b=box(i);
   frame.hidden=!i.visible;
   const pos={left:b.left/doc.width*100+'%',top:b.top/doc.height*100+'%',width:i.w*i.scale/doc.width*100+'%',height:i.h*i.scale/doc.height*100+'%'};
   Object.assign(frame.style,pos);
   Object.assign(copy.style,pos,{color:i.tint,fontWeight:i.weight||500,fontFamily:i.font,fontSize:Math.max(11,i.h*.72*i.scale*host.clientWidth/doc.width)+'px',textAlign:i.align});
   if(!drag)locate();
  }
  function select(i){
   selected=i;
   const text=i.kind==='text';
   $('.type-tools').hidden=!text;
   frame.classList.toggle('object',!text);
   for(const btn of bar.querySelectorAll('[data-align]'))btn.setAttribute('aria-pressed',String(btn.dataset.align===i.align));
   $('.reveal').hidden=items.every(o=>o.visible);
   $('.visibility').setAttribute('aria-pressed',String(!i.visible));
   tint.value=i.tint||'#000000';
   for(const prop of ['weight','font'])$('.'+prop).value=i[prop];
   size.value=Math.round(i.scale*(text?i.h*.72:100)*100)/100;
   size.title=text?'字号 (px)':'缩放 (%)';
   size.setAttribute('aria-label',size.title);

   paint();
  }
  for(const btn of bar.querySelectorAll('[data-align]'))btn.onclick=()=>{selected.align=btn.dataset.align;changed();select(selected)};
  function edit(){
   if(selected.kind!=='text'||!selected.visible)return;
   copy.value=selected.copy;copy.hidden=false;paint();copy.focus();copy.select();
  }

  canvas.ondblclick=edit;
  copy.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)copy.blur()};
  copy.oninput=e=>{
   if(!e.isComposing&&copy.value!==selected.copy){selected.copy=copy.value;changed()}
  };
  copy.onblur=()=>{
   if(copy.hidden)return;
   copy.hidden=true;
   if(copy.value!==selected.copy){changed();selected.copy=copy.value}
   select(selected);if(dirty)changed();
  };
  for(const key of ['font','weight'])$('.'+key).onchange=e=>{
   selected[key]=key==='weight'?+e.target.value:e.target.value;changed();paint();
  };
  tint.oninput=()=>{selected.tint=tint.value;changed();paint()};
  size.onchange=()=>{
   selected.scale=Math.min(3,Math.max(.2,+size.value/(selected.kind==='text'?selected.h*.72:100)));
   changed();select(selected);
  };
  $('.visibility').onclick=()=>{selected.visible=!selected.visible;changed();select(selected)};
  $('.reveal').onclick=()=>{for(const i of items)i.visible=true;changed();select(selected)};
  $('.reset').onclick=()=>{
   Object.assign(selected,{dx:0,dy:0,visible:true,scale:1,copy:selected.text,tint:selected.color,font:'sans-serif',align:'left',weight:0});
   changed();select(selected);
  };
  canvas.onpointerdown=e=>{
   if(e.button!==0)return;
   copy.blur();
   const r=canvas.getBoundingClientRect(),zoom=r.width/doc.width;
   const x=(e.clientX-r.left)/zoom,y=(e.clientY-r.top)/zoom;
   const hit=[...order].reverse().find(i=>{
    const b=box(i);
    return i.visible&&x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom;
   });
   if(!hit)return;
   select(hit);
   drag={x:e.clientX,y:e.clientY,zoom,dx:hit.dx,dy:hit.dy,b:box(hit),others:items.filter(i=>i!==hit&&i.visible).map(box)};
   canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
   if(!drag||Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<2&&!drag.moved)return;
   drag.moved=true;changed();
   const bounds={left:0,top:0,right:doc.width,bottom:doc.height};
   const m=snapMove([drag.b],[bounds,...drag.others],(e.clientX-drag.x)/drag.zoom,(e.clientY-drag.y)/drag.zoom,drag.zoom,e.altKey,0);
   selected.dx=Math.min(doc.width-selected.x-1,drag.dx+m.x);
   selected.dy=Math.min(doc.height-selected.y-1,drag.dy+m.y);
   paint();guides.replaceChildren();
   for(const g of m.guides){
    const l=document.createElement('div');
    l.className='axis '+g.axis;
    l.style[g.axis]=g.at/(g.axis==='left'?doc.width:doc.height)*100+'%';
    guides.append(l);
   }
   measures(guides,gaps(box(selected),drag.others),host.clientWidth/doc.width);
  };
  canvas.onpointercancel=canvas.onlostpointercapture=canvas.onpointerup=()=>{if(drag?.moved)changed();drag=null;guides.replaceChildren();locate()};
  status.hidden=true;$('.tools').hidden=false;select(selected);
  let saveTimer,saving=false,leaving=false,revision=0;
  function changed(){
   dirty=true;revision++;
   clearTimeout(saveTimer);
   saveTimer=setTimeout(flush,700);
  }
  async function flush(){
   if(saving||closed)return;
   if(!dirty){if(leaving)close();return}
   if(drag)return;
   saving=true;
   const sent=revision;
   status.hidden=false;status.textContent='同步中';
   try{
    if(!copy.hidden)paint(true);
    const data=canvas.toDataURL('image/jpeg',.97);
    if(!copy.hidden)paint();
    current=await save(current,structuredClone(items),data);
    dirty=sent!==revision;
    status.hidden=true;
   }catch(e){
    status.textContent='同步失败，点击重试';
    status.title=e.message;
    leaving=false;
    stage.inert=$('.tools').inert=false;
    return;
   }finally{saving=false}
   if(leaving||dirty)flush();
  }
  status.onclick=()=>flush();
  leave=()=>{
   copy.blur();
   if(drag)drag=null;
   leaving=true;
   if(dirty||saving)stage.inert=$('.tools').inert=true;
   flush();
  };
  $('.close').onclick=leave;
  for(const corner of ['nw','ne','sw','se']){
   const handle=document.createElement('i');
   handle.className='corner '+corner;
   frame.append(handle);
   handle.onpointerdown=e=>{
    e.preventDefault();copy.blur();
    const i=selected,b=box(i),sx=corner.endsWith('e')?1:-1,sy=corner.startsWith('s')?1:-1;
    const x=sx>0?b.left:b.right,y=sy>0?b.top:b.bottom;
    const zoom=canvas.getBoundingClientRect().width/doc.width,initial=i.scale;
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove=ev=>{
     const delta=((ev.clientX-e.clientX)*sx*i.w+(ev.clientY-e.clientY)*sy*i.h)/(zoom*(i.w*i.w+i.h*i.h));
     i.scale=Math.max(.2,Math.min(3,initial+delta,sx>0?(doc.width-x)/i.w:x/i.w,sy>0?(doc.height-y)/i.h:y/i.h));
     i.dx=x-i.x-(sx<0?i.w*i.scale:0);
     i.dy=y-i.y-(sy<0?i.h*i.scale:0);
     size.value=Math.round(i.scale*100);
     changed();paint();
    };
    handle.onlostpointercapture=()=>{handle.onpointermove=null};
   };
  }
 }catch(e){status.textContent=e.message}
}
