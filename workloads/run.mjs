import {createHash,generateKeyPairSync,sign,verify} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {executeTask,planStep,externalDigest} from '../runtime/compute-fabric.mjs';
import {execute} from '../runtime/portable.mjs';
const sha=b=>createHash('sha256').update(b).digest();
const hex=b=>b.toString('hex');
export const profiles=[{name:'portfolio-tail',threshold:8000},{name:'inventory-stockout',threshold:95},{name:'redundancy-failure',threshold:500}];
export function build(out){
 mkdirSync(out,{recursive:true});
 const source=fileURLToPath(new URL('./kernels.c',import.meta.url));
 return Array.from({length:4},(_,mode)=>{
  const path=join(out,`kernel-${mode}.wasm`);
  const p=spawnSync('clang',['--target=wasm32','-O3','-nostdlib','-fwrapv',`-DMODE=${mode}`,'-Wl,--no-entry','-Wl,--export=run','-Wl,--strip-all','-Wl,--initial-memory=131072','-Wl,--max-memory=131072',source,'-o',path],{encoding:'utf8'});
  if(p.status!==0)throw Error(p.stderr||p.error?.message||'Compiler failed');
  const wasm=readFileSync(path),artifact=sha(wasm),manifest=Buffer.from(JSON.stringify({abi:'serviceonsolana/i32/v1',mode,artifact:hex(artifact),source:hex(sha(readFileSync(source)))}));
  writeFileSync(join(out,`kernel-${mode}.manifest.json`),manifest);
  return {wasm,artifact,manifest:sha(manifest)};
 });
}
export function reference(mode,seed,samples,threshold){
 let s=seed>>>0,total=0;const next=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return (s>>>16)%10000;};
 for(let i=0;i<samples;i++){const a=next(),b=next(),c=next();total+=mode===0?Math.floor((5*a+3*b+2*c)/10)>=threshold:mode===1?a%100+(b<1000?c%100:0)>threshold:a<Math.floor(threshold/10)||(b<threshold&&c<threshold);}
 return total;
}
export function graph(mode,samples,shards){
 if(!Number.isInteger(mode)||mode<0||mode>2||!Number.isInteger(samples)||samples<1||samples>1000000||!Number.isInteger(shards)||shards<2||shards>32||(shards&(shards-1)))throw Error('Invalid workload size');
 const jobs=Array.from({length:shards},(_,i)=>({index:i,mode,deps:[],args:[(Math.imul(i+1,0x9e3779b1)^mode)|0,samples,profiles[mode].threshold]}));
 let layer=jobs.map(j=>j.index);
 while(layer.length>1){const next=[];for(let i=0;i<layer.length;i+=2){const index=jobs.length;jobs.push({index,mode:3,deps:layer.slice(i,i+2),args:[]});next.push(index);}layer=next;}
 return jobs;
}
const role=()=>{const k=generateKeyPairSync('ed25519');return {...k,raw:k.publicKey.export({format:'der',type:'spki'}).subarray(-32)};};
export async function runWorkload(kernels,mode,{samples=1000000,shards=16,parallel=4}={}){
 if(!Number.isInteger(parallel)||parallel<1||parallel>8)throw Error('Invalid concurrency');
 const jobs=graph(mode,samples,shards),worker=role(),reviewer=role(),runId=hex(sha(Buffer.concat([worker.raw,reviewer.raw])));
 let plan=Buffer.alloc(32);const start=performance.now(),done=new Map();
 for(const j of jobs)plan=planStep(plan,j.index,j.deps,kernels[j.mode].artifact,externalDigest(j.args),worker.raw,reviewer.raw);
 while(done.size<jobs.length){
  const ready=jobs.filter(j=>!done.has(j.index)&&j.deps.every(d=>done.has(d))).slice(0,parallel);
  if(!ready.length)throw Error('Deadlocked graph');
  const batch=await Promise.all(ready.map(async j=>{
   const k=kernels[j.mode],parents=j.deps.map(index=>({index,...done.get(index).computed}));
   const task={...j,artifact:k.artifact,input:externalDigest(j.args),wasm:k.wasm,parents,execute:(w,a)=>execute(w,a,15000)};
   const computed=await executeTask(task),review=await executeTask(task);
   if(!review.result.equals(computed.result)||!review.bound.equals(computed.bound))throw Error('Independent rerun mismatch');
   const payload={runId,plan:hex(plan),index:j.index,deps:j.deps,artifact:hex(k.artifact),manifest:hex(k.manifest),args:j.args,input:hex(task.input),bound:hex(computed.bound),result:hex(computed.result),value:computed.value};
   const msg=Buffer.from(JSON.stringify(payload));
   const w=sign(null,Buffer.concat([Buffer.from('worker-v1:'),msg]),worker.privateKey),r=sign(null,Buffer.concat([Buffer.from('reviewer-v1:'),msg,w]),reviewer.privateKey);
   if(!verify(null,Buffer.concat([Buffer.from('worker-v1:'),msg]),worker.publicKey,w)||!verify(null,Buffer.concat([Buffer.from('reviewer-v1:'),msg,w]),reviewer.publicKey,r))throw Error('Attestation verification failed');
   return {index:j.index,computed,receipt:{...payload,workerSignature:hex(w),reviewerSignature:hex(r)}};
  }));
  for(const item of batch)done.set(item.index,item);
 }
 const executionMs=performance.now()-start,expected=jobs.slice(0,shards).reduce((sum,j)=>sum+reference(mode,...j.args),0),actual=done.get(jobs.length-1).computed.value;
 if(expected!==actual)throw Error('Independent JS reference mismatch');
 return {status:'LOCAL_COMPUTE_ONLY',profile:profiles[mode].name,runId,worker:hex(worker.raw),reviewer:hex(reviewer.raw),plan:hex(plan),samples:samples*shards,tasks:jobs.length,wasmInvocations:jobs.length*2,actual,expected,rate:actual/(samples*shards),executionMs,receipts:jobs.map(j=>done.get(j.index).receipt)};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const out=resolve(process.argv[2]||'workload-evidence'),samples=Number(process.argv[3]||1000000),shards=Number(process.argv[4]||16);
 const kernels=build(out),reports=[];
 for(let mode=0;mode<3;mode++){const report=await runWorkload(kernels,mode,{samples,shards});reports.push(report);console.log(JSON.stringify({...report,receipts:undefined}));}
 const path=join(out,'report.json');writeFileSync(path+'.tmp',JSON.stringify(reports,null,2)+'\n');renameSync(path+'.tmp',path);
}
