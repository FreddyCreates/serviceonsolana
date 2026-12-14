import anchor from '@coral-xyz/anchor';
import {createHash} from 'node:crypto';
import {fabricAddress,taskAddress,appendTask,sealFabric,planStep} from './compute-fabric.mjs';
import {externalDigest} from '../runtime/compute-fabric.mjs';
import {manifest,verifyEvidence} from '../fabric/grid.mjs';
import {gridScope,ed25519Data} from '../fabric/attestation.mjs';
const {web3,BN}=anchor;
const hex=x=>x.toBuffer().toString('hex'),raw=x=>Buffer.from(x,'hex'),hash=x=>createHash('sha256').update(x).digest('hex');
const pda=(program,...seeds)=>web3.PublicKey.findProgramAddressSync(seeds,program)[0];
const policyAddress=(program,fabric)=>pda(program,Buffer.from('grid-policy'),fabric.toBuffer());
const receiptAddress=(program,task)=>pda(program,Buffer.from('grid-vote'),task.toBuffer());
export function scopedPolicy(program,authority,nonce,jobs,workers){
 const fabric=fabricAddress(program,authority,nonce);
 return manifest(jobs,workers,2,gridScope(hex(program),hex(fabric)));
}
// Releases must already exist, with one address per job; caller verifies
// their provenance. On-chain append pins the artifact, and votes bind it.
export async function prepareQuorumFabric(program,{authority,nonce,deadline,policy,releases}){
 const fabric=fabricAddress(program.programId,authority,nonce),p=policyAddress(program.programId,fabric);
 if(policy.scope!==gridScope(hex(program.programId),hex(fabric))||policy.quorum!==2||policy.workers.length!==3||releases.length!==policy.jobs.length)throw Error('Invalid scoped policy');
 const canonical=manifest(policy.jobs.map(j=>({...j,wasm:Buffer.from(j.wasm,'base64')})),policy.workers,2,policy.scope);
 if(JSON.stringify(canonical)!==JSON.stringify(policy))throw Error('Noncanonical policy');
 const mission=hash(JSON.stringify(policy)),workers=policy.workers.map(w=>new web3.PublicKey(raw(w)));
 const setup=[await program.methods.createQuorumFabric([...nonce],new BN(String(deadline)),[...raw(mission)],workers).accountsStrict({authority,fabric,policy:p,systemProgram:web3.SystemProgram.programId}).instruction()];
 let plan=Buffer.alloc(32);
 for(const j of policy.jobs){const input=externalDigest(j.args);
  const release=await program.account.artifactRelease.fetch(releases[j.index],'finalized');
  if(!Buffer.from(release.artifact).equals(raw(j.artifact)))throw Error('Release artifact mismatch');
  setup.push(await appendTask(program,{authority,fabric,index:j.index,deps:j.deps,release:releases[j.index],input,worker:workers[0],reviewer:workers[1]}));
  plan=planStep(plan,j.index,j.deps,raw(j.artifact),input,workers[0].toBuffer(),workers[1].toBuffer());
 }
 setup.push(await sealFabric(program,authority,fabric,policy.jobs.length,plan));
 return {fabric,mission,plan,setup};
}
// Verify the complete evidence offline and read a consistent finalized
// snapshot. Return one Ed25519+record instruction pair per unrecorded vote.
// The caller signs only as fee payer, and must send each pair separately.
export async function prepareGridVotes(program,{payer,fabric,evidence,index}){
 verifyEvidence(evidence);
 const j=evidence.policy.jobs[index],entry=evidence.jobs[index];
 if(!j||!entry?.accepted||evidence.policy.scope!==gridScope(hex(program.programId),hex(fabric)))throw Error('Wrong scoped mission');
 const p=policyAddress(program.programId,fabric),task=taskAddress(program.programId,fabric,index),receipt=receiptAddress(program.programId,task);
 const deps=j.deps.map(i=>taskAddress(program.programId,fabric,i)),conn=program.provider.connection;
 const snap=await conn.getMultipleAccountsInfoAndContext([fabric,p,task,receipt,...deps],{commitment:'finalized'});
 const decode=(name,a)=>{if(!a||!a.owner.equals(program.programId)||a.executable)throw Error('Invalid account');return program.coder.accounts.decode(name,a.data);};
 const f=decode('computeFabric',snap.value[0]),pol=decode('gridPolicy',snap.value[1]),t=decode('fabricTask',snap.value[2]);
 if(f.state!==7||t.state!==0||!t.fabric.equals(fabric)||!pol.fabric.equals(fabric)||t.index!==index||f.count!==evidence.policy.jobs.length||Buffer.from(pol.mission).toString('hex')!==evidence.id||JSON.stringify(pol.workers.map(hex))!==JSON.stringify(evidence.policy.workers)||Buffer.from(t.artifact).toString('hex')!==j.artifact||!Buffer.from(t.input).equals(externalDigest(j.args))||JSON.stringify(t.deps.filter(i=>i!==65535))!==JSON.stringify(j.deps))throw Error('Chain policy or task mismatch');
 for(let i=0;i<deps.length;i++){const d=decode('fabricTask',snap.value[4+i]);if(d.state!==2||d.index!==j.deps[i]||!d.fabric.equals(fabric)||Buffer.from(d.result).toString('hex')!==evidence.jobs[j.deps[i]].accepted.result)throw Error('Parent not finalized or differs');}
 const old=snap.value[3]?decode('gridVoteReceipt',snap.value[3]):null;
 if(old&&(!old.fabric.equals(fabric)||old.index!==index))throw Error('Receipt mismatch');
 const pairs=[];
 for(const v of Object.values(entry.votes)){
  if(v.result!==entry.accepted.result)continue;
  const member=evidence.policy.workers.indexOf(v.worker);
  if(old&&(old.mask&(1<<member))){if(old.values[member]!==v.value)throw Error('Existing vote conflicts');continue;}
  const verifyIx=new web3.TransactionInstruction({programId:web3.Ed25519Program.programId,keys:[],data:ed25519Data(v,evidence.policy.scope)});
  const recordIx=await program.methods.recordGridVote(new web3.PublicKey(raw(v.worker)),[...raw(v.lease)],v.value).accountsStrict({payer,fabric,policy:p,task,receipt,instructions:web3.SYSVAR_INSTRUCTIONS_PUBKEY,systemProgram:web3.SystemProgram.programId}).remainingAccounts(deps.map(pubkey=>({pubkey,isSigner:false,isWritable:false}))).instruction();
  pairs.push({worker:v.worker,instructions:[verifyIx,recordIx]});
 }
 return {pairs,observedSlot:snap.context.slot,receipt};
}
