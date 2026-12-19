// Matches & Differs execution policy. All counts refer to individual contracts.
export const MAX_NEXT_DIGIT_TRADES = 2000;
 // Match the standard volatility symbols already supported by the live market catalog.
const STANDARD_VOLATILITY_SYMBOLS = new Set(['R_10','R_25','R_50','R_75','R_100']);
export const isSameTickMarket = symbol => STANDARD_VOLATILITY_SYMBOLS.has(symbol);
export const allowsNextDigitMarket = (symbol,bulk,batchExecution) => !!symbol&&(!bulk||batchExecution!=='same-tick'||isSameTickMarket(symbol));
export const SAME_TICK_MARKET_NOTICE = 'Same-tick bulk trading requires a standard two-second Volatility index. Select Volatility 10, 25, 50, 75 or 100 (without 1s), or use Continuous batch.';

export const whole = (n, min=1, max=MAX_NEXT_DIGIT_TRADES) => Number.isInteger(n)&&n>=min&&n<=max;
export function validateNextDigitSettings(s){
 return Number.isFinite(s.stake)&&s.stake>0&&s.stake<=1000&&whole(s.limit)&&
 Number.isFinite(s.stopLoss)&&s.stopLoss>=s.stake&&s.stopLoss<=50000&&
 (s.takeProfit===null||Number.isFinite(s.takeProfit)&&s.takeProfit>0&&s.takeProfit<=50000)&&
 whole(s.lossLimit,0)&&['sequential','concurrent'].includes(s.execution)&&whole(s.cap)&&
 typeof s.bulk==='boolean'&&whole(s.batchSize)&&['same-tick','continuous'].includes(s.batchExecution)&&
 ['single','repeat'].includes(s.repetition);
}
export function stopReason(r){
 if(r.purchased>=r.limit)return 'Maximum confirmed purchases reached';
 if(r.profit<=-r.stopLoss+1e-8)return 'Stop-loss trigger reached';
 if(r.takeProfit!==null&&r.profit>=r.takeProfit-1e-8)return 'Take-profit trigger reached';
 if(r.lossLimit>0&&r.losses>=r.lossLimit)return 'Consecutive-loss limit reached';
 if(!r.sizing&&!r.bulk&&r.execution==='sequential'&&r.profit-r.stake < -r.stopLoss-1e-8)return 'Next stake would exceed sequential stop loss';
 return '';
}
export const funds = r => Math.max(0,Math.min(r.balance,r.brokerBalance)-r.pending*r.stake);
export const slots = r => Math.max(0,Math.min(r.cap-r.open.size-r.pending,r.limit-r.purchased-r.pending,Math.floor((funds(r)+1e-9)/r.stake)));
export function waveSize(r,batch){
 if(!r.running||stopReason(r)||r.pending||r.busy)return 0;
 if(!r.bulk)return Math.min(1,slots(r));
 if(!batch||batch.closed)return 0;
 // Auto must select a shared contract using quotes only before any worker launches.
 if(!batch.choice)return 0;
 // Launch every affordable, authorized slot together; the shared API meter still controls actual dispatch.
 return Math.max(0,Math.min(slots(r),batch.requested-batch.attempted));
}
export const batchTarget = r => Math.min(r.batchSize,r.limit-r.purchased-r.pending);
// Only a closed, fully reconciled batch with confirmed purchases completes
// single-batch mode. Empty opportunities may be skipped; ambiguous buys
// stop the run through its existing reconciliation block.
export function singleBatchOutcome(r){
 if(!r.batch?.closed||r.pending||r.inFlight||r.busy)return 'waiting';
 return r.batch.confirmed>0?'complete':'empty';
}
// A quote-based order needs both proposal and buy capacity. Do not spend
// the entire current API window on quotes that leave no room for purchases.
// This is calculated from the shared live budget, not a fixed worker cap.
export const ANALYSIS_MASTER_WAVE_MAX=10;
// Browser pre-dispatch proposal + server proposal, buy and maximum one
// independent master contract verification. Settlement headroom is separate.
export const ANALYSIS_MASTER_SERVER_REQUESTS=3;
export const ANALYSIS_MASTER_ORDER_REQUESTS=1+ANALYSIS_MASTER_SERVER_REQUESTS;
export function pairedPurchaseCapacity(desired,waitMs,requestsPerOrder=2){
 if(!Number.isInteger(requestsPerOrder)||requestsPerOrder<1||requestsPerOrder>72)return 0;
 let lo=0,hi=Math.max(0,Math.min(desired,Math.floor(72/requestsPerOrder)));
 while(lo<hi){
  const mid=Math.ceil((lo+hi)/2);
  if(waitMs(mid*requestsPerOrder)===0)lo=mid;else hi=mid-1;
 }
 return lo;
}
// Continuous batches can span many bounded waves. Same-tick dispatch never
// spills unsent orders into another tick.
export function analysisBatchCapacity(desired,waitMs,master=false){
 return pairedPurchaseCapacity(master?Math.min(desired,ANALYSIS_MASTER_WAVE_MAX):desired,waitMs,master?ANALYSIS_MASTER_ORDER_REQUESTS:2);
}
export function analysisMasterBatchError({master,bulk,batchExecution,batchSize,limit}){
 if(master&&bulk&&batchExecution==='same-tick'&&Math.min(batchSize,limit)>ANALYSIS_MASTER_WAVE_MAX)
  return 'Master same-tick batches support up to '+ANALYSIS_MASTER_WAVE_MAX+' orders per dispatch. Use Continuous batch for larger requests.';
 return '';
}
export function canStartBatch(r){
 if(!r.running||r.pending||r.busy||stopReason(r)||slots(r)<1)return false;
 if(r.repetition==='single'&&r.batchCount>0&&singleBatchOutcome(r)!=='empty')return false;
 if(r.execution==='sequential'&&r.open.size>0)return false;
 return !r.batch||r.batch.closed;
}
// Preparation can span observed ticks, but buys are armed for ONE fresh
// dispatch tick only. Do not extend quote lifetime or silently switch modes.
export async function waitForBatchDispatchTick({readTick,canWait,isFresh,quotes,now=Date.now,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 if(!Array.isArray(quotes)||!quotes.length||quotes.some(q=>!Number.isFinite(q?.quotedAt)))return null;
 const initialTick=readTick()?.id;
 const deadline=Math.min(now()+3500,...quotes.map(q=>q.quotedAt+3500));
 while(canWait()&&now()<=deadline){
  const tick=readTick();
  if(tick?.id&&tick.id!==initialTick&&isFresh(tick))return tick;
  await wait(20);
 }
 return null;
}
export function nextDigitSummary(r){
 const batch=r.batch;
 return {count:r.count,profit:r.profit,purchased:r.purchased,open:r.open.size,pending:r.pending,
 cap:r.cap,execution:r.execution,limit:r.limit,balance:funds(r),slots:slots(r),
 exposure:r.pending*r.stake+[...r.open.values()].reduce((n,x)=>n+x.price,0),
 bulk:r.bulk,batchCount:r.batchCount,batchSize:r.batchSize,batchExecution:r.batchExecution,repetition:r.repetition,
 batchRequested:batch?.requested??0,batchAttempted:batch?.attempted??0,batchConfirmed:batch?.confirmed??0,
 batchSettled:batch?.settled??0,batchClosed:batch?.closed??false,
 batchExitKnown:batch?.exitKnown??0,batchLargestGroup:batch?Math.max(0,...batch.exitGroups.values()):0};
}

