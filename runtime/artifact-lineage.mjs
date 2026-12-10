import {createHash} from 'node:crypto';
export const sha256 = value => createHash('sha256').update(value).digest();
const hex = bytes => Buffer.from(bytes).toString('hex');
const zero = '0'.repeat(64);
function decode(account,program,type,size){
 if(!account||account.owner!==program||account.executable!==false||account.data?.[1]!=='base64')throw Error('Wrong account owner or encoding');
 const b=Buffer.from(account.data[0],'base64');
 if(b.length!==size||!b.subarray(0,8).equals(sha256('account:'+type).subarray(0,8)))throw Error('Wrong account layout');
 return b;
}
export function decodeRegistry(account,program){
 const b=decode(account,program,'ArtifactRegistry',112);
 return {authority:hex(b.subarray(8,40)),namespace:hex(b.subarray(40,72)),count:b.readBigUInt64LE(72),head:hex(b.subarray(80,112))};
}
export function decodeRelease(account,program){
 const b=decode(account,program,'ArtifactRelease',152);
 return {registry:hex(b.subarray(8,40)),version:b.readBigUInt64LE(40),parent:hex(b.subarray(48,80)),artifact:hex(b.subarray(80,112)),manifest:hex(b.subarray(112,144)),slot:b.readBigUInt64LE(144)};
}
// Pass a complete ordered history fetched at one finalized context. The caller
// must derive each PDA and validate the registry address against its seeds.
export function verifyLineage({program,registryKey,registry,releases,expectedAuthority,expectedNamespace}){
 const root=decodeRegistry(registry,program);
 if(!/^[0-9a-f]{64}$/.test(registryKey)||root.authority!==expectedAuthority||root.namespace!==expectedNamespace||root.namespace===zero||root.authority===zero)throw Error('Registry identity mismatch');
 if(!Array.isArray(releases)||BigInt(releases.length)!==root.count)throw Error('Incomplete release history');
 let parent=zero,slot=0n;
 for(let i=0;i<releases.length;i++){
  const r=decodeRelease(releases[i],program);
  if(r.registry!==registryKey||r.version!==BigInt(i+1)||r.parent!==parent||r.artifact===zero||r.artifact===parent||r.manifest===zero||r.slot<slot||r.slot===0n)throw Error('Invalid release lineage');
  parent=r.artifact;slot=r.slot;
 }
 if(parent!==root.head)throw Error('Registry head mismatch');
 return {count:root.count.toString(),head:root.head,lastSlot:slot.toString()};
}
