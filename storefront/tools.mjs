import {calculate,financeCatalog} from '../finance/calculations.mjs';
import {createHash} from 'node:crypto';
const int=(v,min,max)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw Error('Invalid numeric input');return v;};
const text=v=>{if(typeof v!=='string'||v.length>8192)throw Error('Invalid text input');return v;};
export const catalog=[
 ...financeCatalog,
 {id:'packing',name:'Packing planner',category:'Operations',description:'Calculate cartons and unused capacity for a shipment.',fields:[['units','Total units',97],['capacity','Units per carton',8]]},
 {id:'invoice',name:'Invoice calculator',category:'Business',description:'Calculate a subtotal, tax and invoice total using integer cents.',fields:[['quantity','Quantity',10],['unitCents','Unit price in cents',2500],['taxBps','Tax in basis points (825 = 8.25%)',825]]},
 {id:'budget',name:'Budget allocation',category:'Finance',description:'Split an amount into a planned allocation and remainder.',fields:[['totalCents','Total amount in cents',100000],['allocationBps','Allocation in basis points',6000]]},
 {id:'hash',name:'SHA-256 fingerprint',category:'Developer',description:'Generate a reproducible fingerprint of text.',fields:[['value','Text','Hello, services']]},
 {id:'json',name:'JSON formatter',category:'Data',description:'Validate JSON and return a readable formatted version.',fields:[['value','JSON','{"service":"example"}']]}
];
export function runTool(id,input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Expected input object');
 switch(id){
 case 'packing':{const n=int(input.units,1,1e9),c=int(input.capacity,1,1e9),cartons=Math.ceil(n/c);return {cartons,unusedCapacity:cartons*c-n};}
 case 'invoice':{const q=int(input.quantity,1,100000),p=int(input.unitCents,0,100000000),tax=int(input.taxBps,0,10000);const subtotal=BigInt(q)*BigInt(p),taxCents=(subtotal*BigInt(tax)+5000n)/10000n;return {subtotalCents:subtotal.toString(),taxCents:taxCents.toString(),totalCents:(subtotal+taxCents).toString()};}
 case 'budget':{const total=BigInt(int(input.totalCents,0,1e12)),bps=BigInt(int(input.allocationBps,0,10000)),allocated=total*bps/10000n;return {allocatedCents:allocated.toString(),remainingCents:(total-allocated).toString()};}
 case 'hash':return {sha256:createHash('sha256').update(text(input.value)).digest('hex')};
 case 'json':return {formatted:JSON.stringify(JSON.parse(text(input.value)),null,2)};
 default:return calculate(id,input);
 }
}
