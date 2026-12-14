import {createHash,createPublicKey,verify} from 'node:crypto';
const hash=(...p)=>createHash('sha256').update(Buffer.concat(p)).digest();
function raw(s,n){if(typeof s!=='string'||s.length!==2*n||!/^[0-9a-f]+$/.test(s))throw Error('Invalid attestation field');return Buffer.from(s,'hex');}
export function gridScope(program,fabric){return hash(Buffer.from('coffer-grid-scope-v2'),raw(program,32),raw(fabric,32)).toString('hex');}
export function voteMessage(v,scope){
 if(scope==null)return Buffer.from(JSON.stringify(['coffer-grid-v1',v.mission,v.index,v.worker,v.lease,v.bound,v.result,v.value]));
 if(!Number.isInteger(v.index)||v.index<0||v.index>=64||!Number.isInteger(v.value)||v.value< -2147483648||v.value>2147483647)throw Error('Invalid vote number');
 const index=Buffer.alloc(2),value=Buffer.alloc(4);index.writeUInt16LE(v.index);value.writeInt32LE(v.value);
 const result=raw(v.result,32);
 if(!result.equals(hash(Buffer.from('coffer-fabric-output-v1'),value)))throw Error('Invalid output commitment');
 return Buffer.concat([Buffer.from('coffer-grid-v2'),raw(scope,32),raw(v.mission,32),index,raw(v.worker,32),raw(v.lease,24),raw(v.artifact,32),raw(v.bound,32),result,value]);
}
export function verifyVote(v,scope){
 const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw(v.worker,32)]),format:'der',type:'spki'});
 if(!verify(null,voteMessage(v,scope),key,raw(v.signature,64)))throw Error('Invalid vote signature');
 return true;
}
export function ed25519Data(v,scope){
 verifyVote(v,scope);const msg=voteMessage(v,scope),header=Buffer.alloc(16);header[0]=1;
 [48,65535,16,65535,112,msg.length,65535].forEach((n,i)=>header.writeUInt16LE(n,2+i*2));
 return Buffer.concat([header,raw(v.worker,32),raw(v.signature,64),msg]);
}
export function checkApprovedJob(job,policy,worker){
 if(!policy||policy.scope!==job.scope||hash(Buffer.from(JSON.stringify(policy))).toString('hex')!==job.mission||!policy.workers.includes(worker))throw Error('Unapproved scoped mission');
 const expected=policy.jobs[job.index];
 if(!expected||['index','deps','args','wasm','artifact'].some(k=>JSON.stringify(expected[k])!==JSON.stringify(job[k])))throw Error('Unapproved task content');
 return true;
}
