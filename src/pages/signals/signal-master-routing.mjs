// Signal Trader shares the existing one-tick server quote route. Resolve the
// account before accepting an entry signal; never do a role lookup at buy time.
import {resolveVerifiedUsdMasterRoute} from '../manual-trader/manual-master-transport.mjs';
import {prepareAnalysisMasterPurchase} from '../../features/digit-analyzer/services/analysis-master-guard.mjs';
import {ANALYSIS_MASTER_SERVER_REQUESTS} from '../../features/digit-analyzer/services/next-digit-session.mjs';

export async function resolveSignalMasterRoute(options){
 const route=await resolveVerifiedUsdMasterRoute(options);
 if(route.kind==='server'&&!route.quoteEnabled)throw Error('Signal Trader master quote routing is disabled. No purchase sent.');
 return route;
}

export const signalPurchaseSlots=(route,slots)=>slots+(route?.kind==='server'?ANALYSIS_MASTER_SERVER_REQUESTS-1:0);

// The quote's terms are captured by the transport from its own correlated
// proposal. The session's entry guard stays authoritative until dispatch.
export function prepareSignalMasterPurchase(route,terms,q,tick,allowed,reserve){
 if(route?.kind!=='server'||!terms||!q||terms.stake!==q.ask||!Number.isSafeInteger(q.ask)||!Number.isSafeInteger(q.payout))
  throw Error('Signal Trader master quote could not be verified. No purchase sent.');
 const plan=prepareAnalysisMasterPurchase(route,{
  symbol:terms.symbol,currency:'USD',stake:terms.stake/100,contractType:terms.contractType,barrier:terms.barrier,
  ask:q.ask/100,payout:q.payout/100,quotedAt:q.at,
 },tick,()=>allowed()&&route.isCurrent(),reserve,()=>()=>{});
 return Object.freeze({operationId:plan.operationId,send:async()=>{
  const response=await plan.send(),buy=response?.buy;
  const id=String(buy?.contract_id??''),price=Number(buy?.buy_price)*100;
  if(!/^[1-9]\d{0,15}$/.test(id)||!Number.isSafeInteger(Number(id))||!Number.isFinite(price)||Math.abs(price-q.ask)>1e-6)
   throw Error('Signal Trader master purchase receipt could not be verified.');
  return {id,price:q.ask};
 }});
}
