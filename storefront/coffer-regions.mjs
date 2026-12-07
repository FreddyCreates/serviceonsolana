// Regional discovery settings, never a country-of-access or order authorization signal.
export const DESKS = Object.freeze({
  us: Object.freeze({locale:'en-US', topics:Object.freeze(['Federal Reserve','US inflation','US elections','Bitcoin'])}),
  mx: Object.freeze({locale:'es-MX', topics:Object.freeze(['Mexico','Banxico','Mexico elections','USDMXN'])}),
  br: Object.freeze({locale:'pt-BR', topics:Object.freeze(['Brazil','Banco Central do Brasil','Brazil elections','USDBRL'])}),
  latam: Object.freeze({locale:'es-419', topics:Object.freeze(['Latin America','Argentina','Colombia','Chile'])}),
});
const COPY=Object.freeze({
  en:{title:'Regional markets',description:'Browse Jupiter Predict with regional search shortcuts. Results depend on the venue’s listings.',region:'Content region',language:'Language',topics:'Search topics',searched:'Search:',notice:'This selector changes discovery, not trading access. Quotes remain in the venue’s units; no FX conversion.',unavailable:'Jupiter market data is unavailable right now.',empty:'No events found for this search.'},
  es:{title:'Mercados regionales',description:'Explora Jupiter Predict con búsquedas regionales. Los resultados dependen de los mercados del proveedor.',region:'Región de contenido',language:'Idioma',topics:'Temas de búsqueda',searched:'Búsqueda:',notice:'Este selector cambia la búsqueda, no el acceso a operar. Los precios conservan las unidades del proveedor; no se convierten divisas.',unavailable:'Los datos de Jupiter no están disponibles por ahora.',empty:'No se encontraron eventos para esta búsqueda.'},
  pt:{title:'Mercados regionais',description:'Explore a Jupiter Predict com buscas regionais. Os resultados dependem das listagens do provedor.',region:'Região do conteúdo',language:'Idioma',topics:'Temas de busca',searched:'Busca:',notice:'Esta seleção muda a busca, não a permissão para negociar. Os preços mantêm as unidades do provedor; não há conversão cambial.',unavailable:'Os dados da Jupiter estão indisponíveis no momento.',empty:'Nenhum evento encontrado para esta busca.'},
});
export function resolveDesk(region, language){
  const id=Object.hasOwn(DESKS,region)?region:'us';
  const {locale,topics}=DESKS[id];
  const lang=Object.hasOwn(COPY,language)?language:locale.split('-')[0];
  return {id,lang,locale:lang===locale.split('-')[0]?locale:{en:'en-US',es:'es-419',pt:'pt-BR'}[lang],topics,copy:COPY[lang]};
}
export function marketFilters({query='',category='trending'}={}){
  const clean=String(query).trim().slice(0,200);
  return clean?{query:clean,category:'trending'}:{query:'',category};
}
export function createRequestGate(){
  let revision=0;
  return {next:()=>++revision,current:id=>id===revision};
}
