import {readPortableMarket,PUBLIC_CACHE} from '../runtime/predict-portable.mjs';
import {createRequire} from 'node:module';
import {Connection,PublicKey,Transaction,ComputeBudgetProgram} from '@solana/web3.js';
import {getAssociatedTokenAddressSync,createAssociatedTokenAccountIdempotentInstruction} from '@solana/spl-token';
const require=createRequire(import.meta.url);
const program=new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y'),mint=new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ');
const conn=new Connection(process.env.ARENA_DEVNET_RPC||'https://api.devnet.solana.com','finalized');
const key=s=>{if(typeof s!=='string'||new PublicKey(s).toBase58()!==s)throw Error('Invalid address');return new PublicKey(s);};
const amount=s=>{if(typeof s!=='string'||!/^[1-9]\d{0,8}$/.test(s)||Number(s)>100000000)throw Error('Use 1 to 100 million raw test units');return Number(s);};
async function guard(){if(await conn.getGenesisHash()!=='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG')throw Error('Wrong cluster');}
function row(x){const m=x.account;return {address:x.publicKey.toBase58(),name:Buffer.from(m.name).toString('utf8').replace(/\0+$/,''),authority:m.authority.toBase58(),endTs:m.endTs.toNumber(),resolved:!!m.resolved,winningSide:Number(m.winningSide||0)};}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');try{
 const op=req.query.op;
 if(req.method==='GET'&&op==='market'){
  res.setHeader('Access-Control-Allow-Origin','*');
  const snapshot=await readPortableMarket(req.query.market);
  res.setHeader('Cache-Control',PUBLIC_CACHE);return res.json(snapshot);
 }
 await guard();
 if(req.method==='GET'&&op==='receipt'){
  const sig=req.query.signature;if(typeof sig!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sig))throw Error('Invalid signature');
  const tx=await conn.getParsedTransaction(sig,{commitment:'finalized',maxSupportedTransactionVersion:0});
  if(!tx||tx.meta?.err||!tx.transaction.message.instructions.some(i=>i.programId.equals(program)))throw Error('No successful finalized pm-AMM transaction');
  return res.json({network:'devnet',signature:sig,slot:tx.slot,signers:tx.transaction.message.accountKeys.filter(k=>k.signer).map(k=>k.pubkey.toBase58()),classification:'verified program interaction; not verified profit or fill classification'});
 }
 const {PmAmmClient}=require('@pm-amm/sdk');const client=PmAmmClient.readOnly(conn,program,mint,{commitment:'finalized'});
 if(req.method==='GET'&&op==='markets'){
  const rows=await client.fetchAllMarkets(443),now=Math.floor(Date.now()/1000);
  return res.json({network:'devnet',program:program.toBase58(),markets:rows.filter(x=>x.account.collateralMint.equals(mint)&&!x.account.resolved&&x.account.endTs.toNumber()>now).slice(0,50).map(row)});
 }
 if(req.method==='GET'&&op==='balances'){
  const owner=key(req.query.wallet),market=key(req.query.market);const m=await client.fetchMarket(market);if(!m||!m.collateralMint.equals(mint))throw Error('Unknown market');
  const tokens=await conn.getParsedTokenAccountsByOwner(owner,{programId:new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')},'finalized');
  const total=k=>tokens.value.filter(a=>a.account.data.parsed.info.mint===k.toBase58()).reduce((n,a)=>n+BigInt(a.account.data.parsed.info.tokenAmount.amount),0n).toString();
  return res.json({network:'devnet',slot:tokens.context.slot,mUSDC:total(mint),yes:total(client.yesMint(market)),no:total(client.noMint(market)),solLamports:String(await conn.getBalance(owner,'finalized'))});
 }
 if(req.method!=='POST'||op!=='prepare')return res.status(405).json({error:'Unknown operation'});
 const b=typeof req.body==='string'?JSON.parse(req.body):req.body;if(!b||JSON.stringify(b).length>2048)throw Error('Invalid request');
 const owner=key(b.wallet),market=key(b.market),m=await client.fetchMarket(market);
 if(!m||!m.collateralMint.equals(mint))throw Error('Wrong collateral or market');
 const latest=await conn.getLatestBlockhash('finalized'),tx=new Transaction({feePayer:owner,blockhash:latest.blockhash,lastValidBlockHeight:latest.lastValidBlockHeight});
 tx.add(ComputeBudgetProgram.setComputeUnitLimit({units:1400000}));
 for(const token of [mint,client.yesMint(market),client.noMint(market)])tx.add(createAssociatedTokenAccountIdempotentInstruction(owner,getAssociatedTokenAddressSync(token,owner),owner,token));
 if(b.direction==='claim'){
  if(!m.resolved)throw Error('Market not resolved');tx.add(await client.ix.claimWinnings({signer:owner,market}));
 }else{
  if(m.resolved||m.endTs.toNumber()<=Math.floor(Date.now()/1000)||!['usdcToYes','usdcToNo','yesToUsdc','noToUsdc'].includes(b.direction))throw Error('Market unavailable');
  tx.add(await client.ix.swap({signer:owner,market,direction:b.direction,amountIn:amount(b.amount),minOutput:amount(b.minimum)}));
 }
 return res.json({network:'devnet',program:program.toBase58(),market:market.toBase58(),wallet:owner.toBase58(),transaction:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),lastValidBlockHeight:latest.lastValidBlockHeight});
 }catch(e){return res.status([400,404,503].includes(e.status)?e.status:503).json({error:String(e.message).slice(0,160)});}
}
