// Shared bulk quote preparation and confirmed-batch accounting. No broker
// calls are made here except through a caller-supplied quote function.
export async function prepareDistinctQuotes({count,requestQuote,canPrepare,isSafeSkip}){
 if(!Number.isInteger(count)||count<1||count>20000||typeof requestQuote!=='function'||typeof canPrepare!=='function')throw Error('Invalid bulk quote count.');
 const results=await Promise.allSettled(Array.from({length:count},()=>requestQuote()));
 if(!canPrepare())throw Object.assign(Error('Batch preparation cancelled; no buy sent.'),{staleSignal:true});
 const seen=new Set(),quotes=[];
 for(const r of results){
  if(r.status==='rejected'){if(isSafeSkip?.(r.reason))continue;throw r.reason;}
  if(!r.value?.id||seen.has(r.value.id))continue;
  seen.add(r.value.id);quotes.push(r.value);
 }
 return quotes;
}
export const newBatchStats=()=>({executed:0,completed:0,profitable:0,unprofitable:0,breakEven:0,largestExitGroup:0,knownExitTimes:0});
export function recordBatchConfirmation(stats,batch){
 if(batch.confirmed===0)stats.executed++;
 batch.confirmed++;
}
export function recordBatchSettlement(stats,batch,result){
 batch.settled++;batch.profit+=result.profit;
 if(Number.isSafeInteger(result.exitTickTime)&&result.exitTickTime>0){
  const k=String(result.exitTickTime),n=(batch.exitGroups.get(k)||0)+1;
  batch.exitGroups.set(k,n);stats.knownExitTimes++;
  stats.largestExitGroup=Math.max(stats.largestExitGroup,n);
 }
}
export function finalizeBatch(stats,batch){
 if(!batch||batch.finalized||!batch.closed||batch.pending||batch.unknown||!batch.confirmed||batch.settled!==batch.confirmed)return false;
 batch.finalized=true;stats.completed++;
 if(batch.profit>1e-8)stats.profitable++;
 else if(batch.profit< -1e-8)stats.unprofitable++;
 else stats.breakEven++;
 return true;
}
export function bulkSummary(r){
 const b=r.batch,s=r.batchStats||newBatchStats();
 return {bulk:!!r.bulk,batchRequested:b?.requested??0,batchAttempted:b?.attempted??0,batchConfirmed:b?.confirmed??0,batchSettled:b?.settled??0,batchClosed:b?.closed??false,batchProfit:b?.profit??0,batchStats:{...s}};
}
