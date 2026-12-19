// Read-only historical evaluation. No provider calls. Optional JSON labels are keyed by asset id.
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {imageDimensions} from '../backend/image-size.mjs';

const dir=process.env.FORMA_DATA_DIR||'.private';
const file=path.join(dir,'projects.sqlite');
const read=file=>JSON.parse(readFileSync(file,'utf8'));
function projects(){
 if(!existsSync(file)){
  const current=read(path.join(dir,'project.json'));
  return [current,...current.archived||[]];
 }
 const db=new DatabaseSync(file,{readOnly:true});
 try{return db.prepare('SELECT data FROM projects').all().map(row=>JSON.parse(row.data)).filter(p=>!p.deletedAt)}
 finally{db.close()}
}
const labels=process.argv[2]&&process.argv[2]!=='--sample'?read(process.argv[2]):{};
const rows=[];
const usage=[];
const durations=[];
let complete=0,total=0;
for(const project of projects()){
 for(const job of project.jobs||[]){
  for(const call of job.usage||[])if(call.model==='glm-5.3-flash'&&Number.isFinite(call.prompt_tokens))usage.push(call.prompt_tokens);
  const items=job.plan?.items;
  if(!items?.length||!job.finishedAt||job.cancelled||job.plan.revisionOf)continue;
  total++;
  if(items.every(i=>i.status==='completed')){
   complete++;
   const elapsed=Date.parse(job.finishedAt)-Date.parse(job.startedAt);
   if(elapsed>0)durations.push(elapsed/1000);
  }
  for(const item of items){
   const asset=project.assets.find(a=>a.id===item.assetId);
   if(!asset)continue;
   const url=asset.versions[0]?.image;
   const ratio=item.aspectRatio||job.plan.deliverySpec?.aspectRatio;
   const row={id:asset.id,review:item.repair?.previousIssues?.length?'warning':item.review?.status,ratio:null};
   if(ratio&&/^\/media\/[\w.-]+$/.test(url)){
    const filename=path.join(dir,url.slice(1));
    const d=existsSync(filename)&&imageDimensions(readFileSync(filename));
    const [w,h]=ratio.split(':').map(Number);
    if(d&&w&&h)row.ratio=d.width*h===d.height*w;
   }
   rows.push(row);
  }
 }
}
function percentile(values,q){
 if(!values.length)return null;
 return values.sort((a,b)=>a-b)[Math.ceil(values.length*q)-1];
}
const counts={truePositive:0,falsePositive:0,trueNegative:0,falseNegative:0};
for(const row of rows){
 const defect=labels[row.id];
 if(typeof defect!=='boolean'||!['ok','warning'].includes(row.review))continue;
 if(row.review==='warning')counts[defect?'truePositive':'falsePositive']++;
 else counts[defect?'falseNegative':'trueNegative']++;
}
const {truePositive:tp,falsePositive:fp,trueNegative:tn,falseNegative:fn}=counts;
const reviewed=rows.filter(r=>['ok','warning'].includes(r.review));
console.log(JSON.stringify({total,complete,medianSeconds:percentile(durations,.5),p95Seconds:percentile(durations,.95),
 requests:usage.length,p95InputTokens:percentile(usage,.95),over30Percent:usage.filter(n=>n>300000).length,
 ratioChecked:rows.filter(r=>r.ratio!==null).length,ratioPassed:rows.filter(r=>r.ratio).length,
 reviewed:reviewed.length,...counts,falsePositiveRate:fp+tn?fp/(fp+tn):null,falseNegativeRate:fn+tp?fn/(fn+tp):null,
 ...(process.argv.includes('--sample')?{sample:reviewed.slice(0,20).map(r=>r.id)}:{})},null,2));
