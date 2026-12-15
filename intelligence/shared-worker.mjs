import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {dispatch} from './core.mjs';
const digest=s=>createHash('sha256').update(s).digest();
const validWorker=w=>typeof w==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(w);
const validKey=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
export function workerGateway(queue,keys){
 const entries=Object.entries(keys??{});if(!entries.length||entries.some(([w,k])=>!validWorker(w)||!validKey(k))||new Set(entries.map(([,k])=>k)).size!==entries.length)throw Error('Invalid worker credentials');
 const credentials=new Map(entries.map(([w,k])=>[w,digest(k)]));
 return createServer({requestTimeout:15000,headersTimeout:5000},async(req,res)=>{
  const send=(status,body)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(body));};
  try{
   const worker=req.headers['x-coffer-worker'],header=req.headers.authorization,expected=credentials.get(worker);
   if(!expected||typeof header!=='string'||!/^Bearer [a-f0-9]{64}$/.test(header)||!timingSafeEqual(expected,digest(header.slice(7))))return send(401,{error:'Unauthorized'});
   if(req.method!=='POST'||!['/internal/claim','/internal/renew','/internal/finish'].includes(req.url))return send(404,{error:'Not found'});
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(415,{error:'Expected JSON'});
   let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>4100000)return send(413,{error:'Request too large'});chunks.push(c);}
   let body;try{body=JSON.parse(Buffer.concat(chunks));}catch{return send(400,{error:'Invalid JSON'});}
   if(!body||typeof body!=='object'||Array.isArray(body))return send(400,{error:'Invalid body'});
   if(req.url==='/internal/claim'){
    const j=queue.claim(worker);if(!j)return send(200,{job:null});
    if(j.payload.op.startsWith('tree.')){const ok=queue.executeTree(j.id,j.lease,worker);return send(200,{job:null,processed:ok});}
    return send(200,{job:j,leaseMs:queue.leaseMs});
   }
   if(!/^[a-f0-9]{48}$/.test(body.id??'')||!/^[a-f0-9]{48}$/.test(body.lease??''))return send(400,{error:'Invalid lease'});
   const ok=req.url==='/internal/renew'?queue.renew(body.id,body.lease,worker):queue.finish(body.id,body.lease,worker,body.state,body.result);
   return send(ok?200:409,ok?{ok:true}:{error:'Lease lost'});
  }catch(e){return send(e.status??503,{error:e.status?e.message:'Coordinator unavailable'});}
 });
}
export function workerClient({url,worker,key,request=fetch}){
 const u=new URL(url);if(!validWorker(worker)||!validKey(key)||u.username||u.password||u.search||u.hash||u.pathname!=='/'||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error('Invalid worker configuration');
 return async(path,body={})=>{const r=await request(new URL('/internal/'+path,u),{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'content-type':'application/json',authorization:'Bearer '+key,'x-coffer-worker':worker},body:JSON.stringify(body)});const b=await r.json();if(!r.ok)throw Object.assign(Error(b.error),{status:r.status});return b;};
}
export async function remoteOnce(call,execute=job=>dispatch(job.payload)){
 const {job,leaseMs,processed}=await call('claim');if(!job)return !!processed;
 const ref={id:job.id,lease:job.lease};let lost=false,renewing=false;
 const heartbeat=setInterval(async()=>{if(renewing||lost)return;renewing=true;try{await call('renew',ref);}catch(e){if(e.status===409)lost=true;}finally{renewing=false;}},Math.max(25,Math.floor(leaseMs/3)));heartbeat.unref();
 try{let state='succeeded',result;try{result=await execute(job);}catch(e){if(!e.status||e.status>=500)throw e;state='failed';result={error:String(e.message).slice(0,200),status:e.status};}
  if(!lost){for(let i=0;i<3;i++){try{await call('finish',{...ref,state,result});break;}catch(e){if(e.status===409)break;if(e.status&&e.status<500||i===2)throw e;await sleep(100);}}}
 }finally{clearInterval(heartbeat);}return true;
}
export async function remoteLoop(call,{signal}={}){while(!signal?.aborted){try{if(!await remoteOnce(call))await sleep(100);}catch(e){if(e.status===401)throw e;await sleep(500);}}}
