// Only the model needs ordinal aliases. Names stay readable in drafts and history.
export function namedRefs(materials){
 const seen=new Set();
 return materials.map(m=>{
  const title=String(m?.label||m?.title||'未命名作品').replace(/[「」\r\n]/g,' ').trim();
  const base=Array.from(title).slice(0,20).join('')+(Array.from(title).length>20?'…':'');
  let name=base,n=1;
  while(seen.has(name))name=base+' · '+(++n);
  seen.add(name);
  return '「'+name+'」';
 });
}
export function readableText(text,materials){
 const names=namedRefs(materials);
 return String(text??'').replace(/@图片(\d+)/g,(_,n)=>names[n-1]||'这张图');
}
