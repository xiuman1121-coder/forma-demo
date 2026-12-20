import {gridCut} from './grid-cut.js';
import {place} from './placement.js';
import {layerEditor,measures} from './layers.js';
import {downloadAssets} from './download.js';
let downloadProgress='';
import {snapMove,gaps} from './alignment.js';
import {namedRefs,readableText} from './reference-names.js';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let automatic=new Set();
let canvasMarkup='',state,selected='',selectedIds=new Set(),refs=new Set(),scale=1,last='',dragging=false,suppressCanvasClick=false,view='home',homeProjectId='',uploading=false,submitting=false,stopping=false,epoch=0,mutating=0,refreshFailures=0,authRedirecting=false,deletedProjectId='',pendingDeleteId='',autoFittedJobId='';
function checkSession(response){if(response.status===401){if(!authRedirecting){authRedirecting=true;location.replace('/login?expired=1')}throw Error('登录已过期，请重新登录')}return response}
async function api(path,body){const r=checkSession(await fetch('/api/'+path,body?{...(['separate','save-layers'].includes(path)?{signal:AbortSignal.timeout(120000)}:{}),method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}));if(r.status===204)return null;const data=await r.json();if(!r.ok)throw Error(data.error||'请求失败');return data}
async function apiImage(file,preview,projectId=state.project.id){if(preview.size>1024*1024)preview=new Blob();const r=checkSession(await fetch('/api/upload-image',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Forma-Compact':'1','X-Forma-Project-Id':projectId,'X-Forma-File-Name':encodeURIComponent(file.name),'X-Forma-Image-Type':file.type,'X-Forma-Preview-Bytes':String(preview.size)},body:new Blob([preview,file])}));const data=await r.json();if(!r.ok)throw Error(data.error||'上传失败');return data}
function active(){return state?.readOnly||state?.project.jobs.some(j=>j.status==='running')}
function elapsedLabel(job){
 const end=job.status==='running'?Date.now():Date.parse(job.finishedAt||job.events?.at(-1)?.at);
 const seconds=Math.floor((end-Date.parse(job.startedAt))/1000);
 return Number.isFinite(seconds)&&seconds>=0?`${seconds} 秒`:'';
}
const expandedRuns=new Map(),promptCache=new Map();
function showPrompt(el){
 const key=el.dataset.run;
 if(!promptCache.has(key)){
  const query=new URLSearchParams({project:state.project.id,job:el.dataset.job,item:el.dataset.item});
  promptCache.set(key,api('image-prompt?'+query).then(r=>r.prompt).catch(e=>{promptCache.delete(key);return e.message}));
 }
 promptCache.get(key).then(text=>{if(el.isConnected)el.querySelector('p').textContent=text});
}
function runSummary(job){
 if(!job?.startedAt)return '';
 if(job.routingDecision?.operation==='add_to_canvas')return '';
 if(job.routingDecision?.operation==='split_layers')return job.status==='running'?'<div class="split-progress" role="status">正在拆分图层…</div>':'';
 const running=job.status==='running',items=job.plan?.items||[];
 const completed=items.filter(i=>i.status==='completed').length;
 const open=expandedRuns.get(job.id+'-'+job.status)??running;
 const elapsed=elapsedLabel(job);
 const label=running?(items.length?'正在制作':'正在理解需求'):(elapsed?'运行耗时':'本轮结束');
 const lines=[];
 if(job.plan?.revisionOf)lines.push(job.retryItemId?'沿用原方案重试单张':'沿用原方案继续制作');
 else if(job.plan)lines.push(job.selection?.length?'已分析需求与参考素材':'已整理需求');
 else if(running)lines.push(job.selection?.length?'正在分析需求与参考素材':'正在整理需求');
 if(items.length){
  lines.push(`已规划 ${items.length} 张${job.plan.deliverySpec?.aspectRatio?' · '+job.plan.deliverySpec.aspectRatio:''}`);
  const generating=job.events?.some(event=>event.type==='generating');
  if(running)lines.push(generating?'正在生成图片':'正在准备画面');
  if(completed)lines.push(`已保存 ${completed}/${items.length} 张`);
  if(!running&&completed<items.length)lines.push(`还有 ${items.length-completed} 张未完成`);
 }else if(job.plan&&running)lines.push('正在整理回复');
 if(!running&&!lines.length)lines.push(job.status==='completed'?'已完成回复':'本轮已停止');
 const seconds=ms=>(ms/1000).toFixed(1)+' 秒';
 const total=(phase,id)=>job.usage?.filter(u=>u.phase===phase&&(!id||u.planItemId===id)).reduce((n,u)=>n+(u.elapsedMs||0),0);
 if(total('planning'))lines.push('规划请求 '+seconds(total('planning')));
 const percentages=(job.usage||[]).map(u=>u.inputPercent).filter(Number.isFinite);
 if(percentages.length)lines.push('单次输入最高占用 '+Math.max(...percentages)+'%');
 const warnings=items.filter(i=>i.review?.status==='warning'||i.qualityFlags?.length);
 const status=warnings.length?' · '+warnings.length+' 张待复核':items.some(i=>i.review?.status==='checking')?' · 正在质检':items.some(i=>i.review?.status==='unavailable')?' · 质检未完成':'';
 const notes=[job.designMemory?.product?.visible,job.plan?.styleAnalysis?.preserve,job.plan?.designSummary].filter(t=>typeof t==='string'&&t);
 const intent={generate:'新建作品',edit:'修改已有作品',read:'分析与解答',draft:'拟定方案',revise:'调整方案',confirm:'确认方案',clarify:'确认必要信息',crop_grid:'网格裁切'}[job.routingDecision?.operation];
 if(intent)lines.unshift(intent);
 const steps=items.map(item=>{
  const prompt=job.events?.some(e=>e.planItemId===item.id&&e.type==='generating')||item.status==='completed';
  const info=[item.designIntent,item.sellingPoint,item.visualDirection,item.copyDirection].filter(t=>typeof t==='string'&&t);
  const execution=total('execution',item.id),image=job.events?.find(e=>e.planItemId===item.id&&e.type==='image_timing')?.elapsedMs;
  if(execution||image)info.push([execution&&'执行请求 '+seconds(execution),image&&'生图 '+seconds(image)].filter(Boolean).join(' · '));
  if(item.repair)info.push(({running:'正在修复',accepted:'已修复并复核',kept:'复核后保留原图',failed:'修复未完成，已保留原图'})[item.repair.status]);
  const restore=item.repair?.status==='accepted'&&state.project.assets.find(a=>a.id===item.assetId)?.versions.at(-1)?.image===item.repair.candidate;
  if(item.review)info.push(({ok:'预览质检未发现明显问题',checking:'正在检查成图',unavailable:'质检未完成，可自行检查',warning:'建议复核'})[item.review.status],...(item.review.issues||[]).map(i=>i.kind+' · '+i.detail));
  if(item.qualityFlags?.length&&item.review?.status!=='warning')info.push('发现完全相同的图片');
  const key=job.id+'-design-'+item.id;
  return `<li><details data-run="${esc(key)}" ${expandedRuns.get(key)?'open':''}><summary>${item.order}. ${esc(item.purpose)}</summary>${[...new Set(info)].map(t=>`<div>${esc(t)}</div>`).join('')}
   ${restore?`<button type="button" data-original="${esc(item.assetId)}" data-index="${item.repair.originalIndex}">恢复修复前版本</button>`:''}
   ${prompt?`<details class="image-instruction" data-job="${esc(job.id)}" data-item="${esc(item.id)}" data-run="${esc(job.id+'-prompt-'+item.id)}" ${expandedRuns.get(job.id+'-prompt-'+item.id)?'open':''}><summary>查看生图提示词</summary><p>正在读取…</p></details>`:''}</details></li>`;
 }).join('');
 return `<details class="run-summary" data-run="${esc(job.id+'-'+job.status)}" ${open?'open':''}>
  <summary><span class="activity-pulse ${running?'':'finished'}" aria-hidden="true"></span>${label} <span class="activity-time" ${running?'data-live-time':''}>${elapsed}</span>${status}${items.length&&running?` · ${completed}/${items.length} 张`:''}</summary>
  <ol class="activity-timeline" tabindex="0">${lines.map(line=>`<li>${esc(line)}</li>`).join('')}${[...new Set(notes)].map(t=>`<li><details><summary>设计依据</summary>${esc(t)}</details></li>`).join('')}${steps}</ol></details>`;
}
$('#messages').addEventListener('toggle',event=>{
 const item=event.target;
 if(item.isConnected&&item.dataset.run){
  expandedRuns.set(item.dataset.run,item.open);
  if(item.open&&item.dataset.item)showPrompt(item);
 }
},true);
function renderActivity(){
 const live=$('[data-live-time]'),job=state.project.jobs.at(-1);
 if(live&&job?.status==='running')live.textContent=elapsedLabel(job);
}
function saveDraft(){if(state&&!state.readOnly)sessionStorage.setItem('forma-draft-'+state.project.id,JSON.stringify({text:$('#prompt').value,refs:[...refs],automatic:[...automatic]}))}
function loadDraft(){closeMenu();let d={};try{d=JSON.parse(sessionStorage.getItem('forma-draft-'+state.project.id)||'{}')}catch{sessionStorage.removeItem('forma-draft-'+state.project.id)}$('#prompt').value=typeof d?.text==='string'?d.text:'';refs=new Set(Array.isArray(d?.refs)?d.refs:[]);automatic=new Set((Array.isArray(d.automatic)?d.automatic:[]).filter(id=>refs.has(id)));field.value=readableText(field.value,[...refs].map(material))}
async function action(path,body){if(state?.readOnly&&!['open','new'].includes(path))return false;epoch++;mutating++;try{$('#error').textContent='';state=await api(path,{projectId:state?.project.id,expectedVersion:state?.project.version,...body});sessionStorage.setItem('forma-current',state.project.id);last=state.revision;if(path!=='open')render();return true}catch(e){$('#error').textContent=friendly(e.message);return false}finally{mutating--}}
function hasSavedImage(job,p){return !!job&&(job.delivery?.delivered>0||p?.assets.some(a=>a.source?.jobId===job.id||a.versions?.some(v=>v.source?.jobId===job.id)))}
function assistantText(m,p){const job=p.jobs.find(j=>j.id===m.jobId);if(job?.status==='partial'&&job.delivery?.delivered>0&&job.delivery?.delivered<job.delivery?.planned&&!job.cancelled){
 const {delivered,planned}=job.delivery;
 return `已保存 ${delivered}/${planned} 张图片。${p.jobs.at(-1)===job?'可以在画布上单独重试未完成的图片。':''}`;
}if(job?.status==='completed'&&hasSavedImage(job,p)&&/(请稍等|稍后|马上|接下来|即将)/.test(m.text))return '图片已生成并保存到画布。你可以继续描述想调整的画面，也可以导出 PNG。';return friendly(m.text)}
function friendly(text){if(/用量上限|安心体验/.test(text))return '图片服务已达到账号用量限制，暂时无法生成。你的需求和参考素材已保存。';if(/预算/.test(text))return '当前创作额度已达到上限，你的需求和参考素材已保存。';if(/HTTP|限流|拥堵|API Key|免费模型/.test(text))return '服务暂时繁忙，请稍后继续。你的需求和参考素材已保存。';return text}
function displayAssistantText(text){return String(text??'').replace(/^\s{0,3}#{1,6}\s+/gm,'').replace(/\*\*([^*\n]+)\*\*/g,'$1').replace(/__([^_\n]+)__/g,'$1').replace(/^\s{0,3}[-*]\s+/gm,'• ').replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g,'$1（$2）')}
function previewSrc(url){return url?.startsWith('/media/')?url+'?thumb=1':url}
function canvasSrc(url){return scale>1.25?url:previewSrc(url)}
function attachmentMarkup(u){return u.kind==='document'?`<span class="file-tile">▤<small>${esc(u.label)}</small></span>`:`<img src="${localPreviews.get(u.id)||u.previewUrl||previewSrc(u.url)}" alt="${esc(u.label)}">`}
function canvasPlaceholders(p){
 const job=p.jobs.at(-1);
 if(job?.slot&&job.status==='running'&&job.routingDecision?.operation==='split_layers'){
  const {x,y,ratio}=job.slot;
  const source=p.assets.find(a=>a.id===job.originalId);
  if(source)return `<article class="art art-placeholder split-pending" style="left:${x}px;top:${y}px;height:${54+358/ratio}px"><div class="split-wait"><img alt="" src="${esc(previewSrc(source.versions.at(-1).image))}"><span>正在拆分图层</span></div></article>`;
 }
 if(!job?.plan?.items?.length||!['running','partial','failed','cancelled','pending'].includes(job.status))return '';
 return job.plan.items.map((item,index)=>{
  if(item.status==='completed'||p.assets.some(asset=>asset.id===item.assetId))return '';
  // During planning there is no reliable position yet. Legacy failed jobs still need a retry control.
  if(!item.position&&['pending','running'].includes(job.status))return '';
  const slot=Number.isInteger(item.canvasSlot)?item.canvasSlot:p.assets.length+index;
  const failed=item.status==='failed'||job.status!=='running'||job.retryItemId&&job.retryItemId!==item.id;
  const ratio=/^[1-9]\d?:[1-9]\d?$/.test(item.aspectRatio)?item.aspectRatio.replace(':',' / '):'1 / 1';
  return `<article class="art art-placeholder ${failed?'is-failed':''}" style="left:${item.position?.x??80+(slot%4)*430}px;top:${item.position?.y??Math.max(160,100+Math.floor(slot/4)*650)}px"><div class="art-title">${esc(item.purpose||`第 ${item.order} 张图片`)}</div><div class="art-placeholder-body" style="aspect-ratio:${ratio}">${failed?`<span>未完成</span><button type="button" data-retry-job="${esc(job.id)}" data-item="${esc(item.id)}" ${active()?'disabled':''} aria-label="重试第 ${item.order} 张">重试</button>`:`<span class="art-spinner" aria-hidden="true"></span>${item.status==='running'?'<span>生图中</span>':''}`}</div></article>`;
 }).join('');
}
function maybeFitPlan(p){
 const job=p.jobs.at(-1);
 const items=job?.slot&&job.routingDecision?.source==='home'?[{position:p.assets.find(a=>a.id===job.originalId)},{position:job.slot}]:job?.plan?.items;
 if(view!=='work'||!items?.length||autoFittedJobId===job.id)return;
 const slots=items.filter(i=>!job.retryItemId||job.retryItemId===i.id).filter(i=>i.position);
 if(!slots.length)return;
 autoFittedJobId=job.id;
 if(job.retryItemId&&job.plan.revisionOf)return;
 const viewport=$('#viewport'),xs=slots.map(i=>i.position.x),ys=slots.map(i=>i.position.y);
 const left=Math.min(...xs),top=Math.min(...ys);
 const width=Math.max(...xs)-left+360,height=Math.max(...ys)-top+(job.slot?54+358/job.slot.ratio:480);
 if(slots.length>1)scale=Math.max(.3,Math.min(scale,(viewport.clientWidth-48)/width,(viewport.clientHeight-64)/height));
 paintZoom();
 viewport.scrollLeft=Math.max(0,(left+width/2)*scale-viewport.clientWidth/2);
 viewport.scrollTop=Math.max(0,(top+height/2)*scale-viewport.clientHeight/2);
}
function paintZoom(){
 for(const img of document.querySelectorAll('#canvas img[data-original]')){
  const url=canvasSrc(img.dataset.original);
  if(img.getAttribute('src')!==url)img.src=url;
 }
 $('#canvas').style.setProperty('--zoom',scale);
 $('#canvas').style.transform=`scale(${scale})`;
 $('#zoom').textContent=Math.round(scale*100)+'%';
}
function choiceMarkup(m,p){
 if(m.role!=='assistant')return '';
 const job=p.jobs.find(j=>j.id===m.jobId),card=job?.choice;
 if(!card)return '';
 const disabled=job!==p.jobs.at(-1)||active()||card.picked;
 const options=card.options.map(o=>`<button type="button" data-choice="${esc(o.id)}" data-job="${esc(job.id)}" ${disabled?'disabled':''} class="${o.id===card.picked?'picked':''}">${o.url?`<img alt="" src="${esc(o.url)}?thumb=1">`:''}<span>${esc(o.label)}</span></button>`).join('');
 return `<section class="message assistant choice-card"><small>Forma</small><strong>${esc(card.question)}</strong><div>${options||(!disabled?'<button type="button" data-supply>补充信息</button>':'')}</div></section>`;
}
$('#messages').addEventListener('click',async e=>{
 const restore=e.target.closest('[data-original]');
 if(restore&&!active()&&!mutating)return action('edit',{id:restore.dataset.original,restore:Number(restore.dataset.index)});
 const target=e.target.closest('[data-choice],[data-supply]');
 if(!target||mutating||uploading||submitting||active())return;
 if(target.hasAttribute('data-supply')){$('#prompt').focus();return}
 submitting=true;
 try{await action('run',{answer:{id:target.dataset.choice,jobId:target.dataset.job},requestId:crypto.randomUUID()})}
 finally{submitting=false;render()}
});
function render(){
 const offsets=new Map([...document.querySelectorAll('.activity-timeline')].map(el=>[el.parentElement.dataset.run,el.scrollTop]));
 const p=state.project;
 if(selected&&!p.assets.some(a=>a.id===selected))selected='';
 $('#project-name').textContent=p.title||'未命名项目';$('#project-name').title=p.title||'未命名项目';const internal=new Set(p.jobs.filter(j=>/^(initial-verification|verification-schema-fixed)/.test(j.requestId||'')).map(j=>j.text));const scrollAtBottom=$('#messages').scrollHeight-$('#messages').scrollTop-$('#messages').clientHeight<90;const visibleMessages=p.messages.filter((m,i)=>!internal.has(m.text)&&!(m.role==='assistant'&&internal.has(p.messages[i-1]?.text)));$('#messages').innerHTML=visibleMessages.map(m=>choiceMarkup(m,p)||`<div class="message ${m.role}"><small>${m.role==='user'?'你':'Forma'}</small>${esc(m.role==='user'?readableText(m.text,m.attachments||[]):readableText(displayAssistantText(assistantText(m,p)),p.messages.find(u=>u.jobId===m.jobId&&u.role==='user')?.attachments||[]))}${m.role==='user'?`<div class="message-attachments">${(m.attachments||p.jobs.find(j=>j.id===m.jobId||j.text===m.text)?.selection?.map(id=>p.uploads.find(u=>u.id===id)).filter(Boolean)||[]).map(u=>`<button type="button" data-preview="${u.id}" title="${esc(u.label)}">${attachmentMarkup(u)}</button>`).join('')}</div>`:''}</div>${m.role==='user'?runSummary(p.jobs.find(j=>j.id===m.jobId)):''}`).join('');for(const el of document.querySelectorAll('.activity-timeline'))el.scrollTop=offsets.get(el.parentElement.dataset.run)||0;if(scrollAtBottom)$('#messages').scrollTop=$('#messages').scrollHeight;renderActivity();$('#send').disabled=active()||uploading||submitting;$('#file').disabled=active()||uploading||submitting;$('#stop').disabled=stopping;$('#stop').textContent=stopping?'正在停止…':'停止';$('#stop').hidden=state.readOnly||!active();$('#send').hidden=!!active();renderReferences();$('#continue').hidden=state.readOnly||hasSavedImage(p.jobs.at(-1),p)||!p.jobs.length||!['failed','cancelled','interrupted'].includes(p.jobs.at(-1).status);$('#count').textContent=p.assets.length?`${p.assets.length} 件作品`:'';
const placeholders=canvasPlaceholders(p);const planned=p.jobs.at(-1)?.plan?.items?.length?p.jobs.at(-1):null;const canContinuePlan=planned&&!active()&&planned.plan.items.filter(i=>i.status!=='completed').length>1;$('#plan').hidden=!canContinuePlan;$('#plan').innerHTML=canContinuePlan?`<button type="button" id="continue-plan" data-job="${planned.id}">继续全部未完成图片</button>`:'';$('#empty-chat').hidden=visibleMessages.length>0;$('#empty-canvas').hidden=p.assets.length>0||!!placeholders;
$('#send').disabled ||= !$('#prompt').value.trim()&&!refs.size;
$('#recent').innerHTML=(state.projects||[]).slice(0,8).map(p=>`<button data-project="${p.id}" class="${view==='work'&&p.id===state.project.id?'active':''}" ${view==='work'&&p.id===state.project.id?'aria-current="page"':''} title="${esc(p.title||'未命名项目')}">${esc(p.title||'未命名项目')}</button>`).join('');if(view==='projects'||view==='materials')renderLibrary();
const markup=p.assets.map(a=>{const v=a.versions.at(-1),l=v.layer;return `<article class="art ${selectedIds.has(a.id)?'selected':''} ${selectedIds.size>1?'multi-selection':''}" data-id="${a.id}" style="left:${a.x}px;top:${Math.max(160,a.y)}px"><div class="art-title">${esc(a.title)}</div><div class="picture"><img loading="lazy" decoding="async" data-original="${esc(v.image)}" src="${esc(canvasSrc(v.image))}" draggable="false"><div class="overlay" style="left:${l.x}%;top:${l.y}%;font-size:${l.size/3}px;color:${l.color}">${esc(l.text)}</div></div></article>`}).join('')+placeholders;
 if(!document.querySelector('.layer-stage,.splitting')&&(markup!==canvasMarkup||dragging)){
  const root=$('#canvas'),template=document.createElement('template');
  template.innerHTML=markup;
  const cards=new Map([...root.querySelectorAll('.art[data-id]')].map(card=>[card.dataset.id,card]));
  const desired=[...template.content.children].map(next=>{
   if(!next.dataset.id)return next;
   const old=cards.get(next.dataset.id);
   if(!old||old.querySelector('img').dataset.original!==next.querySelector('img').dataset.original)return next;
   old.className=next.className;old.style.cssText=next.style.cssText;
   old.querySelector('.art-title').textContent=next.querySelector('.art-title').textContent;
   old.querySelector('.overlay').replaceWith(next.querySelector('.overlay'));
   return old;
  });
  desired.forEach((card,index)=>{
   if(root.children[index]!==card)root.insertBefore(card,root.children[index]||null);
  });
  while(root.children.length>desired.length)root.lastElementChild.remove();
  canvasMarkup=markup;
 }
 $('#canvas').style.height=Math.max(2400,...[...$('#canvas').children].map(card=>card.offsetTop+900))+'px';
 maybeFitPlan(p);positionSelectionToolbar()}
function positionSelectionToolbar(){
 const busy=active()||!state;
 $('#undo-canvas').disabled=busy||!state?.canUndoCanvas;
 $('#redo-canvas').disabled=busy||!state?.canRedoCanvas;
 if($('#remove-selected'))$('#remove-selected').disabled=busy;
 if(view!=='work'||$('#undo-assets').dataset.project!==state?.project.id||busy)$('#undo-assets').hidden=true;
 const toolbar=$('#editor'),outline=$('#selection-outline'),workspace=$('.workspace'),viewport=$('#viewport');
 const cards=[...selectedIds].map(id=>[...document.querySelectorAll('#canvas .art')].find(el=>el.dataset.id===id)).filter(Boolean);
 if(!cards.length||view!=='work'||state?.readOnly){toolbar.hidden=true;outline.hidden=true;return}
 const box=workspace.getBoundingClientRect(),visible=viewport.getBoundingClientRect(),rects=cards.map(card=>card.getBoundingClientRect());
 const left=Math.min(...rects.map(rect=>rect.left)),right=Math.max(...rects.map(rect=>rect.right)),top=Math.min(...rects.map(rect=>rect.top)),bottom=Math.max(...rects.map(rect=>rect.bottom));
 if(right<visible.left||left>visible.right||bottom<visible.top||top>visible.bottom){toolbar.hidden=true;outline.hidden=true;return}
 toolbar.hidden=false;const width=toolbar.offsetWidth||180;
 toolbar.style.left=Math.max(8,Math.min((left+right)/2-box.left-width/2,box.width-width-8))+'px';
 toolbar.style.top=Math.max(54,Math.min(top-box.top-54,box.height-54))+'px';
 outline.hidden=cards.length<2;
 if(!outline.hidden){
  const radius=parseFloat(getComputedStyle(cards[0]).borderTopLeftRadius)*scale;
  outline.style.borderRadius=radius+'px';
  outline.style.left=left-box.left+'px';outline.style.top=top-box.top+'px';outline.style.width=right-left+'px';outline.style.height=bottom-top+'px'}
}
const downloadLabel='<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>下载';
let layerMode=false,afterLayers=null;
function protectCanvas(e){
 if(!layerMode||e.target.closest('#layer-bar,.layer-stage,#plus,#minus')||e.target.id==='viewport')return;
 if(e.type==='pointerdown'||e.type==='click'){
  const project=e.target.closest('[data-project]')?.dataset.project;
  const nav=e.target.closest('[data-view]')?.dataset.view;
  const newProject=e.target.closest('#new-project');
  $('#layer-bar .close')?.click();
  if(layerMode){
   if(project)afterLayers=()=>openProject(project);
   else if(nav)afterLayers=()=>nav==='home'?freshHome():setView(nav);
   else if(newProject)afterLayers=()=>$('#new-project').click();
  }
 }
 e.stopImmediatePropagation();
 if(layerMode)e.preventDefault();
}
for(const event of ['pointerdown','click','submit'])document.addEventListener(event,protectCanvas,true);

async function openLayers(){
 let asset=state.project.assets.find(a=>selectedIds.has(a.id));
 if(!asset||selectedIds.size!==1||active()||layerMode||mutating)return;
 const projectId=state.project.id;
 layerMode=true;epoch++;
 document.body.classList.add('layer-mode');
 const finish=()=>{
  layerMode=false;
  document.body.classList.remove('layer-mode');
  renderReferences();editor();
  const next=afterLayers;afterLayers=null;
  if(next)queueMicrotask(next);
 };
 async function update(path,source,edits,data){
  if(projectId!==state.project.id||state.project.assets.find(a=>a.id===source.id)?.versions.at(-1).image!==source.versions.at(-1).image)throw Error('作品已更新，请重新打开图层');
  if(path==='save-layers'){
   const reply=await api(path,{id:source.id,projectId,expectedVersion:state.project.version,edits,data,compact:true});
   state.project.version=reply.version;
   if(state.revision===reply.previousRevision)last=state.revision=reply.revision;
   source.versions.push(reply.saved);
   if(source.versions.length>100)source.versions.shift();
   const cover=state.projects.find(p=>p.id===projectId);
   if(cover&&source===state.project.assets.at(-1))cover.cover=reply.saved.image;
   const image=document.querySelector('.art.selected .picture img');
   if(image){image.dataset.original=reply.saved.image;image.src=data}
   return source;
  }
  if(!await action(path,{id:source.id,edits,data}))throw Error($('#error').textContent||'操作失败');
  const result=state.project.assets.find(a=>a.id===state.layerAssetId);
  selected=result.id;selectedIds=new Set([selected]);
  syncSelection();
  return result;
 }
 try{
  if(!asset.versions.at(-1).layers){
   const cards=[...document.querySelectorAll('.art[data-id]')];
   const source=cards.find(c=>c.dataset.id===asset.id);
   const img=source.querySelector('img');
   const existing=cards.map(c=>({x:c.offsetLeft,y:c.offsetTop,h:c.offsetHeight}));
   const {x,y}=place(existing,img.naturalWidth+':'+img.naturalHeight);
   const pending=document.createElement('article');
   pending.className='art art-placeholder splitting';
   pending.style.cssText=`left:${x}px;top:${y}px;height:${source.offsetHeight}px`;
   pending.innerHTML='<div class="split-wait"><img alt=""><span role="status">正在拆分图层</span></div>';
   pending.querySelector('img').src=img.src;
   $('#canvas').append(pending);
   pending.scrollIntoView({block:'nearest',inline:'nearest'});
   try{asset=await update('separate',asset)}finally{pending.remove()}
   canvasMarkup='';render();editor();
  }
  const host=document.querySelector('.art.selected .picture');
  const doc=asset.versions.at(-1).layers;
  host.style.aspectRatio=doc.width+'/'+doc.height;
  host.scrollIntoView({block:'nearest',inline:'nearest'});
  await layerEditor(asset,host,(...args)=>update('save-layers',...args),finish);
 }catch(e){finish();$('#error').textContent=e.message}
}
function openGridCut(){
 const projectId=state.project.id,asset=state.project.assets.find(a=>selectedIds.has(a.id));
 if(!asset||selectedIds.size!==1||active()||mutating||layerMode)return;
 const image=asset.versions.at(-1).image;
 gridCut(asset,async(rows,cols)=>{
  if(state.project.id!==projectId||state.project.assets.find(a=>a.id===asset.id)?.versions.at(-1).image!==image)throw Error('原图已变化，请重新选择。');
  if(!await action('crop-grid',{id:asset.id,rows,cols}))throw Error($('#error').textContent||'切图失败，请重试。');
  const first=state.croppedIds[0];
  selectedIds.clear();selected='';syncSelection();render();editor();
  document.querySelector(`.art[data-id="${first}"]`)?.scrollIntoView({block:'nearest',inline:'nearest'});
 });
}
function editor(){const toolbar=$('#editor');if(!selectedIds.size||state?.readOnly){toolbar.hidden=true;$('#selection-outline').hidden=true;return}toolbar.innerHTML=`<span>${selectedIds.size} 张已选</span>${selectedIds.size===1?`<button type="button" id="split-layers" ${active()?'disabled':''}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>拆分图层</button><button type="button" id="grid-cut-selected" ${active()?'disabled':''}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 3v18M3 12h18"/></svg>切图</button>`:''}<button type="button" id="download-selected" aria-label="下载已选作品">${downloadLabel}</button><button type="button" id="remove-selected" aria-label="从画布移除已选作品"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14m-9 4v7m4-7v7"/></svg>删除</button>`;if($('#split-layers'))$('#split-layers').onclick=openLayers;if($('#grid-cut-selected'))$('#grid-cut-selected').onclick=openGridCut;$('#download-selected').onclick=downloadSelected;if(downloadProgress)showDownloadProgress(downloadProgress);$('#remove-selected').onclick=removeSelected;positionSelectionToolbar()}
let toastTimer;
function showUndo(toast){
 clearTimeout(toastTimer);
 for(const other of document.querySelectorAll('.undo-delete'))other.hidden=other!==toast;
 toastTimer=setTimeout(()=>{toast.hidden=true},30000);
}
async function changeCanvas(path,body={}){
 if(!state||active()||mutating||submitting||uploading||dragging)return;
 const previous=state.project.assets.length;
 if(!await action(path,body))return;
 for(const id of refs)if(!material(id))detach(id);
 selectedIds.clear();selected='';syncSelection();render();editor();
 const toast=$('#undo-assets'),diff=state.project.assets.length-previous;
 toast.dataset.project=state.project.id;
 toast.querySelector('span').textContent=diff===0?'已更新作品位置':diff>0?`已恢复 ${diff} 张作品`:`已移除 ${-diff} 张作品`;
 const button=$('#undo-assets-button');
 button.textContent=path==='undo-canvas'?'重做':'撤销';
 button.onclick=()=>changeCanvas(path==='undo-canvas'?'redo-canvas':'undo-canvas');
 showUndo(toast);
}
function removeSelected(){if(selectedIds.size)return changeCanvas('remove-assets',{ids:[...selectedIds]})}
function showDownloadProgress(message){
  downloadProgress=message;
  const button=$('#download-selected');
  if(!button)return;
  button.disabled=!!message;
  if(message)button.textContent=message;
  else button.innerHTML=downloadLabel;
  positionSelectionToolbar();
}
async function downloadSelected(){
  const assets=state.project.assets.filter(a=>selectedIds.has(a.id));
  if(!assets.length||downloadProgress)return;
  $('#error').textContent='';
  try{await downloadAssets(assets,showDownloadProgress)}
  catch(error){$('#error').textContent=error instanceof TypeError?'下载失败，请检查网络后重试':error.message}
  finally{showDownloadProgress('')}
}


function scrollMessagesToLatest(){requestAnimationFrame(()=>{if(view==='work')$('#messages').scrollTop=$('#messages').scrollHeight})}
function setView(next){view=next;if(next==='work')homeProjectId='';document.body.classList.toggle('home-mode',next!=='work');$('#home').hidden=next!=='home';$('#workbench').hidden=next!=='work';$('#library').hidden=!['projects','materials'].includes(next);(next==='work'?$('#work-composer'):$('#home-composer')).append($('#composer'));document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('current',b.dataset.view===next));document.querySelectorAll('#recent [data-project]').forEach(b=>{const chosen=next==='work'&&b.dataset.project===state?.project.id;b.classList.toggle('active',chosen);if(chosen)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});if(state&&['projects','materials'].includes(next))renderLibrary();history.replaceState(null,'',next==='work'?'/studio#work':'/studio'+(next==='home'?'':'#'+next));positionSelectionToolbar();if(next==='work'){if(state)maybeFitPlan(state.project);scrollMessagesToLatest()}}
const projectDate=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});
const coverObserver=new IntersectionObserver(entries=>{
 for(const {target,isIntersecting} of entries)if(isIntersecting){
  target.src=target.dataset.cover;coverObserver.unobserve(target);
 }
},{rootMargin:'180px 0px'});
let librarySignature='';
function renderLibrary(){
 const signature=JSON.stringify([state.projects,state.readOnly]);
 if(librarySignature===signature)return;
 librarySignature=signature;coverObserver.disconnect();$('#library-title').textContent='项目';$('#library-items').innerHTML=(state.projects||[]).map(p=>`<article class="project-card"><button class="project-open" data-project="${p.id}" title="${esc(p.title||'未命名项目')}"><span class="project-cover">${p.cover?`<img data-cover="${esc(p.cover)}${p.cover.startsWith('/media/')?'?thumb=1':''}" alt="" loading="lazy" decoding="async">`:`<span class="project-cover-empty">${esc((p.title||'未命名项目').slice(0,24))}</span>`}</span><span class="project-details"><strong>${esc(p.title||'未命名项目')}</strong></span></button><div class="project-footer"><time>${p.createdAt?projectDate.format(new Date(p.createdAt)):'创建时间未记录'}</time><details class="project-menu"><summary aria-label="${esc(p.title||'未命名项目')}的更多操作">···</summary><div class="project-menu-popover"><button type="button" data-rename="${p.id}">重命名</button><button type="button" ${state.readOnly?'disabled':''} data-delete="${p.id}">删除项目</button></div></details></div></article>`).join('');for(const img of document.querySelectorAll('[data-cover]'))coverObserver.observe(img);if(!$('#library-items').innerHTML)$('#library-items').innerHTML='<p class="library-empty">还没有项目，点击左侧“新建项目”开始创作。</p>'}
const renameDialog=$('#rename-project'),renameInput=$('#rename-title');
document.addEventListener('click',e=>{
 const id=e.target.closest('[data-rename]')?.dataset.rename;
 if(!id)return;
 const project=state.projects.find(p=>p.id===id);
 if(!project)return;
 e.target.closest('details').open=false;
 renameDialog.dataset.id=id;
 renameDialog.dataset.previous=renameInput.value=project.title||'';
 $('#rename-error').textContent='';
 renameDialog.showModal();renameInput.select();
});
$('#rename-cancel').onclick=()=>renameDialog.close();
$('#rename-form').onsubmit=async e=>{
 e.preventDefault();
 const title=renameInput.value.trim();
 if(!title){$('#rename-error').textContent='项目名称不能为空';return}
 const button=$('#rename-submit');
 if(button.disabled)return;
 button.disabled=true;
 try{
  const result=await api('rename',{projectId:state.project.id,id:renameDialog.dataset.id,previousTitle:renameDialog.dataset.previous,title});
  epoch++;state=result;last=result.revision;renameDialog.close();render();
 }catch(error){$('#rename-error').textContent=error.message}
 finally{button.disabled=false}
};
function requestDelete(id){const project=state.projects?.find(p=>p.id===id);if(!project)return;document.querySelectorAll('.project-menu[open]').forEach(menu=>menu.open=false);pendingDeleteId=id;$('#delete-project-name').textContent=project.title||'未命名项目';$('#delete-confirm').showModal()}
async function deleteProject(id){if(active()){$('#error').textContent='请先等待当前创作完成。';return}if(!await action('delete',{id}))return;deletedProjectId=id;showUndo($('#undo-delete'));if(view==='work')setView('projects');renderLibrary()}
function hasProjectContent(){const p=state?.project;return !!p&&(!!p.messages.length||!!p.uploads.length||!!p.assets.length)}
async function freshHome(){if(uploading||submitting)return false;if(hasProjectContent()&&state.project.id!==homeProjectId){saveDraft();if(!await action('new',{}))return false;refs.clear();automatic.clear();selected='';selectedIds.clear();$('#prompt').value='';render();editor()}homeProjectId=state.project.id;setView('home');$('#prompt').focus();return true}
async function ensureHomeProject(){if(view!=='home'||state.project.id===homeProjectId||!hasProjectContent())return true;const text=$('#prompt').value;if(!await action('new',{}))return false;refs.clear();automatic.clear();selected='';selectedIds.clear();$('#prompt').value=text;homeProjectId=state.project.id;render();editor();return true}
async function openProject(id,force=false){if(!state){await initialLoad;if(!state)return}if(uploading||submitting||mutating||dragging)return;if(!force&&id===state.project.id){$('#error').textContent='';setView('work');return}if(!state.readOnly)saveDraft();document.body.classList.add('opening-project');
 try{if(!await action('open',{id}))return}finally{document.body.classList.remove('opening-project')}loadDraft();autoFittedJobId='';selected='';selectedIds=new Set(automatic);render();editor();setView('work')}
document.addEventListener('click',e=>{const prompt=e.target.closest('[data-prompt]'),nav=e.target.closest('[data-view]'),project=e.target.closest('[data-project]'),remove=e.target.closest('[data-delete]'),material=e.target.closest('[data-material]');if(prompt){$('#prompt').value=prompt.dataset.prompt;saveDraft();$('#prompt').focus()}if(nav){if(nav.dataset.view==='home')freshHome();else setView(nav.dataset.view)}if(remove)requestDelete(remove.dataset.delete);else if(project)openProject(project.dataset.project);if(material){refs.add(material.dataset.material);saveDraft();render();setView('home');$('#prompt').focus()}if(!e.target.closest('.project-menu'))document.querySelectorAll('.project-menu[open]').forEach(menu=>menu.open=false)});
$('#delete-cancel').onclick=()=>{$('#delete-confirm').close();pendingDeleteId=''};
$('#delete-confirm-button').onclick=async()=>{const id=pendingDeleteId;$('#delete-confirm').close();pendingDeleteId='';if(id)await deleteProject(id)};
$('#delete-confirm').addEventListener('close',()=>{pendingDeleteId='' });
$('#undo-canvas').onclick=()=>changeCanvas('undo-canvas');
$('#redo-canvas').onclick=()=>changeCanvas('redo-canvas');
document.addEventListener('keydown',event=>{
 if(layerMode||view!=='work'||!state||event.isComposing||event.defaultPrevented||event.altKey||$('dialog[open]')||event.target.closest('input,textarea,select,[contenteditable]'))return;
 if(event.key==='Delete'||event.key==='Backspace'){
  if(selectedIds.size){event.preventDefault();if(!event.repeat)removeSelected()}
 }else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'){
  const button=$(event.shiftKey?'#redo-canvas':'#undo-canvas');
  if(!button.disabled){event.preventDefault();if(!event.repeat)button.click()}
 }
});
$('#new-project').onclick=async()=>{if(uploading){$('#error').textContent='图片上传中，请稍候。';return}saveDraft();if(!await action('new',{}))return;refs.clear();automatic.clear();selected='';selectedIds.clear();$('#prompt').value='';render();editor();setView('work');$('#prompt').focus()};$('#undo-delete-button').onclick=async()=>{if(!deletedProjectId)return;const id=deletedProjectId;if(await action('restore',{id})){deletedProjectId='';$('#undo-delete').hidden=true;renderLibrary()}};
$('#chat').onsubmit=async e=>{e.preventDefault();if(uploading||active()||submitting)return;const text=$('#prompt').value.trim()||([...refs].length?'请先看看我上传的素材，帮我梳理可以做什么，并问我下一步想怎么设计。':'');if(!text)return;closeMenu();
 if([...refs].some(id=>!material(id))){$('#error').textContent='引用已失效，请移除或恢复对应作品。';return}
 if([...text.matchAll(/@图片(\d+)/g)].some(([,n])=>Number(n)<1||Number(n)>refs.size)){$('#error').textContent='找不到对应的图片编号，请输入 @ 选择图片。';return}
 submitting=true;if(!await ensureHomeProject()){submitting=false;return}saveDraft();render();const ok=await action('run',{text,selection:[...refs],requestId:crypto.randomUUID()});submitting=false;if(ok){$('#prompt').value='';refs.clear();automatic.clear();selected='';selectedIds.clear();editor();saveDraft();setView('work');$('#viewport').focus({preventScroll:true});$('#messages').scrollTop=$('#messages').scrollHeight}render()};
$('#stop').onclick=async()=>{if(stopping)return;const job=state.project.jobs.find(j=>j.status==='running');if(!job)return;stopping=true;render();await action('cancel',{jobId:job.id});stopping=false;render()};
// The ordered attachment list is the source of truth for @图片N in this message.
const field=$('#prompt'), menu=$('#mention-menu');
let menuIds=[],highlight=0,replaceAt=-1;
function material(id){
 const p=state.project, a=p.assets.find(a=>a.id===id);
 return a?{id,label:a.title,url:a.versions.at(-1).image}:p.uploads.find(u=>u.id===id);
}
function renderReferences(){
 $('#uploads').innerHTML=[...refs].map(id=>{
  const u=material(id), canvas=state.project.assets.some(a=>a.id===id), label=esc(u?.label||'引用已失效');
  return `<div class="attachment"><button class="insert-ref${canvas?' canvas-ref':''}" type="button" data-insert="${esc(id)}" title="${label} · 插入引用" ${u?'':'disabled'}>${u?attachmentMarkup(u):'<span>已移除</span>'}${canvas?`<span>${label}</span>`:''}</button><button type="button" data-remove="${esc(id)}" aria-label="移除引用 ${label}">×</button></div>`;
 }).join('');

}
function closeMenu(){
 menu.hidden=true; menuIds=[]; replaceAt=-1;
 field.removeAttribute('aria-activedescendant');

}
function insertReferences(ids){
 if(submitting||uploading||!state)return;
 const names=[];
 for(const id of ids){
  if(!material(id))continue;
  refs.add(id);
  automatic.delete(id);
  names.push(namedRefs([...refs].map(material))[[...refs].indexOf(id)]);
 }
 if(!names.length)return;
 const start=replaceAt>=0?replaceAt:field.selectionStart;
 field.setRangeText(names.join(' ')+' ',start,field.selectionEnd,'end');
 closeMenu();saveDraft();render();field.focus();
}
function detach(id){
 const ids=[...refs], index=ids.indexOf(id);
 if(index<0)return;
 const oldNames=namedRefs(ids.map(material));
 refs.delete(id);automatic.delete(id);
 const remaining=[...refs],names=namedRefs(remaining.map(material));
 field.value=field.value.replace(/「[^「」]+」/g,token=>{
  const at=oldNames.indexOf(token);
  return at<0?token:names[remaining.indexOf(ids[at])]||'';
 });
}
function syncSelection(){
 if(submitting)return;
 for(const id of automatic)if(!selectedIds.has(id))detach(id);
 for(const id of selectedIds)if(!refs.has(id)&&material(id)){refs.add(id);automatic.add(id)}
 closeMenu();saveDraft();
}
function removeReference(id){
 if(submitting)return;
 detach(id);selectedIds.delete(id);selected=[...selectedIds].at(-1)||'';
 closeMenu();saveDraft();render();editor();field.focus();
}
function highlightChoice(i){
 highlight=i;
 for(const [j,row] of [...menu.querySelectorAll('button')].entries())row.setAttribute('aria-selected',String(i===j));
 const row=$('#choice-'+i);
 if(row){field.setAttribute('aria-activedescendant',row.id);row.scrollIntoView({block:'nearest'})}
}
function openMenu(at=-1){
 if(!state||uploading||submitting)return;
 replaceAt=at;
 const p=state.project, assets=p.assets.map(a=>a.id), uploads=p.uploads.map(u=>u.id);
 menuIds=[...new Set([...refs,...assets.slice().reverse(),...uploads.slice().reverse()])].filter(id=>material(id));
 menu.innerHTML=menuIds.length?menuIds.map((id,i)=>{
  const u=material(id), selected=[...refs].indexOf(id), order=assets.indexOf(id);
  const hint=selected>=0?'已添加':order>=0?'画布 '+(order+1):'上传';
  return `<button type="button" role="option" id="choice-${i}" data-choice="${i}">${u.kind==='document'?'文档':`<img loading="lazy" alt="" src="${esc(u.previewUrl||u.url)}">`}<span>${esc(u.label)}</span><small>${hint}</small></button>`;
 }).join(''):'<small>请先添加图片，或在已有项目中引用画布作品</small>';
 menu.hidden=false;highlightChoice(0);
}

menu.onmousedown=e=>e.preventDefault();
menu.onclick=e=>{const row=e.target.closest('[data-choice]');if(row)insertReferences([menuIds[Number(row.dataset.choice)]])};
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#mention-menu'))closeMenu()});
field.addEventListener('input',e=>{
 if(!e.isComposing&&field.value[field.selectionStart-1]==='@')openMenu(field.selectionStart-1);
 else closeMenu();
});
field.addEventListener('keydown',e=>{
 if(menu.hidden||e.isComposing||e.keyCode===229)return;
 if(e.key==='Escape'||e.key==='Tab'){closeMenu();return}
 if(!menuIds.length){if(e.key==='Enter'){e.preventDefault();e.stopImmediatePropagation();closeMenu()}return}
 if(!['Enter','ArrowDown','ArrowUp'].includes(e.key)){if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key))closeMenu();return}
 e.preventDefault();e.stopImmediatePropagation();
 if(e.key==='Enter')insertReferences([menuIds[highlight]]);
 else highlightChoice((highlight+(e.key==='ArrowDown'?1:-1)+menuIds.length)%menuIds.length);
});
$('#uploads').onclick=e=>{
 const remove=e.target.closest('[data-remove]'), insert=e.target.closest('[data-insert]');
 if(remove)removeReference(remove.dataset.remove);
 else if(insert)insertReferences([insert.dataset.insert]);
};

$('#prompt').addEventListener('input',()=>{saveDraft();if(state)$('#send').disabled=active()||uploading||submitting||(!field.value.trim()&&!refs.size)});
let composingPrompt=false;
$('#prompt').addEventListener('compositionstart',()=>{composingPrompt=true});
$('#prompt').addEventListener('compositionend',()=>{composingPrompt=false});
$('#prompt').addEventListener('keydown',e=>{if(e.key!=='Enter'||e.shiftKey||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||composingPrompt||e.keyCode===229)return;e.preventDefault();if(!e.repeat)$('#chat').requestSubmit()});
const localPreviews=new Map();
const uploadedHashes=new Map();
async function prepareImage(file){
 if(file.size<256*1024||file.type!=='image/png'&&file.size<1024*1024)return file;
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();
  image.src=url;
  await image.decode();
  const canvas=document.createElement('canvas');
  const factor=Math.min(1,2560/Math.max(image.naturalWidth,image.naturalHeight));
  canvas.width=Math.max(1,Math.round(image.naturalWidth*factor));
  canvas.height=Math.max(1,Math.round(image.naturalHeight*factor));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.9));
  if(blob?.type==='image/webp'&&blob.size<file.size*0.8)return new File([blob],file.name,{type:blob.type});
  return file;
 }catch{return file}
 finally{URL.revokeObjectURL(url)}
}
function rememberPreview(upload,file){
 if(localPreviews.has(upload.id))return;
 if(localPreviews.size>=12){
  const oldest=localPreviews.keys().next().value;
  URL.revokeObjectURL(localPreviews.get(oldest));
  localPreviews.delete(oldest);
 }
 localPreviews.set(upload.id,URL.createObjectURL(file));
}
async function uploadFiles(files){
 if(!files.length||uploading||active()||submitting||mutating)return;
 uploading=true;
 const errors=[],completed=new Map(),urls=[];let next=0;
 const status=$('#upload-status');
 try{
  epoch++;render();
  const previews=files.filter(f=>f.type.startsWith('image/')&&f.size<=8*1024*1024).map(f=>{
   const im=new Image();im.src=URL.createObjectURL(f);urls.push(im.src);im.className='pending-upload';im.alt=f.name;return im;
  });
  status.replaceChildren(...previews);
  const counter=document.createElement('span');status.append(counter);
  counter.textContent=files.length>1?'上传中 · '+files.length+' 个文件':'上传中';
  // Overlap first image preparation with home project creation.
  const first=files[0],preparedFirst=first.type.startsWith('image/')&&first.size<=8*1024*1024?prepareImage(first):null;
  if(!await ensureHomeProject())return;
  const projectId=state.project.id;
  let lastCount=0;
  const worker=async()=>{
   while(next<files.length){
    const index=next++,f=files[index],doc=/\.(txt|md)$/i.test(f.name);
    try{
     if((!doc&&!['image/png','image/jpeg','image/webp'].includes(f.type))||f.size>8*1024*1024)throw Error('支持 8 MB 以内的图片或 TXT、Markdown 文件');
     let upload,hash;
     if(doc){
      const result=await api('upload',{projectId,label:f.name,kind:'document',text:await f.text()});
      if(result.project.uploads.length>=lastCount){lastCount=result.project.uploads.length;state.project.version=result.project.version}
      upload=result.project.uploads.find(u=>u.id===result.uploadedId);
     }else{
      if(crypto.subtle){
       const bytes=await crypto.subtle.digest('SHA-256',await f.arrayBuffer());
       hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
       upload=state.project.uploads.find(u=>u.hash===hash||u.id===uploadedHashes.get(hash));
      }
      if(!upload){
       const start=performance.now();
       const file=await (index===0&&preparedFirst||prepareImage(f));
       const prepared=performance.now();
       const result=await apiImage(file,new Blob());
       if(result.version&&result.uploadCount>=lastCount){
        lastCount=result.uploadCount;
        state.project.version=result.version;
       }
       performance.measure('forma.upload.prepare',{start,end:prepared});
       performance.measure('forma.upload.request',{start:prepared,detail:{bytes:file.size,originalBytes:f.size}});
       upload=result.upload||result.project.uploads.find(u=>u.id===result.uploadedId);
      }
     }
     if(!doc){
      if(hash)uploadedHashes.set(hash,upload.id);
      rememberPreview(upload,f);
     }
     completed.set(index,upload);
    }catch(e){errors.push(f.name+' · '+friendly(e.message))}
    if(files.length>1)counter.textContent=`已上传 ${completed.size} / ${files.length}`;
   }
  };
  await Promise.all([worker(),worker()]);
  for(const [,u] of [...completed].sort(([a],[b])=>a-b)){
   if(!state.project.uploads.some(v=>v.id===u.id))state.project.uploads.push(u);
   refs.add(u.id);
  }
  if(completed.size&&!state.projects.some(p=>p.id===projectId)){
   const p=state.project;
   state.projects.unshift({id:p.id,title:p.title,createdAt:p.createdAt,cover:p.uploads.find(u=>u.kind!=='document')?.url});
  }
  saveDraft();$('#error').textContent=errors.join('；');
 }finally{
  uploading=false;status.replaceChildren();urls.forEach(u=>URL.revokeObjectURL(u));render();
 }
}
$('#file').onchange=e=>{const files=Array.from(e.target.files);e.target.value='';uploadFiles(files)};
$('#chat').ondragover=e=>{e.preventDefault();$('#chat').classList.add('drag-over')};$('#chat').ondragleave=()=>$('#chat').classList.remove('drag-over');$('#chat').ondrop=e=>{e.preventDefault();$('#chat').classList.remove('drag-over');uploadFiles(Array.from(e.dataTransfer.files))};
$('#prompt').onpaste=e=>{const files=Array.from(e.clipboardData.files);if(files.length){e.preventDefault();uploadFiles(files)}};
$('#canvas').onclick=e=>{const retry=e.target.closest('[data-retry-job]');if(retry){if(!active()&&!mutating)action('continue-plan',{jobId:retry.dataset.retryJob,itemId:retry.dataset.item,requestId:crypto.randomUUID()});return}if(e.target.closest('.art-placeholder'))return;if(suppressCanvasClick){suppressCanvasClick=false;return}if(dragging)return;const art=e.target.closest('.art'),picture=document.elementFromPoint(e.clientX,e.clientY)?.closest('.picture');if(art){const id=art.dataset.id;if(e.shiftKey||e.metaKey||e.ctrlKey){if(selectedIds.has(id))selectedIds.delete(id);else selectedIds.add(id)}else selectedIds=new Set([id]);selected=selectedIds.has(id)?id:[...selectedIds].at(-1)||''}else{selected='';selectedIds.clear()}syncSelection();render();editor();
 if(art&&selectedIds.size===1&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&picture&&state.project.assets.find(a=>a.id===selected)?.versions.at(-1).layers)openLayers()
};
$('#canvas').onpointerdown=e=>{
 if(e.button!==0||e.target.closest('.art-placeholder'))return;
 const art=e.target.closest('.art[data-id]');
 if(art&&!active()&&!mutating&&!uploading&&!submitting){
  const ids=selectedIds.has(art.dataset.id)?selectedIds:new Set([art.dataset.id]);
  const all=[...$('#canvas').querySelectorAll('.art[data-id]')].map(el=>({
   el,id:el.dataset.id,left:el.offsetLeft,top:el.offsetTop,right:el.offsetLeft+el.offsetWidth,bottom:el.offsetTop+el.offsetHeight
  }));
  const group=all.filter(r=>ids.has(r.id)),others=all.filter(r=>!ids.has(r.id));
  const guides=[],sx=e.clientX,sy=e.clientY;
  let move;
  art.setPointerCapture(e.pointerId);
  function clear(){for(const g of guides.splice(0))g.remove()}
  art.onpointermove=ev=>{
   if(!dragging&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<4)return;
   dragging=true;clear();
   move=snapMove(group,others,(ev.clientX-sx)/scale,(ev.clientY-sy)/scale,scale,ev.altKey);
   for(const r of group){r.el.style.left=r.left+move.x+'px';r.el.style.top=r.top+move.y+'px'}
   for(const {axis,at,target} of move.guides){
    const line=document.createElement('div'),vertical=axis==='left';
    const lo=vertical?'top':'left',hi=vertical?'bottom':'right',shift=vertical?move.y:move.x;
    const start=Math.min(target[lo],...group.map(r=>r[lo]+shift));
    const end=Math.max(target[hi],...group.map(r=>r[hi]+shift));
    line.className='snap-guide';line.style[axis]=at+'px';line.style[lo]=start+'px';
    line.style[vertical?'height':'width']=(end-start)+'px';
    $('#canvas').append(line);guides.push(line);
   }
   const moved={};
   for(const k of ['left','right','top','bottom']){
    const edge=k==='left'||k==='top'?Math.min:Math.max;
    moved[k]=edge(...group.map(r=>r[k]))+(['left','right'].includes(k)?move.x:move.y);
   }
   const marks=document.createElement('div');
   measures(marks,gaps(moved,others));
   for(const mark of [...marks.children]){$('#canvas').append(mark);guides.push(mark)}
   positionSelectionToolbar();
  };
  art.onpointerup=art.onpointercancel=art.onlostpointercapture=async ev=>{
   art.onpointerup=art.onpointercancel=art.onpointermove=art.onlostpointercapture=null;clear();
   if(!move)return;
   dragging=false;suppressCanvasClick=true;setTimeout(()=>suppressCanvasClick=false,0);
   if(ev.type!=='pointerup'||(!move.x&&!move.y)){canvasMarkup='';render();return}
   selectedIds=new Set(ids);selected=art.dataset.id;syncSelection();
   const positions=group.map(r=>({id:r.id,x:r.left+move.x,y:r.top+move.y}));
   if(!await action('move-assets',{positions})){canvasMarkup='';render()}
   editor();
  };
  return;
 }
 if(e.target.closest('.art'))return;
 const canvas=$('#canvas'),rect=canvas.getBoundingClientRect(),startX=(e.clientX-rect.left)/scale,startY=(e.clientY-rect.top)/scale;
 const box=document.createElement('div');box.className='selection-marquee';canvas.append(box);canvas.setPointerCapture(e.pointerId);let moved=false;
 const update=ev=>{const x=(ev.clientX-rect.left)/scale,y=(ev.clientY-rect.top)/scale;if(Math.abs(x-startX)+Math.abs(y-startY)>5)moved=true;box.style.left=Math.min(startX,x)+'px';box.style.top=Math.min(startY,y)+'px';box.style.width=Math.abs(x-startX)+'px';box.style.height=Math.abs(y-startY)+'px'};
 canvas.onpointermove=update;canvas.onpointerup=ev=>{update(ev);canvas.onpointermove=null;canvas.onpointerup=null;box.remove();if(!moved)return;const x1=parseFloat(box.style.left),y1=parseFloat(box.style.top),x2=x1+parseFloat(box.style.width),y2=y1+parseFloat(box.style.height);if(!ev.shiftKey&&!ev.metaKey&&!ev.ctrlKey)selectedIds.clear();for(const card of canvas.querySelectorAll('.art[data-id]')){if(card.offsetLeft<x2&&card.offsetLeft+card.offsetWidth>x1&&card.offsetTop<y2&&card.offsetTop+card.offsetHeight>y1)selectedIds.add(card.dataset.id)}selected=[...selectedIds].at(-1)||'';suppressCanvasClick=true;syncSelection();render();editor()};
 canvas.onpointercancel=()=>{canvas.onpointermove=null;canvas.onpointerup=null;box.remove()};
};
function setCanvasScale(next,clientX,clientY){const viewport=$('#viewport'),rect=viewport.getBoundingClientRect(),x=clientX-rect.left,y=clientY-rect.top,contentX=(viewport.scrollLeft+x)/scale,contentY=(viewport.scrollTop+y)/scale;scale=Math.max(.3,Math.min(1.5,next));paintZoom();viewport.scrollLeft=contentX*scale-x;viewport.scrollTop=contentY*scale-y;positionSelectionToolbar()}
function zoom(delta){const rect=$('#viewport').getBoundingClientRect();setCanvasScale(scale+delta,rect.left+rect.width/2,rect.top+rect.height/2)}$('#minus').onclick=()=>zoom(-.1);$('#plus').onclick=()=>zoom(.1);
$('#viewport').addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();setCanvasScale(scale*Math.exp(-e.deltaY*.01),e.clientX,e.clientY)},{passive:false});
$('#viewport').addEventListener('scroll',positionSelectionToolbar);
window.addEventListener('resize',positionSelectionToolbar);
$('#canvas').addEventListener('load',()=>{if(selectedIds.size)positionSelectionToolbar()},true);
async function refresh(){if(layerMode||mutating||uploading||dragging||authRedirecting)return;const version=epoch;try{const params=new URLSearchParams();
 if(state?.revision)params.set('since',state.revision);
 const id=state?.project.id||sessionStorage.getItem('forma-current');
 if(id)params.set('project',id);
 let next;
 try{next=await api('state?'+params)}catch(e){
  if(!id||e.message!=='项目不存在')throw e;
  sessionStorage.removeItem('forma-current');next=await api('state');
 }
 if(!next){refreshFailures=0;if($('#error').textContent==='连接暂时中断，正在尝试恢复…')$('#error').textContent='';return}
 const signature=next.revision;if(version!==epoch||mutating||uploading)return;refreshFailures=0;if($('#error').textContent==='连接暂时中断，正在尝试恢复…')$('#error').textContent='';if(signature!==last&&!dragging){const changed=state&&state.project.id!==next.project.id;state=next;sessionStorage.setItem('forma-current',state.project.id);last=signature;if(changed){selected='';selectedIds.clear();loadDraft();selectedIds=new Set(automatic);editor()}else selectedIds=new Set([...selectedIds].filter(id=>state.project.assets.some(a=>a.id===id)));render()}}catch(e){if(authRedirecting)return;if(++refreshFailures>=3)$('#error').textContent='连接暂时中断，正在尝试恢复…'}}
document.addEventListener('click',e=>{const ref=e.target.closest('[data-preview]');if(ref){const u=material(ref.dataset.preview);if(!u)return;$('#preview-title').textContent=u.label;$('#preview-content').innerHTML=u.kind==='document'?`<pre>${esc(u.text)}</pre>`:`<img src="${u.url}" alt="${esc(u.label)}">`;$('#reference-preview').showModal()}});
$('#preview-close').onclick=()=>$('#reference-preview').close();$('#continue').onclick=()=>{const j=state.project.jobs.at(-1);if(!j||active())return;automatic.clear();refs=new Set(j.explicitSelection||j.selection||[]);field.value=readableText(j.text,[...refs].map(material));saveDraft();render();$('#prompt').focus()};
setView(['work','projects','materials'].includes(location.hash.slice(1))?location.hash.slice(1):'home');const initialLoad=refresh();await initialLoad;if(state){loadDraft();selectedIds=new Set(automatic);render();editor();if(view==='home')await freshHome();else if(view==='work')scrollMessagesToLatest()}setInterval(refresh,1500);setInterval(()=>{if(state)renderActivity()},1000);


$('#plan').addEventListener('click',async e=>{const id=e.target?.dataset?.job;if(!id||active()||mutating)return;await action('continue-plan',{jobId:id,requestId:crypto.randomUUID()})});


function watchSplit(job){
 const projectId=state.project.id;
 async function tick(){
  if(layerMode||view!=='work'||projectId!==state.project.id)return;
  const current=state.project.jobs.at(-1);
  if(current?.id!==job.id)return;
  if(current.status==='running'){setTimeout(tick,500);return}
  if(!current.resultId||!state.project.assets.some(a=>a.id===current.resultId))return;
  selected=current.resultId;selectedIds=new Set([selected]);syncSelection();render();editor();
  await openLayers();
 }
 requestAnimationFrame(tick);
}
import {mountWhiteProduct} from './white-product.js';
mountWhiteProduct(async (photo,uploaded)=>{
 if(!state||uploading||submitting||mutating)throw Error('工作区正在加载，请稍后再试。');
 saveDraft();epoch++;mutating++;
 try{
  if(!photo.projectId){
   const created=await api('new',{projectId:state.project.id});
   photo.projectId=created.project.id;
  }
  if(!photo.uploadId){
   const file=photo.split?photo.file:await prepareImage(photo.file);
   const result=await apiImage(file,new Blob(),photo.projectId);
   photo.uploadId=result.uploadedId;
  }
  uploaded();
  state=await api(photo.split?'split-upload':'white-product',{projectId:photo.projectId,photoId:photo.uploadId,requestId:photo.requestId});
  sessionStorage.setItem('forma-current',state.project.id);
  last=state.revision;selected='';selectedIds.clear();autoFittedJobId='';
  loadDraft();$('#error').textContent='';render();editor();setView('work');
  if(photo.split)watchSplit(state.project.jobs.at(-1));
 }finally{mutating--}
});
