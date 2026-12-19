import test from 'node:test';
import assert from 'node:assert/strict';
import {PublicKey} from '@solana/web3.js';
import {makeMarketPortable} from '../api/market-portable.mjs';
import {PROGRAM,COLLATERAL,DEVNET_GENESIS,PUBLIC_ORIGIN,PortableError,
 describeMarket,readPortableMarket} from '../runtime/predict-portable.mjs';
const MARKET='696BPzRkYqdcLrgSRfeRZGrrEbbRhLSDbKS7nmDXxah';
const SNAP={network:'devnet',program:PROGRAM,collateralMint:COLLATERAL,market:{
 address:MARKET,name:'<script>alert(1)</script>\" & market',authority:MARKET,endTs:1800000000,state:'open',resolved:false,winningSide:null,
}};
async function run(query,{method='GET',read=async()=>SNAP,qr}={}){
 const h=makeMarketPortable({read,qr});
 const out={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.statusCode=n;return this;},send(s){this.body=s;return this;},end(){return this;}};
 return h({query,method},out);
}
test('X card is server-rendered, escaped and pinned to the canonical public host',async()=>{
 const r=await run({mode:'page',market:MARKET});
 assert.equal(r.statusCode,200);
 assert.match(r.body,/twitter:card" content="summary_large_image/);
 assert.equal(r.body.includes('<script>alert'),false);
 assert.match(r.body,/&lt;script&gt;/);
 assert.ok(r.body.includes(PUBLIC_ORIGIN+'/m/'+MARKET));
 assert.match(r.body,/Open market in Arena/);
 assert.match(r.headers['Content-Security-Policy'],/frame-ancestors 'none'/);
});
test('embed is presentation only; opens a new top-level tab',async()=>{
 const r=await run({mode:'embed',market:MARKET});
 assert.match(r.headers['Content-Security-Policy'],/frame-ancestors https:/);
 assert.match(r.headers['Content-Security-Policy'],/form-action 'none'/);
 assert.equal(r.headers['X-Frame-Options'],undefined);
 assert.match(r.body,/target="_blank" rel="noopener noreferrer"/);
 assert.doesNotMatch(r.body,/<script\b|<form\b|\/arena\?market=/);
});
test('QR encodes exactly the market permalink even with extra request input',async()=>{
 let value;
 const r=await run({mode:'qr',market:MARKET,url:'https://untrusted.invalid'},{
  qr:async input=>(value=input,Buffer.from('proof')),
 });
 assert.equal(r.headers['Content-Type'],'image/png');
 assert.equal(value,PUBLIC_ORIGIN+'/m/'+MARKET);
});
test('invalid addresses stop before RPC, writes and stale data are rejected',async()=>{
 const r=await run({mode:'page',market:[MARKET]},{read:async()=>assert.fail()});
 assert.equal(r.statusCode,400);
 const post=await run({mode:'embed',market:MARKET},{method:'POST',read:async()=>assert.fail()});
 assert.equal(post.statusCode,405);
 const missing=await run({mode:'page',market:MARKET},{read:async()=>{throw new PortableError(503,'Market unavailable');}});
 assert.equal(missing.statusCode,503);
 assert.equal(missing.headers['Cache-Control'],'no-store');
 assert.doesNotMatch(missing.body,/twitter:card|Review in wallet/);
});
test('latest data must be on devnet and owned by the exact PM program',async()=>{
 await assert.rejects(()=>readPortableMarket(MARKET,{connection:{getGenesisHash:async()=> 'not-devnet'}}),/Verified devnet/);
 await assert.rejects(()=>readPortableMarket(MARKET,{connection:{getGenesisHash:async()=>DEVNET_GENESIS,getAccountInfo:async()=>({owner:new PublicKey(MARKET)})}}),/not found/);
 const m={name:Buffer.from(' One \u202e question '),endTs:42,resolved:false,
  authority:new PublicKey(MARKET),collateralMint:new PublicKey(COLLATERAL)};
 const a=describeMarket(MARKET,m,42);
 assert.equal(a.market.state,'closed');
 assert.equal(a.market.name,'One question');
 assert.equal(a.market.winningSide,null);
});
