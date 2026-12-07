import {readPathMarkets} from './path-chain.mjs';
import {evaluatePath,poolPreview,planPerpPath} from './path-market.mjs';
import {openSocial} from './social.mjs';
import {perpBook,predictions,reviewCopy} from './markets.mjs';
export function tradingRoutes({root,domain,request=fetch}={}){
 const social=root&&domain?openSocial(root,domain):null;
 let active=0;
 const cache=new Map();
 async function cached(key,fn){const x=cache.get(key);if(x&&Date.now()-x.at<5000)return x.value;const value=await fn();cache.set(key,{at:Date.now(),value});return value;}
 async function handle(req,res){
  const url=new URL(req.url,'http://local');
  if(!url.pathname.startsWith('/api/trading/'))return false;
  const send=(code,data)=>{res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data));return true;};
  if(active>=12)return send(503,{error:'Trading gateway busy'});active++;
  try{
   if(req.method==='GET'&&url.pathname==='/api/trading/path-markets'){try{return send(200,await cached('path-markets',()=>readPathMarkets({program:process.env.PATH_PROGRAM_ID,rpc:process.env.PATH_RPC_URL,request})));}catch{return send(503,{error:'Devnet path program or RPC unavailable; no synthetic markets'});}}
   if(req.method==='GET'&&url.pathname==='/api/trading/config')return send(200,{socialEnabled:!!social,domain:domain||null,mode:'review-only; no financial signing in browser'});
   if(req.method==='GET'&&url.pathname==='/api/trading/feed'){if(!social)return send(503,{error:'Social store not configured'});return send(200,{ideas:social.feed(url.searchParams.get('author')||undefined)});}
   if(req.method==='GET'&&url.pathname==='/api/trading/perps'){const s=url.searchParams.get('symbol');try{return send(200,await cached('perp:'+s,()=>perpBook(s,{request})));}catch{return send(503,{error:'No fresh venue book'});}}
   if(req.method==='GET'&&url.pathname==='/api/trading/predictions'){try{return send(200,await cached('predictions',()=>predictions({apiKey:process.env.JUPITER_API_KEY,request})));}catch{return send(503,{error:'Prediction data unavailable'});}}
   if(req.method==='POST'&&['/api/trading/ideas','/api/trading/review','/api/trading/path','/api/trading/path-pool','/api/trading/perp-path'].includes(url.pathname)){
    let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>8192){res.setHeader('connection','close');return send(413,{error:'Request too large'});}chunks.push(c);}
    const body=JSON.parse(Buffer.concat(chunks));
    if(url.pathname.endsWith('/path'))return send(200,evaluatePath(body));
    if(url.pathname.endsWith('/path-pool'))return send(200,poolPreview(body));
    if(url.pathname.endsWith('/perp-path'))return send(200,planPerpPath(body));
    if(url.pathname.endsWith('/review'))return send(200,reviewCopy(body));
    if(!social)return send(503,{error:'Social store not configured'});
    return send(201,social.publish(body.idea,body.signature));
   }
   return send(404,{error:'Unknown trading route'});
  }catch{return send(400,{error:'Invalid request, signature, rate limit or policy'});}finally{active--;}
 }
 return {handle,close:()=>social?.close()};
}
