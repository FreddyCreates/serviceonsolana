import {createServer} from 'node:http';
import {handle} from './handler.mjs';
import {fileURLToPath} from 'node:url';
import {MissionStore} from './missions.mjs';
if(typeof process.env.COFFER_INTELLIGENCE_KEY!=='string'||process.env.COFFER_INTELLIGENCE_KEY.length<32)throw Error('Configure a private API key of at least 32 characters');
const store=new MissionStore(process.env.COFFER_MISSION_DB||fileURLToPath(new URL('./coffer-missions.sqlite',import.meta.url)));
const port=Number(process.env.PORT||8791);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid port');
createServer({requestTimeout:12000,headersTimeout:5000},(req,res)=>{if(req.url!=='/v1/intelligence'){res.writeHead(404);res.end();return;}void handle(req,res,{store});}).listen(port,process.env.COFFER_BIND||'127.0.0.1');
