import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes,createPublicKey,verify,sign} from 'node:crypto';
import {dependencies,externalDigest,boundInput,outputDigest,executeTask} from '../runtime/compute-fabric.mjs';
import {execute} from '../runtime/portable.mjs';
import {voteMessage,verifyVote} from './attestation.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=b=>b.toString('hex');
const bytes=s=>Buffer.from(s,'hex');
const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
export const publicId=key=>hex(key.export({format:'der',type:'spki'}).subarray(-32));
export function manifest(jobs,workers,quorum=2,scope=null){
 if(scope!==null&&(!/^[a-f0-9]{64}$/.test(scope)||workers?.length!==3||quorum!==2))throw Error('Scoped grid requires exactly 2-of-3 workers');
 if(!Array.isArray(jobs)||jobs.length<1||jobs.length>64||!Array.isArray(workers)||workers.length<3||workers.length>9||new Set(workers).size!==workers.length||!workers.every(w=>/^[a-f0-9]{64}$/.test(w))||!integer(quorum,Math.floor(workers.length/2)+1,workers.length))throw Error('Invalid mission policy');
 return {workers:[...workers].sort(),quorum,jobs:jobs.map((j,index)=>{
  dependencies(index,j.deps);externalDigest(j.args);
  if(j.args.length+j.deps.length>8||!Buffer.isBuffer(j.wasm)||j.wasm.length>262144)throw Error('Invalid workload');
  return {index,deps:[...j.deps],args:[...j.args],wasm:j.wasm.toString('base64'),artifact:hash(j.wasm)};
 }),...(scope===null?{}:{scope})};
}
export class Grid {
 constructor(path,policy,{leaseMs=30000,clock=Date.now}={}){
  if(!integer(leaseMs,10,300000))throw Error('Invalid lease duration');
  this.db=new DatabaseSync(path);this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS mission (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)');
  this.clock=clock;this.leaseMs=leaseMs;
  this.tx(s=>{if(s){if(policy&&s.id!==hash(JSON.stringify(policy)))throw Error('Mission identity mismatch');return [s,null];}if(!policy)throw Error('Missing mission');const id=hash(JSON.stringify(policy));return [{id,policy,jobs:policy.jobs.map(()=>({votes:{},leases:{},accepted:null})),state:'active',events:[]},null];});
 }
 tx(fn){this.db.exec('BEGIN IMMEDIATE');try{const row=this.db.prepare('SELECT data FROM mission WHERE id=1').get();const [s,result]=fn(row?JSON.parse(row.data):null);this.db.prepare('INSERT INTO mission VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(JSON.stringify(s));this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 status(){const s=JSON.parse(this.db.prepare('SELECT data FROM mission WHERE id=1').get().data);return {id:s.id,state:s.state,accepted:s.jobs.filter(j=>j.accepted).length,total:s.jobs.length,outputs:s.jobs.map(j=>j.accepted),events:s.events};}
 claim(worker){return this.tx(s=>{
  if(!s.policy.workers.includes(worker))throw Error('Unknown worker');if(s.state!=='active')return [s,null];const now=this.clock();
  for(const j of s.policy.jobs){const t=s.jobs[j.index];if(t.accepted||t.votes[worker]||!j.deps.every(i=>s.jobs[i].accepted))continue;
   if(t.leases[worker]?.until>now)continue;
   const lease=randomBytes(24).toString('hex');t.leases[worker]={lease,until:now+this.leaseMs};
   return [s,{mission:s.id,...j,scope:s.policy.scope??null,lease,parents:j.deps.map(index=>({index,...s.jobs[index].accepted}))}];
  }return [s,null];
 });}
 submit(v){return this.tx(s=>{
  if(v.mission!==s.id||!s.policy.workers.includes(v.worker)||!integer(v.index,0,s.jobs.length-1)||!integer(v.value,-2147483648,2147483647)||!/^[a-f0-9]{128}$/.test(v.signature||''))throw Error('Invalid vote');
  verifyVote(v,s.policy.scope??null);
  const t=s.jobs[v.index],j=s.policy.jobs[v.index],old=t.votes[v.worker];
  if(s.policy.scope&&v.artifact!==j.artifact)throw Error('Invalid voted artifact');
  if(old){if(old.signature!==v.signature)throw Error('Conflicting replay');return [s,{duplicate:true,state:s.state}];}
  if(s.state!=='active'||t.accepted||t.leases[v.worker]?.lease!==v.lease||t.leases[v.worker].until<=this.clock())throw Error('Stale lease or terminal task');
  if(!j.deps.every(i=>s.jobs[i].accepted)||v.result!==hex(outputDigest(v.value))||v.bound!==hex(boundInput(v.index,externalDigest(j.args),j.deps.map(i=>bytes(s.jobs[i].accepted.result)))))throw Error('Invalid result commitment');
  t.votes[v.worker]={...v};delete t.leases[v.worker];
  const votes=Object.values(t.votes),matching=votes.filter(x=>x.result===v.result);
  if(matching.length>=s.policy.quorum){t.accepted={value:v.value,result:v.result};s.events.push({type:'quorum',index:v.index,result:v.result,workers:matching.map(x=>x.worker)});if(s.jobs.every(x=>x.accepted))s.state='complete';}
  else {const max=Math.max(...votes.map(x=>votes.filter(y=>y.result===x.result).length));if(max+s.policy.workers.length-votes.length<s.policy.quorum){s.state='disputed';s.events.push({type:'dispute',index:v.index});}}
  return [s,{state:s.state,accepted:!!t.accepted}];
 });}
 evidence(){return JSON.parse(this.db.prepare('SELECT data FROM mission WHERE id=1').get().data);}
 close(){this.db.close();}
}
export function verifyEvidence(s){
 if(s.state!=='complete'||s.id!==hash(JSON.stringify(s.policy))||s.jobs.length!==s.policy.jobs.length)throw Error('Incomplete or changed mission');
 const canonical=manifest(s.policy.jobs.map(j=>({...j,wasm:Buffer.from(j.wasm,'base64')})),s.policy.workers,s.policy.quorum,s.policy.scope??null);
 if(JSON.stringify(canonical)!==JSON.stringify(s.policy))throw Error('Noncanonical policy');
 const accepted=[];
 for(const j of s.policy.jobs){const t=s.jobs[j.index],bound=hex(boundInput(j.index,externalDigest(j.args),j.deps.map(i=>bytes(accepted[i].result))));let count=0;
  for(const [worker,v] of Object.entries(t.votes)){
   if(!s.policy.workers.includes(worker)||v.worker!==worker||v.mission!==s.id||v.index!==j.index||v.bound!==bound||v.result!==hex(outputDigest(v.value))||!/^[a-f0-9]{128}$/.test(v.signature)||(s.policy.scope&&v.artifact!==j.artifact))throw Error('Invalid evidence vote');
   verifyVote(v,s.policy.scope??null);
   if(v.result===t.accepted?.result&&v.value===t.accepted.value)count++;
  }
  if(count<s.policy.quorum)throw Error('Missing quorum evidence');accepted.push(t.accepted);
 }
 return {mission:s.id,tasks:accepted.length,output:accepted.at(-1)};
}
export async function computeVote(job,key,worker=publicId(createPublicKey(key))){
 const computed=await executeTask({index:job.index,deps:job.deps,artifact:bytes(job.artifact),input:externalDigest(job.args),wasm:Buffer.from(job.wasm,'base64'),args:job.args,parents:job.parents.map(p=>({...p,result:bytes(p.result)})),execute:(w,a)=>execute(w,a,15000)});
 const v={mission:job.mission,index:job.index,worker,lease:job.lease,bound:hex(computed.bound),result:hex(computed.result),value:computed.value};
 if(job.scope)v.artifact=job.artifact;
 return {...v,signature:hex(sign(null,voteMessage(v,job.scope??null),key))};
}
