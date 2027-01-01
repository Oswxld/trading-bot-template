import { tradingRoute } from '../copy-trading/broadcast-session.mjs';
import {acquireSharedSettlementStream} from './shared-settlement-stream';
import {tradingBudgetSnapshot,tradingRateLimitDiagnostics,reserveExternalTradingRequests} from '@/services/trading-request-budget';
import {api_base} from '@/external/bot-skeleton';
import {resolveVerifiedUsdMasterRoute} from '../manual-trader/manual-master-transport.mjs';
import {matchPurchaseSlots,prepareMatchMasterRound} from './match-master-routing.mjs';
import {OAuthTokenExchangeService} from '@/services/oauth-token-exchange.service';
import {DerivWSAccountsService} from '@/services/derivws-accounts.service';
import {isAdminTestRequested,isAdminTestActive,isAdminTestSessionReady,TEST_DEMO_ID,TEST_REAL_ID} from '@/services/admin-test-kit';
import {requestBulkApi} from '../bulk-trader/bulk-api-request';
import {acquireBulkRun,releaseBulkRun,classifyBulkFailure} from '../bulk-trader/bulk-request-safety';
import {createSettlementObserver} from '../../features/digit-analyzer/services/analysis-live-settlement';
import {overUnderWaitMs,overUnderRequest} from '../../features/digit-analyzer/services/over-under-rate-limit';

