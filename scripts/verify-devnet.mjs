import {readFileSync,writeFileSync} from 'node:fs';
const GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const LOADER='BPFLoaderUpgradeab1e11111111111111111111111';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function valid(s,size){if(typeof s!=='string'||s.length>100)return false;let n=0n;for(const c of s){const v=alphabet.indexOf(c);if(v<0)return false;n=n*58n+BigInt(v);}let bytes=0;while(n){bytes++;n>>=8n;}return bytes+s.match(/^1*/)[0].length===size;}
export async function verifyDeployment({rpc,program,signature,request=fetch}){
 if(!valid(program,32)||!valid(signature,64)||new URL(rpc).protocol!=='https:')throw Error('Invalid public deployment evidence');
 async function call(method,params=[]){const r=await request(rpc,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),redirect:'error',signal:AbortSignal.timeout(12000)});const j=await r.json();if(!r.ok||j.error||!Object.hasOwn(j,'result'))throw Error('RPC unavailable: '+method);return j.result;}
 if(await call('getGenesisHash')!==GENESIS)throw Error('Wrong cluster');
 const a=await call('getAccountInfo',[program,{commitment:'finalized',encoding:'base64'}]);
 if(a?.value?.executable!==true||a.value.owner!==LOADER||!Number.isSafeInteger(a.context?.slot))throw Error('No finalized executable upgradeable program');
 const s=(await call('getSignatureStatuses',[[signature],{searchTransactionHistory:true}]))?.value?.[0];
 if(!s||s.err||s.confirmationStatus!=='finalized'||!Number.isSafeInteger(s.slot))throw Error('Deployment signature not finalized successfully');
 const t=await call('getTransaction',[signature,{commitment:'finalized',encoding:'jsonParsed',maxSupportedTransactionVersion:0}]);
 if(!t||t.meta?.err||t.slot!==s.slot||!t.transaction?.message?.accountKeys?.some(k=>(k.pubkey||k)===program)||!t.transaction.message.instructions.some(i=>i.programId===LOADER))throw Error('Signature not bound to loader interaction with program');
 return {network:'devnet',genesis:GENESIS,program,signature,slot:s.slot,observedSlot:a.context.slot,programExplorer:'https://explorer.solana.com/address/'+program+'?cluster=devnet',transactionExplorer:'https://explorer.solana.com/tx/'+signature+'?cluster=devnet',status:'verified-executable-and-finalized-loader-interaction'};
}
if(process.argv[1]&&new URL('file://'+process.argv[1]).href===import.meta.url){
 const deployment=JSON.parse(readFileSync('evidence/deployment.json','utf8')),program=process.env.PROGRAM_ID;
 if(deployment.programId!==program)throw Error('CLI deployment address mismatch');
 const signature=deployment.signature;if(!signature)throw Error('CLI did not emit deployment signature; verify manually before publishing evidence');
 const evidence=await verifyDeployment({rpc:process.env.ANCHOR_PROVIDER_URL,program,signature});
 writeFileSync('evidence/verified-devnet.json',JSON.stringify(evidence,null,2)+'\n',{mode:0o600});console.log(JSON.stringify(evidence,null,2));
}
