import {createServer} from 'node:http';
export function gateway(queue){return createServer({requestTimeout:12000,headersTimeout:5000},async(req,res)=>{
 const send=(status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(body));};
 try{
  if(req.method==='POST'&&req.url==='/v2/jobs'){
   queue.auth(req.headers.authorization);if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(415,{error:'Expected JSON'});
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>400000)return send(413,{error:'Request too large'});chunks.push(chunk);}
   let body;try{body=JSON.parse(Buffer.concat(chunks));}catch{return send(400,{error:'Invalid JSON'});}
   const job=queue.admit(req.headers.authorization,req.headers['idempotency-key'],body);return send(202,job);
  }
  if(req.method==='GET'&&req.url==='/v2/usage')return send(200,queue.usage(req.headers.authorization));
  if(req.method==='GET'&&/^\/v2\/jobs\/[a-f0-9]{48}$/.test(req.url))return send(200,queue.status(req.headers.authorization,req.url.split('/').at(-1)));
  return send(404,{error:'Not found'});
 }catch(e){return send(e.status??503,{error:e.status?e.message:'Service unavailable'});}
});}
