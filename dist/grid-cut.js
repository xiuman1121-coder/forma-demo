// Score transitions that span most of a row or column. Require evidence at
// every predicted seam, so a single strong edge cannot imply a dense grid.
export function detectGrid({data,width,height}){
 function axis(n,m,stride,step){
  const edges=new Float32Array(n);
  for(let i=1;i<n;i++){
   let score=0;
   for(let j=0;j<m;j++){
    const k=i*stride+j*step;
    const d=(Math.abs(data[k]-data[k-stride])+Math.abs(data[k+1]-data[k-stride+1])+Math.abs(data[k+2]-data[k-stride+2]))/3;
    score+=Math.min(1,d/30);
   }
   edges[i]=score/m;
  }
  const sorted=edges.slice().sort(),floor=sorted[Math.floor(n*.75)];
  const choices=[{count:1,score:0}];
  for(let count=2;count<=Math.min(24,n/12);count++){
   const radius=Math.max(1,Math.round(n/count*.045));
   const hits=[];
   for(let j=1;j<count;j++){
    const center=Math.round(j*n/count);
    let peak=0;
    for(let i=center-radius;i<=center+radius;i++){
     const strength=edges[i]-.12*Math.abs(i-center)/radius;
     peak=Math.max(peak,strength);
    }
    hits.push(peak);
   }
   if(Math.min(...hits)<Math.max(.16,floor*1.55))continue;
   const mean=hits.reduce((s,x)=>s+x,0)/hits.length;
   choices.push({count,score:(mean-floor)*Math.sqrt(hits.length)});
  }
  return choices;
 }
 const rows=axis(height,width,width*4,4),cols=axis(width,height,4,width*4);
 let best={rows:1,cols:1,score:0};
 for(const r of rows)for(const c of cols){
  if(r.count*c.count<=24&&r.score+c.score>best.score)best={rows:r.count,cols:c.count,score:r.score+c.score};
 }
 return best;
}

export async function gridCut(asset,submit){
 const dialog=document.createElement('dialog');
 dialog.id='grid-cut';
 dialog.setAttribute('aria-labelledby','grid-heading');
 dialog.innerHTML=`<header><h2 id="grid-heading">切图</h2><button type="button" aria-label="关闭">×</button></header>
 <div class="cut-stage"><div><img alt="切图预览"><div class="cut-lines"></div></div></div>
 <p role="status">正在识别拼图…</p>
 <form><label>行数<input name="rows" type="number" min="1" max="24" required></label>
 <label>列数<input name="cols" type="number" min="1" max="24" required></label>
 <button type="submit" disabled>确认切图</button></form>`;
 document.body.append(dialog);
 const form=dialog.querySelector('form'),{rows,cols}=form.elements;
 const image=dialog.querySelector('img'),lines=dialog.querySelector('.cut-lines');
 const status=dialog.querySelector('p'),close=dialog.querySelector('header button'),go=form.querySelector('button');
 let busy=false;
 const lock=value=>{busy=close.disabled=go.disabled=rows.disabled=cols.disabled=value};
 close.onclick=()=>dialog.close();
 dialog.oncancel=e=>{if(busy)e.preventDefault()};
 dialog.onclose=()=>dialog.remove();
 dialog.showModal();
 rows.disabled=cols.disabled=true;
 image.src=asset.versions.at(-1).image;
 try{await image.decode()}catch{status.textContent='无法读取原图，请关闭后重试。';return}
 if(!dialog.open)return;
 const canvas=document.createElement('canvas');
 const ratio=Math.min(1,960/Math.max(image.naturalWidth,image.naturalHeight));
 canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
 canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
 const ctx=canvas.getContext('2d');
 ctx.drawImage(image,0,0,canvas.width,canvas.height);
 const grid=detectGrid(ctx.getImageData(0,0,canvas.width,canvas.height));
 rows.value=grid.rows;cols.value=grid.cols;
 function preview(){
  const r=+rows.value,c=+cols.value,n=r*c;
  lines.replaceChildren();
  go.disabled=true;
  go.textContent='确认切图';
  if(!form.checkValidity()||n<2||n>24||r>image.naturalHeight||c>image.naturalWidth){
   status.textContent=n===1&&!grid.score?'未识别到清晰分界，请手动设置行列数。':'请设置有效行列数，合计可切 2 至 24 张。';
   return;
  }
  lines.style.gridTemplate=`repeat(${r},1fr) / repeat(${c},1fr)`;
  for(let i=1;i<=n;i++){
   const cell=document.createElement('i');
   lines.append(cell);
  }
  status.textContent=(grid.rows===r&&grid.cols===c?'已识别 ':'预览 ')+r+' 行 × '+c+' 列，按原图等分，保留原图。';
  go.textContent='切成 '+n+' 张';go.disabled=false;
 }
 lock(false);preview();form.oninput=preview;
 form.onsubmit=async e=>{
  e.preventDefault();
  if(busy||go.disabled)return;
  lock(true);go.textContent='正在切图…';
  try{await submit(+rows.value,+cols.value);dialog.close()}
  catch(error){lock(false);preview();status.textContent=error.message}
 };
}
