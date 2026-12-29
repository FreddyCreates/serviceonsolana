export const networks={
 'mainnet-beta':{genesis:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',rpc:'https://api.mainnet-beta.solana.com'},
 devnet:{genesis:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',rpc:'https://api.devnet.solana.com'},
 localnet:{genesis:null,rpc:'http://127.0.0.1:8899'}
};
const LOOPBACK_HOSTS=new Set(['127.0.0.1','localhost','::1','[::1]']);
export function validateRpcUrl(rpc,network){
 if(!Object.hasOwn(networks,network))throw Error('Unsupported network');
 const url=new URL(rpc);
 if(url.username||url.password)throw Error('RPC URL must not embed credentials');
 if(network==='localnet'){
  if((url.protocol!=='http:'&&url.protocol!=='https:')||!LOOPBACK_HOSTS.has(url.hostname))throw Error('localnet RPC must be a loopback address');
  return url.toString();
 }
 if(url.protocol!=='https:')throw Error('Use a trusted HTTPS RPC endpoint');
 return url.toString();
}
export async function verifyNetwork(connection,network,{expectedGenesis}={}){
 if(!Object.hasOwn(networks,network))throw Error('RPC network mismatch');
 const actual=await connection.getGenesisHash();
 if(typeof actual!=='string'||!actual)throw Error('RPC network mismatch');
 if(network==='localnet'){
  if(actual===networks['mainnet-beta'].genesis||actual===networks.devnet.genesis)throw Error('Refusing localnet operation against public cluster');
  if(expectedGenesis&&actual!==expectedGenesis)throw Error('RPC network mismatch');
  return actual;
 }
 if(actual!==networks[network].genesis)throw Error('RPC network mismatch');
 return actual;
}
export function transferAmount(value){if(typeof value!=='string'||!/^[1-9][0-9]{0,15}$/.test(value))throw Error('Use positive integer lamports');const n=BigInt(value);if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Amount exceeds safe client range');return n;}
export function classify(status,finalizedHeight,lastValidBlockHeight){
 if(status?.confirmationStatus==='finalized')return status.err?'failed-finalized':'finalized';
 if(status)return status.err?'pending-error':'pending';
 return finalizedHeight>lastValidBlockHeight?'expired-unresolved':'pending-unknown';
}
