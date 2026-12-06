import {predictionEvents} from '../wallet/market-data.mjs';
const allowed=new Set(['SOL-PERP','BTC-PERP','ETH-PERP','HYPE-PERP']);
const raw=v=>typeof v==='string'&&/^[0-9]{1,24}$/.test(v);
export async function perpBook(symbol,{request=fetch,now=Date.now()}={}){
 if(!allowed.has(symbol))throw Error('Unsupported symbol');
 const response=await request('https://dlob.velocity.exchange/l2?'+new URLSearchParams({marketName:symbol,depth:'12',includeIndicative:'false'}),{redirect:'error',signal:AbortSignal.timeout(6000)});
 if(!response.ok)throw Error('Perpetuals venue unavailable');
 const b=await response.json();
 if(b.marketName!==symbol||b.marketType!=='perp'||!Number.isSafeInteger(b.slot)||!Number.isSafeInteger(b.ts)||Math.abs(now-b.ts)>30000||!raw(b.markPrice)||!raw(b.oracleData?.price)||b.oracleData.hasSufficientNumberOfDataPoints!==true||BigInt(b.oracleData.price)===0n)throw Error('Stale or invalid book');
 function levels(rows){if(!Array.isArray(rows)||rows.length>100)throw Error('Invalid depth');return rows.slice(0,12).map(x=>{if(!raw(x.price)||!raw(x.size)||BigInt(x.price)===0n)throw Error('Invalid level');return {priceMicro:x.price,sizeNano:x.size};});}
 return {network:'mainnet-beta',venue:'velocity-dlob',symbol,sourceTimestamp:b.ts,slot:b.slot,markPriceMicro:b.markPrice,oraclePriceMicro:b.oracleData.price,bids:levels(b.bids),asks:levels(b.asks),executable:false};
}
export async function predictions(options={}){
 const p=await predictionEvents(options);
 return {...p,events:p.events.slice(0,10),executable:false};
}
// Copy review is sizing arithmetic, not execution or a margin/liquidation model.
export function reviewCopy({kind,side,budgetMicro,notionalMicro,maxLeverageBps,limitPriceMicro,market,network}){
 const u=(x)=>{if(typeof x!=='string'||!/^[1-9][0-9]{0,14}$/.test(x))throw Error('Use positive integer micro-units');return BigInt(x);};
 if(!['perps','prediction'].includes(kind)||!(kind==='perps'?['long','short']:['yes','no']).includes(side)||!['devnet','mainnet-beta'].includes(network)||typeof market!=='string'||!market.trim()||market.length>120||!Number.isInteger(maxLeverageBps)||maxLeverageBps<10000||maxLeverageBps>30000)throw Error('Invalid copy review');
 const budget=u(budgetMicro),notional=u(notionalMicro),price=u(limitPriceMicro);
 if(kind==='prediction'&&(maxLeverageBps!==10000||notional>budget||price>1000000n))throw Error('Prediction must be fully funded; price <= 1');
 if(notional*10000n>budget*BigInt(maxLeverageBps))throw Error('Exposure exceeds personal cap');
 return {kind,side,market,network,budgetMicro,notionalMicro,limitPriceMicro,maxLeverageBps,quantityNano:(notional*1000000000n/price).toString(),status:'review-only-not-an-order',warning:kind==='perps'?'Leverage can cause liquidation; venue margin, funding, fees and positions must be checked before any execution.':'Outcome tokens can lose their entire value; verify resolution and fees.'};
}
