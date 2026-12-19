import {Connection,PublicKey} from '@solana/web3.js';
import {createRequire} from 'node:module';

export const PROGRAM='GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
export const COLLATERAL='3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
export const DEVNET_GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const PUBLIC_ORIGIN='https://call-for-wallets.vercel.app';
const require=createRequire(import.meta.url);
const FLAGS=Object.freeze({mode:'devnet',name:'Coffer Arena'});
export const PUBLIC_CACHE='public, max-age=0, s-maxage=20, must-revalidate';
export class PortableError extends Error {constructor(status,message){super(message);this.status=status;}}

export function publicKey(v){
 if(typeof v!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v))throw new PortableError(400,'Invalid market address');
 try{const k=new PublicKey(v);if(k.toBase58()!==v)throw Error();return k;}catch{throw new PortableError(400,'Invalid market address');}
}
export function cleanMarketName(v){
 const raw=typeof v==='string'?v:Buffer.from(v??[]).toString('utf8');
 return raw.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,' ').replace(/\s+/g,' ').trim().slice(0,180)||'Predict devnet market';
}
export function describeMarket(address,m,now=Math.floor(Date.now()/1000)){
 if(!m||m.collateralMint?.toBase58()!==COLLATERAL)throw new PortableError(404,'Devnet market not found');
 const endTs=Number(m.endTs?.toString());
 if(!Number.isSafeInteger(endTs)||endTs<0||endTs>8_640_000_000_000)throw new PortableError(503,'Market close time unavailable');
 const resolved=m.resolved===true;
 const winner=Number(m.winningSide);
 return {
  network:FLAGS.mode,program:PROGRAM,collateralMint:COLLATERAL,
  market:{address:publicKey(address).toBase58(), name:cleanMarketName(m.name),
   authority:publicKey(m.authority?.toBase58()).toBase58(),
   endTs,resolved,winningSide:resolved&&Number.isSafeInteger(winner)?winner:null,
   state:resolved?'resolved':endTs<=now?'closed':'open'},
 };
}
const RPC_FETCH_DEADLINE_MS=6500;
const conn=new Connection(process.env.ARENA_DEVNET_RPC||'https://api.devnet.solana.com',{
 commitment:'finalized',disableRetryOnRateLimit:true,
 fetch:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(RPC_FETCH_DEADLINE_MS),redirect:'error'}),
});
export async function readPortableMarket(address,{connection=conn,sdk}={}){
 const k=publicKey(address);
 try {
  if(await connection.getGenesisHash()!==DEVNET_GENESIS)throw new PortableError(503,'Verified devnet RPC unavailable');
  const info=await connection.getAccountInfo(k,'finalized');
  const program=new PublicKey(PROGRAM),mint=new PublicKey(COLLATERAL);
  if(!info||info.executable||!info.owner.equals(program))throw new PortableError(404,'Devnet market not found');
  if(info.data?.length!==443)throw new PortableError(404,'Devnet market not found');
  const {PmAmmClient}=sdk??require('@pm-amm/sdk');
  const client=PmAmmClient.readOnly(connection,program,mint,{commitment:'finalized'});
  return describeMarket(address,await client.fetchMarket(k));
 } catch (e) {
  if(e instanceof PortableError)throw e;
  throw new PortableError(503,'Devnet market data temporarily unavailable');
 }
}
export const htmlEscape=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const canonicalPath=address=>'/m/'+publicKey(address).toBase58();
export function renderPortableMarket(snapshot,{embed=false}={}){
 const m=snapshot.market, x=htmlEscape;
 const route=canonicalPath(m.address),canonical=PUBLIC_ORIGIN+route;
 const canonicalAddress=x(m.address);
 const closes=new Date(m.endTs*1000).toISOString().replace('T',' ').slice(0,16)+' UTC';
 const state={open:'Open',closed:'Closed · awaiting result',resolved:'Resolved'}[m.state];
 const description='Predict market on Solana devnet. Test tokens only. View the market on Coffer Arena.';
 const image=PUBLIC_ORIGIN+(m.address==='JQZ278vorEvGgpneaGKseJSaQ6THUwxWzWurz1oPK4c' ? '/predict-demo-sol-card.png':'/predict-share-card.png');
 const telegram='https://t.me/share/url?'+new URLSearchParams({url:canonical,text:m.name});
 const social='https://twitter.com/intent/tweet?'+new URLSearchParams({url:canonical,text:m.name});
 const action=embed?route:'/arena?market='+encodeURIComponent(m.address);
 const view=embed?'Open on Coffer Arena':m.state==='open'?'Open market in Arena':'View market in Arena';
 const snippet='<iframe src="'+PUBLIC_ORIGIN+'/embed/'+m.address+'" title="Devnet Predict market" width="430" height="250" sandbox="allow-popups allow-popups-to-escape-sandbox" loading="lazy" referrerpolicy="no-referrer"></iframe>';
 return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${x(m.name)} · Coffer Arena</title><meta name="description" content="${x(description)}">
<link rel="canonical" href="${x(canonical)}"><meta property="og:title" content="${x(m.name)}">
<meta property="og:description" content="${x(description)}"><meta property="og:type" content="website">
<meta property="og:url" content="${x(canonical)}"><meta property="og:image" content="${x(image)}">
<meta property="og:image:alt" content="Coffer Arena on Solana devnet. Open the market for verified details.">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${x(m.name)}">
<meta name="twitter:description" content="${x(description)}"><meta name="twitter:image" content="${x(image)}">
<link rel="stylesheet" href="/predict-portable.css"></head>
<body class="${embed?'market-embed':'market-standalone'}" data-market="${canonicalAddress}"><main>
<p class="kicker">COFFER ARENA <span>•</span> PREDICT</p>
<p class="label">SOLANA DEVNET · TEST TOKENS ONLY</p>
<h1>${x(m.name)}</h1>
<p class="market-state">${x(state)} <span>·</span> Closes ${x(closes)}</p>
<a class="primary" href="${x(action)}"${embed?' target="_blank" rel="noopener noreferrer"':''}>${view}</a>
${embed?'':`<details><summary>Share this market</summary>
<p><a href="${x(social)}" target="_blank" rel="noopener noreferrer">Share on X</a>
<a href="${x(telegram)}" target="_blank" rel="noopener noreferrer">Share on Telegram</a>
<a href="/market-qr/${canonicalAddress}.png" download="coffer-market-qr.png">Download video QR</a></p>
<label for="permalink">Market link</label><input id="permalink" readonly value="${x(canonical)}">
<label for="embed-code">Website embed (read-only)</label><textarea id="embed-code" rows="3" readonly>${x(snippet)}</textarea>
<p class="note">Add the QR to footage or a livestream overlay. Signing stays on Coffer Arena.</p></details>
<a class="note" href="https://explorer.solana.com/address/${canonicalAddress}?cluster=devnet" rel="noopener noreferrer">Verify market account on Solana</a>`}
</main></body></html>`;
}
