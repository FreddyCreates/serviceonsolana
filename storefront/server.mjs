import http from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {tradingRoutes} from '../trading/routes.mjs';
import {catalog,runTool} from './tools.mjs';
const assets=new Map([['/', ['index.html','text/html; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],['/trade',['trade.html','text/html; charset=utf-8']],['/paths',['paths.html','text/html; charset=utf-8']],['/paths.js',['paths.js','text/javascript; charset=utf-8']],['/trade.js',['trade.js','text/javascript; charset=utf-8']],['/trade.css',['trade.css','text/css; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']]].map(([route,[file,type]])=>[route,{type,bytes:readFileSync(new URL(file,import.meta.url))}]));
const browserBundle=new URL('path-wallet.bundle.js',import.meta.url);
if(existsSync(browserBundle))assets.set('/path-wallet.bundle.js',{type:'text/javascript; charset=utf-8',bytes:readFileSync(browserBundle)});
export function createServer({paidRuntime=process.env.PAID_RUNTIME_URL,socialRoot=process.env.SOCIAL_DATA_DIR,socialDomain=process.env.SOCIAL_DOMAIN,request=fetch}={}){
 const upstream=paidRuntime?new URL(paidRuntime):null;
 if(upstream&&(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password||upstream.search||upstream.hash))throw Error('Invalid paid runtime URL');
 const trading=tradingRoutes({root:socialRoot,domain:socialDomain,request});
 let active=0;
 const server=http.createServer(async(req,res)=>{
  res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','no-referrer');res.setHeader('cache-control','no-store');res.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.devnet.solana.com wss://api.devnet.solana.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  const send=(status,value)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
  if(req.method==='GET'&&req.url==='/health')return send(200,{status:'ok',walletBundle:assets.has('/path-wallet.bundle.js')});
  if(await trading.handle(req,res))return;
  if(req.method==='GET'&&assets.has(req.url)){const a=assets.get(req.url);res.writeHead(200,{'content-type':a.type});return res.end(a.bytes);}
  if(req.method==='GET'&&req.url==='/api/catalog')return send(200,{services:catalog,mode:'free',walletRequired:false});
  if(req.method==='GET'&&req.url==='/api/paid-services'){
   if(!upstream)return send(503,{error:'Paid runtime not configured'});
   if(active>=8)return send(503,{error:'Busy'});active++;
   try{const r=await fetch(new URL('/v1/services',upstream),{signal:AbortSignal.timeout(4000),redirect:'error'});if(!r.ok)throw Error('Unavailable');const body=await r.json();if(!Array.isArray(body)||body.length>100)throw Error('Invalid registry');return send(200,{services:body.map(x=>({service:x.service,sha256:x.sha256,abi:x.abi})),verification:'runtime configured registry; not independently chain verified'});}catch{return send(503,{error:'Paid runtime unavailable'});}finally{active--;}
  }
  const match=req.url?.match(/^\/api\/tools\/([a-z]+)\/run$/);
  if(req.method!=='POST'||!match||!catalog.some(x=>x.id===match[1]))return send(404,{error:'Not found'});
  if(active>=8)return send(503,{error:'Busy'});active++;
  try{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>16384){res.setHeader('connection','close');return send(413,{error:'Request too large'});}chunks.push(chunk);}
   const result=runTool(match[1],JSON.parse(Buffer.concat(chunks)));return send(200,{service:match[1],mode:'free',result});
  }catch{return send(400,{error:'Invalid input for this service'});}finally{active--;}
 });server.once('close',()=>trading.close());server.requestTimeout=10000;server.headersTimeout=5000;return server;
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href)createServer().listen(Number(process.env.PORT||8080),'0.0.0.0');
