import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const int=(v,a,b)=>Number.isSafeInteger(v)&&v>=a&&v<=b;
export const OPS=['token.inspect','transaction.inspect','protocol.inspect','treasury.stress','release.verify','mission.plan','mission.compute','mission.verify','tree.create','tree.split','tree.policy','tree.complete','tree.status','tree.evidence','tree.cancel','tree.verify'];
export class Queue {
 constructor(path,secret,{clock=Date.now,leaseMs=30000}={}){
  if(!/^[a-f0-9]{64}$/.test(secret||'')||!int(leaseMs,100,300000))throw Error('Invalid queue configuration');
  this.key=Buffer.from(secret,'hex');this.clock=clock;this.leaseMs=leaseMs;this.db=new DatabaseSync(path);
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS queue_metadata(id INTEGER PRIMARY KEY CHECK(id=1),key_fingerprint TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY,key_hash TEXT UNIQUE NOT NULL,expires INTEGER NOT NULL,enabled INTEGER NOT NULL,ops TEXT NOT NULL,per_minute INTEGER NOT NULL,daily_units INTEGER NOT NULL,parallel INTEGER NOT NULL,max_jobs INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS usage(tenant TEXT NOT NULL,kind TEXT NOT NULL,window INTEGER NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(tenant,kind,window));
  CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,tenant TEXT NOT NULL REFERENCES tenants(id),idem TEXT NOT NULL,digest TEXT NOT NULL,op TEXT NOT NULL,payload TEXT NOT NULL,state TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,lease TEXT,until INTEGER,result TEXT,UNIQUE(tenant,idem));
  CREATE INDEX IF NOT EXISTS queue_state ON jobs(state,created,id); CREATE INDEX IF NOT EXISTS queue_tenant ON jobs(tenant,state);`);
  try{this.tx(()=>{this.db.prepare('INSERT OR IGNORE INTO queue_metadata VALUES(1,?)').run(hash(this.key));if(this.db.prepare('SELECT key_fingerprint FROM queue_metadata WHERE id=1').get().key_fingerprint!==hash(this.key))throw Error('Wrong queue encryption key');});}catch(e){this.db.close();throw e;}
 }
 tx(fn,write=true){this.db.exec(write?'BEGIN IMMEDIATE':'BEGIN');try{const r=fn();this.db.exec('COMMIT');return r;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 seal(id,kind,obj){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',this.key,iv);c.setAAD(Buffer.from(id+':'+kind));const data=Buffer.concat([c.update(JSON.stringify(obj)),c.final()]);return Buffer.concat([iv,c.getAuthTag(),data]).toString('base64');}
 open(id,kind,encoded){const b=Buffer.from(encoded,'base64'),d=createDecipheriv('aes-256-gcm',this.key,b.subarray(0,12));d.setAAD(Buffer.from(id+':'+kind));d.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]));}
 provision(id,{ops=OPS,perMinute=60,dailyUnits=100000000,parallel=2,maxJobs=10000,ttlMs=2592000000}={}){
  if(!/^[a-z0-9][a-z0-9-]{0,47}$/.test(id)||!Array.isArray(ops)||!ops.length||ops.some(o=>!OPS.includes(o))||!int(perMinute,1,100000)||!int(dailyUnits,1,1000000000000)||!int(parallel,1,64)||!int(maxJobs,1,1000000)||!int(ttlMs,1000,31536000000))fail('Invalid tenant policy');
  const key=randomBytes(32).toString('hex');this.tx(()=>{this.db.prepare('INSERT INTO tenants VALUES(?,?,?,?,?,?,?,?,?)').run(id,hash(key),this.clock()+ttlMs,1,JSON.stringify([...new Set(ops)]),perMinute,dailyUnits,parallel,maxJobs);});return key;
 }
 rotate(id,ttlMs=2592000000){if(!int(ttlMs,1000,31536000000))fail('Invalid TTL');const key=randomBytes(32).toString('hex');this.tx(()=>{if(this.db.prepare('UPDATE tenants SET key_hash=?,expires=?,enabled=1 WHERE id=?').run(hash(key),this.clock()+ttlMs,id).changes!==1)fail('Tenant not found',404);});return key;}
 revoke(id){this.tx(()=>{if(this.db.prepare('UPDATE tenants SET enabled=0 WHERE id=?').run(id).changes!==1)fail('Tenant not found',404);this.db.prepare("UPDATE jobs SET state='cancelled',updated=? WHERE tenant=? AND state='queued'").run(this.clock(),id);});}
 auth(header){if(typeof header!=='string'||!/^Bearer [a-f0-9]{64}$/.test(header))fail('Unauthorized',401);const t=this.db.prepare('SELECT * FROM tenants WHERE key_hash=? AND enabled=1 AND expires>?').get(hash(header.slice(7)),this.clock());if(!t)fail('Unauthorized',401);return t;}
 charge(t,kind,window,units,limit){const old=this.db.prepare('SELECT amount FROM usage WHERE tenant=? AND kind=? AND window=?').get(t.id,kind,window)?.amount??0;if(old+units>limit)fail('Quota exceeded',429);this.db.prepare('INSERT INTO usage VALUES(?,?,?,?) ON CONFLICT(tenant,kind,window) DO UPDATE SET amount=excluded.amount').run(t.id,kind,window,old+units);}
 public(j){return {id:j.id,op:j.op,state:j.state,created:j.created,updated:j.updated,...(j.result?{result:this.open(j.id,'result',j.result)}:{})};}
 admit(header,idem,body){return this.tx(()=>{
  const t=this.auth(header);if(typeof idem!=='string'||! /^[A-Za-z0-9_-]{16,128}$/.test(idem))fail('Idempotency-Key required');
  if(!body||!OPS.includes(body.op)||!body.input||typeof body.input!=='object'||Array.isArray(body.input))fail('Invalid operation');if(!JSON.parse(t.ops).includes(body.op))fail('Operation forbidden',403);
  const text=JSON.stringify(body);if(Buffer.byteLength(text)>400000)fail('Request too large',413);const digest=hash(text),old=this.db.prepare('SELECT * FROM jobs WHERE tenant=? AND idem=?').get(t.id,idem);
  if(old){if(old.digest!==digest)fail('Idempotency conflict',409);return this.public(old);}
  const count=this.db.prepare('SELECT count(*) AS n FROM jobs WHERE tenant=?').get(t.id).n;if(count>=t.max_jobs)fail('Job retention limit reached',429);
  let units=1;if(body.op==='mission.compute'||body.op==='tree.create'){const max=body.op==='mission.compute'?2000000:32000000;if(!int(body.input.samples,1,max))fail('Invalid samples');units=body.input.samples*(body.op==='mission.compute'?2:3);}
  const now=this.clock();this.charge(t,'minute',Math.floor(now/60000),1,t.per_minute);this.charge(t,'day',Math.floor(now/86400000),units,t.daily_units);
  const id=randomBytes(24).toString('hex');this.db.prepare("INSERT INTO jobs(id,tenant,idem,digest,op,payload,state,created,updated) VALUES(?,?,?,?,?,?,'queued',?,?)").run(id,t.id,idem,digest,body.op,this.seal(id,'payload',body),now,now);
  return this.public(this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id));
 });}
 status(header,id){return this.tx(()=>{const t=this.auth(header),j=this.db.prepare('SELECT * FROM jobs WHERE tenant=? AND id=?').get(t.id,id);if(!j)fail('Job not found',404);return this.public(j);},false);}
 usage(header){return this.tx(()=>{const t=this.auth(header),now=this.clock(),minute=Math.floor(now/60000),day=Math.floor(now/86400000),used=(kind,window)=>this.db.prepare('SELECT amount FROM usage WHERE tenant=? AND kind=? AND window=?').get(t.id,kind,window)?.amount??0;return {tenant:t.id,minute:{used:used('minute',minute),limit:t.per_minute,resetAt:(minute+1)*60000},day:{used:used('day',day),limit:t.daily_units,resetAt:(day+1)*86400000},jobs:this.db.prepare('SELECT state,count(*) AS count FROM jobs WHERE tenant=? GROUP BY state').all(t.id),parallelLimit:t.parallel,retentionLimit:t.max_jobs};},false);}
 recover(now){this.db.prepare("UPDATE jobs SET state='uncertain',updated=?,lease=NULL,until=NULL WHERE state='running' AND until<=?").run(now,now);}
 claim(){return this.tx(()=>{const now=this.clock();this.recover(now);const j=this.db.prepare(`SELECT j.* FROM jobs j JOIN tenants t ON t.id=j.tenant WHERE j.state='queued' AND t.enabled=1 AND t.expires>? AND (SELECT count(*) FROM jobs r WHERE r.tenant=j.tenant AND r.state='running')<t.parallel ORDER BY j.created,j.id LIMIT 1`).get(now);if(!j)return null;const payload=this.open(j.id,'payload',j.payload),lease=randomBytes(24).toString('hex');this.db.prepare("UPDATE jobs SET state='running',lease=?,until=?,updated=? WHERE id=?").run(lease,now+this.leaseMs,now,j.id);return {id:j.id,tenant:j.tenant,lease,payload};});}
 renew(id,lease){return this.tx(()=>{const now=this.clock();return this.db.prepare("UPDATE jobs SET until=? WHERE id=? AND lease=? AND state='running' AND until>?").run(now+this.leaseMs,id,lease,now).changes===1;});}
 finish(id,lease,state,result){if(!['succeeded','failed','uncertain'].includes(state))fail('Invalid terminal state');const json=JSON.stringify(result);if(typeof json!=='string'||Buffer.byteLength(json)>4000000)fail('Result too large');return this.tx(()=>{const now=this.clock();this.recover(now);return this.db.prepare("UPDATE jobs SET state=?,result=?,lease=NULL,until=NULL,updated=? WHERE id=? AND lease=? AND state='running' AND until>?").run(state,this.seal(id,'result',result),now,id,lease,now).changes===1;});}
 close(){this.db.close();}
}
