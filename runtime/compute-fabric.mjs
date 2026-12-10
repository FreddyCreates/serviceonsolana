import {createHash} from 'node:crypto';
export const NONE=65535, MAX_TASKS=64;
const ZERO=Buffer.alloc(32);
const hash=(...parts)=>createHash('sha256').update(Buffer.concat(parts)).digest();
const digest=x=>{if(!Buffer.isBuffer(x)||x.length!==32||x.equals(ZERO))throw Error('Invalid digest');return x;};
const u16=x=>{if(!Number.isInteger(x)||x<0||x>65535)throw Error('Invalid u16');const b=Buffer.alloc(2);b.writeUInt16LE(x);return b;};
export function dependencies(index,deps){
 if(!Number.isInteger(index)||index<0||index>=MAX_TASKS||!Array.isArray(deps)||deps.length>2||deps.some((d,i)=>!Number.isInteger(d)||d<0||d>=index||(i>0&&d<=deps[i-1])))throw Error('Invalid dependency ordering');
 return [...deps,...Array(2-deps.length).fill(NONE)];
}
export function planStep(previous,index,deps,artifact,input,worker,reviewer){
 const [a,b]=dependencies(index,deps);
 if(!Buffer.isBuffer(previous)||previous.length!==32||digest(worker).equals(digest(reviewer)))throw Error('Invalid plan or roles');
 return hash(Buffer.from('coffer-fabric-plan-v1'),previous,u16(index),u16(a),u16(b),digest(artifact),digest(input),worker,reviewer);
}
export function boundInput(index,external,parents){
 if(!Number.isInteger(index)||index<0||index>=MAX_TASKS||!Array.isArray(parents)||parents.length>2)throw Error('Invalid task input');
 return hash(Buffer.from('coffer-fabric-input-v1'),u16(index),digest(external),...parents.map(digest),...Array(2-parents.length).fill(ZERO));
}
export const outputDigest=value=>{if(!Number.isInteger(value)||value< -2147483648||value>2147483647)throw Error('Expected i32 output');const b=Buffer.alloc(4);b.writeInt32LE(value);return hash(Buffer.from('coffer-fabric-output-v1'),b);};
export function externalDigest(args){if(!Array.isArray(args)||args.length>8||!args.every(x=>Number.isInteger(x)&&x>=-2147483648&&x<=2147483647))throw Error('Invalid i32 arguments');const b=Buffer.alloc(args.length*4);args.forEach((x,i)=>b.writeInt32LE(x,i*4));return hash(Buffer.from('coffer-fabric-args-v1'),Buffer.from([args.length]),b);}
export async function executeTask({index,deps,artifact,input,wasm,args,parents,execute}){
 dependencies(index,deps);
 if(!Buffer.isBuffer(wasm)||wasm.length>262144||!hash(wasm).equals(digest(artifact))||!externalDigest(args).equals(digest(input)))throw Error('Artifact or input mismatch');
 if(!Array.isArray(parents)||parents.length!==deps.length||parents.some((p,i)=>p.index!==deps[i]||!outputDigest(p.value).equals(digest(p.result))))throw Error('Dependency output mismatch');
 const all=[...args,...parents.map(p=>p.value)];if(all.length>8)throw Error('Argument limit');
 // Require explicit executor injection: production caller uses the bounded WASM runtime.
 const value=await execute(wasm,all);
 return {value,result:outputDigest(value),bound:boundInput(index,input,parents.map(p=>p.result))};
}
