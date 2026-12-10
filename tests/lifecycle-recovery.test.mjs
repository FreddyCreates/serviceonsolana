import test from 'node:test';
import assert from 'node:assert/strict';
import {config,derive,hash,verifyData,recoveryBarrier,orderedHistory,verifyMessage,STEPS} from '../runtime/lifecycle-recovery.mjs';
const env={DEVNET_CERTIFY:'YES',CERT_AUTHORIZE:'CERTIFY_DEVNET_ONLY',ANCHOR_PROVIDER_URL:'https://api.devnet.solana.com',CERT_RUN_ID:'a'.repeat(32),CERT_IDL_SHA256:'b'.repeat(64),CERT_PROGRAMDATA_SHA256:'c'.repeat(64),CERT_PROGRAM:'1'.repeat(32),CERT_WALLET:'2'.repeat(32),CERT_DEPLOY_SIGNATURE:'3'.repeat(88),CERT_START_UNIX:'1800000000',CERT_START_SLOT:'123'};
test('two independent authorizations, exact RPC and pinned bounds',()=>{
 assert.equal(config(env).startSlot,123);
 for(const e of [{DEVNET_CERTIFY:''},{CERT_AUTHORIZE:'YES'},{ANCHOR_PROVIDER_URL:'https://api.mainnet-beta.solana.com'},{CERT_IDL_SHA256:'x'},{CERT_START_SLOT:'1e3'},{CERT_RUN_ID:'../bad'},{CERT_START_UNIX:'Infinity'}])assert.throws(()=>config({...env,...e}));
});
test('actors reproducible and domain separated without public secret',()=>{
 const key=Buffer.alloc(64,7),id=env.CERT_RUN_ID;
 assert.deepEqual(derive(key,id,'backer'),derive(key,id,'backer'));
 assert.notDeepEqual(derive(key,id,'backer'),derive(key,id,'payer'));
 assert.notDeepEqual(derive(key,id,'backer'),derive(key,'b'.repeat(32),'backer'));
 assert.throws(()=>derive(key,id,'other'));
});
test('ProgramData pins both deploy slot and bytes',()=>{
 const d=Buffer.alloc(50);d.writeUInt32LE(3);d.writeBigUInt64LE(42n,4);
 verifyData(d,42,hash(d));
 assert.throws(()=>verifyData(d,43,hash(d)));
 const h=hash(d);d[49]=1;assert.throws(()=>verifyData(d,42,h));
});
test('barrier requires finalized height strictly past last validity',async()=>{
 const heights=[100,150,151];let pauses=0;
 await recoveryBarrier({getLatestBlockhash:async()=>({lastValidBlockHeight:150}),getBlockHeight:async c=>{assert.equal(c,'finalized');return heights.shift();}},{pause:async()=>{pauses++;},limit:3});
 assert.equal(pauses,2);
 await assert.rejects(recoveryBarrier({getLatestBlockhash:async()=>({lastValidBlockHeight:150}),getBlockHeight:async()=>150},{pause:async()=>{},limit:2}));
});
const row=(signature,slot=123)=>({signature,slot,err:null,confirmationStatus:'finalized'});
test('recovery history ordered, bounded, successful and unique',()=>{
 assert.deepEqual(orderedHistory([row('b',124),row('a')],123).map(r=>r.signature),['a','b']);
 assert.deepEqual(orderedHistory([],123),[]);
 for(const rows of [[row('a',122)],[row('a'),row('a')],[{...row('a'),err:{InstructionError:[]}}],[{...row('a'),confirmationStatus:'confirmed'}],Array.from({length:STEPS.length+1},(_,i)=>row(String(i)))])assert.throws(()=>orderedHistory(rows,123));
});
test('message mismatch, wrong slot, failed or absent transaction fail closed',()=>{
 const expected={compileMessage:()=>({serialize:()=>Buffer.from('exact')})};
 const actual={slot:123,meta:{err:null},transaction:{signatures:['sig'],message:{version:'legacy',recentBlockhash:'hash',serialize:()=>Buffer.from('exact')}}};
 const status={slot:123,signature:'sig'};
 verifyMessage(expected,actual,status);assert.equal(expected.recentBlockhash,'hash');
 assert.throws(()=>verifyMessage(expected,null,status));
 assert.throws(()=>verifyMessage(expected,{...actual,slot:124},status));
 assert.throws(()=>verifyMessage(expected,{...actual,meta:{err:'failed'}},status));
 assert.throws(()=>verifyMessage(expected,{...actual,transaction:{...actual.transaction,message:{...actual.transaction.message,serialize:()=>Buffer.from('different')}}},status));
});
