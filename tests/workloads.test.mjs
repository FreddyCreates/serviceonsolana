import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build,graph,runWorkload} from '../workloads/run.mjs';
test('graph bounds and canonical reduction',()=>{assert.equal(graph(0,100,32).length,63);assert.deepEqual(graph(0,100,4).at(-1).deps,[4,5]);for(const a of [[0,0,4],[0,100,3],[3,100,4],[0,100,64]])assert.throws(()=>graph(...a));});
test('real compiled WASM, rerun and reference across all profiles',async()=>{const dir=mkdtempSync(join(tmpdir(),'coffer-'));try{const kernels=build(dir);for(let mode=0;mode<3;mode++){const r=await runWorkload(kernels,mode,{samples:10000,shards:4,parallel:2});assert.equal(r.actual,r.expected);assert.equal(r.receipts.length,7);assert.equal(r.wasmInvocations,14);assert.equal(r.status,'LOCAL_COMPUTE_ONLY');}const broken=[...kernels];broken[0]={...broken[0],artifact:Buffer.alloc(32,8)};await assert.rejects(runWorkload(broken,0,{samples:10,shards:2}),/mismatch/);}finally{rmSync(dir,{recursive:true,force:true});}});
