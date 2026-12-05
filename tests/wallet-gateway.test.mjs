import test from 'node:test';
import assert from 'node:assert/strict';
import {createTransakSession} from '../wallet/ramps.mjs';
import {predictionEvents,swapQuote} from '../wallet/market-data.mjs';
import {authorizeTrade,PM_PROGRAM,PM_DEVNET_MINT} from '../wallet/agent-trade-policy.mjs';
const wallet={network:'mainnet-beta',address:PM_PROGRAM};
const config={wallet,userIp:'192.0.2.1',orderId:'order-1234',apiKey:'fixture',accessToken:'fixture',referrerDomain:'example.com'};
test('on-ramp locks destination, asset and network; fails closed on invalid session',async()=>{
 let seen;
 const r=await createTransakSession(config,async(url,opt)=>{seen={url,...JSON.parse(opt.body)};return {ok:true,json:async()=>({data:{widgetUrl:'https://global-stg.transak.com?sessionId=fixture'}})}});
 assert.equal(seen.widgetParams.walletAddress,wallet.address);assert.equal(seen.widgetParams.disableWalletAddressForm,true);assert.equal(seen.widgetParams.network,'solana');assert.equal(r.state,'checkout-created-not-funded');
 await assert.rejects(createTransakSession({...config,wallet:{...wallet,network:'devnet'}},async()=>{throw Error('must not call');}));
 await assert.rejects(createTransakSession(config,async()=>({ok:true,json:async()=>({data:{widgetUrl:'https://evil.example?sessionId=x'}})})));
});
test('Jupiter read-only adapter validates responses and never executes',async()=>{
 const r=await swapQuote({inputMint:PM_PROGRAM,outputMint:PM_DEVNET_MINT,amount:'10',request:async()=>({ok:true,json:async()=>({inAmount:'10',outAmount:'20',transaction:null})})});
 assert.equal(r.executable,false);assert.equal(r.outAmount,'20');
 await assert.rejects(predictionEvents({request:async()=>({ok:false,status:429})}));
});
test('one-shot agent policy denies excess spend, different market, side, expiry or weaker minimum',()=>{
 const p={schema:'services/agent-trade-policy/v1',network:'devnet',venue:'pm-amm',wallet:PM_PROGRAM,market:PM_DEVNET_MINT,direction:'usdcToYes',maxInputMicro:5000000,minOutputMicro:1000000,expires:100,operationId:'trade-1234',maxFeeLamports:10000};
 const i={market:p.market,direction:p.direction,amountMicro:4000000,minOutputMicro:1000000,operationId:p.operationId};
 const ctx={wallet:p.wallet,now:99};assert.equal(authorizeTrade(p,i,ctx).amountMicro,4000000);
 for(const bad of [{amountMicro:5000001},{minOutputMicro:999999},{market:PM_PROGRAM},{direction:'usdcToNo'},{operationId:'trade-5678'}])assert.throws(()=>authorizeTrade(p,{...i,...bad},ctx));
 assert.throws(()=>authorizeTrade(p,i,{...ctx,now:100}));assert.throws(()=>authorizeTrade({...p,network:'mainnet-beta'},i,ctx));
});
