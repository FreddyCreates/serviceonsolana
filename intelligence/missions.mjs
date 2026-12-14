import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {plan,verifyMission} from './core.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const id=()=>randomBytes(32).toString('hex');
const childCap=(cap,parent,side)=>createHmac('sha256',Buffer.from(cap,'hex')).update('coffer-child-v1:'+parent+':'+side).digest('hex');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
export class MissionStore {
 constructor(path){this.db=new DatabaseSync(path);this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS missions (id TEXT PRIMARY KEY, data TEXT NOT NULL)');}
 tx(fn){this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 get(id){if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))fail('Invalid mission ID');const row=this.db.prepare('SELECT data FROM missions WHERE id=?').get(id);if(!row)fail('Mission not found',404);return JSON.parse(row.data);}
 put(n){this.db.prepare('INSERT INTO missions VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(n.id,JSON.stringify(n));}
 auth(id,capability){const n=this.get(id);if(typeof capability!=='string'||!/^[a-f0-9]{64}$/.test(capability)||!timingSafeEqual(Buffer.from(n.capHash,'hex'),Buffer.from(hash(capability),'hex')))fail('Invalid mission capability',403);return n;}
 view(n){const {capHash,evidence,...safe}=n;return safe;}
 active(n){const root=n.parent?this.get(n.root):n;if(root.state==='cancelled'||Date.now()>=root.deadline)fail('Mission cancelled or expired',409);}
 create(input){const {samples,mode,threshold,seed,workers,budget,deadline}=input;if(!integer(samples,1,32000000)||!integer(deadline,Date.now()+1000,Date.now()+604800000))fail('Invalid mission bounds');const minimum=Math.ceil(Math.log2(Math.ceil(samples/1000000)));plan({mode,samples,threshold,seed,workers,budget,depth:minimum});return this.tx(()=>{const capability=id(),mission=id();const n={id:mission,root:mission,parent:null,depth:0,offset:0,state:'active',samples,budget:samples*3,mode,threshold,seed,workers:[...workers].sort(),deadline,children:[],output:null,capHash:hash(capability)};this.put(n);return {mission:this.view(n),capability};});}
 split({id:nodeId,capability,leftSamples}){return this.tx(()=>{const n=this.auth(nodeId,capability);this.active(n);
  if(n.children.length===2){const children=n.children.map((child,i)=>{const c=this.get(child),cap=childCap(capability,n.id,i);if(hash(cap)!==c.capHash)fail('Legacy split cannot recover capabilities',409);return {mission:this.view(c),capability:cap};});if(children[0].mission.samples!==leftSamples)fail('Conflicting split replay',409);return {mission:this.view(n),children};}
  if(n.state!=='active'||n.depth>=5||!integer(leftSamples,1,n.samples-1))fail('Cannot split mission',409);const max=1000000*2**(4-n.depth);if(leftSamples>max||n.samples-leftSamples>max)fail('Child cannot finish within depth budget');
  const children=[leftSamples,n.samples-leftSamples].map((samples,i)=>{const cap=childCap(capability,n.id,i),child=id();const c={...n,id:child,parent:n.id,depth:n.depth+1,offset:n.offset+(i?leftSamples:0),samples,budget:samples*3,state:'active',children:[],output:null,capHash:hash(cap)};this.put(c);return {mission:this.view(c),capability:cap};});n.children=children.map(c=>c.mission.id);n.state='split';this.put(n);return {mission:this.view(n),children};});}

 request(n){return {mode:n.mode,samples:n.samples,depth:0,seed:n.seed,threshold:n.threshold,workers:n.workers,budget:n.budget,runScope:n.id,streamOffset:n.offset};}
 policy({id,capability}){return this.tx(()=>{const n=this.auth(id,capability);this.active(n);if(!['active','issued'].includes(n.state)||n.samples>1000000)fail('Split mission before execution',409);const request=this.request(n);const result=plan(request);if(n.state==='active'){n.state='issued';this.put(n);}return {request,...result};});}
 complete({id,capability,evidence}){return this.tx(()=>{let n=this.auth(id,capability);this.active(n);if(n.state==='complete'&&!n.children.length&&n.output.evidenceSha256===hash(JSON.stringify(evidence)))return {mission:this.view(n),root:this.view(this.get(n.root)),duplicate:true};if(n.state!=='issued'||n.samples>1000000)fail('Mission not an issued leaf',409);const v=verifyMission({request:this.request(n),evidence});n.evidence=evidence;n.output={events:v.output.value,commitment:v.output.result,gridMission:v.mission,evidenceSha256:hash(JSON.stringify(evidence))};n.state='complete';this.put(n);const leaf=this.view(n);while(n.parent){const p=this.get(n.parent);const children=p.children.map(id=>this.get(id));if(p.state!=='split'||!children.every(c=>c.state==='complete'))break;const events=children.reduce((sum,c)=>sum+c.output.events,0);if(events>p.samples)fail('Aggregate exceeds mission budget',409);p.output={events,commitment:hash(JSON.stringify(['coffer-recursive-result-v1',p.id,children.map(c=>[c.id,c.output.commitment,c.output.events])]))};p.state='complete';this.put(p);n=p;}return {mission:leaf,root:this.view(this.get(n.root))};});}
 status({id,capability}){const n=this.auth(id,capability),root=n.parent?this.get(n.root):n;return {...this.view(n),effectiveState:n.state==='complete'?'complete':root.state==='cancelled'?'cancelled':Date.now()>=root.deadline?'expired':n.state};}
 evidence({id,capability}){const n=this.auth(id,capability);if(n.state!=='complete')fail('Mission is not complete',409);const visit=x=>({mission:this.view(x),...(x.children.length?{children:x.children.map(c=>visit(this.get(c)))}:{request:this.request(x),evidence:x.evidence})});return visit(n);}
 cancel({id,capability}){return this.tx(()=>{const n=this.auth(id,capability);if(n.parent||!['active','issued','split'].includes(n.state))fail('Only root may cancel an unfinished tree',409);n.state='cancelled';this.put(n);return this.view(n);});}
 close(){this.db.close();}
}
// Independent verifier: the caller pins the root returned by tree.create.
export function verifyTree({root,proof}){
 if(!root||!proof||root.parent!==null||root.depth!==0||root.offset!==0||root.id!==root.root)fail('Expected approved root');
 const immutable=['id','root','parent','depth','offset','samples','budget','mode','threshold','seed','workers','deadline'];
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const visited=new Set();
 function visit(node,expected){
  const n=node?.mission;
  if(!n||n.state!=='complete'||immutable.some(k=>!eq(n[k],expected[k]))||!/^[a-f0-9]{64}$/.test(n.id)||visited.has(n.id)||visited.size>=63||!integer(n.depth,0,5)||!integer(n.samples,1,32000000)||n.budget!==n.samples*3)fail('Invalid tree identity or allocation');
  visited.add(n.id);
  if(!Array.isArray(n.children))fail('Invalid child list');
  if(n.children.length===0){
   if(node.children||n.samples>1000000)fail('Invalid leaf');
   const request={mode:n.mode,samples:n.samples,depth:0,seed:n.seed,threshold:n.threshold,workers:n.workers,budget:n.budget,runScope:n.id,streamOffset:n.offset};
   if(!eq(node.request,request))fail('Wrong leaf request');
   const verified=verifyMission({request,evidence:node.evidence});
   const output={events:verified.output.value,commitment:verified.output.result,gridMission:verified.mission,evidenceSha256:hash(JSON.stringify(node.evidence))};
   if(!eq(n.output,output))fail('Leaf output mismatch');return output;
  }
  if(n.depth>=5||n.children.length!==2||!Array.isArray(node.children)||node.children.length!==2||node.evidence||node.request)fail('Invalid branch');
  let offset=n.offset,total=0;const outputs=node.children.map((child,i)=>{const c=child?.mission;if(!c||!integer(c.samples,1,n.samples-1))fail('Invalid child allocation');const expectedChild={...n,id:n.children[i],parent:n.id,depth:n.depth+1,offset,samples:c.samples,budget:c.samples*3};offset+=c.samples;total+=c.samples;return visit(child,expectedChild);});
  if(total!==n.samples)fail('Child allocation not conserved');
  const output={events:outputs.reduce((sum,c)=>sum+c.events,0),commitment:hash(JSON.stringify(['coffer-recursive-result-v1',n.id,outputs.map((c,i)=>[n.children[i],c.commitment,c.events])]))};
  if(!eq(n.output,output))fail('Parent output mismatch');return output;
 }
 const output=visit(proof,root);return {source:'verified-recursive-grid-v1-evidence',root:root.id,nodes:visited.size,output,limitations:['Signed agreement, not proof of execution or blockchain finality']};
}
export const missionOps=['tree.create','tree.split','tree.policy','tree.complete','tree.status','tree.evidence','tree.cancel','tree.verify'];
export function treeDispatch(store,{op,input}){if(!input||typeof input!=='object'||Array.isArray(input))fail('Invalid input');if(op==='tree.verify'){const result=verifyTree(input);return {schema:'coffer-intelligence/v1',operation:op,network:null,result,resultSha256:hash(JSON.stringify(result))};}if(!store)fail('Persistent mission store not configured',503);const method={'tree.create':'create','tree.split':'split','tree.policy':'policy','tree.complete':'complete','tree.status':'status','tree.evidence':'evidence','tree.cancel':'cancel'}[op];const result=store[method](input);return {schema:'coffer-intelligence/v1',operation:op,network:null,result,resultSha256:hash(JSON.stringify(result))};}
