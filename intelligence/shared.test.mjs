import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {SharedQueue} from './shared-store.mjs';
import {gateway} from './scale-http.mjs';
import {workerGateway,workerClient,remoteOnce} from './shared-worker.mjs';
const secret='ab'.repeat(32), keys={alpha:'11'.repeat(32),beta:'22'.repeat(32)};
const h=(...parts)=>createHash('sha256').update(Buffer.concat(parts)).digest('hex');
const buf=x=>Buffer.from(x,'hex');
const idem=i=>'shared-request-'+String(i).padStart(8,'0');
const stress={op:'treasury.stress',input:{positions:[{asset:'SOL',rawAmount:'10000000000',decimals:9,priceMicros:'150000000',shockBps:-2000}]}};
const signers=Array.from({length:3},()=>{const k=generateKeyPairSync('ed25519');return {privateKey:k.privateKey,id:k.publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex')};});
const rootInput=()=>({samples:12000,mode:0,threshold:5000,seed:42,workers:signers.map(k=>k.id),budget:36000,deadline:Date.now()+120000});
async function evidence(policy){const j=policy.policy.jobs[0],idx=Buffer.alloc(2),args=Buffer.alloc(j.args.length*4);idx.writeUInt16LE(j.index);j.args.forEach((v,i)=>args.writeInt32LE(v,i*4));
 const bound=h(Buffer.from('coffer-fabric-input-v1'),idx,buf(h(Buffer.from('coffer-fabric-args-v1'),Buffer.from([j.args.length]),args)),Buffer.alloc(32),Buffer.alloc(32));
 const votes={};let accepted;for(const k of signers.slice(0,2)){const {instance}=await WebAssembly.instantiate(Buffer.from(j.wasm,'base64'));const value=instance.exports.run(...j.args),v=Buffer.alloc(4);v.writeInt32LE(value);const result=h(Buffer.from('coffer-fabric-output-v1'),v),lease='fe'.repeat(24);const msg=JSON.stringify(['coffer-grid-v1',policy.mission,j.index,k.id,lease,bound,result,value]);votes[k.id]={worker:k.id,mission:policy.mission,index:j.index,lease,bound,result,value,signature:sign(null,Buffer.from(msg),k.privateKey).toString('hex')};accepted={value,result};}
 return {id:policy.mission,state:'complete',policy:policy.policy,jobs:[{accepted,votes}]};}
function setup(t,options={}){const dir=mkdtempSync(join(tmpdir(),'coffer-shared-')),db=join(dir,'shared.sqlite'),q=new SharedQueue(db,secret,options);t.after(()=>{try{q.close();}catch{}rmSync(dir,{recursive:true,force:true});});return {q,db};}
const launch=async(s,t)=>{s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>new Promise(resolve=>{s.closeAllConnections();s.close(resolve);}));return 'http://127.0.0.1:'+s.address().port;};
const req=async(url,key,path,body,i)=>{const r=await fetch(url+path,{method:body?'POST':'GET',headers:{authorization:key,'content-type':'application/json',...(body?{'idempotency-key':idem(i)}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,value:await r.json()};};
const startWorker=(url,worker)=>spawn(process.execPath,['--input-type=module','-e',`import {workerClient,remoteLoop} from './shared-worker.mjs';await remoteLoop(workerClient({url:process.argv[1],worker:process.argv[2],key:process.argv[3]}));`,url,worker,keys[worker]],{cwd:new URL('.',import.meta.url),stdio:['ignore','ignore','inherit']});
const poll=async(fn,ms=15000)=>{const until=Date.now()+ms;do{const v=await fn();if(v)return v;await sleep(20);}while(Date.now()<until);throw Error('Poll deadline');};
test('two HTTP replicas, two remote worker processes, treasury and recursive tree lifecycle',async t=>{
 const {q,db}=setup(t),r=new SharedQueue(db,secret);t.after(()=>r.close());const urls=[await launch(gateway(q),t),await launch(gateway(r),t)],workerUrl=await launch(workerGateway(q,keys),t);
 const a='Bearer '+q.provision('a',{perMinute:1000,parallel:8}),b='Bearer '+q.provision('b',{perMinute:1000,parallel:8});
 const children=['alpha','beta'].map(w=>startWorker(workerUrl,w));t.after(()=>children.forEach(c=>c.kill('SIGKILL')));
 const start=performance.now();const submissions=await Promise.all(Array.from({length:240},(_,i)=>req(urls[i%2],i%2?a:b,'/v2/jobs',stress,i%120)));assert.ok(submissions.every(x=>x.status===202));const ids=new Set(submissions.map(x=>x.value.id));assert.equal(ids.size,120);
 await poll(()=>q.db.prepare("SELECT count(*) n FROM jobs WHERE state='succeeded'").get().n===120);for(const [i,x] of submissions.slice(0,120).entries()){const result=q.status(i%2?a:b,x.value.id);assert.equal(result.result.result.afterMicros,'1200000000');assert.equal(result.receipt.attempts.length,1);assert.equal(result.receipt.attempts[0].resultSha256,h(Buffer.from(JSON.stringify(result.result))));}
 const treasuryMs=Math.round(performance.now()-start);const counts=q.db.prepare('SELECT worker,count(*) n FROM shared_attempts GROUP BY worker').all();assert.equal(counts.length,2);
 let i=1000;const job=async(op,input,key=a,expected='succeeded')=>{const x=await req(urls[i%2],key,'/v2/jobs',{op,input},i++);assert.equal(x.status,202);const v=await poll(()=>{const v=q.status(key,x.value.id);return ['succeeded','failed','cancelled'].includes(v.state)?v:null;});assert.equal(v.state,expected,JSON.stringify(v.result));return v;};
 const created=await job('tree.create',rootInput()),root=created.result.result;const split=(await job('tree.split',{id:root.mission.id,capability:root.capability,leftSamples:6000})).result.result;
 const branch=(await job('tree.split',{id:split.children[0].mission.id,capability:split.children[0].capability,leftSamples:3000})).result.result;
 const leaves=[...branch.children,split.children[1]];let sum=0;
 for(const leaf of leaves){const ref={id:leaf.mission.id,capability:leaf.capability};const policy=(await job('tree.policy',ref)).result.result;
  const computed=(await job('mission.compute',policy.request)).result.result;const ev=await evidence(policy);assert.equal(computed.events,ev.jobs[0].accepted.value);sum+=computed.events;
  const done=await job('tree.complete',{...ref,evidence:ev});assert.equal(done.result.result.mission.state,'complete');}
 const ref={id:root.mission.id,capability:root.capability};const status=await job('tree.status',ref);assert.equal(status.result.result.output.events,sum);
 const proof=(await job('tree.evidence',ref)).result.result,verified=await job('tree.verify',{root:root.mission,proof});assert.equal(verified.result.result.nodes,5);assert.equal(verified.result.result.output.events,sum);
 await job('tree.status',ref,b,'failed');const cancel=(await job('tree.create',rootInput())).result.result;await job('tree.cancel',{id:cancel.mission.id,capability:cancel.capability});await job('tree.policy',{id:cancel.mission.id,capability:cancel.capability},a,'failed');
 assert.equal(q.db.prepare('SELECT count(*) n FROM shared_missions').get().n,6);console.log(JSON.stringify({treasuryRequests:240,treasuryUnique:120,treasuryMs,workers:counts,treeNodes:5,leafComputations:3,samples:12000,events:sum,totalJobs:q.db.prepare('SELECT count(*) n FROM jobs').get().n}));
});
test('SIGKILL after mission writes before commit, then retry and receipt replay after commit',async t=>{
 const {q,db}=setup(t,{leaseMs:1000}),a='Bearer '+q.provision('a'),input=rootInput(),job=q.admit(a,idem(1),{op:'tree.create',input});
 // Crash inside the real executeTree transaction after the real MissionStore writes.
 const crash=spawn(process.execPath,['--input-type=module','-e',`import {SharedQueue} from './shared-store.mjs';const q=new SharedQueue(process.argv[1],process.argv[2],{leaseMs:1000});const j=q.claim('alpha');q.commit=()=>process.kill(process.pid,'SIGKILL');q.executeTree(j.id,j.lease,'alpha');`,db,secret],{cwd:new URL('.',import.meta.url),stdio:'inherit'});const exit=await once(crash,'exit');assert.equal(exit[1],'SIGKILL');assert.equal(q.db.prepare('SELECT count(*) n FROM shared_missions').get().n,0);
 const stale=q.db.prepare('SELECT lease FROM jobs WHERE id=?').get(job.id).lease;await sleep(1050);const second=q.claim('beta');assert.equal(second.id,job.id);assert.equal(second.fence,2);assert.equal(q.executeTree(job.id,stale,'alpha'),false);assert.equal(q.renew(job.id,stale,'alpha'),false);
 // Crash after durable commit but before a response can reach a caller.
 const committed=spawn(process.execPath,['--input-type=module','-e',`import {SharedQueue} from './shared-store.mjs';const q=new SharedQueue(process.argv[1],process.argv[2],{leaseMs:1000});if(!q.executeTree(process.argv[3],process.argv[4],'beta'))process.exit(2);process.kill(process.pid,'SIGKILL');`,db,secret,job.id,second.lease],{cwd:new URL('.',import.meta.url),stdio:'inherit'});assert.equal((await once(committed,'exit'))[1],'SIGKILL');
 const replay=q.admit(a,idem(1),{op:'tree.create',input});assert.equal(replay.state,'succeeded');assert.equal(q.db.prepare('SELECT count(*) n FROM shared_missions').get().n,1);assert.equal(replay.receipt.attempts.length,2);assert.equal(replay.receipt.attempts[0].state,'expired');assert.equal(replay.receipt.attempts[1].state,'succeeded');assert.equal(q.executeTree(job.id,second.lease,'beta'),false);assert.throws(()=>q.admit(a,idem(1),{op:'tree.create',input:{...input,seed:43}}),/conflict/);
 const reopened=new SharedQueue(db,secret,{leaseMs:1000});try{assert.deepEqual(reopened.status(a,job.id),replay);}finally{reopened.close();}console.log(JSON.stringify({crashBeforeCommit:'SIGKILL',crashAfterCommit:'SIGKILL',fences:2,committedMissions:1,receiptPersisted:true}));
});
test('worker crash, retry bound, stale and cross-worker completion, quota and revocation',async t=>{
 let now=1000;const {q,db}=setup(t,{leaseMs:100,clock:()=>now,maxAttempts:2});const a='Bearer '+q.provision('a',{perMinute:2,parallel:1});const j=q.admit(a,idem(1),stress);assert.equal(q.admit(a,idem(1),stress).id,j.id);const first=q.claim('alpha');assert.ok(first);now+=1;const other=q.admit(a,idem(2),stress);assert.throws(()=>q.admit(a,idem(3),stress),/Quota/);assert.equal(q.claim('beta'),null);assert.equal(q.renew(j.id,first.lease,'beta'),false);now+=101;q.sweep();const recovered=q.claim('beta');assert.equal(recovered.id,j.id);assert.equal(recovered.fence,2);assert.equal(q.finish(j.id,first.lease,'alpha','failed',{}),false);now+=101;q.sweep();assert.equal(q.status(a,j.id).state,'failed');assert.equal(q.status(a,j.id).receipt.attempts.length,2);const running=q.claim('alpha');assert.equal(running.id,other.id);q.revoke('a');assert.equal(q.finish(other.id,running.lease,'alpha','failed',{}),false);const rotated='Bearer '+q.rotate('a');assert.equal(q.status(rotated,other.id).state,'cancelled');assert.throws(()=>q.status(a,other.id),/Unauthorized/);
});
test('network worker kill after claim, recovery and idempotent finish acknowledgement',async t=>{
 const {q}=setup(t,{leaseMs:600}),url=await launch(workerGateway(q,keys),t),a='Bearer '+q.provision('a'),job=q.admit(a,idem(1),stress);
 const child=spawn(process.execPath,['--input-type=module','-e',`import {workerClient} from './shared-worker.mjs';const call=workerClient({url:process.argv[1],worker:'alpha',key:process.argv[2]});await call('claim');process.kill(process.pid,'SIGKILL');`,url,keys.alpha],{cwd:new URL('.',import.meta.url),stdio:'inherit'});assert.equal((await once(child,'exit'))[1],'SIGKILL');
 await sleep(650);const call=workerClient({url,worker:'beta',key:keys.beta});const {job:j}=await call('claim');assert.equal(j.id,job.id);assert.equal(j.fence,2);const {dispatch}=await import('./core.mjs');const result=await dispatch(j.payload);const body={id:j.id,lease:j.lease,state:'succeeded',result};assert.deepEqual(await call('finish',body),{ok:true});assert.deepEqual(await call('finish',body),{ok:true});await assert.rejects(call('finish',{...body,result:{...result,resultSha256:'wrong'}}),/Lease lost/);assert.equal(q.status(a,job.id).result.result.afterMicros,'1200000000');assert.equal(q.status(a,job.id).receipt.attempts.length,2);
 const wrong=workerClient({url,worker:'alpha',key:keys.beta});await assert.rejects(wrong('claim'),/Unauthorized/);console.log(JSON.stringify({workerCrash:'SIGKILL',recoveredFence:2,duplicateFinishAcknowledged:true}));
});

test('recursive parent aggregation rolls back on process death and commits once on recovery',async t=>{
 const {q,db}=setup(t,{leaseMs:1000}),a='Bearer '+q.provision('a');let i=10;
 const run=(op,input,expected='succeeded')=>{const j=q.admit(a,idem(i++),{op,input}),claim=q.claim('alpha');assert.equal(claim.id,j.id);assert.equal(q.executeTree(j.id,claim.lease,'alpha'),true);const done=q.status(a,j.id);assert.equal(done.state,expected);return done.result;};
 const root=run('tree.create',rootInput()).result;const ref={id:root.mission.id,capability:root.capability};const children=run('tree.split',{...ref,leftSamples:6000}).result.children;
 const refs=children.map(c=>({id:c.mission.id,capability:c.capability})),policies=refs.map(r=>run('tree.policy',r).result),evs=await Promise.all(policies.map(evidence));
 const bad=structuredClone(evs[0]);const vote=Object.values(bad.jobs[0].votes)[0];vote.signature='00'.repeat(64);run('tree.complete',{...refs[0],evidence:bad},'failed');assert.equal(run('tree.status',refs[0]).result.state,'issued');
 run('tree.complete',{...refs[0],evidence:evs[0]});const request={op:'tree.complete',input:{...refs[1],evidence:evs[1]}},key=idem(i++),j=q.admit(a,key,request);
 const crash=spawn(process.execPath,['--input-type=module','-e',`import {SharedQueue} from './shared-store.mjs';const q=new SharedQueue(process.argv[1],process.argv[2],{leaseMs:1000});const j=q.claim('alpha');q.commit=()=>process.kill(process.pid,'SIGKILL');q.executeTree(j.id,j.lease,'alpha');`,db,secret],{cwd:new URL('.',import.meta.url),stdio:'inherit'});assert.equal((await once(crash,'exit'))[1],'SIGKILL');
 const read=id=>q.open('a:'+id,'mission',q.db.prepare('SELECT data FROM shared_missions WHERE tenant=? AND id=?').get('a',id).data);
 assert.equal(read(refs[1].id).state,'issued');assert.equal(read(ref.id).state,'split');assert.equal(read(refs[0].id).state,'complete');await sleep(1050);const claim=q.claim('beta');assert.equal(claim.id,j.id);assert.equal(q.executeTree(j.id,claim.lease,'beta'),true);const done=q.admit(a,key,request);assert.equal(done.state,'succeeded');assert.equal(done.receipt.attempts.length,2);assert.equal(done.result.result.root.state,'complete');assert.equal(read(ref.id).output.events,evs.reduce((s,e)=>s+e.jobs[0].accepted.value,0));
 const proof=run('tree.evidence',ref).result;assert.equal(run('tree.verify',{root:root.mission,proof}).result.nodes,3);assert.equal(q.db.prepare('SELECT count(*) n FROM shared_missions').get().n,3);assert.ok(q.db.prepare('SELECT data FROM shared_missions').all().every(x=>!x.data.includes('capHash')));console.log(JSON.stringify({aggregationCrash:'SIGKILL',parentBeforeRetry:'split',parentAfterRetry:'complete',nodes:3,invalidSignatureRejected:true,encryptedMissionRecords:true}));
});
