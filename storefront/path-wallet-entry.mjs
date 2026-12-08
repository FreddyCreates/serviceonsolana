import {Connection,PublicKey,Transaction,TransactionInstruction,SystemProgram} from '@solana/web3.js';
import {Buffer} from 'buffer';
const DEVNET='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const connection=new Connection('https://api.devnet.solana.com','finalized');
const $=id=>document.getElementById(id);
const output=$('wallet-path-status');
let wallet=null, busy=false;
const msg=x=>{output.textContent=x;};
const storage='services-path-pending-v1';
function pending(){const value=localStorage.getItem(storage);return value?JSON.parse(value):null;}
async function checkNetwork(){if(await connection.getGenesisHash()!==DEVNET)throw Error('Wrong network');}
async function config(){const r=await fetch('/api/trading/path-markets'),body=await r.json();if(!r.ok||body.network!=='devnet')throw Error('No verified devnet program');return body;}
const amount=s=>{if(!/^[1-9][0-9]{0,15}$/.test(s)||BigInt(s)>100000000n)throw Error('Use 1–100,000,000 lamports (0.1 test SOL maximum)');return BigInt(s);};
async function discriminator(name){return Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('global:'+name))).subarray(0,8);}
async function reconcile(){
 const p=pending();if(!p){msg('No locally journaled transaction.');return;}
 await checkNetwork();
 const st=(await connection.getSignatureStatuses([p.signature],{searchTransactionHistory:true})).value[0];
 if(st?.confirmationStatus==='finalized'){
  msg((st.err?'Finalized failure':'Finalized success')+' · '+p.signature);
  localStorage.removeItem(storage);
 }else{msg('Pending or unresolved: '+p.signature+' · do not submit a replacement.');}
 const link=$('wallet-path-explorer');link.href='https://explorer.solana.com/tx/'+p.signature+'?cluster=devnet';link.hidden=false;
}
$('wallet-path-connect').onclick=async()=>{try{
 const p=window.phantom?.solana;if(!p?.isPhantom||!p.signTransaction)throw Error('Open in Phantom or install the extension');
 const r=await p.connect();await checkNetwork();wallet={provider:p,owner:r.publicKey.toString()};msg('Devnet signer '+wallet.owner);
}catch(e){msg(e.message);}};
$('wallet-path-check').onclick=()=>reconcile().catch(e=>msg(e.message));
$('wallet-path-form').onsubmit=async e=>{
 e.preventDefault();if(busy)return;busy=true;e.submitter.disabled=true;
 try{
  if(pending())throw Error('Reconcile existing transaction first');
  if(!wallet||wallet.provider.publicKey?.toString()!==wallet.owner)throw Error('Connect the intended wallet');
  await checkNetwork();const d=Object.fromEntries(new FormData(e.target)),snapshot=await config();
  const m=snapshot.markets.find(m=>m.address===d.market);if(!m)throw Error('Market not present in finalized registry');
  const program=new PublicKey(snapshot.program),path=new PublicKey(m.address),owner=new PublicKey(wallet.owner);
  const [position]=PublicKey.findProgramAddressSync([Buffer.from('path-position'),path.toBuffer(),owner.toBuffer()],program);
  let keys,data;
  if(d.action==='stake'){
   if(m.state!==0||m.start<=Math.floor(Date.now()/1000))throw Error('Market closed');
   const outcome=Number(d.outcome);if(!/^[0-8]$/.test(d.outcome)||outcome>=(m.mode%2===0?9:3))throw Error('Invalid outcome');
   const n=amount(d.lamports),body=Buffer.alloc(9);body[0]=outcome;body.writeBigUInt64LE(n,1);
   data=Buffer.concat([await discriminator('stake_path'),body]);
   keys=[{pubkey:owner,isSigner:true,isWritable:true},{pubkey:path,isSigner:false,isWritable:true},{pubkey:position,isSigner:false,isWritable:true},{pubkey:SystemProgram.programId,isSigner:false,isWritable:false}];
  }else if(d.action==='claim'){
   if(m.state===0)throw Error('Market not settled');
   data=await discriminator('claim_path');
   keys=[{pubkey:owner,isSigner:true,isWritable:true},{pubkey:path,isSigner:false,isWritable:true},{pubkey:position,isSigner:false,isWritable:true}];
  }else if(d.action==='finalize'){
   if(m.state!==0||Math.floor(Date.now()/1000)<m.start+2*m.interval+60)throw Error('Finalization not available');
   data=await discriminator('finalize_path');keys=[{pubkey:path,isSigner:false,isWritable:true}];
  }else throw Error('Unknown action');
  const latest=await connection.getLatestBlockhash('finalized'),tx=new Transaction({feePayer:owner,blockhash:latest.blockhash,lastValidBlockHeight:latest.lastValidBlockHeight}).add(new TransactionInstruction({programId:program,keys,data}));
  const unsigned=Buffer.from(tx.serializeMessage());const signed=await wallet.provider.signTransaction(tx);
  if(!Buffer.from(signed.serializeMessage()).equals(unsigned)||!signed.verifySignatures())throw Error('Wallet returned modified or invalid transaction');
  const raw=signed.serialize(),alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const bytes=Buffer.from(signed.signature);let n=BigInt('0x'+bytes.toString('hex')),s='';while(n){s=alphabet[Number(n%58n)]+s;n/=58n;}for(const b of bytes){if(b!==0)break;s='1'+s;}
  // Persist signature before broadcast. If local storage is unavailable, never send.
  localStorage.setItem(storage,JSON.stringify({signature:s,market:d.market,action:d.action,wallet:wallet.owner,network:'devnet'}));
  try{const sent=await connection.sendRawTransaction(raw,{skipPreflight:false,preflightCommitment:'finalized',maxRetries:2});if(sent!==s)throw Error('RPC returned unexpected signature');}catch{msg('Submission uncertain: '+s+' · reconcile, do not replace');return;}
  await reconcile();
 }catch(e){msg(e.message||'Wallet operation rejected');}finally{busy=false;e.submitter.disabled=false;}
};
