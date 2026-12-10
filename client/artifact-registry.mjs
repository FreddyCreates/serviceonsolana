import anchor from '@coral-xyz/anchor';
import {decodeRegistry,verifyLineage} from '../runtime/artifact-lineage.mjs';
const {web3,BN}=anchor;
const digest=v=>{
 if(typeof v==='string'&&/^[0-9a-f]{64}$/.test(v))return Buffer.from(v,'hex');
 if(Buffer.isBuffer(v)&&v.length===32)return v;
 throw Error('Expected a 32-byte digest');
};
export function registryAddress(program,authority,namespace){
 return web3.PublicKey.findProgramAddressSync([Buffer.from('artifact-registry'),authority.toBuffer(),digest(namespace)],program)[0];
}
export function releaseAddress(program,registry,version){
 if(typeof version!=='bigint'||version<1n||version>0xffffffffffffffffn)throw Error('Invalid version');
 const b=Buffer.alloc(8);b.writeBigUInt64LE(version);
 return web3.PublicKey.findProgramAddressSync([Buffer.from('artifact-release'),registry.toBuffer(),b],program)[0];
}
// Construct instructions; never sign or send on behalf of the caller.
export async function createRegistryInstruction(program,authority,namespace){
 const registry=registryAddress(program.programId,authority,namespace);
 const instruction=await program.methods.createArtifactRegistry([...digest(namespace)]).accountsStrict({authority,registry,systemProgram:web3.SystemProgram.programId}).instruction();
 return {registry,instruction};
}
export async function publishInstruction(program,authority,namespace,version,parent,artifact,manifest){
 const registry=registryAddress(program.programId,authority,namespace),release=releaseAddress(program.programId,registry,version);
 const instruction=await program.methods.publishArtifact(new BN(version.toString()),[...digest(parent)],[...digest(artifact)],[...digest(manifest)]).accountsStrict({authority,registry,release,systemProgram:web3.SystemProgram.programId}).instruction();
 return {registry,release,instruction};
}
const normalize=a=>a?{owner:a.owner.toBase58(),executable:a.executable,data:[a.data.toString('base64'),'base64']}:null;
export async function readFinalizedLineage(connection,program,authority,namespace){
 const registry=registryAddress(program,authority,namespace),p=program.toBase58();
 const initial=await connection.getAccountInfoAndContext(registry,'finalized');
 const root=decodeRegistry(normalize(initial.value),p);
 // One atomic RPC context; fail closed rather than claiming a partial history.
 if(root.count>99n)throw Error('History exceeds single-snapshot verification limit');
 const addresses=Array.from({length:Number(root.count)},(_,i)=>releaseAddress(program,registry,BigInt(i+1)));
 const snapshot=await connection.getMultipleAccountsInfoAndContext([registry,...addresses],{commitment:'finalized',minContextSlot:initial.context.slot});
 if(snapshot.context.slot<initial.context.slot)throw Error('Stale snapshot');
 const [r,...releases]=snapshot.value.map(normalize);
 return {registry:registry.toBase58(),observedSlot:snapshot.context.slot,...verifyLineage({program:p,registryKey:registry.toBuffer().toString('hex'),registry:r,releases,expectedAuthority:authority.toBuffer().toString('hex'),expectedNamespace:digest(namespace).toString('hex')})};
}
