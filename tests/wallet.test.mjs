import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WalletVault,unlock,addressFromSeed} from '../wallet/vault.mjs';
import {verifyNetwork,networks,transferAmount,classify} from '../wallet/network.mjs';
test('stable provision, independent backup, restore and tamper rejection',()=>{
 const dir=mkdtempSync(join(tmpdir(),'services-wallet-test-')),pass=Buffer.from('fixture-passphrase-not-for-use');
 try{const root=join(dir,'vault'),backupDir=join(dir,'backup'),recovery=join(dir,'recovery');mkdirSync(backupDir,{mode:0o700});
 const v=new WalletVault(root),a=v.provision('devnet','agent-a',pass);
 assert.deepEqual(new WalletVault(root).provision('devnet','agent-a',pass),a);
 assert.deepEqual(v.attach('devnet','agent-a',a.address,pass),a);
 assert.throws(()=>v.attach('devnet','agent-a','11111111111111111111111111111111',pass),/mismatch/);
 assert.throws(()=>new WalletVault(join(dir,'empty')).attach('devnet','agent-a',a.address,pass),/ENOENT/);
 assert.notEqual(v.provision('mainnet-beta','agent-a',pass).address,a.address);
 const backup=join(backupDir,'wallet.json');v.backup('devnet','agent-a',pass,backup);
 const restored=new WalletVault(recovery);assert.deepEqual(restored.restore(backup,pass),a);
 const seed=restored.verifiedSeed('devnet','agent-a',pass,backup);assert.equal(addressFromSeed(seed),a.address);seed.fill(0);
 assert.throws(()=>v.provision('devnet','agent-a',Buffer.from('wrong-password-fixture')));
 assert.throws(()=>v.verifiedSeed('devnet','agent-a',pass,v.path('devnet','agent-a')));
 const modified=JSON.parse(readFileSync(backup));modified.address='11111111111111111111111111111111';assert.throws(()=>unlock(modified,pass));
 assert.throws(()=>v.provision('devnet','../bad',pass));
 const conflict=new WalletVault(join(dir,'conflict'));conflict.provision('devnet','agent-a',pass);assert.throws(()=>conflict.restore(backup,pass),/overwrite/);
 }finally{pass.fill(0);rmSync(dir,{recursive:true,force:true});}
});
test('network, amounts and ambiguous transaction reconciliation',async()=>{
 await verifyNetwork({getGenesisHash:async()=>networks.devnet.genesis},'devnet');
 await assert.rejects(verifyNetwork({getGenesisHash:async()=>networks.devnet.genesis},'mainnet-beta'));
 assert.equal(transferAmount('123'),123n);for(const x of ['0','-1','1.5','1e9','9007199254740992'])assert.throws(()=>transferAmount(x));
 assert.equal(classify(null,100,99),'expired-unresolved');assert.equal(classify(null,99,99),'pending-unknown');
 assert.equal(classify({confirmationStatus:'confirmed',err:null},100,99),'pending');
 assert.equal(classify({confirmationStatus:'finalized',err:null},100,99),'finalized');
 assert.equal(classify({confirmationStatus:'finalized',err:{}},100,99),'failed-finalized');
});
