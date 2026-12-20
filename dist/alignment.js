// Coordinates are in canvas units. Attraction stays at six screen pixels at every zoom.
export function snapMove(group,others,dx,dy,zoom,free=false,minY=160){
 const guides=[];
 function axis(start,end,delta,limit){
  const lo=Math.min(...group.map(r=>r[start])),hi=Math.max(...group.map(r=>r[end]));
  const clamp=value=>Math.max(limit-lo,Math.min(100000-hi,value));
  delta=clamp(delta);
  if(free)return delta;
  let best=null;
  const stops=(a,b)=>[a,b,(a+b)/2];
  for(const target of others){
   for(const anchor of stops(lo,hi)){
    for(const edge of stops(target[start],target[end])){
     const candidate=edge-anchor,distance=Math.abs(candidate-delta);
     if(distance<=6/zoom&&clamp(candidate)===candidate&&(!best||distance<best.distance))
      best={candidate,distance,edge,target};
    }
   }
  }
  if(best)guides.push({axis:start,at:best.edge,target:best.target});
  return best?.candidate??delta;
 }
 return {x:axis('left','right',dx,0),y:axis('top','bottom',dy,minY),guides};
}

// Nearest non-overlapping neighbour in each direction, in document pixels.
export function gaps(box,others){
 const nearest={};
 for(const r of others){
  for(const vertical of [false,true]){
   const [a,b,c,d]=vertical?['top','bottom','left','right']:['left','right','top','bottom'];
   const lo=Math.max(box[c],r[c]),hi=Math.min(box[d],r[d]);
   if(hi<=lo)continue;
   const before=r[b]<=box[a];
   const start=before?r[b]:box[b],end=before?box[a]:r[a];
   const key=before?a:b;
   if(end>start&&(!nearest[key]||nearest[key].length>end-start))
    nearest[key]={vertical,start,at:(lo+hi)/2,length:end-start};
  }
 }
 return Object.values(nearest);
}
