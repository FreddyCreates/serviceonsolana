export const DEVNET_GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export async function assertDevnet(connection) {
 const genesis=await connection.getGenesisHash();
 if(genesis!==DEVNET_GENESIS)throw Error('Refusing write: RPC genesis does not match known Solana devnet');
 return genesis;
}
export async function finalizedEvidence(connection,signature) {
 const {value:[status]}=await connection.getSignatureStatuses([signature],{searchTransactionHistory:true});
 if(!status||status.err||status.confirmationStatus!=='finalized'||!Number.isSafeInteger(status.slot))throw Error('No successful finalized transaction evidence');
 return {signature,slot:status.slot,explorer:'https://explorer.solana.com/tx/'+signature+'?cluster=devnet'};
}
