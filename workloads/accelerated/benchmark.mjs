import {readFileSync,writeFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
const thresholds=[8000,95,500],names=['portfolio-tail','inventory-stockout','redundancy-failure'];
const report=[];
function ref(mode,seed,n,t){let s=seed>>>0,total=0;const next=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return (s>>>16)%10000;};for(let i=0;i<n;i++){const a=next(),b=next(),c=next();total+=mode===0?Math.floor((5*a+3*b+2*c)/10)>=t:mode===1?a%100+(b<1000?c%100:0)>t:a<Math.floor(t/10)||(b<t&&c<t);}return total;}
for(let m=0;m<3;m++){
 const f=await Promise.all(['scalar','simd'].map(async v=>(await WebAssembly.instantiate(readFileSync(new URL(`${m}-${v}.wasm`,import.meta.url)))).instance.exports.run));
 let checks=0;for(const seed of [0,1,-1,-2147483648,2147483647,12345])for(const n of [1,2,3,4,5,7,31,1001])for(const t of [0,1,95,500,8000,10000]){const expected=ref(m,seed,n,t);assert.equal(f[0](seed,n,t),expected);assert.equal(f[1](seed,n,t),expected);checks++;}
 for(const fn of f){assert.equal(fn(1,0,5),-1);assert.equal(fn(1,1000001,5),-1);assert.equal(fn(1,4,-1),-1);}
 const seeds=Array.from({length:16},(_,i)=>(Math.imul(i+1,0x9e3779b1)^m)|0);const expected=seeds.map(s=>ref(m,s,1000000,thresholds[m]));
 const times=[[],[]];for(let trial=0;trial<9;trial++){for(const v of trial%2?[1,0]:[0,1]){const start=performance.now();const actual=seeds.map(s=>f[v](s,1000000,thresholds[m]));times[v].push(performance.now()-start);assert.deepEqual(actual,expected);}}
 const med=a=>[...a].sort((a,b)=>a-b)[4];report.push({profile:names[m],scenarios:16000000,eventCount:expected.reduce((a,b)=>a+b,0),checks,scalarMs:med(times[0]),simdMs:med(times[1]),speedup:med(times[0])/med(times[1]),trials:times});
}
writeFileSync(new URL('benchmark.json',import.meta.url),JSON.stringify({environment:{node:process.version,arch:process.arch,platform:process.platform},report},null,2));console.log(report.map(({trials,...r})=>r));
