import {createHmac,timingSafeEqual,createPublicKey,verify} from 'node:crypto';
import {PublicKey,VersionedTransaction} from '@solana/web3.js';
const perps='https://perps-api.jup.ag/v1',predict='https://api.jup.ag/prediction/v1',usdc='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const mints={SOL:'So11111111111111111111111111111111111111112',BTC:'3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',ETH:'7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'};
const cats=['trending','crypto','sports','politics','finance','culture'];
function eligible(country){return process.env.JUPITER_APPROVED_TRADING==='YES'&&typeof country==='string'&&/^[A-Z]{2}$/.test(country)&&!['US','KR','AU','SG','CN','CU','IR','KP','SY','RU','BY'].includes(country)&&(process.env.JUPITER_APPROVED_COUNTRIES||'').split(',').includes(country)&&(process.env.JUPITER_ORDER_HMAC||'').length>=32;}
function wallet(s){if(typeof s!=='string'||new PublicKey(s).toBase58()!==s)throw Error('Invalid wallet');return s;}
async function provider(base,path,body){const key=process.env.JUPITER_API_KEY;const r=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(12000),method:body?'POST':'GET',headers:{'content-type':'application/json',...(base===predict&&key?{'x-api-key':key}:{})},...(body?{body:JSON.stringify(body)}:{})});if(!r.ok)throw Error('Jupiter returned HTTP '+r.status);return r.json();}
function signToken(p){return createHmac('sha256',process.env.JUPITER_ORDER_HMAC).update(p).digest('base64url');}
function seal(v){const p=Buffer.from(JSON.stringify(v)).toString('base64url');return p+'.'+signToken(p);}
function unseal(s){if(typeof s!=='string'||s.length>24000)throw Error('Invalid order token');const [p,m,...extra]=s.split('.');if(!p||!m||extra.length)throw Error('Invalid order token');const a=Buffer.from(m),b=Buffer.from(signToken(p));if(a.length!==b.length||!timingSafeEqual(a,b))throw Error('Invalid order token');return JSON.parse(Buffer.from(p,'base64url'));}
function parse(s){if(typeof s!=='string'||s.length>8192)throw Error('Invalid transaction');return VersionedTransaction.deserialize(Buffer.from(s,'base64'));}
function message(tx){return Buffer.from(tx.message.serialize());}
function signer(tx,w){const i=tx.message.staticAccountKeys.slice(0,tx.message.header.numRequiredSignatures).findIndex(k=>k.toBase58()===w);if(i<0)throw Error('Wallet not required signer');return i;}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 try{
 const op=req.query.op,country=process.env.VERCEL==='1'?req.headers['x-vercel-ip-country']:undefined;
 if(req.method==='GET'){
 if(op==='config')return res.json({network:'mainnet-beta',eligible:eligible(country),predictionConfigured:!!process.env.JUPITER_API_KEY});
 if(op==='jlp')return res.json({source:'Jupiter JLP',observedAt:Date.now(),data:await provider(perps,'/jlp-info')});
 if(op==='stats'){if(!Object.hasOwn(mints,req.query.asset))throw Error('Invalid asset');return res.json({source:'Jupiter Perps',observedAt:Date.now(),data:await provider(perps,'/market-stats?'+new URLSearchParams({mint:mints[req.query.asset]}))});}
 if(op==='events'){const category=req.query.category||'trending',query=String(req.query.query||'').trim();if(!cats.includes(category)||query.length>200)throw Error('Invalid filter');const q=query?{query,limit:'20'}:{filter:'trending',includeMarkets:'true',start:'0',end:'20',...(category==='trending'?{}:{category})};const data=await provider(predict,(query?'/events/search?':'/events?')+new URLSearchParams(q));if(!Array.isArray(data.data))throw Error('Invalid market response');return res.json({source:'Jupiter Predict',observedAt:Date.now(),events:data.data});}
 if(op==='positions')return res.json(await provider(perps,'/positions?'+new URLSearchParams({walletAddress:wallet(req.query.wallet)})));
 if(op==='predict-positions')return res.json(await provider(predict,'/positions?'+new URLSearchParams({ownerPubkey:wallet(req.query.wallet)})));
 }
 if(req.method!=='POST'||!['prepare','execute'].includes(op))return res.status(405).json({error:'Unknown operation'});
 if(!eligible(country))return res.status(403).json({error:'Provider-approved trading not enabled for this region'});
 const b=typeof req.body==='string'?JSON.parse(req.body):req.body;if(!b||JSON.stringify(b).length>30000)throw Error('Invalid body');
 if(op==='prepare'){
 const w=wallet(b.wallet),kind=b.kind;if(!['perps','predict'].includes(kind)||typeof b.amount!=='string'||!/^[1-9]\d{0,10}$/.test(b.amount)||BigInt(b.amount)<5000000n||BigInt(b.amount)>1000000000n)throw Error('Use 5–1000 USDC');
 let r,t,q;
 if(kind==='perps'){
 if(!Object.hasOwn(mints,b.asset)||!['long','short'].includes(b.side)||!['2','5','10'].includes(b.leverage))throw Error('Invalid perp order');
 r=await provider(perps,'/positions/increase',{walletAddress:w,asset:b.asset,inputToken:'USDC',inputTokenAmount:b.amount,side:b.side,leverage:b.leverage,maxSlippageBps:'100'});t=r.serializedTxBase64;q=r.quote;if(q?.side!==b.side)throw Error('Quote side mismatch');
 }else{
 if(!process.env.JUPITER_API_KEY||typeof b.marketId!=='string'||b.marketId.length>200||!b.marketId||!['yes','no'].includes(b.side))throw Error('Invalid prediction order or API configuration');
 r=await provider(predict,'/orders',{ownerPubkey:w,marketId:b.marketId,isYes:b.side==='yes',isBuy:true,depositAmount:b.amount,depositMint:usdc});t=r.transaction;q=r.order;
 if(!r.execution?.context||q?.marketId!==b.marketId||q?.userPubkey!==w||q?.isYes!==(b.side==='yes')||q?.isBuy!==true)throw Error('Prediction quote mismatch');
 }
 const tx=parse(t);signer(tx,w);
 return res.json({transaction:t,quote:q,metadata:r.txMetadata||r.txMeta,token:seal({kind,w,country,message:message(tx).toString('base64'),context:r.execution?.context,expires:Date.now()+60000})});
 }
 const v=unseal(b.token);if(v.country!==country||v.expires<Date.now()||!['perps','predict'].includes(v.kind))throw Error('Expired order');
 const tx=parse(b.signedTransaction),msg=message(tx);if(msg.toString('base64')!==v.message)throw Error('Transaction changed');
 const index=signer(tx,v.w),pk=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),new PublicKey(v.w).toBuffer()]),format:'der',type:'spki'});
 if(!verify(null,msg,pk,tx.signatures[index]))throw Error('Invalid wallet signature');
 const r=await provider(v.kind==='perps'?perps:predict,v.kind==='perps'?'/transaction/execute':'/execute',v.kind==='perps'?{action:'increase-position',serializedTxBase64:b.signedTransaction}:{signedTransaction:b.signedTransaction,context:v.context});
 return res.json({signature:r.txid||r.signature||null,providerStatus:r.status||null,status:'provider-response-not-fill'});
 }catch(e){return res.status(400).json({error:String(e.message).slice(0,150)});}
}
