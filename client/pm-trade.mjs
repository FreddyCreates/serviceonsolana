import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {WalletVault,privateDir,readPrivate,createOnce} from '../wallet/vault.mjs';
import {verifyNetwork,classify} from '../wallet/network.mjs';
import {authorizeTrade,PM_PROGRAM,PM_DEVNET_MINT} from '../wallet/agent-trade-policy.mjs';
import {base58} from '../runtime/contract.mjs';
const require=createRequire(import.meta.url);
const {Connection,PublicKey,Keypair,Transaction,ComputeBudgetProgram}=require('@solana/web3.js');
const {getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction}=require('@solana/spl-token');
const {PmAmmClient}=require('@pm-amm/sdk');
const [action,id,...args]=process.argv.slice(2);
const root=process.env.SERVICES_WALLET_HOME||join(homedir(),'.services-wallets'),vault=new WalletVault(root);
const wallet=vault.get('devnet',id),owner=new PublicKey(wallet.address);
const conn=new Connection(process.env.SERVICES_SOLANA_RPC||'https://api.devnet.solana.com','finalized');
await verifyNetwork(conn,'devnet');
const program=new PublicKey(PM_PROGRAM),mint=new PublicKey(PM_DEVNET_MINT);
const client=PmAmmClient.readOnly(conn,program,mint,{commitment:'finalized'});
const output=x=>console.log(JSON.stringify(x,null,2));
const ledger=privateDir(join(root,'pm-trades'));
const pathFor=operation=>{if(!/^[a-zA-Z0-9_-]{8,64}$/.test(operation))throw Error('Invalid operation');return join(ledger,id+'--'+operation+'.json');};
const ata=m=>getAssociatedTokenAddressSync(m,owner);
async function status(record){const s=(await conn.getSignatureStatuses([record.signature],{searchTransactionHistory:true})).value[0];const height=await conn.getBlockHeight('finalized');return {network:'devnet',wallet:owner.toBase58(),signature:record.signature,market:record.market,slot:s?.slot??null,state:classify(s,height,record.lastValidBlockHeight),explorer:'https://explorer.solana.com/tx/'+record.signature+'?cluster=devnet'};}
async function main(){
 if(action==='faucet'){
  if(process.env.SERVICES_TEST_FAUCET!==wallet.address)throw Error('Confirm devnet faucet destination');
  const res=await fetch('https://pm-amm-devnet.vercel.app/api/faucet',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({wallet:wallet.address}),signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('Faucet unavailable: '+res.status);
  const body=await res.json();if(!body.ok||typeof body.signature!=='string')throw Error('Invalid faucet receipt');
  output({network:'devnet',asset:'mUSDC (test only)',signature:body.signature,state:'provider-reported; verify balances'});return;
 }
 if(action==='markets'){const rows=await client.fetchAllMarkets(443);const now=Math.floor(Date.now()/1000);output(rows.filter(x=>!x.account.resolved&&x.account.endTs.toNumber()>now&&x.account.collateralMint.equals(mint)).slice(0,50).map(x=>({market:x.publicKey.toBase58(),name:Buffer.from(x.account.name).toString('utf8').replace(/\0+$/,''),endTs:x.account.endTs.toString(),authority:x.account.authority.toBase58(),resolution:'creator authority'})));return;}
 if(action==='status'){const r=readPrivate(pathFor(args[0]));if(r.wallet!==wallet.address)throw Error('Journal identity mismatch');output(await status(r));return;}
 if(action!=='trade')throw Error('Unknown action');
 const [policyPath,intentPath,backup]=args;
 // The policy directory must be controlled by the owner, never by an agent process.
 const policy=readPrivate(resolve(policyPath)),intent=JSON.parse(readFileSync(intentPath,'utf8'));
 const a=authorizeTrade(policy,intent,{wallet:wallet.address}),journalPath=pathFor(a.operationId);
 if(process.env.SERVICES_APPROVE_POLICY!==a.operationId)throw Error('Owner must explicitly authorize this single operation');
 try{const prior=readPrivate(journalPath);if(prior.wallet!==wallet.address||prior.market!==a.market||prior.direction!==a.direction||prior.amountMicro!==a.amountMicro||prior.minOutputMicro!==a.minOutputMicro)throw Error('Existing operation mismatch');output(await status(prior));return;}catch(e){if(e.code!=='ENOENT')throw e;}
 const market=new PublicKey(a.market),state=await client.fetchMarket(market),slot=await conn.getSlot('finalized'),clock=await conn.getBlockTime(slot);
 if(clock===null||!state||state.resolved||state.endTs.toNumber()<=clock||a.expires<=clock||!state.collateralMint.equals(mint))throw Error('Market unavailable or expired');
 const before=await conn.getTokenAccountBalance(ata(mint),'finalized');
 if(BigInt(before.value.amount)<BigInt(a.amountMicro))throw Error('Insufficient test collateral');
 const yes=client.yesMint(market),no=client.noMint(market),latest=await conn.getLatestBlockhash('finalized');
 const tx=new Transaction({feePayer:owner,blockhash:latest.blockhash,lastValidBlockHeight:latest.lastValidBlockHeight});
 tx.add(ComputeBudgetProgram.setComputeUnitLimit({units:400000}));
 for(const m of [yes,no])tx.add(createAssociatedTokenAccountIdempotentInstruction(owner,ata(m),owner,m));
 tx.add(await client.ix.swap({signer:owner,market,direction:a.direction,amountIn:a.amountMicro,minOutput:a.minOutputMicro}));
 const fee=(await conn.getFeeForMessage(tx.compileMessage(),'finalized')).value;
 if(fee===null||fee>a.maxFeeLamports)throw Error('Network fee exceeds policy');
 const rawPass=readFileSync(0);let end=rawPass.length;while(end&&[10,13].includes(rawPass[end-1]))end--;const pass=Buffer.from(rawPass.subarray(0,end));rawPass.fill(0);
 let seed,key;
 try{seed=vault.verifiedSeed('devnet',id,pass,backup);key=Keypair.fromSeed(seed);if(!key.publicKey.equals(owner))throw Error('Signer mismatch');tx.sign(key);}finally{seed?.fill(0);pass.fill(0);key?.secretKey.fill(0);}
 const signature=base58(tx.signature),raw=tx.serialize();
 // Simulate the exact signed transaction, including minOutput. No replacement blockhash.
 const simulation=await conn.simulateTransaction(tx);
 if(simulation.value.err)throw Error('Swap simulation rejected');
 if(Math.floor(Date.now()/1000)>=a.expires)throw Error('Policy expired before send');
 const record={...a,wallet:wallet.address,signature,lastValidBlockHeight:latest.lastValidBlockHeight,raw:raw.toString('base64')};
 createOnce(journalPath,record);
 try{const sent=await conn.sendRawTransaction(raw,{skipPreflight:false,preflightCommitment:'finalized',maxRetries:2});if(sent!==signature)throw Error('Unexpected signature');output(await status(record));}
 catch{output({network:'devnet',signature,state:'submission-unknown',instruction:'Use status; do not create a replacement operation'});}
}
main().catch(e=>{console.error('pm-AMM operation failed; no automatic retry. '+String(e.message).slice(0,160));process.exitCode=1;});
