import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {Grid,computeVote,publicId,verifyEvidence,manifest} from '../fabric/grid.mjs';
import {MissionStore,verifyTree} from './missions.mjs';
import {handle} from './handler.mjs';
import {createClient} from './client.mjs';

test('HTTP mission tree executes 2,000,003 scenarios through canonical Grid and verifies exported proof',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'coffer-bridge-')),store=new MissionStore(join(dir,'tree.db'));
 const keys=Array.from({length:3},()=>generateKeyPairSync('ed25519')),workers=keys.map(k=>publicId(k.publicKey));
 const key='x'.repeat(40),server=createServer((q,r)=>handle(q,r,{key,store}));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const call=createClient({url:'http://127.0.0.1:'+server.address().port+'/v1/intelligence',key});
  const samples=2000003,seed=-119,threshold=8000;
  const root=await call('tree.create',{samples,seed,threshold,mode:0,workers,budget:samples*3,deadline:Date.now()+60000});
  const args=n=>({id:n.mission.id,capability:n.capability});
  const leftRight=await call('tree.split',{...args(root),leftSamples:1000001});
  const a=await call('tree.split',{...args(leftRight.children[0]),leftSamples:500000});
  const b=await call('tree.split',{...args(leftRight.children[1]),leftSamples:500001});
  let votes=0;
  for(const leaf of [...a.children,...b.children]){
   const p=await call('tree.policy',args(leaf));
   const canonical=manifest(p.policy.jobs.map(j=>({...j,wasm:Buffer.from(j.wasm,'base64')})),workers,2);
   assert.deepEqual(canonical,p.policy);
   const grid=new Grid(join(dir,leaf.mission.id+'.db'),canonical);
   try{
    for(let i=0;i<2;i++){const claim=grid.claim(workers[i]);grid.submit(await computeVote(claim,keys[i].privateKey));votes++;}
    const evidence=grid.evidence();assert.equal(verifyEvidence(evidence).mission,p.mission);
    await call('tree.complete',{...args(leaf),evidence});
   }finally{grid.close();}
  }
  const status=await call('tree.status',args(root));assert.equal(status.state,'complete');
  let state=seed>>>0,expected=0;const next=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return (state>>>16)%10000;};
  for(let i=0;i<samples;i++)expected+=Math.floor((5*next()+3*next()+2*next())/10)>=threshold;
  const proof=await call('tree.evidence',args(root));const verified=await call('tree.verify',{root:root.mission,proof});
  assert.equal(verified.nodes,7);assert.equal(verified.output.events,expected);assert.equal(verifyTree({root:root.mission,proof}).output.events,expected);assert.equal(votes,8);
  console.log(JSON.stringify({samples,events:expected,votes,nodes:verified.nodes,root:root.mission.id,commitment:verified.output.commitment}));
 }finally{await new Promise(r=>server.close(r));store.close();rmSync(dir,{recursive:true,force:true});}
});
