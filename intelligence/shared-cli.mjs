import {mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {SharedQueue} from './shared-store.mjs';
import {gateway} from './scale-http.mjs';
import {workerGateway,workerClient,remoteLoop} from './shared-worker.mjs';
process.umask(0o077);
const [command,id,policy]=process.argv.slice(2);
const controller=new AbortController();for(const e of ['SIGINT','SIGTERM'])process.once(e,()=>controller.abort());
if(command==='worker'){
 const call=workerClient({url:process.env.COFFER_WORKER_URL,worker:process.env.COFFER_WORKER_ID,key:process.env.COFFER_WORKER_KEY});await remoteLoop(call,{signal:controller.signal});
}else{
 if(!process.env.COFFER_SHARED_DIR)throw Error('Configure a fresh dedicated COFFER_SHARED_DIR');
 const dir=resolve(process.env.COFFER_SHARED_DIR);mkdirSync(dir,{recursive:true,mode:0o700});
 const q=new SharedQueue(join(dir,'shared.sqlite'),process.env.COFFER_SCALE_SECRET);
 try{
  if(command==='tenant')console.log(q.provision(id,policy?JSON.parse(policy):{}));
  else if(command==='rotate')console.log(q.rotate(id));
  else if(command==='revoke')q.revoke(id);
  else if(command==='serve'){
   const ports=[Number(process.env.PORT||8792),Number(process.env.COFFER_WORKER_PORT||8793)];if(ports.some(p=>!Number.isInteger(p)||p<1024||p>65535)||ports[0]===ports[1])throw Error('Invalid ports');
   const servers=[gateway(q),workerGateway(q,JSON.parse(process.env.COFFER_WORKER_KEYS||'{}'))];
   const closed=servers.map(s=>new Promise((resolve,reject)=>{s.once('error',reject);s.once('close',resolve);}));
   for(let i=0;i<servers.length;i++)servers[i].listen(ports[i],'127.0.0.1');
   const timer=setInterval(()=>{try{q.sweep();}catch{console.error('Recovery sweep failed');}},1000);timer.unref();
   controller.signal.addEventListener('abort',()=>servers.forEach(s=>s.close()),{once:true});
   try{await Promise.all(closed);}finally{clearInterval(timer);servers.forEach(s=>s.close());}
  }else throw Error('Use tenant, rotate, revoke, serve, or worker');
 }finally{q.close();}
}
