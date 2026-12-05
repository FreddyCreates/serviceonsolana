export const networks={
 'mainnet-beta':{genesis:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',rpc:'https://api.mainnet-beta.solana.com'},
 devnet:{genesis:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',rpc:'https://api.devnet.solana.com'}
};
export async function verifyNetwork(connection,network){
 if(!Object.hasOwn(networks,network)||await connection.getGenesisHash()!==networks[network].genesis)throw Error('RPC network mismatch');
}
export function transferAmount(value){if(typeof value!=='string'||!/^[1-9][0-9]{0,15}$/.test(value))throw Error('Use positive integer lamports');const n=BigInt(value);if(n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Amount exceeds safe client range');return n;}
export function classify(status,finalizedHeight,lastValidBlockHeight){
 if(status?.confirmationStatus==='finalized')return status.err?'failed-finalized':'finalized';
 if(status)return status.err?'pending-error':'pending';
 return finalizedHeight>lastValidBlockHeight?'expired-unresolved':'pending-unknown';
}
