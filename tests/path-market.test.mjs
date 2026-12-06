import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluatePath,poolPreview,planPerpPath} from '../trading/path-market.mjs';
test('all nine mutually exclusive paths and exact boundaries',()=>{
 const factor=[80,100,120];for(let i=0;i<3;i++)for(let j=0;j<3;j++){
 const a=10000,b=a*factor[i]/100,c=b*factor[j]/100;
 assert.equal(evaluatePath({mode:'trajectory',samples:[a,b,c].map(String),bandBps:100}).winner,3*i+j);}
 assert.equal(evaluatePath({mode:'trajectory',samples:['10000','10100','9999'],bandBps:100}).winner,6);
});
test('same terminal different path, sampled barrier ordering',()=>{
 assert.equal(evaluatePath({mode:'trajectory',samples:['10000','12000','11000'],bandBps:100}).winner,6);
 assert.equal(evaluatePath({mode:'trajectory',samples:['10000','9000','11000'],bandBps:100}).winner,2);
 for(const [samples,winner] of [[['100','120','80'],1],[['100','80','120'],0],[['100','101','99'],2]])assert.equal(evaluatePath({mode:'barrier',samples,lower:'90',upper:'110'}).winner,winner);
 assert.throws(()=>evaluatePath({mode:'trajectory',samples:['100','0','100'],bandBps:100}));
});
test('parimutuel payout conserves collateral; empty winner and void refund',()=>{
 const pools=['100','200','300'],mode='barrier';
 const a=poolPreview({mode,pools,stakes:['0','50','0'],winner:1}),b=poolPreview({mode,pools,stakes:['0','150','0'],winner:1});
 assert.equal(BigInt(a.payout)+BigInt(b.payout),600n);
 assert.equal(poolPreview({mode,pools,stakes:['10','50','0'],winner:1,voided:true}).payout,'60');
 assert.equal(poolPreview({mode,pools:['100','0','300'],stakes:['50','0','0'],winner:1}).payout,'50');
 assert.throws(()=>poolPreview({mode,pools,stakes:['101','0','0'],winner:0}));
});
test('perp planner rejects invalid barriers and excess exposure',()=>{
 const p={symbol:'SOL-PERP',side:'long',entryMicro:'100000000',targetMicro:'120000000',stopMicro:'95000000',budgetMicro:'100000000',maxNotionalMicro:'200000000'};
 assert.equal(planPerpPath(p).illustrativeStopLossMicro,'10000000');assert.equal(planPerpPath(p).state,'plan-only');
 assert.throws(()=>planPerpPath({...p,maxNotionalMicro:'300000001'}));assert.throws(()=>planPerpPath({...p,side:'short'}));
});
