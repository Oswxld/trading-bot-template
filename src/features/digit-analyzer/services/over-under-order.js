import { nextDigitRequest } from './next-digit-order';
import {prepareDistinctQuotes} from './bulk-execution.mjs';
import {overUnderRequest} from './over-under-rate-limit';
import { CONTRACTS,validStake,makeBrokerClock } from './over-under-model';
import { EXPLORER_FAMILIES } from './contract-intelligence';
import { createSettlementObserver } from './analysis-live-settlement';
import { classifyBulkFailure } from '@/pages/bulk-trader/bulk-request-safety';
export const skip=message=>Object.assign(Error(message),{staleSignal:true});
const uncertain=message=>Object.assign(Error(message),{unconfirmed:true});
export async function syncBrokerClock({api,canSend}){
 for(let attempt=0;attempt<3&&canSend();attempt++){
  const before=performance.now();
  const reply=await nextDigitRequest(api,{time:1},canSend,5000);
  const after=performance.now();
  const clock=makeBrokerClock(reply?.time,before,after);
  if(clock&&canSend())return clock;
 }
 throw Error('Could not synchronize Deriv server time. Check the connection and try again.');
}
export async function readBrokerBalance({api,accountId,currency,canSend}){
 if(!canSend())throw skip('Balance request cancelled');
 const b=(await overUnderRequest(api,{balance:1},canSend))?.balance,id=b?.loginid||b?.account_id;
 const balance=Number(b?.balance);
 if(!canSend())throw skip('Balance request cancelled');
 if(!b||(id&&String(id)!==accountId)||b.currency!==currency||!Number.isFinite(balance)||balance<0)throw Error('Broker balance or identity could not be verified');
 return balance;
}
export async function preflight({api,symbol,accountId,currency,stake,canSend,onContracts}){
 if(!canSend()||!validStake(stake))throw Error('Invalid account or stake');
 const reply=await nextDigitRequest(api,{contracts_for:symbol},canSend);
 if(!reply?.contracts_for?.available?.some(c=>['DIGITOVER','DIGITUNDER'].includes(c.contract_type)))throw Error('Over/Under unavailable on this market');
 if(!canSend())throw Error('Account changed');
 onContracts?.(reply.contracts_for.available.map(c=>c.contract_type));
 const balance=await readBrokerBalance({api,accountId,currency,canSend});
 if(balance<stake)throw Error('Insufficient broker balance');
 return balance;
}
export async function quote(args){return quoteFromCatalog(args,CONTRACTS);}
export async function quoteRecovery(args){return quoteFromCatalog(args,Object.values(EXPLORER_FAMILIES).flat());}
async function quoteFromCatalog({api,symbol,currency,stake,contract,canSend,kind='purchase'},catalog){
 if(!/^[A-Za-z0-9_]{2,30}$/.test(symbol)||!validStake(stake)||!currency||!catalog.some(c=>c.key===contract.key&&c.type===contract.type&&c.barrier===contract.barrier)||!canSend())throw skip('Quote cancelled');
 const p=(await overUnderRequest(api,{proposal:1,amount:stake,basis:'stake',contract_type:contract.type,currency,duration:1,duration_unit:'t',underlying_symbol:symbol,...(contract.barrier===null?{}:{barrier:String(contract.barrier)})},canSend,15000,kind))?.proposal;
 const ask=Number(p?.ask_price),payout=Number(p?.payout);
 if(!canSend())throw skip('Quote cancelled after response');
 if(!p?.id||!Number.isFinite(ask)||ask<=0||ask>stake||!Number.isFinite(payout)||payout<=ask)throw Error('No valid stake-bounded payout quote');
 return {key:contract.key,symbol,currency,stake,ask,payout,id:String(p.id),at:Date.now()};
}
export async function prepareOverUnderBatch({api,symbol,currency,stake,contract,count,canSend,requestQuote=quote}){
 return prepareDistinctQuotes({count,requestQuote:()=>requestQuote({api,symbol,currency,stake,contract,canSend}),canPrepare:canSend,isSafeSkip:e=>e?.staleSignal||e?.overUnderCooldown});
}
export async function execute({api,q,canBuy,canObserve,beforeBuy,onBought,request=overUnderRequest,prepareServerPurchase=null}){
 if(!q?.id||!validStake(q.stake)||!Number.isFinite(q.ask)||q.ask<=0||q.ask>q.stake||!Number.isFinite(q.payout)||q.payout<=q.ask||!Number.isFinite(q.at)||Date.now()<q.at||Date.now()-q.at>4000||!canBuy())throw skip('Quote or signal expired');
 const fresh=()=>Date.now()>=q.at&&Date.now()-q.at<=4000&&canBuy();
 const serverPlan=prepareServerPurchase?prepareServerPurchase(q,fresh):null;
 if(prepareServerPurchase&&!serverPlan)throw Error('Verified master quote route unavailable. No purchase sent.');
 beforeBuy(serverPlan?{...q,operationId:serverPlan.operationId}:q); // Must persist before a possible money-moving request.
 const monitor=createSettlementObserver(api,canObserve);
 try{
 let reply;
 try{reply=serverPlan?await serverPlan.send():await request(api,{buy:q.id,price:q.ask},fresh);}
 catch(e){if(e?.overUnderCooldown||e?.staleSignal)throw e;if(serverPlan)throw uncertain('Server buy may have executed. Verify Deriv statement.');const result=classifyBulkFailure(e,'buy');if(result.status==='unconfirmed')throw uncertain('Buy may have executed. Verify Deriv statement.');if(result.status==='skipped')throw skip('Stopped before dispatch');throw e;}
 const contractId=String(reply?.buy?.contract_id??'');
 if(!/^\d+$/.test(contractId)||!Number.isSafeInteger(Number(contractId)))throw uncertain('Missing confirmed contract ID. Check Deriv statement.');
 const price=Number(reply.buy.buy_price??q.ask);
 if(!Number.isFinite(price)||price<=0||price>q.stake+1e-9)throw uncertain('Unknown purchase price for '+contractId);
 try{onBought({contractId,price});}catch{}
 const c=await monitor.waitFor(contractId,request);
 if(!c)throw uncertain('No verified settlement for '+contractId+'. Check Deriv statement.');
 const profit=Number(c.profit);
 return {contractId,price,profit,status:profit>=0?'won':'lost',payout:Math.max(0,price+profit),entrySpot:c.entry_spot??null,exitSpot:c.exit_spot??null,entryTickTime:c.entry_tick_time??null,exitTickTime:c.exit_tick_time??null};
 }finally{monitor.close();}

}

