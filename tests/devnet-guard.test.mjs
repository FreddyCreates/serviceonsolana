import test from 'node:test';
import assert from 'node:assert/strict';
import {DEVNET_GENESIS,assertDevnet,finalizedEvidence} from '../runtime/devnet-guard.mjs';
test('devnet guard rejects other clusters and unavailable RPC',async()=>{
 assert.equal(await assertDevnet({getGenesisHash:async()=>DEVNET_GENESIS}),DEVNET_GENESIS);
 await assert.rejects(assertDevnet({getGenesisHash:async()=>'mainnet'}),/Refusing write/);
 await assert.rejects(assertDevnet({getGenesisHash:async()=>{throw Error('offline');}}),/offline/);
});
test('only finalized successful transactions generate evidence',async()=>{
 const rpc=status=>({getSignatureStatuses:async()=>({value:[status]})});
 assert.equal((await finalizedEvidence(rpc({confirmationStatus:'finalized',slot:10,err:null}),'sig')).slot,10);
 for(const s of [null,{confirmationStatus:'confirmed',slot:10,err:null},{confirmationStatus:'finalized',slot:10,err:{InstructionError:[0,'Custom']}}])await assert.rejects(finalizedEvidence(rpc(s),'sig'));
});
