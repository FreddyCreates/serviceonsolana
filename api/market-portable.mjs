import QRCode from 'qrcode';
import {PUBLIC_ORIGIN,PUBLIC_CACHE,PortableError,canonicalPath,htmlEscape,readPortableMarket,renderPortableMarket} from '../runtime/predict-portable.mjs';
const COMMON="default-src 'none'; style-src 'self'; img-src 'self'; script-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'";
export function makeMarketPortable({read=readPortableMarket,qr=QRCode.toBuffer.bind(QRCode)}={}){
 return async function handler(req,res){
  const mode=req.query?.mode;
  const embed=mode==='embed';
  res.setHeader('Content-Security-Policy',COMMON+"; frame-ancestors "+(embed?'https:':"'none'"));
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()');
  if(!embed)res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'&&req.method!=='HEAD'){res.setHeader('Allow','GET, HEAD');return res.status(405).end();}
  try{
   if(!['page','embed','qr'].includes(mode))throw new PortableError(404,'Not found');
   const address=req.query.market;
   const path=canonicalPath(address);
   const snap=await read(address);
   if(snap.market.address!==address||snap.network!=='devnet')throw new PortableError(503,'Market identity unavailable');
   res.setHeader('Cache-Control',PUBLIC_CACHE);
   if(mode==='qr'){
    res.setHeader('Content-Type','image/png');
    res.setHeader('Content-Disposition','inline; filename="coffer-market-qr.png"');
    const bytes=await qr(PUBLIC_ORIGIN+path,{type:'png',margin:4,width:768,errorCorrectionLevel:'M'});
    return req.method==='HEAD'?res.status(200).end():res.status(200).send(bytes);
   }
   res.setHeader('Content-Type','text/html; charset=utf-8');
   return req.method==='HEAD'?res.status(200).end():res.status(200).send(renderPortableMarket(snap,{embed}));
  }catch(e){
   res.setHeader('Cache-Control','no-store');
   res.setHeader('Content-Type','text/html; charset=utf-8');
   const status=e instanceof PortableError?e.status:503;
   const msg=e instanceof PortableError?e.message:'Market data temporarily unavailable';
   return req.method==='HEAD'?res.status(status).end():res.status(status).send('<!doctype html><html lang="en"><title>Coffer Arena · Market unavailable</title><main><h1>'+htmlEscape(msg)+'</h1><p>Solana devnet · test tokens only.</p></main></html>');
  }
 };
}
export default makeMarketPortable();
