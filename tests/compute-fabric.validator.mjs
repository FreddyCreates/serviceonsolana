import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import anchor from '../client/node_modules/@coral-xyz/anchor/dist/cjs/index.js';
import {createRegistryInstruction,publishInstruction} from '../client/artifact-registry.mjs';
import {createFabric,appendTask,sealFabric,submitTask,reviewTask,runFinalizedTask,taskAddress,planStep} from '../client/compute-fabric.mjs';
import {externalDigest,boundInput,outputDigest} from '../runtime/compute-fabric.mjs';
const url=new URL(process.env.ANCHOR_PROVIDER_URL);
assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname),'Local validator only');
const provider=anchor.AnchorProvider.env(),program=new anchor.Program(JSON.parse(readFileSync('target/idl/service_stake.json')),provider);
const authority=provider.wallet.publicKey,worker=anchor.web3.Keypair.generate(),reviewer=anchor.web3.Keypair.generate();
const send=(ix,signers=[])=>provider.sendAndConfirm(new anchor.web3.Transaction().add(ix),signers,{commitment:'finalized',preflightCommitment:'confirmed'});
const wasm=Buffer.from('0061736d0100000001070160027f7f017f030201000707010372756e00000a09010700200020016a0b','hex');
const artifact=createHash('sha256').update(wasm).digest(),manifest=createHash('sha256').update('fabric-test-manifest').digest(),ns=randomBytes(32);
await send((await createRegistryInstruction(program,authority,ns)).instruction);
const release=await publishInstruction(program,authority,ns,1n,Buffer.alloc(32),artifact,manifest);
await send(release.instruction);
const root=await createFabric(program,authority,randomBytes(32),Math.floor(Date.now()/1000)+600);
await send(root.instruction);
const {fabric}=root;
const jobs=[{deps:[],args:[20,1]},{deps:[],args:[10,11]},{deps:[0,1],args:[]}];
let plan=Buffer.alloc(32);
for(let index=0;index<jobs.length;index++){
 const {deps,args}=jobs[index],input=externalDigest(args);
 await send(await appendTask(program,{authority,fabric,index,deps,release:release.release,input,worker:worker.publicKey,reviewer:reviewer.publicKey}));
 plan=planStep(plan,index,deps,artifact,input,worker.publicKey.toBuffer(),reviewer.publicKey.toBuffer());
}
await send(await sealFabric(program,authority,fabric,3,plan));
const premature=await submitTask(program,{worker:worker.publicKey,fabric,index:2,deps:[0,1],result:outputDigest(42),bound:boundInput(2,externalDigest([]),[outputDigest(21),outputDigest(21)])});
await assert.rejects(send(premature,[worker]));
for(let index=0;index<3;index++){
 const {args}=jobs[index],parents=index===2?[21,21]:[];
 const computed=await runFinalizedTask(program,fabric,index,wasm,args,parents);
 const submission=await submitTask(program,{worker:worker.publicKey,fabric,index,...computed});
 await send(submission,[worker]);
 await assert.rejects(send(submission,[worker]));
 const independent=await runFinalizedTask(program,fabric,index,wasm,args,parents,{forReview:true});
 assert.deepEqual(independent.result,computed.result);
 const invalid=await reviewTask(program,{reviewer:worker.publicKey,fabric,index,result:computed.result,accept:true});
 await assert.rejects(send(invalid,[worker]));
 const approval=await reviewTask(program,{reviewer:reviewer.publicKey,fabric,index,result:computed.result,accept:true});
 await send(approval,[reviewer]);
}
const final=await program.account.computeFabric.fetch(fabric,'finalized');
assert.equal(final.state,2);assert.equal(final.accepted,3);
const task=await program.account.fabricTask.fetch(taskAddress(program.programId,fabric,2),'finalized');
assert.deepEqual(Buffer.from(task.result),outputDigest(42));
console.log('Local validator Compute Fabric completed',fabric.toBase58());
