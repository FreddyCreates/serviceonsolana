import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {base58} from '../runtime/contract.mjs';
import {decodePathAccount,readPathMarkets,PATH_SIZE} from '../trading/path-chain.mjs';
import {DEVNET_GENESIS} from '../runtime/devnet-guard.mjs';
const program=base58(Buffer.alloc(32,1)),market=base58(Buffer.alloc(32,2));
function fixture(){const b=Buffer.alloc(PATH_SIZE);createHash('sha256').update('account:PathMarket').digest().copy(b,0,0,8);b[136]=2;b.writeBigInt64LE(1234n,137);b.writeBigInt64LE(120n,145);b.writeUInt16LE(100,153);b.writeBigUInt64LE(50n,171);b.writeBigUInt64LE(50n,243);return {owner:program,executable:false,data:[b.toString('base64'),'base64']};}
test('decode finalized path wire layout, wrong owner and malformed accounting',()=>{const a=fixture(),r=decodePathAccount(a,program);assert.equal(r.mode,2);assert.equal(r.start,1234);assert.equal(r.total,'50');assert.throws(()=>decodePathAccount({...a,owner:market},program));const b=Buffer.from(a.data[0],'base64');b.writeBigUInt64LE(51n,243);assert.throws(()=>decodePathAccount({...a,data:[b.toString('base64'),'base64']},program));});
test('RPC rejects wrong cluster and verifies executable program before discovery',async()=>{const request=async(_,o)=>{const {method}=JSON.parse(o.body);const result=method==='getGenesisHash'?DEVNET_GENESIS:method==='getAccountInfo'?{value:{executable:true}}:{context:{slot:42},value:[{pubkey:market,account:fixture()}]};return {ok:true,json:async()=>({result})};};assert.equal((await readPathMarkets({program,request})).markets[0].address,market);await assert.rejects(readPathMarkets({program,request:async()=>({ok:true,json:async()=>({result:'wrong'})})}));});
