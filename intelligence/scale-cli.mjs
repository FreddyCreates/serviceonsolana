import {mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {Queue} from './scale-store.mjs';
import {gateway} from './scale-http.mjs';
import {runWorker,executeIntelligence} from './scale-worker.mjs';
process.umask(0o077);
const dir=resolve(process.env.COFFER_SCALE_DIR||'private-coffer-scale');mkdirSync(dir,{recursive:true,mode:0o700});
const q=new Queue(join(dir,'queue.sqlite'),process.env.COFFER_SCALE_SECRET);
const [command,id,policy]=process.argv.slice(2);
if(command==='tenant'){console.log(q.provision(id,policy?JSON.parse(policy):{}));q.close();}
else if(command==='rotate'){console.log(q.rotate(id));q.close();}
else if(command==='revoke'){q.revoke(id);q.close();}
else if(command==='serve'){const port=Number(process.env.PORT||8792);if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid port');const s=gateway(q);s.listen(port,'127.0.0.1');for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>s.close(()=>q.close()));}
else if(command==='worker'){const c=new AbortController();for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>c.abort());try{await runWorker(q,j=>executeIntelligence(j,dir),{signal:c.signal});}finally{q.close();}}
else {q.close();throw Error('Use tenant, rotate, revoke, serve, or worker');}
