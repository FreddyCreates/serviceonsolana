import anchor from '@coral-xyz/anchor';
import {dependencies,planStep,executeTask,outputDigest} from '../runtime/compute-fabric.mjs';
import {execute} from '../runtime/portable.mjs';
const {web3,BN}=anchor;
const bytes=x=>{if(!Buffer.isBuffer(x)||x.length!==32)throw Error('Expected 32 bytes');return [...x];};
const ix=(program,method,args,accounts,remaining=[])=>program.methods[method](...args).accountsStrict(accounts).remainingAccounts(remaining).instruction();
export function fabricAddress(program,authority,nonce){return web3.PublicKey.findProgramAddressSync([Buffer.from('compute-fabric'),authority.toBuffer(),Buffer.from(bytes(nonce))],program)[0];}
export function taskAddress(program,fabric,index){dependencies(index,[]);const b=Buffer.alloc(2);b.writeUInt16LE(index);return web3.PublicKey.findProgramAddressSync([Buffer.from('fabric-task'),fabric.toBuffer(),b],program)[0];}
export async function createFabric(program,authority,nonce,deadline){
 const fabric=fabricAddress(program.programId,authority,nonce);
 return {fabric,instruction:await ix(program,'createFabric',[bytes(nonce),new BN(String(deadline))],{authority,fabric,systemProgram:web3.SystemProgram.programId})};
}
export function appendTask(program,{authority,fabric,index,deps,release,input,worker,reviewer}){
 return ix(program,'appendFabricTask',[index,dependencies(index,deps),bytes(input),worker,reviewer],{authority,fabric,release,task:taskAddress(program.programId,fabric,index),systemProgram:web3.SystemProgram.programId});
}
export function sealFabric(program,authority,fabric,count,plan){return ix(program,'sealFabric',[count,bytes(plan)],{authority,fabric});}
export function submitTask(program,{worker,fabric,index,deps,result,bound}){
 dependencies(index,deps);
 return ix(program,'submitFabricTask',[bytes(result),bytes(bound)],{worker,fabric,task:taskAddress(program.programId,fabric,index)},deps.map(d=>({pubkey:taskAddress(program.programId,fabric,d),isWritable:false,isSigner:false})));
}
export function reviewTask(program,{reviewer,fabric,index,result,accept}){return ix(program,'reviewFabricTask',[bytes(result),accept],{reviewer,fabric,task:taskAddress(program.programId,fabric,index)});}
export function cancelFabric(program,authority,fabric){return ix(program,'cancelFabric',[],{authority,fabric});}
export function expireFabric(program,fabric){return ix(program,'expireFabric',[],{fabric});}
// Finalized read and actual bounded off-chain execution. Caller supplies artifact
// bytes, external args, and parent output preimages; no signing or broadcasting.
export async function runFinalizedTask(program,fabric,index,wasm,args,parentValues,{forReview=false}={}){
 const conn=program.provider.connection;
 const taskKey=taskAddress(program.programId,fabric,index);
 const initial=await conn.getAccountInfoAndContext(taskKey,'finalized');
 const decode=(name,a)=>{if(!a||!a.owner.equals(program.programId)||a.executable)throw Error('Wrong fabric account');return program.coder.accounts.decode(name,a.data);};
 const t0=decode('fabricTask',initial.value);
 const deps=t0.deps.filter(d=>d!==65535);dependencies(index,deps);
 const snapshot=await conn.getMultipleAccountsInfoAndContext([fabric,taskKey,...deps.map(d=>taskAddress(program.programId,fabric,d))],{commitment:'finalized',minContextSlot:initial.context.slot});
 if(snapshot.context.slot<initial.context.slot)throw Error('Stale task snapshot');
 const f=decode('computeFabric',snapshot.value[0]),t=decode('fabricTask',snapshot.value[1]);
 if(f.state!==1||t.state!==(forReview?1:0)||!t.fabric.equals(fabric)||t.index!==index||JSON.stringify(t.deps.filter(d=>d!==65535))!==JSON.stringify(deps))throw Error('Task not ready');
 if(!Array.isArray(parentValues)||parentValues.length!==deps.length)throw Error('Parent values missing');
 const parents=deps.map((d,i)=>{const p=decode('fabricTask',snapshot.value[2+i]);if(p.state!==2||p.index!==d||!p.fabric.equals(fabric))throw Error('Dependency not accepted');return {index:d,value:parentValues[i],result:Buffer.from(p.result)};});
 const computed=await executeTask({index,deps,artifact:Buffer.from(t.artifact),input:Buffer.from(t.input),wasm,args,parents,execute});
 if(forReview&&(!computed.result.equals(Buffer.from(t.result))||!computed.bound.equals(Buffer.from(t.bound))))throw Error('Worker result does not match independent execution');
 return {...computed,deps,worker:t.worker,reviewer:t.reviewer,observedSlot:snapshot.context.slot};
}
export {planStep,outputDigest};
