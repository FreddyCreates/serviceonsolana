// Integer minor units, no market rates or financial execution.
const int=(x,min,max)=>{if(!Number.isSafeInteger(x)||x<min||x>max)throw Error('Invalid integer');return BigInt(x);};
const fields=(x,keys)=>{if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k)))throw Error('Invalid fields');};
const cents=x=>int(x,0,1e12),bps=x=>int(x,0,10000);
const round=(n,d)=>(n+d/2n)/d;
export const financeCatalog=[
 {id:'fee',name:'Payment fee breakdown',category:'Finance',description:'Calculate disclosed fees and net proceeds in cents.',fields:[['amountCents','Gross cents',10000],['feeBps','Fee basis points',100],['fixedCents','Fixed fee cents',30]]},
 {id:'fx',name:'FX proceeds calculator',category:'Finance',description:'Conversion arithmetic using a supplied rate, not a live quote.',fields:[['amountCents','Source minor units',10000],['rateMicros','Target minor units per source minor unit x 1,000,000',17000000],['feeBps','Source fee bps',50]]},
 {id:'allocation',name:'Treasury allocation',category:'Finance',description:'Split funds into reserves, operations and remainder.',fields:[['amountCents','Total cents',100000],['reserveBps','Reserve bps',3000],['operatingBps','Operating bps',5000]]}
];
export function calculate(id,x){
 if(id==='fee'){
  fields(x,['amountCents','feeBps','fixedCents']);
  const a=cents(x.amountCents),fee=round(a*bps(x.feeBps),10000n)+cents(x.fixedCents);
  if(fee>a)throw Error('Fees exceed amount');
  return {grossCents:String(a),feeCents:String(fee),netCents:String(a-fee)};
 }
 if(id==='fx'){
  fields(x,['amountCents','rateMicros','feeBps']);
  const a=cents(x.amountCents),r=int(x.rateMicros,1,1e12),fee=round(a*bps(x.feeBps),10000n);
  return {sourceFeeMinor:String(fee),sourceNetMinor:String(a-fee),targetMinor:String((a-fee)*r/1000000n),rateSource:'caller-supplied'};
 }
 if(id==='allocation'){
  fields(x,['amountCents','reserveBps','operatingBps']);
  const a=cents(x.amountCents),r=bps(x.reserveBps),o=bps(x.operatingBps);
  if(r+o>10000n)throw Error('Allocation exceeds total');
  const reserve=a*r/10000n,operating=a*o/10000n;
  return {reserveCents:String(reserve),operatingCents:String(operating),remainderCents:String(a-reserve-operating)};
 }
 throw Error('Unknown finance service');
}
