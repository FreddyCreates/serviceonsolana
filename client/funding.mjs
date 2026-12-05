import {WalletVault,readPrivate} from '../wallet/vault.mjs';
import {createTransakSession} from '../wallet/ramps.mjs';
import {predictionEvents,swapQuote} from '../wallet/market-data.mjs';
import {homedir} from 'node:os';
import {join} from 'node:path';
const [action,...args]=process.argv.slice(2);
try{
 let result;
 if(action==='onramp'){
  const [id,expectedAddress,asset,fiat,orderId]=args;
  const vault=new WalletVault(process.env.SERVICES_WALLET_HOME||join(homedir(),'.services-wallets'));
  const wallet=vault.get('mainnet-beta',id);
  if(wallet.address!==expectedAddress||process.env.SERVICES_CONFIRM_FUND!==expectedAddress)throw Error('Explicit pinned destination confirmation required');
  const env=process.env.TRANSAK_ENV||'staging';
  if(env==='production'&&process.env.SERVICES_PRODUCTION_ONRAMP!=='YES')throw Error('Production on-ramp not enabled');
  result=await createTransakSession({wallet,asset,fiat,orderId,environment:env,userIp:process.env.TRANSAK_USER_IP,apiKey:process.env.TRANSAK_API_KEY,accessToken:process.env.TRANSAK_ACCESS_TOKEN,referrerDomain:process.env.TRANSAK_REFERRER_DOMAIN});
 }else if(action==='markets')result=await predictionEvents({apiKey:process.env.JUPITER_API_KEY});
 else if(action==='quote')result=await swapQuote({inputMint:args[0],outputMint:args[1],amount:args[2],apiKey:process.env.JUPITER_API_KEY});
 else throw Error('Unknown funding command');
 console.log(JSON.stringify(result,null,2));
}catch{console.error('Funding or market request failed. Check provider, configuration and network. No funding or execution is assumed.');process.exitCode=1;}
