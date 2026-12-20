export function mountWhiteProduct(generate){
 const el=id=>document.getElementById('white-'+id);
 const dialog=el('tool'),input=el('file'),picker=el('picker'),submit=el('generate');
 const preview=picker.querySelector('img'),error=el('error');
 let photo,url,busy=false,split=false;
 const hint=dialog.querySelector('small'),intro=dialog.querySelector('p');
 const originalHint=hint.textContent,originalIntro=intro.textContent;
 function open(isSplit){
  split=isSplit;
  el('title').textContent=split?'拆分图层':'随手拍转白底图';
  intro.textContent=split?'上传一张图片，在新画布上拆分主体与文字。':originalIntro;
  hint.textContent=split?'支持 JPG、PNG、WebP，最大 8 MB。':originalHint;
  preview.alt=split?'图片预览':'商品预览';
  submit.textContent=split?'拆分图层':'生成白底图';
  reset();dialog.showModal();
 }
 function reset(){
  if(url)URL.revokeObjectURL(url);
  url=photo=null;input.value='';preview.hidden=true;preview.removeAttribute('src');
  picker.querySelector('span').textContent=split?'＋ 上传图片':'＋ 上传商品照片';
  submit.disabled=true;error.textContent='';
 }
 el('entry').onclick=()=>open(false);
 document.getElementById('layers-entry').onclick=()=>open(true);
 el('close').onclick=()=>dialog.close();
 dialog.oncancel=e=>{if(busy)e.preventDefault()};
 dialog.onclose=reset;
 picker.onclick=()=>input.click();
 input.onchange=async()=>{
  const file=input.files[0];
  if(!file)return;
  reset();
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8388608){
   error.textContent='请选择 8 MB 以内的 JPG、PNG 或 WebP 照片。';return;
  }
  const src=url=URL.createObjectURL(file);
  preview.src=src;
  try{await preview.decode()}catch{if(url===src)error.textContent='无法读取照片，请重新选择。';return}
  if(url!==src)return;
  preview.hidden=false;picker.querySelector('span').textContent='更换照片';
  photo={file,split,requestId:crypto.randomUUID()};submit.disabled=false;
 };
 submit.onclick=async()=>{
  if(!photo||busy)return;
  busy=picker.disabled=submit.disabled=el('close').disabled=true;
  error.textContent='';submit.textContent='正在上传…';
  try{
   await generate(photo,()=>submit.textContent='正在打开画布…');
   dialog.close();
  }catch(e){error.textContent=e.message||'上传未完成，请重试。'}
  finally{
   busy=picker.disabled=submit.disabled=el('close').disabled=false;
   submit.textContent=split?'拆分图层':'生成白底图';
  }
 };
}
