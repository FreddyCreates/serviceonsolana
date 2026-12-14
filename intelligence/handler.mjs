import {authorized,dispatch,operations} from './core.mjs';
import {missionOps,treeDispatch} from './missions.mjs';
const LIMIT=400000;
let active=0;
export async function handle(req,res,{key=process.env.COFFER_INTELLIGENCE_KEY,request=fetch,store=null}={}){
 const send=(status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(body));};
 if(req.method==='GET')return send(200,{schema:'coffer-intelligence/v1',operations:[...operations,...missionOps],access:'Bearer key required for POST',moneyMovement:false});
 if(req.method!=='POST')return send(405,{error:'Method not allowed'});
 if(!key||key.length<32)return send(503,{error:'API key not configured'});
 if(!authorized(req.headers.authorization,key))return send(401,{error:'Unauthorized'});
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(415,{error:'Expected application/json'});
 if(active>=4)return send(429,{error:'Capacity exceeded'});active++;
 try{let size=0;const chunks=[];for await(const b of req){size+=b.length;if(size>LIMIT){send(413,{error:'Request too large'});return;}chunks.push(b);}let body;try{body=JSON.parse(Buffer.concat(chunks));}catch{return send(400,{error:'Invalid JSON'});}return send(200,missionOps.includes(body?.op)?treeDispatch(store,body):await dispatch(body,request));}catch(e){return send(e.status??500,{error:e.status?e.message:'Internal error'});}finally{active--;}
}
