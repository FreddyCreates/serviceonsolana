import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyDeployment} from '../scripts/verify-devnet.mjs';
const program='5VyTFCQei51Tbuxd6x5wYbC1writ7pxDzMgbd6K1nARJ',signature='1'.repeat(64),loader='BPFLoaderUpgradeab1e11111111111111111111111';
const result={getGenesisHash:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',getAccountInfo:{context:{slot:110},value:{executable:true,owner:loader}},getSignatureStatuses:{value:[{slot:100,err:null,confirmationStatus:'finalized'}]},getTransaction:{slot:100,meta:{err:null},transaction:{message:{accountKeys:[{pubkey:program}],instructions:[{programId:loader}]}}}};
const run=patch=>verifyDeployment({program,signature,rpc:'https://example.test',request:async(_,o)=>({ok:true,json:async()=>({result:({...result,...patch})[JSON.parse(o.body).method]})})});
test('deployment evidence requires executable account and finalized loader interaction',async()=>{assert.equal((await run({})).slot,100);await assert.rejects(run({getGenesisHash:'wrong'}));await assert.rejects(run({getAccountInfo:{context:{slot:110},value:{executable:false,owner:loader}}}));await assert.rejects(run({getSignatureStatuses:{value:[{slot:100,err:null,confirmationStatus:'confirmed'}]}}));await assert.rejects(run({getTransaction:{...result.getTransaction,transaction:{message:{accountKeys:[{pubkey:program}],instructions:[]}}}}));});
