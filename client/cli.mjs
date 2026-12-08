import anchor from '@coral-xyz/anchor';
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import {commitment,sha} from '../runtime/contract.mjs';
import {requestHash} from '../runtime/portable.mjs';
const {AnchorProvider, Program, BN, web3} = anchor;
const provider=AnchorProvider.env();
const program=new Program(JSON.parse(fs.readFileSync(new URL('../target/idl/service_stake.json',import.meta.url))),provider);
const [command,...args]=process.argv.slice(2);
const key=s=>new web3.PublicKey(s);
const bn=s=>{if(!/^\d+$/.test(s))throw Error('Expected unsigned integer');return new BN(s);};
const pda=(...parts)=>web3.PublicKey.findProgramAddressSync(parts.map(x=>typeof x==='string'?Buffer.from(x):x.toBuffer?.()??x),program.programId)[0];
const owner=provider.wallet.publicKey;
const portableRegister=command==='register-wasm';
const artifact=portableRegister?args.shift():null;
const digest=sha(fs.readFileSync(artifact??new URL('../runtime/cartons.wasm',import.meta.url)));
const service=(command==='register'||portableRegister)?pda('service',owner,digest):key(args.shift());
const mint=pda('mint',service), position=pda('position',service,owner), ticket=pda('ticket',service,owner);
const methods=program.methods;
let tx, extra={};
switch(command){
 case 'register-wasm':case 'register': tx=methods.register([...digest],...args.slice(0,5).map(bn),Number(args[5])).accountsPartial({creator:owner,service,mint});break;
 case 'fund':tx=methods.underwrite(bn(args[0])).accountsPartial({owner,service,mint,position,certificate:pda('cert',service,owner)});break;
 case 'release':case 'fees':tx=methods[command==='fees'?'collectFees':'collectCapital']().accountsPartial({creator:owner,service});break;
 case 'claim':tx=methods.redeem().accountsPartial({owner,service,position});break;
 case 'predict':if(!['yes','no'].includes(args[0]))throw Error('Choose yes or no');tx=methods.predict(args[0]==='yes',bn(args[1])).accountsPartial({owner,service,ticket});break;
 case 'settle':tx=methods.settle().accountsPartial({owner,service,ticket});break;
 case 'budget':case 'revoke':{
   const agent=key(args[0]), budget=pda('budget',owner,agent,service);
   tx=command==='budget'?methods.openBudget(bn(args[1]),bn(args[2])).accountsPartial({owner,agent,service,budget}):methods.revokeBudget().accountsPartial({owner,budget});break;
 }
 case 'pay':case 'agent-pay':{
    const input={units:Number(args[0]),perCarton:Number(args[1]),nonce:args[2]??randomBytes(32).toString('hex')};
    const hash=commitment(input),receipt=pda('call',service,owner,hash);
    tx=command==='pay'?methods.payCall([...hash]).accountsPartial({payer:owner,service,receipt}):
      methods.agentCall([...hash]).accountsPartial({agent:owner,service,budget:pda('budget',key(args[3]),owner,service),receipt});
    extra={...input,receipt:receipt.toBase58()};console.error(JSON.stringify({request:extra}));break;
 }
 case 'pay-wasm':case 'agent-pay-wasm':{
    const release=Buffer.from(args[0],'hex');
    if(!/^[0-9a-f]{64}$/.test(args[0]))throw Error('Expected artifact SHA-256');
    const state=await program.account.service.fetch(service,'finalized');
    if(!Buffer.from(state.digest).equals(release))throw Error('Registered artifact mismatch');
    const input={args:JSON.parse(args[1]),nonce:args[2]??randomBytes(32).toString('hex')};
    const hash=requestHash(service.toBase58(),release,input),receipt=pda('call',service,owner,hash);
    tx=command==='pay-wasm'?methods.payCall([...hash]).accountsPartial({payer:owner,service,receipt}):
      methods.agentCall([...hash]).accountsPartial({agent:owner,service,budget:pda('budget',key(args[3]),owner,service),receipt});
    extra={...input,receipt:receipt.toBase58()};console.error(JSON.stringify({request:extra}));break;
 }
 default:throw Error('Unknown command');
}
const signature=await tx.rpc({commitment:'finalized',preflightCommitment:'confirmed'});
console.log(JSON.stringify({service:service.toBase58(),signature,...extra}));
