import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import './build.mjs';
const root=new URL('./',import.meta.url);
const assets=new Map([['/','studio.html'],['/studio.js','studio.js'],['/worker.js','worker.js']]);
for(let m=0;m<3;m++)for(const v of ['scalar','simd'])assets.set(`/${m}-${v}.wasm`,`${m}-${v}.wasm`);
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',wasm:'application/wasm'};
const port=Number(process.env.COFFER_STUDIO_PORT||8790);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid port');
createServer((req,res)=>{
 if(req.method!=='GET'||!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)||!assets.has(req.url)){res.writeHead(404);res.end();return;}
 const name=assets.get(req.url),body=readFileSync(new URL(name,root));
 res.writeHead(200,{'content-type':types[name.split('.').at(-1)],'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; worker-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"});res.end(body);
}).listen(port,'127.0.0.1',()=>console.log(`Coffer Compute Studio http://127.0.0.1:${port}`));
