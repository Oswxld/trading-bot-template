import { tradingRoute } from '../copy-trading/broadcast-session.mjs';
import {DerivWSAccountsService} from '@/services/derivws-accounts.service';
import {OAuthTokenExchangeService} from '@/services/oauth-token-exchange.service';
import {resolveSignalMasterRoute,signalPurchaseSlots,prepareSignalMasterPurchase} from './signal-master-routing.mjs';
import {api_base} from '@/external/bot-skeleton/services/api/api-base';
import {matchAccount,moneyCents} from '../match-hunter/broker-transport';
import {isAdminTestRequested,isAdminTestActive} from '@/services/admin-test-kit';
import {acquireBulkRun,releaseBulkRun,classifyBulkFailure} from '../bulk-trader/bulk-request-safety';
import {requestBulkApi} from '../bulk-trader/bulk-api-request';
import {createSettlementObserver} from '../../features/digit-analyzer/services/analysis-live-settlement';
import {overUnderRequest,overUnderWaitMs,reserveAnalysisMasterQuote} from '../../features/digit-analyzer/services/over-under-rate-limit';
import {SIGNAL_CONTRACTS} from './signal-scoring';
import {SIGNAL_BROKER_EXECUTION_ENABLED} from './broker-release';
let reqId=130000000+Math.floor(Math.random()*1000000);
/** Read-only evidence inspection. Never clear unknown purchases automatically. */
export function inspectSignalPurchaseEvidence(accountId){
 if(!accountId||localStorage.getItem('active_loginid')!==accountId)return {state:'unavailable',rows:[]};
 try{const rows=JSON.parse(localStorage.getItem('signals:pending:v1:'+accountId)||'[]');if(!Array.isArray(rows))throw Error('Invalid evidence');return {state:rows.length?'unresolved':'clear',rows};}catch{return {state:'unavailable',rows:[]};}
}
export function createSignalBrokerTransport(accountId,kind){
 const api=api_base.api,socket=api?.connection,key='signals:pending:v1:'+accountId;
 const identity=()=>matchAccount(accountId,true).ready&&matchAccount(accountId,true).kind===kind&&api_base.api===api&&api?.connection===socket&&localStorage.getItem('active_loginid')===accountId&&!isAdminTestRequested()&&!isAdminTestActive()&&!api?.isAdminSimulation;
 let held=false,observer=null,route=null;
 const quotes=new WeakMap();
 const available=()=>SIGNAL_BROKER_EXECUTION_ENABLED&&held&&identity()&&!api_base.is_running;
 const canTrade=()=>available()&&(!route||route.isCurrent());
 const load=()=>{const v=JSON.parse(localStorage.getItem(key)||'[]');if(!Array.isArray(v))throw Error('Invalid stored Signal Trader purchase evidence');return v;};
 const save=rows=>localStorage.setItem(key,JSON.stringify(rows));
 const request=(payload,allowed,timeout=10000,immediateOnly=false)=>requestBulkApi({api,payload,reqId:++reqId,canSend:allowed,timeout,immediateOnly,onThrottle:undefined});
 return {accountId,kind,identity,canTrade,
 acquire(){if(!SIGNAL_BROKER_EXECUTION_ENABLED||held||!identity()||api_base.is_running||!acquireBulkRun(accountId))throw Error('Account not available or another trader is running');held=true;try{if(load().length)throw Error('Unresolved Signal Trader purchases. Check Deriv statement before another run.');save([]);observer=createSettlementObserver(api,identity);}catch(e){held=false;releaseBulkRun(accountId);throw e;}},
 release(){route=null;observer?.close();observer=null;if(held){held=false;releaseBulkRun(accountId);}},
 capacity:(slots=2)=>overUnderWaitMs('purchase',signalPurchaseSlots(route,slots)),
 async preflight(symbol,contract,allowed){const c=SIGNAL_CONTRACTS.find(x=>x.key===contract.key);if(!c||c.type!==contract.type||c.barrier!==contract.barrier)throw Error('Unsupported digit contract');
 route=await resolveSignalMasterRoute({
  ...tradingRoute('signal', accountId,kind,()=>OAuthTokenExchangeService.getAccessToken(),false),
  accountId,kind,getSessionToken:()=>OAuthTokenExchangeService.getAccessToken(),fetchAccounts:token=>DerivWSAccountsService.fetchAccountsList(token),
  canSend:available,canReceive:identity,
 });
 if(!allowed()||!route.isCurrent())throw Error('Verified Signal Trader route changed. No purchase sent.');
 const contracts=(await request({contracts_for:symbol},allowed))?.contracts_for?.available;
 if(!allowed()||!contracts?.some(x=>x.contract_type===contract.type))throw Error('Contract unavailable');
 return this.balance(allowed);},
 async balance(allowed){const b=(await request({balance:1},allowed))?.balance,id=b?.loginid||b?.account_id;if(!allowed()||b?.currency!=='USD'||(id&&String(id)!==accountId))throw Error('Account balance identity mismatch');const n=moneyCents(b.balance);if(n<0)throw Error('Invalid balance');return n;},
 async quote(symbol,contract,stake,allowed){if(!route?.isCurrent())throw Error('Signal Trader route unavailable. No purchase sent.');const p=(await request({proposal:1,amount:stake/100,basis:'stake',currency:'USD',contract_type:contract.type,duration:1,duration_unit:'t',underlying_symbol:symbol,...(contract.barrier===null?{}:{barrier:String(contract.barrier)})},allowed,5000,true))?.proposal;const ask=moneyCents(p?.ask_price),payout=moneyCents(p?.payout);if(!allowed()||!p?.id||ask!==stake||payout<=ask)throw Error('Invalid actual-stake quote');const q=Object.freeze({id:String(p.id),ask,payout,at:Date.now()});if(route.kind==='server')quotes.set(q,Object.freeze({symbol,stake,contractType:contract.type,barrier:contract.barrier}));return q;},
 save,
 prepareMasterPurchase(q,tick,allowed){
  if(!route?.isCurrent())throw Error('Signal Trader route unavailable. No purchase sent.');
  if(route.kind==='direct')return null;
  const terms=quotes.get(q);quotes.delete(q);
  return prepareSignalMasterPurchase(route,terms,q,tick,allowed,()=>reserveAnalysisMasterQuote(api));
 },
 async buy(q,allowed){if(route?.kind!=='direct'||!route.isCurrent())throw Error('Direct Signal Trader purchase route is not authorized. No purchase sent.');const b=(await request({buy:q.id,price:q.ask/100},allowed,15000,true))?.buy,id=String(b?.contract_id??'');if(!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id))||Number(id)<=0)throw Error('Unverified purchase ID');try{const price=moneyCents(b.buy_price);if(price!==q.ask)throw Error('Unexpected purchase price');return {id,price};}catch(e){throw Object.assign(e,{contractId:id});}},
 classify(error){if(route?.kind==='server'&&error?.staleSignal===true)return 'not-purchased';return classifyBulkFailure(error,'buy').status==='unconfirmed'?'unconfirmed':'not-purchased';},
 async inspectKnown(){
  if(!identity()||held||!acquireBulkRun(accountId))throw Error('Account busy or unavailable');
  try{const rows=load(),results=[];for(const row of rows){if(!identity())throw Error('Account changed during review');if(!row?.contractId||!/^\d+$/.test(String(row.contractId))||!Number.isSafeInteger(Number(row.contractId))){results.push({row,status:'unknown',profit:null});continue;}
    try{const raw=(await request({proposal_open_contract:1,contract_id:Number(row.contractId)},identity))?.proposal_open_contract,contract=SIGNAL_CONTRACTS.find(x=>x.key===row.key);if(!identity()||!contract||String(raw?.contract_id)!==String(row.contractId)||String(raw?.underlying_symbol??raw?.underlying??'')!==row.symbol||raw?.contract_type!==contract.type||(contract.barrier!==null&&(raw?.barrier==null||Number(raw.barrier)!==contract.barrier))||!['won','lost'].includes(raw?.status))throw Error('Not verified');const profit=moneyCents(raw.profit);if(raw.status==='lost'?profit!==-row.stake:profit<=0)throw Error('Invalid profit');results.push({row,status:raw.status,profit});}catch{results.push({row,status:'unverified',profit:null});}}
   return results;
  }finally{releaseBulkRun(accountId);}
 },
 async settle(id){if(!observer)throw Error('Settlement observer unavailable');const c=await observer.waitFor(id,overUnderRequest,120000);if(!c)throw Error('Unverified contract settlement');return c;}
 };
}

