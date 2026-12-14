import {setTimeout as sleep} from 'node:timers/promises';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
export async function runOnce(queue,execute){
 const job=queue.claim();if(!job)return false;
 const heartbeat=setInterval(()=>{try{queue.renew(job.id,job.lease);}catch{}},Math.max(25,Math.floor(queue.leaseMs/3)));heartbeat.unref();
 try{let state='succeeded',value;try{value=await execute(job);}catch(e){state=job.payload.op.startsWith('tree.')&&(!e.status||e.status>=500)?'uncertain':'failed';value={error:e.status?String(e.message).slice(0,200):'Execution failed',status:e.status??500};}queue.finish(job.id,job.lease,state,value);}
 finally{clearInterval(heartbeat);}return true;
}
export async function executeIntelligence(job,dir){
 const {dispatch}=await import('./core.mjs');
 if(job.payload.op.startsWith('tree.')){
  const {MissionStore,treeDispatch}=await import('./missions.mjs');
  const missionDir=join(dir,'missions');mkdirSync(missionDir,{recursive:true,mode:0o700});
  const store=new MissionStore(join(missionDir,job.tenant+'.sqlite'));
  try{return treeDispatch(store,job.payload);}finally{store.close();}
 }
 return dispatch(job.payload);
}
export async function runWorker(queue,execute,{signal}={}){while(!signal?.aborted){if(!await runOnce(queue,execute))await sleep(100);}}
