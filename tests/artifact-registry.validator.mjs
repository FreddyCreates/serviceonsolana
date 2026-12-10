// Explicit local-validator integration; never invoke on a remote cluster.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import anchor from '../client/node_modules/@coral-xyz/anchor/dist/cjs/index.js';
import {sha256} from '../runtime/artifact-lineage.mjs';
import {createRegistryInstruction,publishInstruction,readFinalizedLineage} from '../client/artifact-registry.mjs';
const url=new URL(process.env.ANCHOR_PROVIDER_URL);
assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname),'Local validator only');
const provider=anchor.AnchorProvider.env(),program=new anchor.Program(JSON.parse(readFileSync('target/idl/service_stake.json')),provider);
const authority=provider.wallet.publicKey,ns=randomBytes(32),zero=Buffer.alloc(32),a=sha256('artifact-a'),b=sha256('artifact-b'),manifest=sha256('manifest');
const opts={commitment:'finalized',preflightCommitment:'confirmed'};
const send=(ix,signers=[])=>provider.sendAndConfirm(new anchor.web3.Transaction().add(ix),signers,opts);
const root=await createRegistryInstruction(program,authority,ns);
await send(root.instruction);
const first=await publishInstruction(program,authority,ns,1n,zero,a,manifest);
await send(first.instruction);
await assert.rejects(send(first.instruction));
const wrong=await publishInstruction(program,authority,ns,2n,zero,b,manifest);
await assert.rejects(send(wrong.instruction));
const intruder=anchor.web3.Keypair.generate();
const second=await publishInstruction(program,authority,ns,2n,a,b,manifest);
// Substitute signer while preserving the victim registry PDA.
const forged=await program.methods.publishArtifact(new anchor.BN(2),[...a],[...b],[...manifest]).accountsStrict({authority:intruder.publicKey,registry:root.registry,release:second.release,systemProgram:anchor.web3.SystemProgram.programId}).instruction();
// Fund only the local test signer so rejection is not caused by insufficient rent.
await send(anchor.web3.SystemProgram.transfer({fromPubkey:authority,toPubkey:intruder.publicKey,lamports:10000000}));
await assert.rejects(send(forged,[intruder]));
assert.equal((await readFinalizedLineage(provider.connection,program.programId,authority,ns)).head,a.toString('hex'));
await send(second.instruction);
const proof=await readFinalizedLineage(provider.connection,program.programId,authority,ns);
assert.equal(proof.count,'2');assert.equal(proof.head,b.toString('hex'));
console.log('Local validator artifact lineage verified',proof);
