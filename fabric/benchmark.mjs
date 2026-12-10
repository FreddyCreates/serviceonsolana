import {generateKeyPairSync,createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {performance} from 'node:perf_hooks';
import {Grid,manifest,publicId} from './grid.mjs';
import {server} from './http.mjs';
import {build,graph,reference,profiles} from '../workloads/run.mjs';
const out=resolve(process.argv[2]||'grid-evidence');mkdirSync(out,{recursive:true});
const kernels=build(out),reports=[];
for(let mode=0;mode<3;mode++){
 const dir=mkdtempSync(join(tmpdir(),'grid-bench-'));const keys=Array.from({length:3},()=>generateKeyPairSync('ed25519')),ids=keys.map(k=>publicId(k.publicKey)),secrets=ids.map(()=>randomBytes(32).toString('hex'));
 const jobs=graph(mode,1000000,16),policy=manifest(jobs.map(j=>({...j,wasm:kernels[j.mode].wasm})),ids),g=new Grid(join(dir,'state.db'),policy),tokens=Object.fromEntries(ids.map((id,i)=>[id,createHash('sha256').update(secrets[i]).digest('hex')])),s=server(g,tokens);let children=[];
 try{s.listen(0,'127.0.0.1');await once(s,'listening');const url='http://127.0.0.1:'+s.address().port,start=performance.now();children=keys.map((k,i)=>{const key=join(dir,'key'+i+'.pem'),cfg=join(dir,'worker'+i+'.json');writeFileSync(key,k.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});writeFileSync(cfg,JSON.stringify({url,key,token:secrets[i]}),{mode:0o600});return spawn(process.execPath,[new URL('./http.mjs',import.meta.url).pathname,'worker',cfg],{stdio:'ignore'});});
 const exits=await Promise.all(children.map(c=>once(c,'exit'))),ms=performance.now()-start,status=g.status();if(exits.some(([code])=>code!==0)||status.state!=='complete')throw Error('Worker failure');const actual=status.outputs.at(-1).value,expected=jobs.slice(0,16).reduce((sum,j)=>sum+reference(mode,...j.args),0);if(actual!==expected)throw Error('Reference mismatch');const evidence=g.evidence();for(const j of evidence.jobs)j.leases={};const report={profile:profiles[mode].name,status:'LOCAL_MULTI_PROCESS',scenarios:16000000,tasks:jobs.length,acceptedVotes:evidence.jobs.reduce((n,j)=>n+Object.keys(j.votes).length,0),actual,expected,elapsedMs:ms,workerProcesses:3,evidence};reports.push(report);console.log(JSON.stringify({...report,evidence:undefined}));
 }finally{children.forEach(c=>c.kill());await new Promise(r=>s.close(r));g.close();rmSync(dir,{recursive:true,force:true});}
}
writeFileSync(join(out,'grid-report.json'),JSON.stringify(reports,null,2)+'\n');
