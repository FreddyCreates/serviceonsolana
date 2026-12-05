import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sha,verify,base58,commitment} from '../runtime/contract.mjs';
const wasm=fs.readFileSync(new URL('../runtime/cartons.wasm',import.meta.url));
const input={units:97,perCarton:8,nonce:'ac'.repeat(32)};
test('WASM computes shipment cartons with no host imports',async()=>{
 const module=new WebAssembly.Module(wasm);
 assert.deepEqual(WebAssembly.Module.imports(module),[]);
 const {cartons}=new WebAssembly.Instance(module).exports;
 for(const [a,b] of [[97,8],[1,1],[72,8],[2147483647,2]])assert.equal(cartons(a,b),Math.ceil(a/b));
});
test('commitments bind units, capacity and private nonce',()=>{
 for(const patch of [{units:0},{perCarton:-1},{nonce:'x'},{units:2**31}])assert.throws(()=>commitment({...input,...patch}));
 for(const patch of [{units:98},{perCarton:1},{nonce:'ab'.repeat(32)}])assert.notDeepEqual(commitment(input),commitment({...input,...patch}));
});
function fixture(){
 const serviceBytes=sha('service'),program=base58(sha('program'));
 const s=Buffer.alloc(163),r=Buffer.alloc(120);
 sha('account:Service').copy(s,0,0,8);sha(wasm).copy(s,40);s.writeBigUInt64LE(42n,72);
 sha('account:Receipt').copy(r,0,0,8);serviceBytes.copy(r,8);sha('payer').copy(r,40);commitment(input).copy(r,72);
 r.writeBigUInt64LE(42n,104);r.writeBigUInt64LE(31n,112);
 return {program,service:base58(serviceBytes),digest:sha(wasm),request:input,accounts:[s,r].map(b=>({owner:program,executable:false,data:[b.toString('base64'),'base64']}))};
}
test('receipt returns original payer, price and slot',()=>assert.equal(verify(fixture()).slot,'31'));
test('reject altered service, request, module, program, missing receipt and mismatched price',()=>{
 for(const edit of [f=>f.service='bad',f=>f.request={...input,units:1},f=>f.digest=sha('other'),f=>f.accounts[1].owner='bad',f=>f.accounts[1]=null,
 f=>{const b=Buffer.from(f.accounts[1].data[0],'base64');b.writeBigUInt64LE(1n,104);f.accounts[1].data[0]=b.toString('base64');}]){
 const f=fixture();edit(f);assert.throws(()=>verify(f));}
});
