import {createHash,createHmac} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
export const STEPS=['fund','register','predict-yes','predict-no','underwrite','collect-capital','open-budget','direct-call','agent-call','revoke-budget','redeem','collect-fees','settle-yes'];
export const hash=x=>createHash('sha256').update(x).digest('hex');
export function config(e){
 if(e.DEVNET_CERTIFY!=='YES'||e.CERT_AUTHORIZE!=='CERTIFY_DEVNET_ONLY')throw Error('Separate lifecycle authorization required');
 if(e.ANCHOR_PROVIDER_URL!=='https://api.devnet.solana.com')throw Error('Only canonical devnet RPC is allowed');
 for(const k of ['CERT_RUN_ID','CERT_IDL_SHA256','CERT_PROGRAMDATA_SHA256']){
  if(!new RegExp(k==='CERT_RUN_ID'?'^[0-9a-f]{32}$':'^[0-9a-f]{64}$').test(e[k]||''))throw Error('Invalid '+k);
 }
 for(const k of ['CERT_PROGRAM','CERT_WALLET','CERT_DEPLOY_SIGNATURE'])if(!/^[1-9A-HJ-NP-Za-km-z]{32,88}$/.test(e[k]||''))throw Error('Invalid '+k);
 const start=Number(e.CERT_START_UNIX),startSlot=Number(e.CERT_START_SLOT);
 if(!/^\d+$/.test(e.CERT_START_UNIX||'')||!Number.isSafeInteger(start)||start<1700000000||start>4102444800||! /^\d+$/.test(e.CERT_START_SLOT||'')||!Number.isSafeInteger(startSlot)||startSlot<1)throw Error('Invalid fixed run bounds');
 return {id:e.CERT_RUN_ID,start,startSlot,program:e.CERT_PROGRAM,wallet:e.CERT_WALLET,signature:e.CERT_DEPLOY_SIGNATURE,idlHash:e.CERT_IDL_SHA256,dataHash:e.CERT_PROGRAMDATA_SHA256};
}
export function derive(secret,id,role){
 if(!/^[0-9a-f]{32}$/.test(id)||!['backer','payer','agent'].includes(role)||secret.length!==64)throw Error('Invalid actor derivation');
 return createHmac('sha256',secret).update('coffer-devnet-cert-v1:'+id+':'+role).digest();
}
export function verifyData(data,slot,digest){
 if(data.length<45||data.readUInt32LE(0)!==3||data.readBigUInt64LE(4)!==BigInt(slot)||hash(data)!==digest)throw Error('ProgramData identity mismatch');
}
export async function recoveryBarrier(conn,{pause=sleep,limit=600}={}){
 // No previous process may still be signing. Wait until a blockhash fetched
 // AFTER that process stopped is expired at finalized commitment.
 const {lastValidBlockHeight}=await conn.getLatestBlockhash('confirmed');
 if(!Number.isSafeInteger(lastValidBlockHeight))throw Error('Invalid expiry height');
 for(let i=0;i<limit;i++){
  const height=await conn.getBlockHeight('finalized');
  if(Number.isSafeInteger(height)&&height>lastValidBlockHeight)return;
  await pause(2000);
 }
 throw Error('Recovery finality barrier timed out; no writes');
}
export function orderedHistory(rows,startSlot){
 if(!Array.isArray(rows)||rows.length>=100||rows.length>STEPS.length)throw Error('Ambiguous or excessive actor history');
 const seen=new Set();
 for(const r of rows){
  if(r.err!==null||r.confirmationStatus!=='finalized'||!Number.isSafeInteger(r.slot)||r.slot<startSlot||typeof r.signature!=='string'||seen.has(r.signature))throw Error('Unusable actor history; manual reconciliation required');
  seen.add(r.signature);
 }
 return [...rows].reverse();
}
export function verifyMessage(expected,actual,status){
 if(!actual||!actual.meta||actual.meta.err!==null||actual.slot!==status.slot||actual.transaction.signatures[0]!==status.signature||actual.transaction.message.version!=='legacy')throw Error('Missing successful finalized transaction');
 expected.recentBlockhash=actual.transaction.message.recentBlockhash;
 if(!Buffer.from(expected.compileMessage().serialize()).equals(Buffer.from(actual.transaction.message.serialize())))throw Error('Finalized transaction does not match exact planned message');
}
