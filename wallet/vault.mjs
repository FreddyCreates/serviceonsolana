import {randomBytes,createPrivateKey,createPublicKey,createCipheriv,createDecipheriv,scryptSync} from 'node:crypto';
import {mkdirSync,lstatSync,readFileSync,openSync,writeFileSync,fsyncSync,closeSync,linkSync,unlinkSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {base58} from '../runtime/contract.mjs';
const schema='services-wallet/v1';
const scopes=new Set(['mainnet-beta','devnet','localnet']);
const idPattern=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export function validateIdentity(network,id){if(!scopes.has(network)||typeof id!=='string'||!idPattern.test(id))throw Error('Invalid wallet identity');}
export function addressFromSeed(seed){
 if(!Buffer.isBuffer(seed)||seed.length!==32)throw Error('Invalid seed');
 const privateKey=createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed]),format:'der',type:'pkcs8'});
 return base58(createPublicKey(privateKey).export({format:'der',type:'spki'}).subarray(-32));
}
function derive(pass,salt){
 if(!Buffer.isBuffer(pass)||pass.length<16||pass.length>1024)throw Error('Passphrase must be 16 to 1024 bytes; use a high-entropy passphrase');
 return scryptSync(pass,salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024});
}
const aad=r=>Buffer.from(JSON.stringify([schema,r.network,r.id,r.address]));
const hex=(value,size)=>{if(typeof value!=='string'||value.length!==size*2||!/^[a-f0-9]+$/.test(value))throw Error('Invalid vault encoding');return Buffer.from(value,'hex');};
function envelope(seed,network,id,pass){
 const r={schema,network,id,address:addressFromSeed(seed)};
 const salt=randomBytes(32),iv=randomBytes(12),key=derive(pass,salt);
 try{const c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(aad(r));const ciphertext=Buffer.concat([c.update(seed),c.final()]);return {...r,salt:salt.toString('hex'),iv:iv.toString('hex'),ciphertext:ciphertext.toString('hex'),tag:c.getAuthTag().toString('hex')};}finally{key.fill(0);}
}
export function unlock(r,pass){
 if(!r||r.schema!==schema)throw Error('Unsupported wallet schema');
 validateIdentity(r.network,r.id);
 const salt=hex(r.salt,32),iv=hex(r.iv,12),ciphertext=hex(r.ciphertext,32),tag=hex(r.tag,16),key=derive(pass,salt);
 let seed;
 try{const d=createDecipheriv('aes-256-gcm',key,iv);d.setAAD(aad(r));d.setAuthTag(tag);seed=Buffer.concat([d.update(ciphertext),d.final()]);if(addressFromSeed(seed)!==r.address)throw Error('Wallet identity mismatch');return seed;}catch{seed?.fill(0);throw Error('Wallet authentication failed');}finally{key.fill(0);}
}
export function privateDir(path){
 const absolute=resolve(path);mkdirSync(absolute,{recursive:true,mode:0o700});const stat=lstatSync(absolute);
 if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw Error('Wallet directory must be owner-only and not a symlink');
 return absolute;
}
export function readPrivate(path){
 const stat=lstatSync(path);if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid())||stat.size>131072)throw Error('Unsafe private file');
 return JSON.parse(readFileSync(path,'utf8'));
}
// Write and fsync before atomically installing a new immutable file. No replacement.
export function createOnce(path,value){
 const temp=join(dirname(path),'.tmp-'+randomBytes(16).toString('hex'));let fd;
 try{fd=openSync(temp,'wx',0o600);writeFileSync(fd,JSON.stringify(value)+'\n');fsyncSync(fd);closeSync(fd);fd=undefined;linkSync(temp,path);const dir=openSync(dirname(path),'r');try{fsyncSync(dir);}finally{closeSync(dir);}}finally{if(fd!==undefined)closeSync(fd);try{unlinkSync(temp);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
export const publicIdentity=r=>({network:r.network,id:r.id,address:r.address});
export class WalletVault{
 constructor(root){this.root=privateDir(root);}
 path(network,id){validateIdentity(network,id);return join(this.root,network+'--'+id+'.json');}
 get(network,id){const r=readPrivate(this.path(network,id));if(r.network!==network||r.id!==id||r.schema!==schema)throw Error('Stored identity mismatch');return r;}
 attach(network,id,expectedAddress,pass){
  const r=this.get(network,id);if(r.address!==expectedAddress)throw Error('Pinned wallet address mismatch');unlock(r,pass).fill(0);return publicIdentity(r);
 }
 provision(network,id,pass){
  const path=this.path(network,id);
  try{const existing=this.get(network,id);unlock(existing,pass).fill(0);return publicIdentity(existing);}catch(e){if(e.code!=='ENOENT')throw e;}
  const seed=randomBytes(32);
  try{const r=envelope(seed,network,id,pass);try{createOnce(path,r);}catch(e){if(e.code!=='EEXIST')throw e;const existing=this.get(network,id);unlock(existing,pass).fill(0);return publicIdentity(existing);}return publicIdentity(r);}finally{seed.fill(0);}
 }
 backup(network,id,pass,destination){
  const r=this.get(network,id);unlock(r,pass).fill(0);const path=resolve(destination);privateDir(dirname(path));createOnce(path,r);return publicIdentity(r);
 }
 restore(source,pass){
  const r=readPrivate(source);unlock(r,pass).fill(0);const path=this.path(r.network,r.id);
  try{createOnce(path,r);}catch(e){if(e.code!=='EEXIST')throw e;const existing=this.get(r.network,r.id);unlock(existing,pass).fill(0);if(existing.address!==r.address)throw Error('Refusing to overwrite a different wallet');}
  return publicIdentity(r);
 }
 verifiedSeed(network,id,pass,backup){
  const r=this.get(network,id),b=readPrivate(backup);
  if(resolve(backup)===this.path(network,id)||b.network!==network||b.id!==id||b.address!==r.address)throw Error('Independent backup must match wallet identity');
  unlock(b,pass).fill(0);return unlock(r,pass);
 }
}
