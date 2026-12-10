import anchor from '@coral-xyz/anchor';
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,appendFileSync,writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {sha} from '../runtime/contract.mjs';
import {execute,requestHash,verifyPortable} from '../runtime/portable.mjs';
import {assertDevnet,finalizedEvidence} from '../runtime/devnet-guard.mjs';
import {verifyDeployment} from '../scripts/verify-devnet.mjs';
import {config,derive,hash,verifyData,recoveryBarrier,orderedHistory,verifyMessage,STEPS} from '../runtime/lifecycle-recovery.mjs';

const c=config(process.env);
const {AnchorProvider,Program,BN,web3}=anchor;
const provider=AnchorProvider.env(),conn=provider.connection,creator=provider.wallet.publicKey;
assert.equal(creator.toBase58(),c.wallet,'Unexpected certification wallet');
const idlBytes=readFileSync(new URL('../target/idl/service_stake.json',import.meta.url));
assert.equal(hash(idlBytes),c.idlHash,'IDL digest mismatch');
const idl=JSON.parse(idlBytes);
assert.equal(idl.address,c.program,'IDL program mismatch');
const program=new Program(idl,provider);
assert.equal(program.programId.toBase58(),c.program);
const genesis=await assertDevnet(conn);
const deployment=await verifyDeployment({rpc:process.env.ANCHOR_PROVIDER_URL,program:c.program,signature:c.signature});
const loader=new web3.PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const dataKey=web3.PublicKey.findProgramAddressSync([program.programId.toBuffer()],loader)[0];
const identity=async()=>{
 await assertDevnet(conn);
 const a=await conn.getMultipleAccountsInfoAndContext([program.programId,dataKey],{commitment:'finalized',minContextSlot:deployment.slot});
 const [p,d]=a.value;
 assert.ok(p?.executable&&p.owner.equals(loader)&&p.data.length===36&&p.data.readUInt32LE(0)===2&&p.data.subarray(4).equals(dataKey.toBuffer()),'Invalid program account');
 assert.ok(d&&!d.executable&&d.owner.equals(loader),'Invalid ProgramData account');
 verifyData(d.data,deployment.slot,c.dataHash);
 return a.context.slot;
};
// The deployment must be the actual loader deploy instruction, not merely a
// transaction that mentions the program and loader.
const dt=await conn.getTransaction(c.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
assert.ok(dt?.meta&&dt.meta.err===null&&dt.slot===deployment.slot);
const dm=dt.transaction.message,dk=dm.getAccountKeys({accountKeysFromLookups:dt.meta.loadedAddresses});
assert.ok(dm.compiledInstructions.some(i=>dk.get(i.programIdIndex)?.equals(loader)&&i.data.length>=4&&Buffer.from(i.data).readUInt32LE(0)===2&&dk.get(i.accountKeyIndexes[1])?.equals(dataKey)&&dk.get(i.accountKeyIndexes[2])?.equals(program.programId)),'Not a matching loader deploy');
await identity();
const actor=role=>web3.Keypair.fromSeed(derive(provider.wallet.payer.secretKey,c.id,role));
const backer=actor('backer'),payer=actor('payer'),agent=actor('agent');
const pda=(...parts)=>web3.PublicKey.findProgramAddressSync(parts.map(x=>typeof x==='string'?Buffer.from(x):x.toBuffer?.()??x),program.programId)[0];
const bn=x=>new BN(x), opts={commitment:'finalized',preflightCommitment:'confirmed'};
const wasm=Buffer.concat([Buffer.from('0061736d0100000001070160027f7f017f030201000707010372756e00000a09010700200020016a0b','hex'),Buffer.from([0,18,1,118]),Buffer.from(c.id,'hex')]);
const digest=sha(wasm),service=pda('service',creator,digest),mint=pda('mint',service);
const position=pda('position',service,backer.publicKey),certificate=pda('cert',service,backer.publicKey);
const budget=pda('budget',creator,agent.publicKey,service),ticket=who=>pda('ticket',service,who);
const m=program.methods;
const fundUntil=c.start+900,measureUntil=c.start+1200,expires=c.start+1800;
const dir='evidence';mkdirSync(dir,{recursive:true,mode:0o700});
const output=dir+'/certification-'+c.id+'.jsonl';
// Rebuild public evidence from chain each invocation; never serialize secrets.
writeFileSync(output,'',{mode:0o600});
const log=entry=>{const row=JSON.stringify(entry);appendFileSync(output,row+'\n',{mode:0o600});console.log(row);};
writeFileSync(dir+'/artifact-'+c.id+'.wasm',wasm,{mode:0o600});
log({kind:'run',runId:c.id,genesis,program:c.program,deployment,programData:dataKey.toBase58(),programDataSha256:c.dataHash,idlSha256:c.idlHash,startSlot:c.startSlot,startUnix:c.start,service:service.toBase58(),creator:c.wallet,backer:backer.publicKey.toBase58(),payer:payer.publicKey.toBase58(),agent:agent.publicKey.toBase58(),artifactSha256:digest.toString('hex'),fundUntil,measureUntil,expires});
const clock=async()=>{const slot=await conn.getSlot('finalized'),time=await conn.getBlockTime(slot);if(time===null)throw Error('Chain clock unavailable');return time;};
assert.ok(await conn.getFirstAvailableBlock()<=c.startSlot&&await conn.getSlot('finalized')>=c.startSlot,'RPC cannot cover run history');
// Always wait, even on a first attempt. The hosted workflow serializes runs
// with deployment; local operators MUST ensure exclusive use of this wallet.
await recoveryBarrier(conn);
await identity();
const history=orderedHistory(await conn.getSignaturesForAddress(backer.publicKey,{limit:100,minContextSlot:c.startSlot},'finalized'),c.startSlot);
if(!history.length){
 assert.ok(Math.abs(await clock()-c.start)<=600,'Fresh run start time outside window');
 for(const key of [backer,payer,agent])assert.equal(await conn.getBalance(key.publicKey,'finalized'),0,'Actor already funded without history');
 assert.ok(await conn.getBalance(creator,'finalized')>=150_000_000,'Require 0.15 devnet SOL');
}
const memoProgram=new web3.PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const rejected=async (promise,pattern)=>assert.rejects(promise,error=>{
 const logs=error.logs??error.simulationResponse?.logs??error.transactionLogs;
 return Array.isArray(logs)&&logs.some(line=>pattern.test(line));
});
const absent=async key=>assert.equal(await conn.getAccountInfo(key,'finalized'),null,'Unexpected existing account');
const state=()=>program.account.service.fetch(service,'finalized');
const checkState=async fields=>{const s=await state();for(const [key,value] of Object.entries(fields))assert.deepEqual(Array.isArray(s[key])?s[key].map(String):String(s[key]),value,'Unexpected service '+key);};
let index=0;
const tx=async(label,instruction,signers,before)=>{
 assert.equal(label,STEPS[index]);
 const t=new web3.Transaction();
 t.feePayer=creator;
 t.add(...(Array.isArray(instruction)?instruction:[await instruction.instruction()]));
 t.add(new web3.TransactionInstruction({programId:memoProgram,keys:[{pubkey:backer.publicKey,isSigner:true,isWritable:false}],data:Buffer.from('coffer-cert-v1:'+c.id+':'+label)}));
 let signature,recovered=index<history.length;
 if(recovered){signature=history[index].signature;}
 else{
  await identity();
  await before();
  const validity=await conn.getLatestBlockhash('confirmed');
  t.recentBlockhash=validity.blockhash;
  const unique=[...new Map([backer,...signers].map(k=>[k.publicKey.toBase58(),k])).values()];
  t.partialSign(...unique);
  const signed=await provider.wallet.signTransaction(t);
  // No retry with a new blockhash after ambiguous submission.
  signature=await conn.sendRawTransaction(signed.serialize(),{skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0});
  const result=await conn.confirmTransaction({...validity,signature},'finalized');
  assert.equal(result.value.err,null,'Transaction failed; stop and reconcile');
 }
 const e=await finalizedEvidence(conn,signature);
 const actual=await conn.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
 verifyMessage(t,actual,e);
 assert.ok(e.slot>=c.startSlot&&e.slot>=deployment.slot);
 log({kind:'transaction',label,...e,recovered,fee:actual.meta.fee,blockTime:actual.blockTime});
 index++;
 return e;
};
const funding=[backer,payer,agent].map(k=>web3.SystemProgram.transfer({fromPubkey:creator,toPubkey:k.publicKey,lamports:25_000_000}));
await tx('fund',funding,[],async()=>{
 for(const k of [backer,payer,agent])assert.equal(await conn.getBalance(k.publicKey,'finalized'),0);
 assert.ok(await conn.getBalance(creator,'finalized')>=150_000_000);
});
await tx('register',m.register([...digest],bn(500),bn(100000),bn(fundUntil),bn(measureUntil),bn(1000),1500).accountsPartial({creator,service,mint}),[],async()=>{await absent(service);await absent(mint);assert.ok(await clock()<fundUntil-60,'Funding window expired');});
const s=await state();
assert.equal(s.creator.toBase58(),c.wallet);assert.deepEqual(Buffer.from(s.digest),digest);
await checkState({price:'500',cap:'100000',fundUntil:String(fundUntil),measureUntil:String(measureUntil),target:'1000',creatorBps:'1500'});
await tx('predict-yes',m.predict(true,bn(100)).accountsPartial({owner:backer.publicKey,service,ticket:ticket(backer.publicKey)}),[backer],async()=>{await absent(ticket(backer.publicKey));await checkState({pool:['0','0'],fees:'0'});assert.ok(await clock()<fundUntil);});
await tx('predict-no',m.predict(false,bn(100)).accountsPartial({owner:payer.publicKey,service,ticket:ticket(payer.publicKey)}),[payer],async()=>{await absent(ticket(payer.publicKey));await checkState({pool:['0','100'],fees:'0'});assert.ok(await clock()<fundUntil);});
await tx('underwrite',m.underwrite(bn(100000)).accountsPartial({owner:backer.publicKey,service,mint,position,certificate}),[backer],async()=>{await absent(position);await absent(certificate);await checkState({raised:'0',pool:['100','100']});assert.ok(await clock()<fundUntil);});
assert.equal((await program.account.position.fetch(position,'finalized')).units.toString(),'100000');
const token=await conn.getParsedAccountInfo(certificate,'finalized');
const ti=token.value?.data?.parsed?.info;
assert.ok(ti&&ti.mint===mint.toBase58()&&ti.owner===backer.publicKey.toBase58()&&ti.state==='frozen'&&ti.tokenAmount.amount==='100000','Frozen underwriting certificate mismatch');
log({kind:'underwriting',position:position.toBase58(),certificate:certificate.toBase58(),mint:mint.toBase58(),units:'100000',observedSlot:token.context.slot});
await tx('collect-capital',m.collectCapital().accountsPartial({creator,service}),[],()=>checkState({raised:'100000',capitalPaid:'false'}));
await tx('open-budget',m.openBudget(bn(1500),bn(expires)).accountsPartial({owner:creator,agent:agent.publicKey,service,budget}),[],async()=>{await absent(budget);assert.ok(await clock()<expires);});
async function paidCall(actor,delegated,args){
 const label=delegated?'agent-call':'direct-call';
 const request={args,nonce:hash('coffer-devnet-cert-v1:'+c.id+':'+label)},commitment=requestHash(service.toBase58(),digest,request);
 const receipt=pda('call',service,actor.publicKey,commitment);
 const builder=()=>delegated?m.agentCall([...commitment]).accountsPartial({agent:actor.publicKey,service,budget,receipt}):m.payCall([...commitment]).accountsPartial({payer:actor.publicKey,service,receipt});
 const paid=await tx(label,builder(),[actor],async()=>{
  await absent(receipt);await checkState({fees:delegated?'500':'0',measured:delegated?'500':'0'});
  assert.ok(await clock()<measureUntil-30,'Measurement window expired');
  if(delegated){const b=await program.account.budget.fetch(budget,'finalized');assert.equal(b.remaining.toString(),'1500');assert.equal(b.owner.toBase58(),c.wallet);assert.equal(b.agent.toBase58(),agent.publicKey.toBase58());assert.equal(b.service.toBase58(),service.toBase58());assert.equal(b.expires.toString(),String(expires));}
 });
 const accounts=await conn.getMultipleAccountsInfoAndContext([service,receipt],{commitment:'finalized',minContextSlot:paid.slot});
 const normalized=accounts.value.map(a=>a?{owner:a.owner.toBase58(),executable:a.executable,data:[a.data.toString('base64'),'base64']}:null);
 const evidence=verifyPortable({accounts:normalized,program:c.program,service:service.toBase58(),digest,request});
 assert.equal(evidence.payer,actor.publicKey.toBase58());assert.equal(evidence.lamports,'500');
 const result=await execute(wasm,args);assert.equal(result,args[0]+args[1]);
 log({kind:'invocation',label,receipt:receipt.toBase58(),request,result,...evidence,observedSlot:accounts.context.slot});
 // Only simulate duplicate while the budget is still open, otherwise rejection
 // would not prove duplicate handling. Simulations are not transaction evidence.
 if(!delegated||await conn.getAccountInfo(budget,'finalized')){
  const fees=(await state()).fees.toString();
  await rejected(builder().signers([actor]).simulate(),/already in use|already initialized/i);
  await checkState({fees});
  log({kind:'simulation',label:'duplicate '+label,rejected:true});
 }
}
await paidCall(payer,false,[97,8]);
await paidCall(agent,true,[14,23]);
await tx('revoke-budget',m.revokeBudget().accountsPartial({owner:creator,budget}),[],async()=>{assert.equal((await program.account.budget.fetch(budget,'finalized')).remaining.toString(),'1000');});
await absent(budget);
const afterHash=sha('coffer-devnet-cert-v1:'+c.id+':after-revoke');
const afterReceipt=pda('call',service,agent.publicKey,afterHash);
await absent(afterReceipt);
await rejected(m.agentCall([...afterHash]).accountsPartial({agent:agent.publicKey,service,budget,receipt:afterReceipt}).signers([agent]).simulate(),/AccountNotInitialized|account.*not initialized/i);
await absent(afterReceipt);
log({kind:'simulation',label:'new agent call after revoke',rejected:true,budget:budget.toBase58()});
await tx('redeem',m.redeem().accountsPartial({owner:backer.publicKey,service,position}),[backer],async()=>{await checkState({fees:'1000',measured:'1000'});assert.equal((await program.account.position.fetch(position,'finalized')).paid.toString(),'0');});
await tx('collect-fees',m.collectFees().accountsPartial({creator,service}),[],()=>checkState({creatorPaid:'0',fees:'1000'}));
await checkState({raised:'100000',capitalPaid:'true',fees:'1000',measured:'1000',creatorPaid:'150',pool:['100','100']});
assert.equal((await program.account.position.fetch(position,'finalized')).paid.toString(),'850');
log({kind:'checkpoint',fees:'1000',creatorPaid:'150',backerPaid:'850',budgetRevoked:true});
const deadline=Date.now()+25*60*1000;
while(await clock()<measureUntil){if(Date.now()>deadline)throw Error('Settlement deadline not observed; rerun same inputs');await sleep(5000);}
await tx('settle-yes',m.settle().accountsPartial({owner:backer.publicKey,service,ticket:ticket(backer.publicKey)}),[backer],async()=>{assert.equal((await program.account.ticket.fetch(ticket(backer.publicKey),'finalized')).settled,false);});
const yes=await program.account.ticket.fetch(ticket(backer.publicKey),'finalized'),no=await program.account.ticket.fetch(ticket(payer.publicKey),'finalized');
assert.deepEqual(yes.stake.map(String),['0','100']);assert.deepEqual(no.stake.map(String),['100','0']);
assert.equal(yes.settled,true);assert.equal(no.settled,false);
await rejected(m.settle().accountsPartial({owner:payer.publicKey,service,ticket:ticket(payer.publicKey)}).signers([payer]).simulate(),/Error Code: Empty|custom program error: 0x1771/i);
assert.equal(index,STEPS.length);
const finalSlot=await identity();
log({kind:'certification',status:'DEVNET',completed:true,runId:c.id,service:service.toBase58(),program:c.program,settlement:'YES',finalSlot,steps:index});
