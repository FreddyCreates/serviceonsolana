import {createHash} from 'node:crypto';
import {base58} from '../runtime/contract.mjs';
import {address} from '../runtime/portable.mjs';
import {DEVNET_GENESIS} from '../runtime/devnet-guard.mjs';
const discriminator=createHash('sha256').update('account:PathMarket').digest().subarray(0,8);
export const PATH_SIZE=398;
export function decodePathAccount(account,program){
 if(account?.owner!==program||account.executable||account.data?.[1]!=='base64')throw Error('Wrong program account');
 const b=Buffer.from(account.data[0],'base64');if(b.length!==PATH_SIZE||!b.subarray(0,8).equals(discriminator))throw Error('Wrong path schema');
 const k=o=>base58(b.subarray(o,o+32)),u=o=>b.readBigUInt64LE(o).toString(),i=o=>{const n=b.readBigInt64LE(o);if(n<0n||n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Unsafe time');return Number(n);};
 const mode=b[136],count=b[395],winner=b[396],state=b[397];if(mode>3||count>3||state>2||winner>=(mode%2===0?9:3))throw Error('Invalid path state');
 const pools=Array.from({length:9},(_,n)=>u(171+8*n)),total=u(243);
 if(pools.reduce((a,x)=>a+BigInt(x),0n)!==BigInt(total))throw Error('Pool mismatch');
 return {creator:k(8),specHash:b.subarray(72,104).toString('hex'),authorityOrFeed:k(104),mode,start:i(137),interval:i(145),bandBps:b.readUInt16LE(153),lower:u(155),upper:u(163),pools,total,samples:Array.from({length:3},(_,n)=>u(251+8*n)),evidence:Array.from({length:3},(_,n)=>b.subarray(275+32*n,307+32*n).toString('hex')),observedAt:Array.from({length:3},(_,n)=>i(371+8*n)),count,winner,state};
}
export async function readPathMarkets({program,rpc='https://api.devnet.solana.com',request=fetch}){
 if(!address(program)||new URL(rpc).protocol!=='https:')throw Error('Configure deployed devnet program');
 async function call(method,params=[]){
  const r=await request(rpc,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(8000),redirect:'error'});
  if(!r.ok)throw Error('RPC unavailable');const b=await r.json();if(b.error||!Object.hasOwn(b,'result'))throw Error('RPC error');return b.result;
 }
 if(await call('getGenesisHash')!==DEVNET_GENESIS)throw Error('Wrong cluster');
 const account=await call('getAccountInfo',[program,{encoding:'base64',commitment:'finalized'}]);if(!account?.value?.executable)throw Error('Program not deployed');
 const result=await call('getProgramAccounts',[program,{encoding:'base64',commitment:'finalized',withContext:true,filters:[{dataSize:PATH_SIZE},{memcmp:{offset:0,bytes:base58(discriminator)}}]}]);
 if(!Array.isArray(result?.value)||!Number.isSafeInteger(result.context?.slot))throw Error('Invalid RPC response');
 return {network:'devnet',program,slot:result.context.slot,markets:result.value.slice(0,100).map(x=>{if(!address(x.pubkey))throw Error('Invalid market address');return {address:x.pubkey,...decodePathAccount(x.account,program)};}),truncated:result.value.length>100};
}
