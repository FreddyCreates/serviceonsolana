import http from 'node:http';
import {readFileSync} from 'node:fs';
import {sha,verify,commitment} from './contract.mjs';
const module = readFileSync(new URL('cartons.wasm',import.meta.url));
const digest = sha(module);
const {instance} = await WebAssembly.instantiate(module,{});
const {SERVICE_ADDRESS:service, PROGRAM_ID:program, SOLANA_RPC:rpc} = process.env;
const address = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
if (!address(service) || !address(program) || !rpc) throw Error('Configure SERVICE_ADDRESS, PROGRAM_ID and SOLANA_RPC');
http.createServer(async (req,res)=>{
  const send = (code,value) => { res.writeHead(code,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value)); };
  if (req.method==='GET' && req.url==='/manifest') return send(200,{service,program,artifact:'/cartons.wasm',sha256:digest.toString('hex'),method:'POST /calls/cartons'});
  if (req.method==='GET' && req.url==='/cartons.wasm') {res.writeHead(200,{'content-type':'application/wasm'});return res.end(module);}
  if (req.method!=='POST' || req.url!=='/calls/cartons') return send(404,{error:'Unknown route'});
  let input;
  try {
    let bytes = 0; const chunks=[];
    for await(const chunk of req){bytes+=chunk.length;if(bytes>4096)return send(413,{error:'Request too large'});chunks.push(chunk);}
    input=JSON.parse(Buffer.concat(chunks));commitment(input);
    if (!address(input.receipt)) return send(402,{error:'Supply a finalized pay_call receipt'});
  } catch {return send(400,{error:'Invalid request'});}
  let result;
  try {
    const response=await fetch(rpc,{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(8000),
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getMultipleAccounts',params:[[service,input.receipt],{commitment:'finalized',encoding:'base64'}]})});
    const body=await response.json();
    if(!response.ok || body.error || !Array.isArray(body.result?.value)) throw Error();
    result=body.result;
  } catch {return send(503,{error:'Finalized chain state unavailable'});}
  try {
    const evidence=verify({accounts:result.value,program,service,digest,request:input});
    send(200,{cartons:instance.exports.cartons(input.units,input.perCarton),receipt:input.receipt,observedSlot:result.context.slot,...evidence});
  } catch {send(402,{error:'Receipt or registered service release mismatch'});}
}).listen(Number(process.env.PORT || 8080));
