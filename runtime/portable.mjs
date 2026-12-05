import {sha,verify} from './contract.mjs';
import {Worker} from 'node:worker_threads';
export const ABI='serviceonsolana/i32/v1';
export function address(s) {
  if(typeof s!=='string'||s.length<32||s.length>44)return false;
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n=0n; for(const c of s){const i=alphabet.indexOf(c);if(i<0)return false;n=n*58n+BigInt(i);}
  let size=0; while(n){size++;n>>=8n;}
  return size+(s.match(/^1*/)[0].length)===32;
}
export function requestHash(service,digest,{args,nonce}) {
  if(!address(service)||!Buffer.isBuffer(digest)||digest.length!==32||
     !Array.isArray(args)||args.length>8||!args.every(n=>Number.isInteger(n)&&n>=-2147483648&&n<=2147483647)||
     typeof nonce!=='string'||!/^[0-9a-f]{64}$/.test(nonce)) throw Error('Invalid portable request');
  return sha(JSON.stringify([ABI,service,digest.toString('hex'),args,nonce]));
}
export function verifyPortable({accounts,program,service,digest,request}) {
  return verify({accounts,program,service,digest,request,requestCommitment:r=>requestHash(service,digest,r)});
}
export function execute(bytes,args,timeoutMs=1000) {
  if(!Buffer.isBuffer(bytes)||bytes.length>262144||!Array.isArray(args)||args.length>8||
     !args.every(n=>Number.isInteger(n)&&n>=-2147483648&&n<=2147483647))return Promise.reject(Error('Invalid execution input'));
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./portable-worker.mjs',import.meta.url),{
      workerData:{bytes,args},resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:8,stackSizeMb:2}
    });
    let done=false;
    const finish=(err,result)=>{if(done)return;done=true;clearTimeout(timer);void worker.terminate();err?reject(err):resolve(result);};
    const timer=setTimeout(()=>finish(Error('Execution deadline exceeded')),timeoutMs);
    worker.once('message',m=>m.ok?finish(null,m.result):finish(Error(m.error)));
    worker.once('error',e=>finish(e));
    worker.once('exit',()=>finish(Error('Worker exited without result')));
  });
}