let requestId=110000000+Math.floor(Math.random()*1000000);
export function matchAccount(id,authorized){
    const simulatedKind=id===TEST_DEMO_ID?'demo':id===TEST_REAL_ID?'real':null;
    if(simulatedKind||isAdminTestRequested()||api_base.api?.isAdminSimulation){
        const ready=!!(simulatedKind&&authorized&&api_base.account_id===id&&isAdminTestSessionReady(api_base));
        return {id,kind:simulatedKind,currency:simulatedKind?'USD':null,ready,simulated:true};
    }
    const a=DerivWSAccountsService.getStoredAccounts()?.find(x=>x.account_id===id);
    const live=api_base.account_info;
    const ready=!!(id&&authorized&&a&&['real','demo'].includes(a.account_type)&&a.currency==='USD'&&
      live?.currency===a.currency&&live?.loginid===id&&api_base.account_id===id&&api_base.is_authorized&&
      api_base.api?.connection?.readyState===1&&!isAdminTestRequested()&&!isAdminTestActive()&&!api_base.api?.isAdminSimulation);
    return {id,kind:a?.account_type??null,currency:a?.currency??null,ready,simulated:false};
}
export function moneyCents(value){
    if(value===null||value===undefined||value==='')throw Error('Missing broker amount');
    const n=Number(value),c=Math.round(n*100);
    if(!Number.isSafeInteger(c)||Math.abs(n*100-c)>1e-6)throw Error('Unsupported broker amount precision');
    return c;
}
export function createBrokerTransport(accountId,kind,streamFirst=false){
    const api=api_base.api,socket=api?.connection;
    const simulated=api?.isAdminSimulation===true;
    const identity=()=>{const a=matchAccount(accountId,true);return a.ready&&a.simulated===simulated&&a.kind===kind&&api_base.api===api&&api?.connection===socket&&localStorage.getItem('active_loginid')===accountId;};
    const available=()=>identity()&&!api_base.is_running;
    const canTrade=()=>available()&&(!route||route.isCurrent());
    const key=(simulated?'match-hunter:simulated-pending:v1:':'match-hunter:pending:v1:')+accountId;
    const load=()=>{const rows=JSON.parse(localStorage.getItem(key)||'[]');if(!Array.isArray(rows))throw Error('Invalid stored purchase evidence');return rows;};
    const persist=rows=>localStorage.setItem(key,JSON.stringify(rows));
    let held=false,route=null,observer=null,stream=null,lastSettlement=null,lastStreamStatus='not-requested',budgetStart=null,budgetEnd=null,startedAt=0,lastCooldown=null;
    const cooldowns=[];
    const diagnostics=()=>({streamStatus:stream?.status()??lastStreamStatus,settlement:observer?.diagnostics()??lastSettlement,budgetStart,budgetEnd:budgetEnd??tradingBudgetSnapshot(),cooldowns:cooldowns.map(x=>({...x})),brokerRateLimits:tradingRateLimitDiagnostics().filter(x=>x.at>=startedAt&&(!budgetEnd||x.at<=budgetEnd.capturedAt))});
    const request=(payload,allowed,timeout=15000,immediateOnly=false)=>requestBulkApi({api,payload,reqId:++requestId,timeout,canSend:allowed,immediateOnly,onThrottle:undefined});
    return {
      accountId,kind,simulated,identity,canTrade,
      acquire(){if(!canTrade()||!acquireBulkRun(accountId))throw Error('Account disconnected or another trader is running');held=true;try{if(load().length)throw Error('Unresolved Match Hunter purchases exist. Check the account statement and reconcile before another run.');persist([]);startedAt=Date.now();budgetStart=tradingBudgetSnapshot();observer=createSettlementObserver(api,identity,{streamActive:()=>stream?.status()==='active',acceptEvent:streamFirst?c=>['won','lost'].includes(c?.status)&&Number.isSafeInteger(Number(c.exit_spot_time??c.exit_tick_time))&&Number(c.exit_spot_time??c.exit_tick_time)>0&&c.exit_spot!=null:undefined});if(streamFirst&&kind==='demo')stream=acquireSharedSettlementStream(api,identity,(payload,reqId,allowed)=>requestBulkApi({api,payload,reqId,timeout:4000,canSend:allowed,immediateOnly:true}),(id,allowed)=>request({forget:id},allowed,5000));}catch(e){releaseBulkRun(accountId);held=false;throw e;}},
      release(){route=null;lastSettlement=observer?.diagnostics()??lastSettlement;lastStreamStatus=stream?.status()??lastStreamStatus;budgetEnd={...tradingBudgetSnapshot(),capturedAt:Date.now()};observer?.close();observer=null;stream?.close();stream=null;if(held){held=false;releaseBulkRun(accountId);}},
      async preflight(symbol,allowed){
        if(!held||!available()||!allowed())throw Error('Match Hunter account changed. No purchase sent.');
        if(!simulated)route=await resolveVerifiedUsdMasterRoute({
          ...tradingRoute('match', accountId,kind,()=>OAuthTokenExchangeService.getAccessToken(),false),
          accountId,kind,getSessionToken:()=>OAuthTokenExchangeService.getAccessToken(),fetchAccounts:token=>DerivWSAccountsService.fetchAccountsList(token),
          canSend:()=>held&&available(),canReceive:identity,
        });
        if(!allowed()||(!simulated&&!route?.isCurrent()))throw Error('Match Hunter verified route changed. No purchase sent.');
        const [b,c]=await Promise.all([request({balance:1},allowed),request({contracts_for:symbol},allowed),stream?.ready]);
        const wallet=b?.balance,id=wallet?.loginid||wallet?.account_id;
        if(!identity()||wallet?.currency!=='USD'||(id&&String(id)!==accountId)||!c?.contracts_for?.available?.some(x=>x.contract_type==='DIGITMATCH'))throw Error('Unable to verify USD account balance or Matches availability');
        return moneyCents(wallet.balance);
      },
      // Read-only, account-bound balance for the idle stake planner. No run lock or orders.
      async readBalance(){
        const wallet=(await request({balance:1},identity))?.balance;
        const id=wallet?.loginid||wallet?.account_id;
        if(!identity()||wallet?.currency!=='USD'||(id&&String(id)!==accountId))throw Error('Unable to verify the selected USD account balance');
        const balance=moneyCents(wallet.balance);
        if(balance<0)throw Error('Invalid account balance');
        return balance;
      },
      capacity(slots){const ms=overUnderWaitMs('purchase',matchPurchaseSlots(route,slots));if(streamFirst&&ms>0){const now=Date.now(),budget=tradingBudgetSnapshot();if(!lastCooldown||now-lastCooldown.lastAt>4000){lastCooldown={at:now,lastAt:now,observations:0,waitMs:ms,minuteUsed:budget.minuteUsed,hourUsed:budget.hourUsed,brokerBackoffMs:budget.backoffRemainingMs,brokerRetryMs:budget.brokerRetryRemainingMs};cooldowns.push(lastCooldown);}lastCooldown.lastAt=now;lastCooldown.observations++;}else if(ms===0)lastCooldown=null;return ms;},
      executionDiagnostics:diagnostics,
      prepareMasterRound(symbol,digits,stake,tick,allowed){
        if(simulated)return null;
        return prepareMatchMasterRound({route,symbol,digits,stake,tick,allowed,reserve:slots=>reserveExternalTradingRequests(api,slots)});
      },
      async directBuy(symbol,digit,stake,allowed){
        if(!simulated&&(route?.kind!=='direct'||!route.isCurrent()))throw Error('Direct Match Hunter purchase route not authorized. No purchase sent.');
        if(!Number.isSafeInteger(stake)||stake<=0||!Number.isInteger(digit)||digit<0||digit>9)throw Error('Invalid direct-buy parameters');
        // No automatic retry: parameter-based buys are not deduplicated by Deriv.
        const b=(await request({buy:'1',price:stake/100,parameters:{amount:stake/100,basis:'stake',contract_type:'DIGITMATCH',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:symbol,barrier:String(digit)}},()=>held&&canTrade()&&allowed(),15000,true))?.buy;
        const id=String(b?.contract_id??'');
        if(!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id))||Number(id)<=0)throw Error('Purchase ID not verified');
        try{
          const price=moneyCents(b.buy_price),payout=moneyCents(b.payout);
          if(price!==stake||payout<=price)throw Error('Unexpected buy price or payout');
          return {id,price,payout};
        }catch(e){throw Object.assign(e,{contractId:id});}
      },
      save(rows){persist(rows);},
      classify(error){if(route?.kind==='server'&&error?.staleSignal===true)return 'not-purchased';const r=classifyBulkFailure(error,'buy');return r.status==='unconfirmed'?'unconfirmed':'not-purchased';},
      async settle(id){
        if(!observer)throw Error('Settlement observer unavailable');
        const c=await observer.waitFor(id,overUnderRequest,120000);
        if(!c)throw Error('Settlement not confirmed');
        return c;
      },
      // Resolve only account-bound, known IDs. An unknown purchase is never
      // cleared merely because a status lookup or a reload failed.
      async reconcile(){
        if(!identity()||!acquireBulkRun(accountId))throw Error('Account disconnected or busy');
        try{
          const rows=load(),remaining=[];
          for(const row of rows){
            if(!row.contractId){remaining.push(row);continue;}
            try{
              const c=(await overUnderRequest(api,{proposal_open_contract:1,contract_id:Number(row.contractId)},identity,10000,'settlement'))?.proposal_open_contract;
              if(String(c?.contract_id)!==row.contractId||!['won','lost','sold'].includes(c?.status)||!Number.isSafeInteger(moneyCents(c?.profit)))remaining.push(row);
            }catch{remaining.push(row);}
          }
          persist(remaining);return remaining.length;
        }finally{releaseBulkRun(accountId);}
      }
    };
}

