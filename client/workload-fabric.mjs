// Build the same workload as real unsigned Solana instructions. Nothing is sent.
import {createHash} from 'node:crypto';
import {graph} from '../workloads/run.mjs';
import {createRegistryInstruction,publishInstruction} from './artifact-registry.mjs';
import {createFabric,appendTask,sealFabric,submitTask,reviewTask,runFinalizedTask,planStep} from './compute-fabric.mjs';
import {externalDigest} from '../runtime/compute-fabric.mjs';
const sha=b=>createHash('sha256').update(b).digest();
export async function prepareWorkload(program,{authority,worker,reviewer,nonce,deadline,kernels,mode,samples=1000000,shards=16}){
 if(worker.equals(reviewer)||!Buffer.isBuffer(nonce)||nonce.length!==32)throw Error('Invalid roles or nonce');
 const jobs=graph(mode,samples,shards),releases=new Map(),setup=[];
 // Fresh, run-specific provenance registry per used kernel. Normal account rent applies.
 for(const k of new Set(jobs.map(j=>j.mode))){
  const artifact=kernels[k].artifact,manifest=kernels[k].manifest;
  if(!sha(kernels[k].wasm).equals(artifact))throw Error('Artifact digest mismatch');
  const namespace=sha(Buffer.concat([Buffer.from('coffer-workload-v1'),nonce,Buffer.from([k])]));
  const registry=await createRegistryInstruction(program,authority,namespace);
  const published=await publishInstruction(program,authority,namespace,1n,Buffer.alloc(32),artifact,manifest);
  setup.push(registry.instruction,published.instruction);releases.set(k,published.release);
 }
 const root=await createFabric(program,authority,nonce,deadline),fabric=root.fabric;
 setup.push(root.instruction);
 let plan=Buffer.alloc(32);
 for(const j of jobs){
  const input=externalDigest(j.args);
  setup.push(await appendTask(program,{authority,fabric,index:j.index,deps:j.deps,release:releases.get(j.mode),input,worker,reviewer}));
  plan=planStep(plan,j.index,j.deps,kernels[j.mode].artifact,input,worker.toBuffer(),reviewer.toBuffer());
 }
 setup.push(await sealFabric(program,authority,fabric,jobs.length,plan));
 return {fabric,plan,jobs,setup,releases};
}
// Workers and reviewers should call independently after reading finalized state.
// The returned instructions are unsigned; the caller must check cluster,
// deployment identity, signer authorization and transaction finality.
export async function prepareTaskSubmission(program,{fabric,job,wasm,parentValues,worker}){
 const result=await runFinalizedTask(program,fabric,job.index,wasm,job.args,parentValues);
 if(!result.worker.equals(worker))throw Error('Unexpected assigned worker');
 return {result,instruction:await submitTask(program,{worker,fabric,index:job.index,...result})};
}
export async function prepareTaskReview(program,{fabric,job,wasm,parentValues,reviewer}){
 const result=await runFinalizedTask(program,fabric,job.index,wasm,job.args,parentValues,{forReview:true});
 if(!result.reviewer.equals(reviewer))throw Error('Unexpected assigned reviewer');
 return {result,instruction:await reviewTask(program,{reviewer,fabric,index:job.index,result:result.result,accept:true})};
}
