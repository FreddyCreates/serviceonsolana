import test from 'node:test';
import assert from 'node:assert/strict';
import {sha,base58} from '../runtime/contract.mjs';
import {address,requestHash,verifyPortable,execute} from '../runtime/portable.mjs';
// Standalone real WASM module: run(i32,i32) -> i32, addition.
const wasm=Buffer.from('0061736d0100000001070160027f7f017f030201000707010372756e00000a09010700200020016a0b','hex');
const digest=sha(wasm), service=base58(sha('service')),program=base58(sha('program'));
const request={args:[97,8],nonce:'ab'.repeat(32)};
test('strict base58 address and request domains',()=>{
 assert.ok(address(service));assert.ok(address('1'.repeat(32)));assert.ok(!address('z'.repeat(44)));assert.ok(!address('1'.repeat(33)));
 for(const patch of [{args:[2**31]},{args:[1.1]},{args:Array(9).fill(1)},{nonce:'x'}])assert.throws(()=>requestHash(service,digest,{...request,...patch}));
 assert.notDeepEqual(requestHash(service,digest,request),requestHash(service,digest,{...request,args:[8,97]}));
 assert.notDeepEqual(requestHash(service,digest,request),requestHash(base58(sha('other')),digest,request));
});
test('executes actual isolated WASM and rejects wrong arity',async()=>{
 assert.equal(await execute(wasm,request.args),105);
 await assert.rejects(execute(wasm,[1]),/Argument count/);
 await assert.rejects(execute(Buffer.from('bad'),[]));
});
test('execution deadline terminates an infinite loop',async()=>{
 const loop=Buffer.from('0061736d010000000105016000017f030201000707010372756e00000a0b01090003400c000b41000b','hex');
 await assert.rejects(execute(loop,[],100),/deadline/);
});
test('finalized receipt verifier rejects wrong release, payer input and legacy commitment',()=>{
 const s=Buffer.alloc(163),r=Buffer.alloc(120);
 sha('account:Service').copy(s,0,0,8);digest.copy(s,40);s.writeBigUInt64LE(42n,72);
 sha('account:Receipt').copy(r,0,0,8);sha('service').copy(r,8);sha('payer').copy(r,40);requestHash(service,digest,request).copy(r,72);r.writeBigUInt64LE(42n,104);
 const accounts=[s,r].map(b=>({owner:program,executable:false,data:[b.toString('base64'),'base64']}));
 const f={accounts,program,service,digest,request};
 assert.equal(verifyPortable(f).lamports,'42');
 assert.throws(()=>verifyPortable({...f,request:{...request,args:[8,97]}}));
 assert.throws(()=>verifyPortable({...f,digest:sha('other')}));
});
