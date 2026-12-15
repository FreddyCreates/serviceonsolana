import {createHash,randomBytes} from 'node:crypto';
import {Queue} from './scale-store.mjs';
import {MissionStore,treeDispatch} from './missions.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const tree=op=>op.startsWith('tree.');
const validWorker=w=>typeof w==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(w);
// The queue and mission state are on ONE database, on a private local disk.
// All network workers are clients of this coordinator, never SQLite clients.
export class SharedQueue extends Queue {
 constructor(path,secret,{maxAttempts=4,...options}={}){
  if(!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>20)throw Error('Invalid attempt cap');
  super(path,secret,options);this.maxAttempts=maxAttempts;
  try{this.tx(()=>{
   this.db.exec(`CREATE TABLE IF NOT EXISTS shared_mode(id INTEGER PRIMARY KEY CHECK(id=1),max_attempts INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS shared_missions(tenant TEXT NOT NULL REFERENCES tenants(id),id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(tenant,id));
    CREATE TABLE IF NOT EXISTS shared_attempts(job TEXT NOT NULL REFERENCES jobs(id),fence INTEGER NOT NULL,lease_hash TEXT UNIQUE NOT NULL,worker TEXT NOT NULL,claimed INTEGER NOT NULL,ended INTEGER,state TEXT NOT NULL,result_hash TEXT,PRIMARY KEY(job,fence));`);
   const mode=this.db.prepare('SELECT max_attempts FROM shared_mode WHERE id=1').get();
   if(!mode){if(this.db.prepare('SELECT count(*) n FROM jobs').get().n||this.db.prepare('SELECT count(*) n FROM tenants').get().n)throw Error('Shared mode requires a fresh database; migration is explicit');this.db.prepare('INSERT INTO shared_mode VALUES(1,?)').run(maxAttempts);}
   else if(mode.max_attempts!==maxAttempts)throw Error('Attempt policy mismatch');
  });}catch(e){this.close();throw e;}
 }
 public(j){const out=super.public(j);const rows=this.db.prepare('SELECT fence,worker,claimed,ended,state,result_hash AS resultSha256 FROM shared_attempts WHERE job=? ORDER BY fence').all(j.id);return {...out,receipt:{version:1,job:j.id,requestSha256:j.digest,attempts:rows}};}
 // No credentials in public receipts; token is a random capability tied to a monotonic fence.
 activeLease(id,lease,worker){return this.db.prepare(`SELECT j.*,a.fence,a.worker FROM jobs j JOIN shared_attempts a ON a.job=j.id AND a.lease_hash=? JOIN tenants t ON t.id=j.tenant WHERE j.id=? AND j.lease=? AND a.worker=? AND a.state='running' AND j.state='running' AND j.until>? AND t.enabled=1 AND t.expires>?`).get(hash(lease),id,lease,worker,this.clock(),this.clock());}
 recover(now){
  const rows=this.db.prepare(`SELECT j.*,a.fence,t.enabled,t.expires FROM jobs j JOIN shared_attempts a ON a.job=j.id AND a.state='running' JOIN tenants t ON t.id=j.tenant WHERE j.state='running' AND (j.until<=? OR t.enabled=0 OR t.expires<=?)`).all(now,now);
  for(const j of rows){const cancelled=!j.enabled||j.expires<=now,exhausted=j.fence>=this.maxAttempts;const state=cancelled?'cancelled':exhausted?'failed':'queued';
   const result=state==='queued'?null:this.seal(j.id,'result',{error:cancelled?'Tenant inactive':'Retry limit reached',status:cancelled?403:503});
   this.db.prepare('UPDATE shared_attempts SET state=?,ended=?,result_hash=? WHERE job=? AND fence=?').run(cancelled?'cancelled':'expired',now,result?hash(JSON.stringify(this.open(j.id,'result',result))):null,j.id,j.fence);
   this.db.prepare('UPDATE jobs SET state=?,updated=?,lease=NULL,until=NULL,result=? WHERE id=?').run(state,now,result,j.id);
  }
  this.db.prepare("UPDATE jobs SET state='cancelled',updated=? WHERE state='queued' AND tenant IN (SELECT id FROM tenants WHERE enabled=0 OR expires<=?)").run(now,now);
 }
 sweep(){this.tx(()=>this.recover(this.clock()));}
 revoke(id){this.tx(()=>{if(this.db.prepare('UPDATE tenants SET enabled=0 WHERE id=?').run(id).changes!==1)fail('Tenant not found',404);this.recover(this.clock());});}
 claim(worker){if(!validWorker(worker))fail('Invalid worker');return this.tx(()=>{
  const now=this.clock();this.recover(now);
  const j=this.db.prepare(`SELECT j.* FROM jobs j JOIN tenants t ON t.id=j.tenant WHERE j.state='queued' AND t.enabled=1 AND t.expires>? AND (SELECT count(*) FROM jobs r WHERE r.tenant=j.tenant AND r.state='running')<t.parallel ORDER BY j.created,j.id LIMIT 1`).get(now);
  if(!j)return null;const payload=this.open(j.id,'payload',j.payload),lease=randomBytes(24).toString('hex');const fence=this.db.prepare('SELECT coalesce(max(fence),0)+1 n FROM shared_attempts WHERE job=?').get(j.id).n;
  this.db.prepare("INSERT INTO shared_attempts(job,fence,lease_hash,worker,claimed,state) VALUES(?,?,?,?,?,'running')").run(j.id,fence,hash(lease),worker,now);
  this.db.prepare("UPDATE jobs SET state='running',lease=?,until=?,updated=? WHERE id=?").run(lease,now+this.leaseMs,now,j.id);
  return {id:j.id,tenant:j.tenant,lease,fence,payload};
 });}
 renew(id,lease,worker){return this.tx(()=>{if(!this.activeLease(id,lease,worker))return false;return this.db.prepare('UPDATE jobs SET until=? WHERE id=?').run(this.clock()+this.leaseMs,id).changes===1;});}
 commit(j,state,result){const json=JSON.stringify(result);if(typeof json!=='string'||Buffer.byteLength(json)>4000000)fail('Result too large',413);
  const now=this.clock();if(!this.activeLease(j.id,j.lease,j.worker))fail('Lease lost',409);
  this.db.prepare('UPDATE jobs SET state=?,result=?,lease=NULL,until=NULL,updated=? WHERE id=?').run(state,this.seal(j.id,'result',result),now,j.id);
  this.db.prepare('UPDATE shared_attempts SET state=?,ended=?,result_hash=? WHERE job=? AND fence=?').run(state,now,hash(json),j.id,j.fence);
 }
 finish(id,lease,worker,state,result){if(!['succeeded','failed'].includes(state))fail('Invalid terminal state');if(!result||typeof result!=='object'||Array.isArray(result)||Buffer.byteLength(JSON.stringify(result))>4000000)fail('Invalid execution result',422);return this.tx(()=>{
  const j=this.activeLease(id,lease,worker);
  if(!j){const a=this.db.prepare('SELECT state,result_hash FROM shared_attempts WHERE job=? AND lease_hash=? AND worker=?').get(id,hash(lease),worker);return !!a&&a.state===state&&a.result_hash===hash(JSON.stringify(result));}
  if(tree(j.op))fail('Tree mutations require coordinator execution',409);
  if(state==='succeeded'&&(result?.operation!==j.op||result.schema!=='coffer-intelligence/v1'||!Object.hasOwn(result,'result')||result.resultSha256!==hash(JSON.stringify(result.result))))fail('Invalid execution result',422);
  this.commit(j,state,result);return true;
 });}
 // The adapter reuses every existing MissionStore state transition and verifier.
 // No independent commit: savepoints nest within the fenced queue transaction.
 missionStore(tenant){const q=this,s=Object.create(MissionStore.prototype);
  s.tx=fn=>{q.db.exec('SAVEPOINT mission');try{const r=fn();q.db.exec('RELEASE mission');return r;}catch(e){q.db.exec('ROLLBACK TO mission; RELEASE mission');throw e;}};
  s.get=id=>{if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))fail('Invalid mission ID');const row=q.db.prepare('SELECT data FROM shared_missions WHERE tenant=? AND id=?').get(tenant,id);if(!row)fail('Mission not found',404);return q.open(tenant+':'+id,'mission',row.data);};
  s.put=n=>q.db.prepare('INSERT INTO shared_missions VALUES(?,?,?) ON CONFLICT(tenant,id) DO UPDATE SET data=excluded.data').run(tenant,n.id,q.seal(tenant+':'+n.id,'mission',n));
  s.close=()=>{};return s;
 }
 executeTree(id,lease,worker){return this.tx(()=>{
  const j=this.activeLease(id,lease,worker);if(!j)return false;if(!tree(j.op))fail('Not a tree operation');
  let result,state='succeeded';this.db.exec('SAVEPOINT tree_operation');
  try{result=treeDispatch(this.missionStore(j.tenant),this.open(j.id,'payload',j.payload));
   if(Buffer.byteLength(JSON.stringify(result))>4000000)fail('Result too large',413);this.db.exec('RELEASE tree_operation');}
  catch(e){this.db.exec('ROLLBACK TO tree_operation; RELEASE tree_operation');if(!e.status||e.status>=500)throw e;state='failed';result={error:String(e.message).slice(0,200),status:e.status};}
  this.commit(j,state,result);return true;
 });}
}
