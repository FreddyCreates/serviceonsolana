import anchor from '@coral-xyz/anchor';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {assertDevnet,finalizedEvidence} from '../runtime/devnet-guard.mjs';
const {AnchorProvider,Program,BN,web3}=anchor,provider=AnchorProvider.env(),conn=provider.connection;
await assertDevnet(conn);
const program=new Program(JSON.parse(readFileSync(new URL('../target/idl/service_stake.json',import.meta.url))),provider);
const [action,...args]=process.argv.slice(2),owner=provider.wallet.publicKey;
const digest=x=>createHash('sha256').update(x).digest(), key=x=>new web3.PublicKey(x);
const pda=(...x)=>web3.PublicKey.findProgramAddressSync(x.map(v=>typeof v==='string'?Buffer.from(v):v.toBuffer?.()??v),program.programId)[0];
const bn=x=>{if(!/^(0|[1-9]\d{0,19})$/.test(x)||BigInt(x)>18446744073709551615n)throw Error('Invalid integer');return new BN(x);};
const byte=x=>{if(!/^[0-9]{1,2}$/.test(x)||Number(x)>255)throw Error('Invalid index');return Number(x);};
let path,tx;const m=program.methods;
if(action==='create'){
 const [id,spec,mode,start,interval,band,lower,upper,attestor]=args;
 if(!/^[a-zA-Z0-9_-]{8,64}$/.test(id)||!['trajectory','barrier','pyth-trajectory','pyth-barrier'].includes(mode))throw Error('Invalid ID or mode');
 const marketId=digest(id),specHash=digest(readFileSync(spec));path=pda('path',owner,marketId);
 tx=m.createPath([...marketId],[...specHash],['trajectory','barrier','pyth-trajectory','pyth-barrier'].indexOf(mode),bn(start),bn(interval),Number(band),bn(lower),bn(upper),key(attestor)).accountsPartial({creator:owner,path});
}else{
 path=key(args.shift());const position=pda('path-position',path,owner);
 if(action==='show'){console.log(JSON.stringify(await program.account.pathMarket.fetch(path,'finalized'),(_,v)=>v?.constructor?.name==='BN'?v.toString():v,2));process.exit(0);}
 if(action==='stake')tx=m.stakePath(byte(args[0]),bn(args[1])).accountsPartial({owner,path,position});
 else if(action==='observe')tx=m.observePath(byte(args[0]),bn(args[1]),[...digest(readFileSync(args[2]))]).accountsPartial({attestor:owner,path});
 else if(action==='observe-pyth')tx=m.observePythPath(byte(args[0])).accountsPartial({path,priceUpdate:key(args[1])});
 else if(action==='finalize')tx=m.finalizePath().accountsPartial({path});
 else if(action==='claim')tx=m.claimPath().accountsPartial({owner,path,position});
 else throw Error('Unknown action');
}
if(process.env.PATH_APPROVE!==action+':'+path.toBase58())throw Error('Set PATH_APPROVE='+action+':'+path.toBase58()+' after reviewing action and terms');
const signature=await tx.rpc({commitment:'finalized',preflightCommitment:'confirmed'});
console.log(JSON.stringify({path:path.toBase58(),action,...await finalizedEvidence(conn,signature)}));
