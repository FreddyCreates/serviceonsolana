// Invoked by anchor test with a funded local validator wallet.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {sha,verify,commitment} from '../runtime/contract.mjs';
const run=(...args)=>JSON.parse(execFileSync(process.execPath,['client/cli.mjs',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const now=Math.floor(Date.now()/1000);
const {service}=run('register','500','100000',String(now+600),String(now+1200),'500','1500');
run('predict',service,'yes','100');
run('fund',service,'100000');
run('release',service);
assert.throws(()=>run('release',service));
const nonce=randomBytes(32).toString('hex');
const paid=run('pay',service,'97','8',nonce);
assert.throws(()=>run('pay',service,'97','8',nonce));
const rpc=async(method,params)=>(await (await fetch(process.env.ANCHOR_PROVIDER_URL,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})
})).json()).result;
const snapshot=await rpc('getMultipleAccounts',[[service,paid.receipt],{encoding:'base64',commitment:'finalized'}]);
const digest=sha(fs.readFileSync('runtime/cartons.wasm'));
const program=JSON.parse(fs.readFileSync('target/idl/service_stake.json')).address;
assert.equal(verify({accounts:snapshot.value,service,program,digest,request:paid}).lamports,'500');
assert.equal(commitment(paid).length,32);
run('claim',service);
run('fees',service);
assert.throws(()=>run('claim',service));
assert.throws(()=>run('settle',service));
console.log('Local validator verified service',service,'receipt',paid.signature);

await import('./artifact-registry.validator.mjs');

await import('./compute-fabric.validator.mjs');
