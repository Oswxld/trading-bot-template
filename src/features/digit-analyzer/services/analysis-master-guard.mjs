// Keep the normal authenticated socket route for verified followers and
// simulations. A master must purchase its own server-side revalidated quote.
import {requiresManualMasterRoute,resolveManualPurchaseRoute} from '../../../pages/manual-trader/manual-master-transport.mjs';
import {ANALYSIS_MASTER_WAVE_MAX} from './next-digit-session.mjs';
export const ANALYSIS_MASTER_PENDING='Master Analysis Auto Trader quote routing is not enabled. No purchase sent.';
export const ANALYSIS_ROUTE_CHANGED='Verified master purchase route changed. Trading stopped.';
const skip=message=>Object.assign(Error(message),{staleSignal:true});
const supported=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const barriers=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);

/** Construct a single-use purchase plan, before persisting the possible buy. */
export function prepareAnalysisMasterPurchase(route,{symbol,currency,stake,contractType,barrier,ask,payout,quotedAt},tick,canBuy,reserveQuoteCapacity,acquireQuoteSlot){
 if(!canBuy()||!tick||!Number.isSafeInteger(tick.epoch)||!tick.id?.startsWith(symbol+':')||
    !Number.isFinite(Number(tick.quote))||Number(tick.quote)<=0||!Number.isFinite(quotedAt)||
    Date.now()<quotedAt||Date.now()-quotedAt>4000)throw skip('Quote or dispatch tick expired. No purchase sent.');
 if(!supported.has(contractType)||ask!==stake||!Number.isFinite(payout)||payout<=ask)
    throw Error('This master quote is not supported by the verified server route. No purchase sent.');
 const operationId=globalThis.crypto.randomUUID();
 const payload={buy:'1',price:ask,parameters:{amount:ask,basis:'stake',contract_type:contractType,currency,duration:1,duration_unit:'t',underlying_symbol:symbol,
  ...(barriers.has(contractType)?{barrier:String(barrier)}:{})}};
 const send=route.prepare(payload,operationId,{ask,payout,quotedAt,tickEpoch:tick.epoch,spot:Number(tick.quote)});
 let attempted=false;
 return {operationId,send:async()=>{
  if(attempted)throw Error('Server purchase already attempted. No repeat purchase sent.');
  attempted=true;
  if(!canBuy())throw skip('Signal or account changed before server dispatch. No purchase sent.');
  const release=acquireQuoteSlot?.();
  if(typeof release!=='function')throw skip('Server quote worker limit reached. No purchase sent.');
  try{
   let reserved=false;
   try{reserved=typeof reserveQuoteCapacity==='function'&&reserveQuoteCapacity();}catch{throw skip('Server quote API meter unavailable. No purchase sent.');}
   if(!reserved)throw Object.assign(Error('Trading temporarily paused — server quote API request budget. No purchase sent.'),{overUnderCooldown:true,staleSignal:true});
   // Slot held until the one-shot HTTP request settles, including uncertain failures.
   return await send();
  }finally{release();}
 }};
}
export async function resolveAnalysisPurchaseGuard({broadcast,enabled,realEnabled,simulated,mode,accountId,getSessionToken,canSend,canReceive=canSend,readTick,reserveQuoteCapacity,fetcher=fetch}){
 if(!requiresManualMasterRoute({enabled,realEnabled,simulated,mode}))return Object.assign(()=>true,{prepareQuote:null});
 const route=await resolveManualPurchaseRoute({broadcast,accountId,getSessionToken,canSend,canReceive,fetcher,mode});
 if(route.kind==='server'&&(!route.quoteEnabled||typeof readTick!=='function'||typeof reserveQuoteCapacity!=='function'))throw Error(ANALYSIS_MASTER_PENDING);
 const current=()=>{try{return route.isCurrent();}catch{return false;}};
 if(!current())throw Error(ANALYSIS_ROUTE_CHANGED);
 let inFlight=0;
 const acquireQuoteSlot=()=>{
  if(inFlight>=ANALYSIS_MASTER_WAVE_MAX)return null;
  inFlight++;
  return ()=>{inFlight--;};
 };
 return Object.assign(current,{prepareQuote:route.kind==='server'?(quote,tick,canBuy)=>{
  const expected=tick?{id:tick.id,epoch:tick.epoch,quote:tick.quote}:null;
  const currentTick=()=>{const observed=readTick();return !!expected&&canBuy()&&observed?.id===expected.id&&observed?.epoch===expected.epoch&&observed?.quote===expected.quote;};
  return prepareAnalysisMasterPurchase(route,quote,tick,currentTick,reserveQuoteCapacity,acquireQuoteSlot);
 }:null});
}
