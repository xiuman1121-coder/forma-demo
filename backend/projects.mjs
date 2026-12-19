import {DatabaseSync} from 'node:sqlite';
import {chmodSync,existsSync,readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
export const blank=()=>({id:randomUUID(),createdAt:new Date().toISOString(),title:'',brief:'',messages:[],uploads:[],assets:[],jobs:[],creativeTasks:[],activeCreativeTaskId:null,removedAssets:[],canvasUndo:[],canvasRedo:[]});

export function projectStore(dir){
 const file=path.join(dir,'projects.sqlite');
 const db=new DatabaseSync(file);
 chmodSync(file,0o600);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS workspace(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
 const put=db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?)');
 const focus=db.prepare("INSERT OR REPLACE INTO workspace VALUES ('current',?)");
 const getFocus=()=>db.prepare("SELECT value FROM workspace WHERE key='current'").get()?.value;
 function commit(list,current){
  db.exec('BEGIN IMMEDIATE');
  try{
   for(const p of list)put.run(p.id,JSON.stringify(p));
   if(current)focus.run(current);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 if(!getFocus()){
  const legacy=path.join(dir,'project.json');
  const {archived=[],trash=[],...first}=existsSync(legacy)?JSON.parse(readFileSync(legacy,'utf8')):blank();
  first.id||=randomUUID();
  const all=[first,...archived,...trash.map(p=>({...p,deletedAt:p.deletedAt||new Date().toISOString()}))];
  if(all.some(p=>!p.id)||new Set(all.map(p=>p.id)).size!==all.length)throw Error('迁移遇到重复或空项目编号，原文件未改动');
  commit(all,first.id);
 }
 const all=db.prepare('SELECT data FROM projects ORDER BY rowid DESC').all().map(r=>JSON.parse(r.data));
 const projects=new Map(all.map(p=>[p.id,p]));
 const find=id=>{const p=projects.get(id);return p&&!p.deletedAt?p:null};
 let current=find(getFocus());
 if(!current)throw Error('未找到工作区当前项目');
 return {projects,find,live:()=>[...projects.values()].filter(p=>!p.deletedAt),get current(){return current},
  save(p){if(find(p.id)!==p)throw Error('项目不可写');commit([p])},
  open(p){commit(projects.has(p.id)?[]:[p],p.id);projects.set(p.id,p);current=p},
  remove(p){
   const next=p===current?([...projects.values()].find(a=>a!==p&&!a.deletedAt)||blank()):current;
   const removed={...p,deletedAt:new Date().toISOString()};
   commit([removed,next],next.id);projects.set(p.id,removed);projects.set(next.id,next);current=next;
  },
  restore(p){const {deletedAt,...active}=p;commit([active]);projects.set(active.id,active)},
  close(){db.close()}
 };
}
