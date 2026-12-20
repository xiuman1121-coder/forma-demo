export function mountWhiteProduct(generate){
 const el=id=>document.getElementById('white-'+id);
 const dialog=el('tool'),input=el('file'),picker=el('picker'),submit=el('generate');
 const preview=picker.querySelector('img'),error=el('error');
 let photo,url,busy=false;
 function reset(){
  if(url)URL.revokeObjectURL(url);
  url=photo=null;input.value='';preview.hidden=true;preview.removeAttribute('src');
  picker.querySelector('span').textContent='＋ 上传商品照片';
  submit.disabled=true;error.textContent='';
 }
 el('entry').onclick=()=>dialog.showModal();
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
  photo={file,requestId:crypto.randomUUID()};submit.disabled=false;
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
   submit.textContent='生成白底图';
  }
 };
}
