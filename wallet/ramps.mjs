import {isIP} from 'node:net';
import {address} from '../runtime/portable.mjs';
export async function createTransakSession({wallet,asset='USDC',fiat='USD',userIp,orderId,environment='staging',apiKey,accessToken,referrerDomain},request=fetch){
 if(!['staging','production'].includes(environment)||wallet?.network!=='mainnet-beta'||!address(wallet.address)||!['SOL','USDC'].includes(asset)||!/^[A-Z]{3}$/.test(fiat)||!isIP(userIp)||!/^[a-zA-Z0-9_-]{8,80}$/.test(orderId)||!apiKey||!accessToken||typeof referrerDomain!=='string'||!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(referrerDomain))throw Error('Invalid on-ramp configuration or wallet');
 const staging=environment==='staging',host=staging?'api-gateway-stg.transak.com':'api-gateway.transak.com';
 const response=await request('https://'+host+'/api/v2/auth/session',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json','x-api-key':apiKey,'access-token':accessToken,'x-user-ip':userIp},body:JSON.stringify({widgetParams:{apiKey,referrerDomain,productsAvailed:'BUY',network:'solana',cryptoCurrencyCode:asset,fiatCurrency:fiat,walletAddress:wallet.address,disableWalletAddressForm:true,partnerOrderId:orderId}})});
 if(!response.ok)throw Error('On-ramp session unavailable: HTTP '+response.status);
 const body=await response.json(),url=new URL(body.data?.widgetUrl);
 if(url.protocol!=='https:'||url.hostname!==(staging?'global-stg.transak.com':'global.transak.com')||url.username||url.password||url.port||!url.searchParams.get('sessionId'))throw Error('Unexpected provider checkout URL');
 return {provider:'transak',environment,network:wallet.network,address:wallet.address,asset,orderId,checkoutUrl:url.href,state:'checkout-created-not-funded',expiresInSeconds:300};
}
