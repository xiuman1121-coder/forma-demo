// Coordinates are in canvas units. Attraction stays at six screen pixels at every zoom.
export function snapMove(group,others,dx,dy,zoom,free=false){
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
 return {x:axis('left','right',dx,0),y:axis('top','bottom',dy,160),guides};
}
