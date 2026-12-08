export const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const family=['Universal','Trading','Neo Wallet','Neo Bank','Agent','Business','Global','Vault'];
export function amountUnits(value,decimals){if(![6,9].includes(decimals)||typeof value!=='string'||!new RegExp('^(0|[1-9]\\d{0,8})(\\.\\d{1,'+decimals+'})?$').test(value))throw Error('Invalid amount or precision');const [a,b='']=value.split('.'),n=BigInt(a)*10n**BigInt(decimals)+BigInt(b.padEnd(decimals,'0'));if(n<=0n||n>18446744073709551615n)throw Error('Amount out of range');return n;}
export function formatUnits(n,d){const v=BigInt(n),base=10n**BigInt(d);return (v/base).toString()+'.'+(v%base).toString().padStart(d,'0');}
export function binding(record,address){if(!record||record.schema!=='coffer-public-binding/v1'||record.network!=='mainnet-beta'||record.address!==address)throw Error('Pinned wallet mismatch. Reconnect original wallet; never replace automatically.');return record;}
