// Adapted from ItsNotAILABS/Senda src/lib/print-bars.ts and coin-pages.ts.
// No seeded prices, constructed candles or guessed missing OHLC.
import {readJupiterTokenMetrics} from './senda-token-metrics.mjs';
const mintPattern=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const validMint=x=>typeof x==='string'&&mintPattern.test(x);
const spans={'1':['minute',1,'1_MINUTE'],'5':['minute',5,'5_MINUTE'],'15':['minute',15,'15_MINUTE'],'60':['hour',1,'1_HOUR'],'240':['hour',4,'4_HOUR'],'1D':['day',1,'1_DAY']};
const num=x=>typeof x==='number'&&Number.isFinite(x)?x:null;
export function normalizeBars(rows,now=Date.now()){
 const map=new Map();
 for(const r of rows||[]){if(!Array.isArray(r)||r.length<5)continue;let [t,o,h,l,c,v]=r;
 if(typeof t!=='number'||!Number.isFinite(t))continue;t=Math.floor(t>1e12?t/1000:t);
 if(t<=0||t>Math.floor(now/1000)+60||[o,h,l,c].some(x=>num(x)===null||x<=0)||h<Math.max(o,c,l)||l>Math.min(o,c,h))continue;
 const b={time:t,open:o,high:h,low:l,close:c};if(num(v)!==null&&v>=0)b.volume=v;map.set(t,b);}
 return [...map.values()].sort((a,b)=>a.time-b.time).slice(-200);
}
export function tokenRow(r){if(!validMint(r?.id)||typeof r.symbol!=='string'||!r.symbol||r.symbol.length>40)return null;const m=readJupiterTokenMetrics(r);if(!m)return null;return {mint:r.id,symbol:r.symbol,name:typeof r.name==='string'?r.name.slice(0,120):r.symbol,decimals:Number.isInteger(r.decimals)&&r.decimals>=0&&r.decimals<=18?r.decimals:null,...m};}
async function json(url,request,key){const r=await request(url,{redirect:'error',signal:AbortSignal.timeout(7500),headers:{accept:'application/json',...(key?{'x-api-key':key}:{})}});if(!r.ok)throw Error('Provider HTTP '+r.status);return r.json();}
let cache=null;const chartCache=new Map();
export async function tokens({q='',page=0,request=fetch,key=process.env.JUPITER_API_KEY,now=Date.now()}={}){
 if(typeof q!=='string'||q.length>48||!Number.isInteger(page)||page<0||page>400)throw Error('Invalid search');
 const query=q.trim(),base=key?'https://api.jup.ag':'https://lite-api.jup.ag';
 let rows;if(!query&&cache&&request===fetch&&now-cache.at<60000)rows=cache.rows;else{
 const raw=await json(base+'/tokens/v2/'+(query?'search?query='+encodeURIComponent(query):'tag?query=verified'),request,key);if(!Array.isArray(raw))throw Error('Invalid token response');
 const seen=new Set();rows=raw.map(tokenRow).filter(x=>x&&!seen.has(x.mint)&&seen.add(x.mint)).sort((a,b)=>(b.liquidityUsd??-1)-(a.liquidityUsd??-1));if(!query&&request===fetch)cache={at:now,rows};}
 return {source:'Jupiter Tokens V2 / Senda catalog adapter',network:'mainnet-beta',observedAt:now,rows:rows.slice(page*24,page*24+24),total:rows.length,page,pages:Math.ceil(rows.length/24)};
}
export async function bars({mint,span='15',request=fetch,now=Date.now()}={}){
 if(!validMint(mint)||!Object.hasOwn(spans,span))throw Error('Invalid mint or interval');
 const k=mint+':'+span,cached=chartCache.get(k);if(request===fetch&&cached&&now-cached.observedAt<30000)return cached;
 const [unit,aggregate,interval]=spans[span];let pool=null,gecko=[],jup=[];
 try{const dex=await json('https://api.dexscreener.com/latest/dex/tokens/'+mint,request);const pair=(dex.pairs||[]).filter(p=>p.chainId==='solana'&&p.baseToken?.address===mint&&validMint(p.pairAddress)).sort((a,b)=>(b.liquidity?.usd||0)-(a.liquidity?.usd||0))[0];if(pair){pool=pair.pairAddress;const g=await json('https://api.geckoterminal.com/api/v2/networks/solana/pools/'+pool+'/ohlcv/'+unit+'?aggregate='+aggregate+'&limit=200&currency=usd&token=base',request);gecko=normalizeBars(g.data?.attributes?.ohlcv_list,now);}}catch{}
 if(gecko.length<2||!gecko.some(x=>x.volume>0))try{const j=await json('https://datapi.jup.ag/v2/charts/'+mint+'?interval='+interval+'&to='+Math.floor(now/60000)*60000+'&candles=160',request);jup=normalizeBars((j.candles||[]).map(x=>[x.time,x.open,x.high,x.low,x.close,x.volume]),now);}catch{}
 const useJup=jup.length>=2&&(gecko.length<2||jup.some(x=>x.volume>0)),rows=useJup?jup:gecko;
 if(rows.length<2)throw Error('No provider candle history available');
 const result={network:'mainnet-beta',mint,span,source:useJup?'jup-chart':'gecko-pool',pool:useJup?null:pool,observedAt:now,bars:rows};if(request===fetch){if(chartCache.size>=128)chartCache.delete(chartCache.keys().next().value);chartCache.set(k,result);}return result;
}
