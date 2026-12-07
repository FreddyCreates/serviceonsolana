import {Connection,Transaction,VersionedTransaction} from '@solana/web3.js';
import {Buffer} from 'buffer';
import {resolveDesk,marketFilters,createRequestGate} from './coffer-regions.mjs';
const $=id=>document.getElementById(id),rpc=new Connection('https://api.mainnet-beta.solana.com','finalized'),key='coffer-pending-v1';let wallet,order,eligible=false,busy=false,predictionConfigured=null;
async function api(op,b={},post=false){const r=await fetch('/api/jupiter?'+new URLSearchParams({op,...(!post?b:{})}),post?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}:{});const j=await r.json();if(!r.ok)throw Error(j.error||'Unavailable');return j;}
async function network(){if(await rpc.getGenesisHash()!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')throw Error('Wrong chain');}
const receipt=s=>$('receipt').textContent=s;
const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
$('connect').onclick=async()=>{try{const p=window.coffer?.solana||window.phantom?.solana;if(!p?.signTransaction)throw Error('Coffer or Phantom required');const r=await p.connect();await network();wallet={p,address:r.publicKey.toString()};$('wallet').textContent=wallet.address;order=null;$('sign').disabled=true;}catch(e){receipt(e.message);}};
const statsCache=new Map(), priceFormat=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:4});
async function marketSnapshot(asset){
  const prior=statsCache.get(asset);
  if(prior&&Date.now()-prior.at<12000)return prior.request;
  const entry={at:Date.now(),request:api('stats',{asset}).then(r=>{
    const price=Number(r.data?.price),time=Number(r.observedAt);
    if(r.source!=='Jupiter Perps'||!Number.isFinite(price)||price<=0||!Number.isFinite(time)||time<=0)throw Error('Invalid quote');
    return {price:priceFormat.format(price),time:new Date(time).toLocaleTimeString()};
  })};
  statsCache.set(asset,entry);
  return entry.request;
}
async function stats(){
  const asset=$('asset').value;
  try{
    const snap=await marketSnapshot(asset);
    if($('asset').value===asset)$('price').textContent='Jupiter reported price: '+snap.price+' · '+snap.time;
  }catch{if($('asset').value===asset)$('price').textContent='Jupiter Perps price is unavailable right now.';}
}
$('asset').onchange=stats;
if($('price-tape')?.querySelectorAll)for(const button of $('price-tape').querySelectorAll('[data-asset]')){
  const asset=button.dataset.asset;
  button.onclick=()=>{$('asset').value=asset;void stats();$('perps-desk').scrollIntoView({block:'nearest'});};
  marketSnapshot(asset).then(snap=>{button.querySelector('strong').textContent=snap.price;button.querySelector('small').textContent='Fetched '+snap.time;},()=>{button.querySelector('strong').textContent='Unavailable';button.querySelector('small').textContent='No Jupiter snapshot';});
}
const cents=x=>Number.isFinite(Number(x))&&x!==null&&x!==undefined&&Number(x)>=0&&Number(x)<=1000000?(Number(x)/10000).toFixed(1)+'¢':'—';
const eventRequests=createRequestGate();
const userSearch=$('market-query'), regionalSelect=$('region'), languageSelect=$('region-language');
const browse=new URLSearchParams(location.search), deskRequest=browse.get('desk'), languageRequest=browse.get('lang');
regionalSelect.value=resolveDesk(deskRequest??'us').id;
if(['en','es','pt'].includes(languageRequest))languageSelect.value=languageRequest;
let desk;
function renderRegionalDesk(){
  desk=resolveDesk(regionalSelect.value,languageSelect.value);
  $('regional-desk').lang=desk.lang;
  for(const [id,k] of [['regional-title','title'],['regional-description','description'],['region-label','region'],['language-label','language'],['region-topics-label','topics'],['region-notice','notice']])$(id).textContent=desk.copy[k];
  const buttons=desk.topics.map(topic=>{
    const b=node('button',topic);b.type='button';
    b.onclick=()=>{userSearch.value=topic;void events();};
    return b;
  });
  $('region-topics').replaceChildren(...buttons);
}
function updateDiscoveryView(){
  const previous=desk;
  if(previous?.topics.includes(userSearch.value))userSearch.value='';
  renderRegionalDesk();
  if(typeof history!=='undefined'){
    const url=new URL(location.href);
    url.searchParams.set('desk',desk.id);
    if(languageSelect.value==='auto')url.searchParams.delete('lang');else url.searchParams.set('lang',desk.lang);
    history.replaceState(null,'',url);
  }
  void events();
}
regionalSelect.onchange=updateDiscoveryView;
languageSelect.onchange=updateDiscoveryView;
renderRegionalDesk();
async function events(){
  const id=eventRequests.next();
  const b=marketFilters(Object.fromEntries(new FormData($('search'))));
  const selected=desk;
  $('events').replaceChildren();
  if(predictionConfigured===false){$('events-status').lang='en';$('events-status').textContent='Jupiter Predict data is not configured on this deployment.';return;}
  $('events-status').textContent='Jupiter Predict…';
  try{
    const r=await api('events',b);
    if(!eventRequests.current(id))return;
    $('events-status').lang=selected.lang;
    const stamp=new Date(r.observedAt).toLocaleTimeString(selected.locale);
    $('events-status').textContent='Jupiter Predict · '+stamp+(b.query?' · '+selected.copy.searched+' '+b.query:'');
    for(const e of r.events){
      const card=node('article','');
      card.append(node('h3',e.metadata?.title||e.eventId),node('p','USD volume: '+(e.volumeUsd??'—')));
      for(const m of (e.markets||[]).slice(0,10)){
        const row=node('div','');row.append(node('p',m.title||m.marketId));
        for(const side of ['yes','no']){
          const label=side.toUpperCase()+' '+cents(m.pricing?.[side==='yes'?'buyYesPriceUsd':'buyNoPriceUsd']);
          if(!eligible){row.append(node('span',label));continue;}
          const btn=node('button',label);btn.type='button';btn.disabled=m.tradable!==true||m.status!=='open';
          btn.onclick=()=>{$('market').value=m.marketId;$('side').value=side;};row.append(btn);
        }
        card.append(row);
      }
      $('events').append(card);
    }
    if(!r.events.length)$('events-status').textContent+=' · '+selected.copy.empty;
  }catch{
    if(!eventRequests.current(id))return;
    $('events-status').lang=selected.lang;
    $('events-status').textContent=selected.copy.unavailable;
  }
}
$('search').onsubmit=e=>{e.preventDefault();void events();};
function micro(s){if(!/^\d{1,4}(\.\d{1,2})?$/.test(s))throw Error('Invalid amount');const [a,b='']=s.split('.');return (BigInt(a)*1000000n+BigInt(b.padEnd(6,'0'))).toString();}
for(const kind of ['perps','predict'])$(kind).onsubmit=async e=>{e.preventDefault();order=null;$('sign').disabled=true;try{if(!wallet||!eligible)throw Error('Wallet or provider eligibility unavailable');if(localStorage.getItem(key))throw Error('Reconcile pending order first');const d=Object.fromEntries(new FormData(e.target));const r=await api('prepare',{...d,kind,wallet:wallet.address,amount:micro(d.usd)},true);order={...r,wallet:wallet.address};$('quote').textContent=JSON.stringify({intent:d,quote:r.quote,metadata:r.metadata},null,2);$('sign').disabled=false;}catch(e){receipt(e.message);}};
function base58(bytes){const a='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';let n=BigInt('0x'+Buffer.from(bytes).toString('hex')),s='';while(n){s=a[Number(n%58n)]+s;n/=58n;}for(const b of bytes){if(b!==0)break;s='1'+s;}return s;}
$('sign').onclick=async()=>{if(busy||!order)return;busy=true;$('sign').disabled=true;try{if(localStorage.getItem(key)||wallet.address!==order.wallet||wallet.p.publicKey?.toString()!==wallet.address)throw Error('Pending order or wallet changed');await network();const raw=Buffer.from(order.transaction,'base64'),v=VersionedTransaction.deserialize(raw),original=Buffer.from(v.message.serialize()),signed=await wallet.p.signTransaction(v.version==='legacy'?Transaction.from(raw):v),encoded=Buffer.from(signed.serialize({requireAllSignatures:false,verifySignatures:false})),parsed=VersionedTransaction.deserialize(encoded);if(!Buffer.from(parsed.message.serialize()).equals(original))throw Error('Wallet changed transaction');const simulation=await rpc.simulateTransaction(parsed,{sigVerify:false,commitment:'confirmed'});if(simulation.value.err)throw Error('Simulation rejected');
const first=parsed.signatures[0],signature=first?.some(x=>x!==0)?base58(first):null;
localStorage.setItem(key,JSON.stringify({signature,wallet:wallet.address,at:Date.now()}));
const r=await api('execute',{token:order.token,signedTransaction:encoded.toString('base64')},true);
localStorage.setItem(key,JSON.stringify({signature:r.signature||signature,wallet:wallet.address,at:Date.now()}));await reconcile();
}catch(e){receipt(e.message+' · reconcile before retry');}finally{order=null;busy=false;}};
async function reconcile(){const raw=localStorage.getItem(key);if(!raw){receipt('No pending local transaction');return;}const p=JSON.parse(raw);if(!p.signature){receipt('Submission unknown; review wallet and venue history. No replacement is safe automatically.');return;}await network();const s=(await rpc.getSignatureStatuses([p.signature],{searchTransactionHistory:true})).value[0];$('explorer').href='https://explorer.solana.com/tx/'+encodeURIComponent(p.signature);$('explorer').hidden=false;receipt((s?.confirmationStatus==='finalized'?(s.err?'Finalized failure':'Finalized transaction; check venue fill'):'Pending / unresolved')+' · '+p.signature);if(s?.confirmationStatus==='finalized')localStorage.removeItem(key);}
$('check').onclick=()=>reconcile().catch(e=>receipt(e.message));
for(const [id,op,out] of [['positions','positions','perp-positions'],['prediction-positions','predict-positions','predict-positions']])$(id).onclick=async()=>{try{if(!wallet)throw Error('Connect wallet');$(out).textContent=JSON.stringify(await api(op,{wallet:wallet.address}),null,2);}catch(e){$(out).textContent=e.message;}};
try{const c=await api('config');eligible=c.eligible===true;$('eligibility').textContent=eligible?'Provider-approved region; venue checks apply.':'Read-only: order entry is not enabled for this connection.';predictionConfigured=c.predictionConfigured!==false;}catch{$('eligibility').textContent='Read-only: trading access could not be verified.';}
$('perps-controls').disabled=!eligible;$('predict-controls').disabled=!eligible;
void stats();void events();