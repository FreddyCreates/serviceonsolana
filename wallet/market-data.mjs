import {address} from '../runtime/portable.mjs';
async function get(path,apiKey,request){
 const res=await request('https://api.jup.ag'+path,{headers:apiKey?{'x-api-key':apiKey}:{},redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw Error('Jupiter unavailable: HTTP '+res.status);
 return res.json();
}
export async function predictionEvents({apiKey,request=fetch}={}){
 const body=await get('/prediction/v1/events?filter=trending&includeMarkets=true&start=0&end=10',apiKey,request);
 if(!Array.isArray(body.data))throw Error('Invalid Jupiter market response');
 return {venue:'jupiter-prediction',network:'mainnet-beta',observedAt:new Date().toISOString(),events:body.data};
}
export async function swapQuote({inputMint,outputMint,amount,apiKey,request=fetch}){
 if(!address(inputMint)||!address(outputMint)||inputMint===outputMint||typeof amount!=='string'||!/^[1-9][0-9]{0,19}$/.test(amount)||BigInt(amount)>18446744073709551615n)throw Error('Invalid quote request');
 const qs=new URLSearchParams({inputMint,outputMint,amount});
 const q=await get('/swap/v2/order?'+qs,apiKey,request);
 if(q.inAmount!==amount||typeof q.outAmount!=='string'||!/^[1-9][0-9]*$/.test(q.outAmount)||q.transaction)throw Error('Invalid quote-only response');
 return {venue:'jupiter-swap',network:'mainnet-beta',observedAt:new Date().toISOString(),inputMint,outputMint,inAmount:q.inAmount,outAmount:q.outAmount,router:q.router,feeBps:q.feeBps,executable:false};
}
