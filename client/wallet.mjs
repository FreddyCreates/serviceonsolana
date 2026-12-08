import anchor from '@coral-xyz/anchor';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {WalletVault,privateDir,createOnce,readPrivate,publicIdentity,validateIdentity} from '../wallet/vault.mjs';
import {networks,verifyNetwork,transferAmount,classify} from '../wallet/network.mjs';
import {base58} from '../runtime/contract.mjs';
const {web3}=anchor;
const [action,network,id,...args]=process.argv.slice(2);
const vault=new WalletVault(process.env.SERVICES_WALLET_HOME||join(homedir(),'.services-wallets'));
const out=value=>console.log(JSON.stringify(value,null,2));
const passphrase=()=>{if(process.stdin.isTTY)throw Error('Pipe passphrase via a secure local password manager or hidden prompt; never put it in command args');const raw=readFileSync(0);let end=raw.length;while(end&&[10,13].includes(raw[end-1]))end--;const pass=Buffer.from(raw.subarray(0,end));raw.fill(0);return pass;};
async function main(){
 if(action==='restore'){const pass=passphrase();try{out(vault.restore(network,pass));}finally{pass.fill(0);}return;}
 validateIdentity(network,id);
 if(action==='attach'){const pass=passphrase();try{out(vault.attach(network,id,args[0],pass));}finally{pass.fill(0);}return;}
 if(action==='provision'&&process.env.SERVICES_CREATE_WALLET!==network+':'+id)throw Error('Explicit first-time creation required; returning users must attach pinned address');
 if(action==='provision'||action==='backup'){const pass=passphrase();try{out(action==='provision'?vault.provision(network,id,pass):vault.backup(network,id,pass,args[0]));}finally{pass.fill(0);}return;}
 const r=vault.get(network,id),owner=new web3.PublicKey(r.address);
 if(action==='address'){out(publicIdentity(r));return;}
 const rpc=process.env.SERVICES_SOLANA_RPC||networks[network].rpc;
 const url=new URL(rpc);if(url.protocol!=='https:'||url.username||url.password)throw Error('Use a trusted HTTPS RPC endpoint');
 const conn=new web3.Connection(rpc,'finalized');await verifyNetwork(conn,network);
 if(action==='balance'){const b=await conn.getBalanceAndContext(owner,'finalized');out({...publicIdentity(r),lamports:String(b.value),slot:b.context.slot});return;}
 if(action==='history'){const entries=await conn.getSignaturesForAddress(owner,{limit:50},'finalized');out({...publicIdentity(r),entries});return;}
 const journal=privateDir(join(vault.root,'transfers'));
 const intentPath=key=>{if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{8,64}$/.test(key))throw Error('Use a stable 8-64 character operation ID');return join(journal,network+'--'+id+'--'+key+'.json');};
 async function inspect(record){const status=(await conn.getSignatureStatuses([record.signature],{searchTransactionHistory:true})).value[0],height=await conn.getBlockHeight('finalized');return {signature:record.signature,network,address:r.address,to:record.to,lamports:record.lamports,state:classify(status,height,record.lastValidBlockHeight),slot:status?.slot??null};}
 if(action==='status'){const record=readPrivate(intentPath(args[0]));if(record.network!==network||record.address!==r.address)throw Error('Journal wallet mismatch');out(await inspect(record));return;}
 if(action!=='send')throw Error('Unknown wallet command');
 const [operation,to,amount,backup]=args,path=intentPath(operation),destination=new web3.PublicKey(to),lamports=transferAmount(amount);
 if(destination.equals(owner)||!web3.PublicKey.isOnCurve(destination.toBytes()))throw Error('Only distinct on-curve recipients supported in this initial transfer path');
 if(process.env.SERVICES_CONFIRM_SEND!==network+':'+destination.toBase58()+':'+amount)throw Error('Explicit SERVICES_CONFIRM_SEND=network:recipient:lamports required');
 let record;try{record=readPrivate(path);}catch(e){if(e.code!=='ENOENT')throw e;}
 if(record){if(record.network!==network||record.address!==r.address||record.to!==destination.toBase58()||record.lamports!==amount)throw Error('Operation ID already bound to another transfer');out(await inspect(record));return;}
 const account=await conn.getAccountInfo(destination,'finalized');if(account&&(account.executable||!account.owner.equals(web3.SystemProgram.programId)||account.data.length!==0))throw Error('Recipient is not a simple system wallet');
 const latest=await conn.getLatestBlockhash('finalized');
 const tx=new web3.Transaction({feePayer:owner,blockhash:latest.blockhash,lastValidBlockHeight:latest.lastValidBlockHeight}).add(web3.SystemProgram.transfer({fromPubkey:owner,toPubkey:destination,lamports}));
 const fee=(await conn.getFeeForMessage(tx.compileMessage(),'finalized')).value;
 if(fee===null)throw Error('Fee unavailable');
 const balance=await conn.getBalance(owner,'finalized');if(BigInt(balance)<lamports+BigInt(fee))throw Error('Insufficient balance including network fee');
 const pass=passphrase();let seed,keypair;
 try{seed=vault.verifiedSeed(network,id,pass,backup);keypair=web3.Keypair.fromSeed(seed);if(!keypair.publicKey.equals(owner))throw Error('Signer mismatch');tx.sign(keypair);}finally{seed?.fill(0);pass.fill(0);keypair?.secretKey.fill(0);}
 const signature=base58(tx.signature),raw=tx.serialize();
 record={schema:'services-wallet-transfer/v1',network,address:r.address,to:destination.toBase58(),lamports:amount,signature,raw:raw.toString('base64'),lastValidBlockHeight:latest.lastValidBlockHeight};
 // Atomic exclusive operation journal before any broadcast; if another process wins, never send.
 createOnce(path,record);
 try{const sent=await conn.sendRawTransaction(raw,{skipPreflight:false,preflightCommitment:'finalized',maxRetries:2});if(sent!==signature)throw Error('RPC signature mismatch');}catch{out({signature,network,state:'submission-unknown',instruction:'Reconcile with status; never create a replacement operation automatically'});return;}
 try{out(await inspect(record));}catch{out({signature,network,state:'submission-unknown',instruction:'Reconcile with status'});}
}
main().catch(()=>{console.error('Wallet operation failed. Check configuration, permissions, credentials and network; no automatic retry or replacement.');process.exitCode=1;});
