import {createServer} from 'node:http';
import {createHash,timingSafeEqual,createPrivateKey,createPublicKey} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {Grid,computeVote,publicId} from './grid.mjs';
import {checkApprovedJob} from './attestation.mjs';
const hash=s=>createHash('sha256').update(s).digest();
export function server(grid,tokens){
 return createServer(async(req,res)=>{const send=(status,value)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};try{
  const worker=req.headers['x-worker'],token=req.headers.authorization?.replace(/^Bearer /,'');
  if(typeof worker!=='string'||typeof token!=='string'||!Object.hasOwn(tokens,worker)||!timingSafeEqual(hash(token),Buffer.from(tokens[worker],'hex')))return send(401,{error:'Unauthorized'});
  if(req.method==='GET'&&req.url==='/status')return send(200,grid.status());
  if(req.method==='POST'&&req.url==='/claim')return send(200,grid.claim(worker));
  if(req.method==='POST'&&req.url==='/vote'){
   let size=0;const parts=[];for await(const b of req){size+=b.length;if(size>4096){send(413,{error:'Too large'});return;}parts.push(b);}
   const v=JSON.parse(Buffer.concat(parts));if(v.worker!==worker)return send(403,{error:'Wrong worker'});return send(200,grid.submit(v));
  }return send(404,{error:'Not found'});
 }catch(e){send(409,{error:String(e.message).slice(0,160)});}});
}
export async function work({url,key,token,policy=null,timeoutMs=120000}){
 const endpoint=new URL(url);if(endpoint.protocol!=='https:'&&!(endpoint.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)))throw Error('Remote transport requires HTTPS');
 const worker=publicId(createPublicKey(key)),headers={'x-worker':worker,authorization:'Bearer '+token,'content-type':'application/json'};
 const call=async(path,method='GET',body)=>{const r=await fetch(new URL(path,endpoint),{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});if(r.status===409)return {conflict:true};if(!r.ok)throw Error('Grid HTTP '+r.status);return r.json();};
 const deadline=Date.now()+timeoutMs;let executed=0;
 while(Date.now()<deadline){const status=await call('/status');if(status.state!=='active')return {worker,executed,state:status.state};const job=await call('/claim','POST');if(!job||job.conflict){await sleep(25);continue;}if(job.scope||policy)checkApprovedJob(job,policy,worker);const vote=await computeVote(job,key,worker);await call('/vote','POST',vote);executed++;}
 throw Error('Worker deadline exceeded');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 const [mode,file]=process.argv.slice(2),c=JSON.parse(readFileSync(file));
 if(mode==='serve'){const grid=new Grid(c.db,c.policy??null);server(grid,c.tokenHashes).listen(c.port||8787,'127.0.0.1');}
 else if(mode==='worker'){console.log(JSON.stringify(await work({url:c.url,key:createPrivateKey(readFileSync(c.key)),token:c.token,policy:c.policy??null})));}
 else throw Error('Use serve or worker with a private config file');
}
