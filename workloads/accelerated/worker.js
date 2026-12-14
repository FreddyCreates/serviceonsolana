self.onmessage=async ({data})=>{
 try{
 const {mode,shards,samples,threshold}=data;
 if(![0,1,2].includes(mode)||!Number.isInteger(shards)||shards<1||shards>32||!Number.isInteger(samples)||samples<1||samples>1000000||!Number.isInteger(threshold)||threshold<0||threshold>10000)throw Error('Invalid workload');
 const seeds=Array.from({length:shards},(_,i)=>(Math.imul(i+1,0x9e3779b1)^mode)|0);
 const load=async variant=>{const response=await fetch(`/${mode}-${variant}.wasm`);if(!response.ok)throw Error('Kernel unavailable');const bytes=await response.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');return {run:(await WebAssembly.instantiate(bytes)).instance.exports.run,hash};};
 const scalar=await load('scalar');let simd=null;try{simd=await load('simd');}catch(e){if(!(e instanceof WebAssembly.CompileError))throw e;}
 const execute=kernel=>{const start=performance.now();const values=seeds.map(s=>kernel.run(s,samples,threshold));return {values,ms:performance.now()-start,hash:kernel.hash};};
 const a=execute(scalar);self.postMessage({progress:'Scalar computation complete'});const b=simd?execute(simd):null;
 if(b&&a.values.some((x,i)=>x!==b.values[i]))throw Error('SIMD result mismatch');
 const events=a.values.reduce((x,y)=>x+y,0);self.postMessage({result:{status:'LOCAL_COMPUTE_ONLY',mode,shards,samples,threshold,scenarios:shards*samples,events,scalar:a,simd:b,equality:b?'matched':'not tested (SIMD unsupported)'}});
 }catch(e){self.postMessage({error:String(e.message)});}
};
