import test from 'node:test';
import {strictEqual as check, deepStrictEqual as equal} from 'node:assert';
import {readFile} from 'node:fs/promises';
import * as regions from '../storefront/coffer-regions.mjs';
import * as snapshots from '../storefront/coffer-snapshots.mjs';

test('regional defaults, language override, and safe fallbacks',()=>{
  for(const [id,lang,locale] of [['us','en','en-US'],['mx','es','es-MX'],['br','pt','pt-BR'],['latam','es','es-419']]){
    const desk=regions.resolveDesk(id);
    equal([desk.id,desk.lang,desk.locale],[id,lang,locale]);
  }
  check(regions.resolveDesk('mx','en').locale,'en-US');
  check(regions.resolveDesk('mx','en').topics[1],'Banxico');
  check(regions.resolveDesk('__proto__','constructor').id,'us');
  equal(regions.marketFilters({query:' Banxico ',category:'sports'}),{query:'Banxico',category:'trending'});
  equal(regions.marketFilters({query:' ',category:'sports'}),{query:'',category:'sports'});
});
async function runEntry(source, html, helpers, check){
  const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
  class Node {
    constructor(){this.children=[];this.value='';this.textContent=''}
    append(...kids){this.children.push(...kids)}
    replaceChildren(...kids){this.children=kids}
  }
  const elements=Object.fromEntries([...ids].map(id=>[id,new Node()]));
  elements.asset.value='SOL';
  const tape=['SOL','BTC','ETH'].map((asset)=>{const parts={strong:new Node(),small:new Node()};const n=new Node();n.dataset={asset};n.querySelector=id=>parts[id];return n;});
  elements['price-tape'].querySelectorAll=()=>tape;
  elements['region-language'].value='auto';
  let clock=100_000, price=120.25;
  const requests=[], pending=[];
  class Fields { constructor(){return [['query',elements['market-query'].value],['category','trending']]}}
  const AsyncFn=Object.getPrototypeOf(async function(){}).constructor;
  const fn=new AsyncFn('Connection','Transaction','VersionedTransaction','Buffer','resolveDesk','marketFilters','createRequestGate','createMarketSnapshots','describeMarketSnapshot','window','setInterval','document','location','fetch','FormData',source.replace(/^import .*\n/gm,''));
  const reply=data=>({ok:true,json:async()=>data});
  await fn(class {},{}, {}, {},helpers.resolveDesk,helpers.marketFilters,helpers.createRequestGate,(load,onChange)=>snapshots.createMarketSnapshots(load,onChange,()=>clock),snapshots.describeMarketSnapshot,
    {addEventListener(){}},()=>{},
    {getElementById:id=>elements[id],createElement:()=>new Node(),addEventListener(){}}, {search:'?desk=mx'},
    (url,options)=>{
      const params=new URL('https://coffer.test'+url).searchParams;
      requests.push([params,options]);
      if(params.get('op')==='config')return reply({eligible:false});
      if(params.get('op')==='stats')return reply({source:'Jupiter Perps',data:{price:params.get('asset')==='ETH'?0:price},observedAt:clock});
      return new Promise(resolve=>pending.push(resolve));
    }, Fields);
  check(elements['regional-desk'].lang,'es');
  check(elements['region-topics'].children[1].textContent,'Banxico');
  check(elements['region-topics'].children[1].type,'button');
  elements['region-topics'].children[1].onclick();
  check(requests.at(-1)[0].get('query'),'Banxico');
  check(requests.at(-1)[0].has('country'),false);
  elements.region.value='br';elements.region.onchange();
  check(elements['regional-desk'].lang,'pt');
  elements['region-topics'].children[0].onclick();
  check(requests.at(-1)[0].get('query'),'Brazil');
  check(requests.every(([,options])=>!options.method),true);
  const result=name=>reply({observedAt:0,events:[{eventId:name,markets:[]}]});
  pending[3](result('Brazil fixture'));
  for(let i=0;i<5;i++)await Promise.resolve();
  pending[2](result('stale regional fixture'));pending[1](result('stale Mexico fixture'));pending[0](result('stale initial fixture'));
  for(let i=0;i<5;i++)await Promise.resolve();
  check(elements.events.children.length,1);
  check(elements.events.children[0].children[0].textContent,'Brazil fixture');
  check(elements['eligibility'].textContent.startsWith('Read-only:'),true);
  check(elements['perps-controls'].disabled,true);
  check(elements['predict-controls'].disabled,true);
  check(tape[0].querySelector('strong').textContent,'$120.25');
  check(tape[2].querySelector('strong').textContent,'Unavailable');
  check(requests.filter(([query])=>query.get('op')==='stats'&&query.get('asset')==='SOL').length,1);
  check(elements.price.textContent.includes('SOL · $120.25 · Fetched'),true);
  clock += 12_000; price=113;
  elements.asset.onchange();
  for(let i=0;i<12;i++)await Promise.resolve();
  check(tape[0].querySelector('strong').textContent,'$113.00');
  check(elements.price.textContent.includes('SOL · $113.00 · Fetched'),true);
  clock += 12_000; price=0;
  elements.asset.onchange();
  for(let i=0;i<12;i++)await Promise.resolve();
  check(tape[0].querySelector('strong').textContent,'$113.00');
  check(tape[0].querySelector('small').textContent.startsWith('Stale · last fetched'),true);
  check(elements.price.textContent.includes('SOL · $113.00 · Stale · last fetched'),true);

}

test('regional entry only searches and ignores late responses',async()=>{
  const source=await readFile(new URL('../storefront/coffer-entry.mjs',import.meta.url),'utf8');
  const html=await readFile(new URL('../storefront/coffer.html',import.meta.url),'utf8');
  await runEntry(source,html,regions,check);
});
