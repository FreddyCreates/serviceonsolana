import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {base58} from '../runtime/contract.mjs';
import {canonicalIdea,openSocial} from '../trading/social.mjs';
import {perpBook,reviewCopy} from '../trading/markets.mjs';
test('signed ideas persist, replay is idempotent, tampered and wrong-domain posts fail',()=>{
 const root=mkdtempSync(join(tmpdir(),'social-')),domain='services.test',now=Date.now(),{publicKey,privateKey}=generateKeyPairSync('ed25519');
 const idea={author:base58(publicKey.export({format:'der',type:'spki'}).subarray(-32)),network:'devnet',kind:'perps',market:'SOL-PERP',side:'long',thesis:'Testing signed opinions only.',createdAt:now,nonce:randomBytes(16).toString('hex')};
 const sig=sign(null,Buffer.from(canonicalIdea(idea,domain,now)),privateKey).toString('base64');let store;
 try{store=openSocial(root,domain);const first=store.publish(idea,sig,now);assert.equal(first.classification,'signed-idea-not-trade');assert.equal(store.publish(idea,sig,now).id,first.id);assert.throws(()=>store.publish({...idea,side:'short'},sig,now));assert.throws(()=>store.publish(idea,sig,now+300001));store.close();store=openSocial(root,domain);assert.equal(store.feed(idea.author).length,1);assert.equal(store.feed()[0].id,first.id);}finally{store?.close();rmSync(root,{recursive:true,force:true});}
});
test('perp book validates source timestamp, market and oracle',async()=>{
 const now=Date.now(),fixture={marketName:'SOL-PERP',marketType:'perp',slot:100,ts:now,markPrice:'100000000',oracleData:{price:'100000000',hasSufficientNumberOfDataPoints:true},bids:[{price:'99900000',size:'1000000000'}],asks:[]};
 const request=async()=>({ok:true,json:async()=>fixture});
 assert.equal((await perpBook('SOL-PERP',{now,request})).bids[0].priceMicro,'99900000');
 await assert.rejects(perpBook('SOL-PERP',{now:now+31000,request}));
 await assert.rejects(perpBook('BTC-PERP',{now,request}));
});
test('copy review requires independent exposure cap, fully funded predictions and integer units',()=>{
 const p={kind:'perps',side:'long',market:'SOL-PERP',network:'devnet',budgetMicro:'100000000',notionalMicro:'200000000',limitPriceMicro:'100000000',maxLeverageBps:20000};
 assert.equal(reviewCopy(p).quantityNano,'2000000000');assert.equal(reviewCopy(p).status,'review-only-not-an-order');assert.throws(()=>reviewCopy({...p,notionalMicro:'200000001'}));
 assert.throws(()=>reviewCopy({...p,kind:'prediction',side:'yes',limitPriceMicro:'500000'}));
 assert.equal(reviewCopy({...p,kind:'prediction',side:'yes',budgetMicro:'100000000',notionalMicro:'100000000',limitPriceMicro:'500000',maxLeverageBps:10000}).quantityNano,'200000000000');
});
