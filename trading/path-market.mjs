const u=(x,zero=false)=>{if(typeof x!=='string'||!/^(0|[1-9]\d{0,19})$/.test(x)||BigInt(x)>18446744073709551615n||(!zero&&x==='0'))throw Error('Expected bounded unsigned integer string');return BigInt(x);};
export const outcomes=mode=>mode==='trajectory'?['Down / Down','Down / Flat','Down / Up','Flat / Down','Flat / Flat','Flat / Up','Up / Down','Up / Flat','Up / Up']:mode==='barrier'?['Lower first','Upper first','Neither observed']:null;
export function evaluatePath({mode,samples,bandBps=0,lower='0',upper='0'}){
 const labels=outcomes(mode);if(!labels||!Array.isArray(samples)||samples.length!==3)throw Error('Three checkpoint values required');
 const s=samples.map(x=>u(x));let winner;
 if(mode==='trajectory'){
  if(!Number.isInteger(bandBps)||bandBps<1||bandBps>5000||lower!=='0'||upper!=='0')throw Error('Invalid trajectory band');
  const leg=(a,b)=>b*10000n<=a*(10000n-BigInt(bandBps))?0:b*10000n>=a*(10000n+BigInt(bandBps))?2:1;
  winner=3*leg(s[0],s[1])+leg(s[1],s[2]);
 }else{
  const l=u(lower),h=u(upper);if(l>=h||bandBps!==0)throw Error('Invalid barriers');
  winner=2;for(const x of s){if(x<=l){winner=0;break;}if(x>=h){winner=1;break;}}
 }
 return {mode,winner,label:labels[winner],outcomes:labels,status:'hypothetical-checkpoint-evaluation',observation:'sampled checkpoints only; no continuous barrier guarantee'};
}
export function poolPreview({mode,pools,stakes,winner,voided=false}){
 const labels=outcomes(mode);if(!labels||!Array.isArray(pools)||!Array.isArray(stakes)||pools.length!==labels.length||stakes.length!==labels.length||!Number.isInteger(winner)||winner<0||winner>=labels.length||typeof voided!=='boolean')throw Error('Invalid pool');
 const p=pools.map(x=>u(x,true)),s=stakes.map(x=>u(x,true));if(s.some((x,i)=>x>p[i]))throw Error('Position exceeds pool');
 const total=p.reduce((a,b)=>a+b,0n);if(total>18446744073709551615n)throw Error('Pool overflow');
 const refund=voided||p[winner]===0n;
 return {total:total.toString(),payout:(refund?s.reduce((a,b)=>a+b,0n):total*s[winner]/p[winner]).toString(),refund,status:'illustrative-pool-not-a-quote'};
}
export function planPerpPath({symbol,side,entryMicro,targetMicro,stopMicro,budgetMicro,maxNotionalMicro}){
 if(!['SOL-PERP','BTC-PERP','ETH-PERP','HYPE-PERP'].includes(symbol)||!['long','short'].includes(side))throw Error('Invalid market');
 const e=u(entryMicro),t=u(targetMicro),s=u(stopMicro),b=u(budgetMicro),n=u(maxNotionalMicro);
 if(side==='long' ? !(s<e&&e<t) : !(t<e&&e<s))throw Error('Stop and target must bracket entry');
 if(n>b*3n)throw Error('Exposure exceeds 3x planning cap');
 const diff=side==='long'?e-s:s-e, gain=side==='long'?t-e:e-t;
 return {symbol,side,entryMicro,targetMicro,stopMicro,budgetMicro,maxNotionalMicro,illustrativeStopLossMicro:(n*diff/e).toString(),illustrativeTargetGainMicro:(n*gain/e).toString(),state:'plan-only',warning:'Not an order; gap, funding, fees, margin, slippage and liquidation can exceed illustrative stop loss.'};
}
