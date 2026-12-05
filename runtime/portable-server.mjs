import http from 'node:http';
import {readFileSync} from 'node:fs';
import {sha} from './contract.mjs';
import {ABI,address,requestHash,verifyPortable,execute} from './portable.mjs';
const {PROGRAM_ID:program,SOLANA_RPC:rpc,RELEASES_FILE:file}=process.env;
if(!address(program)||!rpc||!file)throw Error('Configure PROGRAM_ID, SOLANA_RPC, RELEASES_FILE');
const entries=JSON.parse(readFileSync(file,'utf8'));
if(!Array.isArray(entries)||entries.length===0||entries.length>100)throw Error('Invalid release configuration');
const releases=new Map();
for(const {service,artifact} of entries){
 if(!address(service)||typeof artifact!=='string'||releases.has(service))throw Error('Invalid or duplicate service');
 const bytes=readFileSync(artifact);
 if(bytes.length>262144)throw Error('Artifact exceeds 256 KiB');
 const module=new WebAssembly.Module(bytes);
 if(WebAssembly.Module.imports(module).length||!WebAssembly.Module.exports(module).some(x=>x.name==='run'&&x.kind==='function'))throw Error('Unsupported portable ABI');
 releases.set(service,{bytes,digest:sha(bytes)});
}
let active=0;
const maxActive=8;
async function lookup(service,receipt){
 const response=await fetch(rpc,{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(8000),
 body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getMultipleAccounts',params:[[service,receipt],{commitment:'finalized',encoding:'base64'}]})});
 const body=await response.json();
 if(!response.ok||body.error||!Array.isArray(body.result?.value)||!Number.isSafeInteger(body.result.context?.slot))throw Error('RPC unavailable');
 return body.result;
}
const manifest=(service,r)=>({service,program,abi:ABI,sha256:r.digest.toString('hex'),artifact:'/v1/services/'+service+'/artifact',invoke:'/v1/services/'+service+'/invoke',verification:'local artifact configuration; finalized receipt required to invoke'});
const server=http.createServer(async(req,res)=>{
 const send=(status,value)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};
 const route=req.url?.match(/^\/v1\/services\/([1-9A-HJ-NP-Za-km-z]{32,44})(?:\/(artifact|invoke))?$/);
 if(req.method==='GET'&&req.url==='/v1/services')return send(200,[...releases].map(([s,r])=>manifest(s,r)));
 if(!route||!releases.has(route[1]))return send(404,{error:'Unknown service'});
 const [,service,action]=route,r=releases.get(service);
 if(req.method==='GET'&&!action)return send(200,manifest(service,r));
 if(req.method==='GET'&&action==='artifact'){res.writeHead(200,{'content-type':'application/wasm','cache-control':'no-store'});return res.end(r.bytes);}
 if(req.method!=='POST'||action!=='invoke')return send(405,{error:'Unsupported method'});
 if(active>=maxActive)return send(503,{error:'Runtime busy'});
 active++;
 try{
  let input;
  try{let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>4096){send(413,{error:'Request too large'});return;}chunks.push(c);}
   input=JSON.parse(Buffer.concat(chunks));requestHash(service,r.digest,input);
   if(!address(input.receipt))return send(402,{error:'Finalized receipt required'});
  }catch{return send(400,{error:'Invalid request'});}
  let snapshot;try{snapshot=await lookup(service,input.receipt);}catch{return send(503,{error:'Finalized chain state unavailable'});}
  let evidence;try{evidence=verifyPortable({accounts:snapshot.value,service,program,digest:r.digest,request:input});}catch{return send(402,{error:'Receipt mismatch'});}
  try{const result=await execute(r.bytes,input.args);
   return send(200,{result,service,receipt:input.receipt,artifactSha256:r.digest.toString('hex'),observedSlot:snapshot.context.slot,...evidence});
  }catch{return send(422,{error:'Paid invocation failed; receipt remains valid for retry, no automatic refund'});}
 }finally{active--;}
});
server.requestTimeout=15000;server.headersTimeout=10000;
server.listen(Number(process.env.PORT||8080));
