import {tradingCapacityWaitMs,isTradingRateLimitError} from '@/services/trading-request-budget';
import {nextDigitRequest} from './next-digit-order';

// Deriv documents 80 trading calls/minute in one shared bucket.
// Leave headroom for settlement and other traffic; do not bypass the shared meter.
export const OVER_UNDER_BUDGET={scan:68,purchase:72,settlement:80};
export const cooldownDelay=attempt=>Math.min(300000,60000*2**Math.min(3,Math.max(0,attempt-1)));
export const createCooldown=()=>({until:0,attempts:0});
const broker=createCooldown();
export function markRateLimit(state,now=Date.now()){
 state.attempts++;
 state.until=Math.max(state.until,now+cooldownDelay(state.attempts));
 return state.until;
}
export function clearRateLimit(state,now=Date.now()){
 if(now>=state.until){state.attempts=0;state.until=0;}
}
export function isRateRejection(e){
 return isTradingRateLimitError({code:e?.bulkRequest?.apiCode||e?.code,message:e?.message});
}
// Never retry a buy whose dispatch may have succeeded. Only correlated
// explicit broker rejections or proven pre-dispatch cancellations are safe.
export function safeToPause(e,isBuy=false){
 return e?.overUnderCooldown===true||isRateRejection(e)&&(!isBuy||e?.bulkRequest?.kind==='api_rejected'||e?.bulkRequest?.dispatched===false);
}
export const pauseError=()=>Object.assign(Error('Trading temporarily paused — API request budget'),{overUnderCooldown:true,staleSignal:true});
export const overUnderWaitMs=(kind='purchase',slots=1,now=Date.now())=>Math.max(0,broker.until-now,tradingCapacityWaitMs(OVER_UNDER_BUDGET[kind],slots,now));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function overUnderRequest(api,payload,canSend,timeout=15000,kind='purchase'){
 const trading=['proposal','buy','proposal_open_contract','sell'].some(k=>Object.prototype.hasOwnProperty.call(payload,k));
 const isBuy=Object.prototype.hasOwnProperty.call(payload,'buy');
 const settlement=kind==='settlement';
 // Settlement requests may wait for the next window even after Stop; purchases
 // must discard their old signal and be reevaluated by the scheduler instead.
 while(canSend()&&overUnderWaitMs(kind)>0){
  if(!settlement)throw pauseError();
  await sleep(Math.min(500,overUnderWaitMs(kind)));
 }
 if(!canSend())throw Object.assign(Error('Request cancelled before dispatch'),{staleSignal:true});
 let blockedByBudget=false;
 const guarded=()=>{
  if(!canSend())return false;
  if(trading&&overUnderWaitMs(kind)>0){blockedByBudget=true;return false;}
  return true;
 };
 try{
  const response=await nextDigitRequest(api,payload,guarded,timeout);
  if(trading)clearRateLimit(broker);
  return response;
 }catch(e){
  if(blockedByBudget&&e?.bulkRequest?.dispatched===false)throw pauseError();
  if(isRateRejection(e))markRateLimit(broker);
  if(safeToPause(e,isBuy))throw pauseError();
  if(!isBuy&&e?.bulkRequest?.kind==='cancelled'&&e?.bulkRequest?.dispatched===false)throw Object.assign(Error('Request cancelled before dispatch'),{staleSignal:true});
  throw e;
 }
}
