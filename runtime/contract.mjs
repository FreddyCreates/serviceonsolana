import {createHash} from 'node:crypto';
export const sha = data => createHash('sha256').update(data).digest();
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58(bytes) {
  let value = BigInt('0x' + bytes.toString('hex')), result = '';
  while (value) { result = alphabet[Number(value % 58n)] + result; value /= 58n; }
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  return '1'.repeat(zeros) + result;
}
export function commitment({units, perCarton, nonce}) {
  if (![units,perCarton].every(n=>Number.isInteger(n) && n>0 && n<=2147483647)
       || typeof nonce !== 'string' || !/^[0-9a-f]{64}$/.test(nonce)) throw Error('Invalid carton request');
  return sha(JSON.stringify(['service-stake/cartons/v1',units,perCarton,nonce]));
}
function data(account,program,type,length) {
  if (!account || account.owner !== program || account.executable || account.data?.[1] !== 'base64') throw Error('Wrong account');
  const bytes = Buffer.from(account.data[0],'base64');
  if (bytes.length !== length || !bytes.subarray(0,8).equals(sha('account:'+type).subarray(0,8))) throw Error('Wrong account schema');
  return bytes;
}
export function verify({accounts,program,service,digest,request,requestCommitment=commitment}) {
  const s = data(accounts[0],program,'Service',163);
  const r = data(accounts[1],program,'Receipt',120);
  if (!s.subarray(40,72).equals(digest) || base58(r.subarray(8,40)) !== service ||
      !r.subarray(72,104).equals(requestCommitment(request)) ||
      r.readBigUInt64LE(104) !== s.readBigUInt64LE(72)) throw Error('Receipt does not authorize this release and input');
  return {payer:base58(r.subarray(40,72)),lamports:r.readBigUInt64LE(104).toString(),slot:r.readBigUInt64LE(112).toString()};
}
