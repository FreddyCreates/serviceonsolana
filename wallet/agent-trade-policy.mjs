import {address} from '../runtime/portable.mjs';
export const PM_PROGRAM='GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
export const PM_DEVNET_MINT='3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
const positive=(v,max)=>Number.isSafeInteger(v)&&v>0&&v<=max;
export function authorizeTrade(policy,intent,{wallet,now=Math.floor(Date.now()/1000)}){
 if(policy?.schema!=='services/agent-trade-policy/v1'||policy.network!=='devnet'||policy.venue!=='pm-amm'||policy.wallet!==wallet||!address(wallet)||!address(policy.market)||policy.market!==intent.market||!['usdcToYes','usdcToNo'].includes(intent.direction)||policy.direction!==intent.direction||
 !positive(policy.maxInputMicro,100000000)||!positive(policy.minOutputMicro,Number.MAX_SAFE_INTEGER)||!positive(policy.expires,Number.MAX_SAFE_INTEGER)||policy.expires<=now||!positive(intent.amountMicro,policy.maxInputMicro)||!positive(intent.minOutputMicro,Number.MAX_SAFE_INTEGER)||intent.minOutputMicro<policy.minOutputMicro||
 typeof policy.operationId!=='string'||!/^[a-zA-Z0-9_-]{8,64}$/.test(policy.operationId)||intent.operationId!==policy.operationId||!positive(policy.maxFeeLamports,1000000))throw Error('Trade denied by owner policy');
 return Object.freeze({network:'devnet',market:intent.market,direction:intent.direction,amountMicro:intent.amountMicro,minOutputMicro:intent.minOutputMicro,operationId:intent.operationId,maxFeeLamports:policy.maxFeeLamports,expires:policy.expires});
}
