import {createHash,timingSafeEqual,createPublicKey,verify} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
const fail=(s,status=400)=>{throw Object.assign(Error(s),{status});};
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const amount=v=>{if(typeof v!=='string'||! /^(0|[1-9][0-9]{0,38})$/.test(v))fail('Expected unsigned integer string');return BigInt(v);};
const address=(s,n=32)=>{if(typeof s!=='string'||s.length>90||! /^[1-9A-HJ-NP-Za-km-z]+$/.test(s))fail('Invalid base58');let a=0n;for(const c of s)a=a*58n+BigInt('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'.indexOf(c));let k=0;while(a){k++;a>>=8n;}if(k+s.match(/^1*/)[0].length!==n)fail('Invalid address length');return s;};
const clusters={mainnet:{url:'https://api.mainnet-beta.solana.com',genesis:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'},devnet:{url:'https://api.devnet.solana.com',genesis:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'}};
const TOKENS=['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const finalized={commitment:'finalized'};
const slot=r=>{if(!int(r?.context?.slot,0,Number.MAX_SAFE_INTEGER))fail('Missing RPC context',502);return r.context.slot;};
const flags=(a,b)=>[...(a?['mint-authority-active']:[]),...(b?['freeze-authority-active']:[])];
export function authorized(header,key){if(typeof key!=='string'||key.length<32||typeof header!=='string'||!header.startsWith('Bearer '))return false;return timingSafeEqual(Buffer.from(sha(header.slice(7)),'hex'),Buffer.from(sha(key),'hex'));}
export async function chain(network,request=fetch){
 if(!Object.hasOwn(clusters,network))fail('Invalid network');const c=clusters[network];
 const override=process.env[network==='mainnet'?'COFFER_MAINNET_RPC_URL':'COFFER_DEVNET_RPC_URL'];const url=override||c.url;
 try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.hash)throw Error('RPC config');}catch{fail('Invalid operator RPC configuration',503);}
 const call=async(method,params=[])=>{try{const r=await request(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error('HTTP');const body=await r.json();if(body.error||!Object.hasOwn(body,'result'))throw Error('RPC');return body.result;}catch{fail('Read-only RPC unavailable',503);}};
 if(await call('getGenesisHash')!==c.genesis)fail('Wrong RPC cluster',502);return call;
}
export async function tokenReport(call,mint){
 address(mint);const [a,l]=await Promise.all([call('getAccountInfo',[mint,{...finalized,encoding:'jsonParsed'}]),call('getTokenLargestAccounts',[mint,finalized]).catch(e=>{if(e.status!==503)throw e;return null;})]);
 const p=a.value?.data?.parsed,info=p?.info;if(!TOKENS.includes(a.value?.owner)||a.value.executable!==false||p?.type!=='mint'||info?.isInitialized!==true||!int(info.decimals,0,255))fail('Not an initialized supported token mint',422);
 const supply=amount(info.supply);const rows=l?.value??[];if(!Array.isArray(rows)||rows.length>20||new Set(rows.map(x=>x.address)).size!==rows.length)fail('Invalid concentration response',502);
 const top=rows.map(x=>{if(x.decimals!==info.decimals)fail('Token decimals mismatch',502);return {account:address(x.address),rawAmount:amount(x.amount).toString()};});
 const total=top.reduce((n,x)=>n+BigInt(x.rawAmount),0n);const mintSlot=slot(a),largestSlot=l?slot(l):null,consistent=l!==null&&mintSlot===largestSlot;
 if(total>supply&&consistent)fail('Inconsistent same-slot supply',502);
 const mintAuthority=info.mintAuthority===null?null:address(info.mintAuthority),freezeAuthority=info.freezeAuthority===null?null:address(info.freezeAuthority);
 return {source:'finalized-rpc',mint,program:a.value.owner,supplyRaw:supply.toString(),decimals:info.decimals,mintAuthority,freezeAuthority,flags:flags(mintAuthority,freezeAuthority),extensions:Array.isArray(info.extensions)?info.extensions.map(x=>x.extension):[],extensionsComplete:a.value.owner===TOKENS[0],mintSlot,largestSlot,sameSlot:consistent,topAccounts:top,concentrationStatus:l?'available':'unavailable',topRaw:l?total.toString():null,topAccountShareBps:l&&supply>0n&&total<=supply?Number(total*10000n/supply):null,limitations:['Token accounts are not beneficial owners','Cross-slot concentration is indicative','Token-2022 extension semantics and liquidity are not audited']};
}
export async function transactionReport(call,signature){
 address(signature,64);const t=await call('getTransaction',[signature,{...finalized,encoding:'jsonParsed',maxSupportedTransactionVersion:0}]);if(!t)fail('Finalized transaction not found or unavailable',404);if(!t.meta||!int(t.slot,0,Number.MAX_SAFE_INTEGER)||t.transaction?.signatures?.[0]!==signature||!int(t.meta.fee,0,Number.MAX_SAFE_INTEGER)||!Object.hasOwn(t.meta,'err'))fail('Invalid transaction metadata',502);
 return {source:'finalized-rpc',signature,slot:t.slot,blockTime:t.blockTime??null,success:t.meta.err===null,error:t.meta.err,feeLamports:String(t.meta.fee),computeUnits:int(t.meta.computeUnitsConsumed,0,Number.MAX_SAFE_INTEGER)?t.meta.computeUnitsConsumed:null,logs:(t.meta.logMessages??[]).slice(0,40).map(x=>String(x).slice(0,500))};
}
export async function protocolReport(call,program){
 address(program);const a=await call('getAccountInfo',[program,{...finalized,encoding:'base64'}]);if(!a.value||a.value.executable!==true||a.value.data?.[1]!=='base64')fail('Executable account not found',404);return {source:'finalized-rpc',program,slot:slot(a),owner:address(a.value.owner),executable:true,accountDataSha256:sha(Buffer.from(a.value.data[0],'base64')),limitations:['Account bytes are not necessarily deployed program binary','No code audit or upgrade-authority verification']};
}
export function stress({positions}){
 if(!Array.isArray(positions)||positions.length<1||positions.length>64)fail('Invalid positions');let before=0n,after=0n;
 const rows=positions.map(p=>{if(typeof p.asset!=='string'||p.asset.length>80||!int(p.decimals,0,18)||!int(p.shockBps,-10000,10000))fail('Invalid position');const v=amount(p.rawAmount)*amount(p.priceMicros)/10n**BigInt(p.decimals),s=v*BigInt(10000+p.shockBps)/10000n;before+=v;after+=s;return {asset:p.asset,beforeMicros:String(v),afterMicros:String(s),shockBps:p.shockBps};});
 return {source:'caller-supplied-scenario',unit:'USD micros',beforeMicros:String(before),afterMicros:String(after),changeMicros:String(after-before),positions:rows,rounding:'floor per position',limitations:['No live prices, fees, liabilities or liquidity modeled']};
}
export function release({artifacts}){
 if(!Array.isArray(artifacts)||artifacts.length<1||artifacts.length>16)fail('Invalid artifacts');let total=0;const seen=new Set();const rows=artifacts.map(a=>{if(typeof a.name!=='string'||a.name.length<1||a.name.length>100||seen.has(a.name)||! /^[a-f0-9]{64}$/.test(a.sha256??'')||typeof a.base64!=='string'||a.base64.length>350000)fail('Invalid artifact');seen.add(a.name);const b=Buffer.from(a.base64,'base64');if(b.toString('base64')!==a.base64)fail('Noncanonical base64');total+=b.length;if(total>262144)fail('Artifact budget exceeded',413);const actual=sha(b);return {name:a.name,expected:a.sha256,actual,match:actual===a.sha256,bytes:b.length};});return {source:'supplied-bytes',verified:rows.every(x=>x.match),artifacts:rows,limitations:['Hash match does not establish authorship, build correctness or deployment']};
}
const kernels=['AGFzbQEAAAABCAFgA39/fwF/AwIBAAUEAQECAgYIAX8BQYCIBAsHEAIGbWVtb3J5AgADcnVuAAAKlgEBkwEBAX9BfyEDAkAgAUG/+0JqQcD7QkkNACACQZDOAEsNAEEAIQMDQCADIABBjczlAGxB3+a74wNqQRB2QZDOAHBBBWwgAEGpueG5AWxBstLAugRqQRB2QZDOAHBBA2xqIABBlZWk+npsQents459aiIAQRB2QZDOAHBBAXRqQQpuIAJPaiEDIAFBf2oiAQ0ACwsgAws=','AGFzbQEAAAABCAFgA39/fwF/AwIBAAUEAQECAgYIAX8BQYCIBAsHEAIGbWVtb3J5AgADcnVuAAAKnAEBmQEBAn9BfyEDAkAgAUG/+0JqQcD7QkkNACACQZDOAEsNAEEAIQMDQCADIABBlZWk+npsQents459aiIEQRB2QZDOAHBB5ABwQQAgAEGpueG5AWxBstLAugRqQRB2QZDOAHBB6AdJGyAAQY3M5QBsQd/mu+MDakEQdkGQzgBwQeQAcGogAktqIQMgBCEAIAFBf2oiAQ0ACwsgAws=','AGFzbQEAAAABCAFgA39/fwF/AwIBAAUEAQECAgYIAX8BQYCIBAsHEAIGbWVtb3J5AgADcnVuAAAKoAEBnQEBAn9BfyEDAkAgAUG/+0JqQcD7QkkNACACQZDOAEsNACACQf//A3FBCm4hBEEAIQMDQCADIAQgAEGNzOUAbEHf5rvjA2pBEHZBkM4AcEsgAEGpueG5AWxBstLAugRqQRB2QZDOAHAgAkkgAEGVlaT6emxB6e2zjn1qIgBBEHZBkM4AcCACSXFyaiEDIAAhACABQX9qIgENAAsLIAML',Buffer.from('0061736d0100000001070160027f7f017f030201000707010372756e00000a09010700200020016a0b','hex').toString('base64')];
// Affine LCG jump-ahead: each scenario consumes exactly three draws.
export function jumpSeed(seed,scenarios){
 if(!int(seed,-2147483648,2147483647)||!int(scenarios,0,32000000))fail('Invalid stream offset');
 let n=scenarios*3,a=1664525,b=1013904223,m=1,c=0;
 while(n){if(n%2){c=(Math.imul(a,c)+b)>>>0;m=Math.imul(a,m)>>>0;}b=(Math.imul(a,b)+b)>>>0;a=Math.imul(a,a)>>>0;n=Math.floor(n/2);}
 return (Math.imul(m,seed)+c)|0;
}
export function plan({mode,samples,depth,seed,threshold,workers,budget,runScope=null,streamOffset=null}){
 if(streamOffset!==null&&(!int(streamOffset,0,32000000)||streamOffset+samples>32000000))fail('Invalid stream range');
 if(runScope!==null&&(typeof runScope!=='string'||! /^[a-f0-9]{64}$/.test(runScope)))fail('Invalid run scope');
 if(!int(mode,0,2)||!int(samples,1,32000000)||!int(depth,0,5)||!int(seed,-2147483648,2147483647)||!int(threshold,0,10000)||!int(budget,1,96000000)||!Array.isArray(workers)||workers.length!==3||new Set(workers).size!==3||!workers.every(w=>typeof w==='string'&&/^[a-f0-9]{64}$/.test(w)&&w!=='0'.repeat(64)))fail('Invalid mission policy');
 if(samples<2**depth||Math.ceil(samples/2**depth)>1000000||samples*3>budget)fail('Mission exceeds leaf or replicated scenario budget');const jobs=[];let leaf=0,offset=streamOffset;
 const add=(m,deps,args)=>{const index=jobs.length,original=Buffer.from(kernels[m],'base64'),name=Buffer.from('coffer-scope-v1'),section=runScope===null?Buffer.alloc(0):Buffer.concat([Buffer.from([0,1+name.length+32,name.length]),name,Buffer.from(runScope,'hex')]),binary=Buffer.concat([original,section]),wasm=binary.toString('base64');jobs.push({index,deps,args,wasm,artifact:sha(binary)});return index;};
 function split(n,d){if(d===0){const start=offset===null?(seed^Math.imul(++leaf,0x9e3779b1))|0:jumpSeed(seed,offset);if(offset!==null)offset+=n;const index=add(mode,[],[start,n,threshold]);return {samples:n,index};}const a=split(Math.floor(n/2),d-1),b=split(Math.ceil(n/2),d-1);return {samples:n,index:add(3,[a.index,b.index],[]),children:[a,b]};}
 const tree=split(samples,depth),policy={workers:[...workers].sort(),quorum:2,jobs};return {source:'compiled-mission-plan',mission:sha(JSON.stringify(policy)),policy,tree,budget:{scenarioEvaluations:samples*3,limit:budget,tasks:jobs.length,maxDepth:depth,excludesRetries:true},limitations:['Static preapproved recursive decomposition','Budget is planned scenario count, not metered CPU time or lease retries']};
}
export async function localCompute(input){
 if(!int(input.samples,1,2000000))fail('Local scenario limit exceeded');const p=plan(input),values=[];for(const j of p.policy.jobs){const {instance}=await WebAssembly.instantiate(Buffer.from(j.wasm,'base64'));const args=[...j.args,...j.deps.map(d=>values[d])];const a=instance.exports.run(...args);const b=(await WebAssembly.instantiate(Buffer.from(j.wasm,'base64'))).instance.exports.run(...args);if(a!==b||!int(a,0,2000000))fail('Local result mismatch',500);values.push(a);}
 return {source:'local-wasm-double-execution',mission:p.mission,scenarios:input.samples,tasks:values.length,events:values.at(-1),values,limitations:['No remote worker quorum or blockchain attestation']};
}
export function verifyMission({request,evidence}){
 const p=plan(request??{}),e=evidence;if(!e||e.id!==p.mission||e.state!=='complete'||JSON.stringify(e.policy)!==JSON.stringify(p.policy)||!Array.isArray(e.jobs)||e.jobs.length!==p.policy.jobs.length)fail('Evidence does not match approved mission');
 const accepted=[];const bounds=[];const buf=s=>Buffer.from(s,'hex');const h=(...parts)=>createHash('sha256').update(Buffer.concat(parts)).digest('hex');
 for(const j of p.policy.jobs){const t=e.jobs[j.index],a=t?.accepted;if(!a||!int(a.value,0,request.samples)||!t.votes||typeof t.votes!=='object')fail('Invalid accepted output');const idx=Buffer.alloc(2);idx.writeUInt16LE(j.index);const args=Buffer.alloc(j.args.length*4);j.args.forEach((v,i)=>args.writeInt32LE(v,i*4));const external=h(Buffer.from('coffer-fabric-args-v1'),Buffer.from([j.args.length]),args);const parents=j.deps.map(d=>buf(accepted[d].result));while(parents.length<2)parents.push(Buffer.alloc(32));const bound=h(Buffer.from('coffer-fabric-input-v1'),idx,buf(external),...parents);let count=0;
  for(const [worker,v] of Object.entries(t.votes)){if(!p.policy.workers.includes(worker)||v.worker!==worker||v.mission!==p.mission||v.index!==j.index||v.bound!==bound||!int(v.value,0,request.samples)||! /^[a-f0-9]{48}$/.test(v.lease??'')||! /^[a-f0-9]{128}$/.test(v.signature??''))fail('Invalid vote');const value=Buffer.alloc(4);value.writeInt32LE(v.value);if(v.result!==h(Buffer.from('coffer-fabric-output-v1'),value))fail('Invalid output commitment');const key=createPublicKey({key:Buffer.concat([buf('302a300506032b6570032100'),buf(worker)]),format:'der',type:'spki'});const msg=Buffer.from(JSON.stringify(['coffer-grid-v1',v.mission,v.index,v.worker,v.lease,v.bound,v.result,v.value]));if(!verify(null,msg,key,buf(v.signature)))fail('Invalid signature');if(v.result===a.result&&v.value===a.value)count++;}
  if(count<2)fail('Missing distinct matching votes');const max=j.deps.length?j.deps.reduce((n,d)=>n+bounds[d],0):j.args[1];if(a.value>max||j.deps.length&&a.value!==j.deps.reduce((n,d)=>n+accepted[d].value,0))fail('Invalid recursive aggregate');bounds.push(max);accepted.push(a);
 }
 return {source:'verified-grid-v1-evidence',mission:p.mission,tasks:accepted.length,output:accepted.at(-1),limitations:['Signature agreement only; not a proof of correct execution or on-chain finality','Identical mission policies share identity; use a unique runScope for freshness']};
}
export const operations=['token.inspect','transaction.inspect','protocol.inspect','treasury.stress','release.verify','mission.plan','mission.compute','mission.verify'];
export async function dispatch(body,request=fetch){
 if(!body||typeof body!=='object'||Array.isArray(body)||!operations.includes(body.op)||!body.input||typeof body.input!=='object'||Array.isArray(body.input))fail('Unknown operation or missing input');const x=body.input;let result;
 switch(body.op){case 'token.inspect':result=await tokenReport(await chain(x.network,request),x.mint);break;case 'transaction.inspect':result=await transactionReport(await chain(x.network,request),x.signature);break;case 'protocol.inspect':result=await protocolReport(await chain(x.network,request),x.program);break;case 'treasury.stress':result=stress(x);break;case 'release.verify':result=release(x);break;case 'mission.plan':result=plan(x);break;case 'mission.compute':result=await localCompute(x);break;case 'mission.verify':result=verifyMission(x);break;}
 return {schema:'coffer-intelligence/v1',operation:body.op,network:result.source==='finalized-rpc'?x.network:null,result,resultSha256:sha(JSON.stringify(result))};
}
