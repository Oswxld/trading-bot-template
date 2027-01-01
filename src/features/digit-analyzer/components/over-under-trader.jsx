import { tradingRoute } from '../../../pages/copy-trading/broadcast-session.mjs';
import { notifyTradingExecutionError } from '@/services/trading-execution-errors';
import {useEffect,useMemo,useRef,useState} from 'react';
import {api_base} from '@/external/bot-skeleton/services/api/api-base';
import {DerivWSAccountsService} from '@/services/derivws-accounts.service';
import {OAuthTokenExchangeService} from '@/services/oauth-token-exchange.service';
import {isAdminTestActive,isAdminTestRequested} from '@/services/admin-test-kit';
import {acquireBulkRun,releaseBulkRun} from '@/pages/bulk-trader/bulk-request-safety';
import {makePendingBulkRecord,upsertBulkRecord} from '@/pages/bulk-trader/bulk-trade-records';
import BulkReports from '@/pages/bulk-trader/bulk-reports';
import { TradingSettingCard, StrategyOptions, ExecutionChoice, executionSummary as describeExecution, bulkSummary, riskSummary } from './trading-setting-card';
import { NextTradeCommand, TradeSetupCard } from './next-trade-command';
import { AnalysisFinancialHeadlines } from '@/pages/bulk-trader/analysis-performance-summary';
import {useWorkspaceSession} from './analysis-workspace-session';
import {validExplorerTransfer} from './explorer-transfer';
import { brokerRecoveryOptions, reconcileAnalysis, waitForAnalysisRecovery } from '../services/analysis-settlement-recovery';
import { analysisSessionMetrics } from '@/pages/bulk-trader/analysis-session-metrics';
import { overallIdentity, readOverall, beginOverall, recordOverall, completeOverall, sameConfiguration } from '@/pages/bulk-trader/analysis-overall-ledger';
import {estimate,rank,CONTRACTS,MODES,validStake,ROI_FILTERS,MODE_REASONS,defaultRoiFilter,validRoiFilter,brokerTickAge,isFreshBrokerTick} from '../services/over-under-model';
import {resolveAnalysisPurchaseGuard,ANALYSIS_ROUTE_CHANGED} from '../services/analysis-master-guard.mjs';
import {quote,quoteRecovery,preflight,execute,skip,syncBrokerClock,readBrokerBalance,prepareOverUnderBatch} from '../services/over-under-order';
import {MAX_SESSION_TRADES,validSessionLimits,availableFunds,affordable,stopReason,canStartPurchase,createSessionSummary,pruneReport,validConcurrency,concurrencyLimit,hasPurchaseSlot,availablePurchaseSlots} from '../services/over-under-session';
import {overUnderWaitMs,reserveAnalysisMasterQuote,safeToPause} from '../services/over-under-rate-limit';
import {newBatchStats,recordBatchConfirmation,recordBatchSettlement,finalizeBatch} from '../services/bulk-execution.mjs';
import {allowsNextDigitMarket,SAME_TICK_MARKET_NOTICE,analysisBatchCapacity,analysisMasterBatchError,ANALYSIS_MASTER_ORDER_REQUESTS,waitForBatchDispatchTick} from '../services/next-digit-session.mjs';
import {defaultRecoveryConfig,validateRecoveryConfig} from '../services/recovery-config';
import {createRecoveryState,reserveRecoveryTrade,releaseRejectedRecoveryTrade,settleRecoveryTrade,haltRecovery} from '../services/recovery-state';
import {resolveRecoveryPlan,recoveryCatalog,rankRecoveryCandidates} from '../services/recovery-strategy';
import {EXPLORER_FAMILIES} from '../services/contract-intelligence';
import {defaultStakeSizing,validateStakeSizing,createSizingState,settleSizing,liveSizedStake} from '../services/stake-sizing';
import {advancedRunErrors,restoreAdvancedSettings,sameAdvancedSettings} from '../services/advanced-session-settings';
import {describeAdvancedPreview} from '../services/advanced-preview';
import {advancedTradeFields} from '../services/advanced-trade-fields';
import './over-under-trader.scss';
const RECOVERY_CATALOG=Object.values(EXPLORER_FAMILIES).flat();
const empty={id:'',currency:'',mode:'unavailable',verified:false};
const accountNow=()=>{
 if(typeof window==='undefined'||isAdminTestRequested()||isAdminTestActive()||api_base.api?.isAdminSimulation)return empty;
 const id=localStorage.getItem('active_loginid')||'',live=api_base.account_info;
 if(!id||/_ADMIN_TEST$/i.test(id)||!api_base.is_authorized||api_base.account_id!==id||live?.loginid!==id||api_base.api?.connection?.readyState!==1)return empty;
 const a=DerivWSAccountsService.getStoredAccounts()?.find(x=>x.account_id===id);
 const mode=a?.account_type==='real'||a?.account_type==='demo'?a.account_type:live.is_virtual===undefined?'unavailable':live.is_virtual===1||live.is_virtual===true?'demo':'real';
 const currency=a?.currency||live.currency||'';
 return {id,currency,mode,verified:!!currency&&mode!=='unavailable'};
};
const same=(a,b)=>a.id===b.id&&a.currency===b.currency&&a.mode===b.mode&&a.verified===b.verified;
const socket=(a,api)=>a.verified&&same(a,accountNow())&&api_base.api===api&&!api_base.is_running;
const percent=x=>Number.isFinite(x)?(x*100).toFixed(2)+'%':'—';
const signed=x=>Number.isFinite(x)?(x>=0?'+':'')+percent(x):'—';
const money=(x,c)=>Number.isFinite(x)?x.toFixed(2)+' '+c:'—';
const key=id=>'next-digit:reports:'+id,jkey=id=>'next-digit:journal:'+id,block=id=>'next-digit:unconfirmed:'+id;
const read=k=>{try{const a=JSON.parse(sessionStorage.getItem(k)||'[]');return Array.isArray(a)?a:[];}catch{return [];}};
const own=r=>r.localId?.startsWith('over-under:');
const ownLog=r=>r.message?.startsWith('[Over & Under]');
const unresolved=r=>!r.reconciled&&['buying','open','unconfirmed'].includes(r.status);
const err=e=>e instanceof Error?e.message:'Broker request failed.';
let jid=Date.now();
export default function OverUnderTrader({symbol,marketName,ticks,latestTick,tickStatus,marketRecovering=false,onRunMarketCheck,readOnly=false,onSameTickMarketRestriction,workspaceVisible=true,onWorkspaceSession,explorerTransfer,onTransferApplied,marketSetup,recoverySetup,recoveryConfig=defaultRecoveryConfig(),sizingSetup,stakeSizing=defaultStakeSizing(),onRestoreAdvanced,onResetAdvanced}){
 const [account,setAccount]=useState(accountNow),[mode,setMode]=useState('smart'),[manualKey,setManualKey]=useState('over:2'),[stake,setStake]=useState('0.50'),[limit,setLimit]=useState('5'),[loss,setLoss]=useState('2.50'),[target,setTarget]=useState('1.00'),[minimum,setMinimum]=useState('0');
 const [execution,setExecution]=useState('sequential'),[lossLimit,setLossLimit]=useState('3'),[maxConcurrent,setMaxConcurrent]=useState('5');
 const [bulk,setBulk]=useState(false),[batchSize,setBatchSize]=useState('60'),[batchExecution,setBatchExecution]=useState('same-tick'),[repetition,setRepetition]=useState('repeat'),[trigger,setTrigger]=useState('automatic');
 const restricted=bulk&&batchExecution==='same-tick',marketAllowed=allowsNextDigitMarket(symbol,bulk,batchExecution);
 const effectiveMode=bulk&&trigger==='manual'&&mode!=='observe'?'manual':mode;
 useEffect(()=>{onSameTickMarketRestriction?.(restricted);return ()=>onSameTickMarketRestriction?.(false);},[restricted,onSameTickMarketRestriction]);
 const [filterChoice,setFilterChoice]=useState(null),[customRoi,setCustomRoi]=useState('0');
 const roiFilter=filterChoice?.accountId===account.id?filterChoice.value:defaultRoiFilter(account.mode,effectiveMode),minRoi=Number(customRoi)/100;
 const filterLabel=ROI_FILTERS.find(([v])=>v===roiFilter)?.[1]||roiFilter;
 const [quotes,setQuotes]=useState({}),[quoteStatus,setQuoteStatus]=useState('Connect a Deriv account for broker payout quotes.'),[refresh,setRefresh]=useState(0);
 const [expandRequest,setExpandRequest]=useState(0);
 const monitorOwner=useRef(null);
 const [status,setStatus]=useState('Automatic trading is OFF.'),[running,setRunning]=useState(false),[arming,setArming]=useState(false),[busy,setBusy]=useState(false),[reportsOpen,setReportsOpen]=useState(true),[blocked,setBlocked]=useState('');
 const [records,setRecords]=useState(()=>read(key(accountNow().id)).filter(own)),[journal,setJournal]=useState(()=>read(jkey(accountNow().id)).filter(ownLog)),[summary,setSummary]=useState({count:0,profit:0,purchased:0,wins:0,lost:0,open:0,pending:0,exposure:0,balance:null,perMinute:0,limit:0,execution:'sequential',maxConcurrent:1,slots:0});
 const mounted=useRef(false),runRef=useRef(null),armRef=useRef(null),scanRef=useRef(null),latest=useRef(latestTick),market=useRef(symbol),modelRef=useRef(null),qr=useRef({}),archive=useRef(new Map());
 const reportsRef=useRef(null),[reportsFocus,setReportsFocus]=useState(0),[heartbeat,setHeartbeat]=useState(0);
 useEffect(()=>{if(!running)return;const timer=setInterval(()=>setHeartbeat(n=>n+1),500);return()=>clearInterval(timer);},[running]);
 const feed=useRef({tickStatus,marketRecovering,readOnly});
 latest.current=latestTick;market.current=symbol;feed.current={tickStatus,marketRecovering,readOnly};
 function showReports(){setReportsOpen(true);setReportsFocus(n=>n+1);}
 useEffect(()=>{
  if(!workspaceVisible||!reportsOpen||reportsFocus===0||window.innerWidth<=750)return;
  const frame=window.requestAnimationFrame(()=>reportsRef.current?.scrollIntoView?.({behavior:'smooth',block:'start'}));
  return()=>window.cancelAnimationFrame(frame);
 },[reportsOpen,reportsFocus,workspaceVisible]);
 const amount=Number(stake),locked=running||arming||busy,variableSizing=stakeSizing.method!=='fixed';
 const sizingDecision=r=>liveSizedStake(r.sizing,{baseStake:r.baseStake,balance:r.balance,brokerBalance:r.brokerBalance,profit:r.profit,stopLoss:r.maxLoss,currency:r.account.currency});
 const scanVisible=useRef(workspaceVisible||locked);scanVisible.current=workspaceVisible||locked;
 const model=useMemo(()=>tickStatus==='streaming'?estimate(symbol,ticks):null,[symbol,ticks,tickStatus]);modelRef.current=model;
 const recoveryModel=useMemo(()=>recoveryConfig.enabled&&tickStatus==='streaming'?estimate(symbol,ticks,RECOVERY_CATALOG):null,[recoveryConfig.enabled,symbol,ticks,tickStatus]);
 const recoveryModelRef=useRef(null);recoveryModelRef.current=recoveryModel;
 const opts={mode:effectiveMode,manualKey,min:Number(minimum)/100,stake:amount,roiFilter,minRoi};
 const ranked=rank(model,quotes,opts),best=ranked.find(r=>r.eligible),display=best||ranked.find(r=>r.quote)||ranked[0];
 const quoteCount=ranked.filter(r=>r.quote).length,eligibleCount=ranked.filter(r=>r.eligible).length;
 function describe(row){return row?row.side+(row.barrier===null?'':' '+row.barrier)+' · estimated probability '+percent(row.p)+' · break-even '+percent(row.breakEven)+' · estimated ROI '+signed(row.roi)+' · conservative ROI '+signed(row.conservative)+' · risk-adjusted ROI '+signed(row.risk):'No model candidate';}
 function waiting(r,message){
  if(!r.waitSince)r.waitSince=Date.now();
  const seconds=Math.floor((Date.now()-r.waitSince)/1000);
  setStatus(message+' · waiting '+Math.floor(seconds/60)+'m '+seconds%60+'s');
  if(!r.lastWaitLog||Date.now()-r.lastWaitLog>=30000){log(r.account.id,message);r.lastWaitLog=Date.now();}
 }
 function cooling(r,ms){
  const seconds=Math.max(1,Math.ceil(ms/1000));
  const message='Trading temporarily paused — API cooldown · estimated next window '+seconds+'s · '+r.purchased+' / '+r.limit+' confirmed';
  if(!r.cooling){r.cooling=true;log(r.account.id,'API cooldown started; session preserved.');}
  setStatus(message);
 }
 function save(id,row,required=false){
  // Preserve unresolved purchases even if the rolling display reaches 500.
  const previous=read(key(id));
  const session=runRef.current;
  if(session?.account.id===id){const provenance=recordOverall(session.overallTracker,row);if(provenance)row={...row,overallRecovery:provenance};}
  const rows=pruneReport(upsertBulkRecord(previous,row,previous.length+1));
  if(session?.account.id===id&&row.localId.startsWith('over-under:')){
   const old=archive.current.get(row.localId);
   if(old||['buying','open','won','lost','unconfirmed'].includes(row.status))archive.current.set(row.localId,{...old,...row});
  }
  try{sessionStorage.setItem(key(id),JSON.stringify(rows));}catch{if(required)throw Error('Cannot persist order safety record. Buy not sent.');}
  if(mounted.current&&accountNow().id===id)setRecords(rows.filter(own));
 }
 function log(id,message){
  if(!id)return;const rows=[{id:++jid,timestamp:Date.now(),message:'[Over & Under] '+message},...read(jkey(id))].slice(0,300);
  try{sessionStorage.setItem(jkey(id),JSON.stringify(rows));}catch{}
  if(mounted.current&&accountNow().id===id)setJournal(rows.filter(ownLog));
 }
 function publish(r){
  if(mounted.current&&runRef.current===r){setSummary(createSessionSummary(r));setBusy(r.busy||r.open.size>0||!!r.inFlight);}
 }
 function drain(r){
  publish(r);
  if(!r.running&&!r.busy&&!r.inFlight&&r.open.size===0&&r.locked){
   releaseBulkRun(r.account.id);r.locked=false;completeOverall(r.overallTracker);
   if(runRef.current===r){runRef.current=null;if(mounted.current){setBusy(false);setStatus(r.stopMessage+' · '+r.count+' settled / '+r.purchased+' confirmed · net '+money(r.profit,r.account.currency));}}
  }
 }
 function finish(r,message,executionError=false){
  if(executionError&&mounted.current)notifyTradingExecutionError('Analysis Auto Trader',message);
  if(r.recovery)r.recovery=haltRecovery(r.recovery,message);
  if(r.running||!r.stopMessage)r.stopMessage=message;
  r.running=false;if(r.batch){r.batch.closed=true;finalizeBatch(r.batchStats,r.batch);}if(mounted.current&&runRef.current===r){setRunning(false);setStatus(r.stopMessage+(r.open.size||r.busy?' · draining outstanding orders…':''));}
  drain(r);
 }
 function exportSession(){
  const fields=['number','timestamp','symbol','contractType','prediction','contractId','price','profit','payout','status','reason','batchId','signalTickId','dispatchTickId','entryTickTime','exitTickTime','analysisPhase','recoveryCycle','recoveryAttempt','recoveryStrategy','sizingMethod','requestedStake'];
  const csv=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  const rows=[...archive.current.values()].filter(x=>!['skipped','failed'].includes(x.status)).sort((a,b)=>a.number-b.number);
  const url=URL.createObjectURL(new Blob([[fields.join(','),...rows.map(x=>fields.map(k=>csv(x[k])).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='over-under-session.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function stop(){if(armRef.current){armRef.current.cancelled=true;setStatus('Stopping verification…');}if(runRef.current)finish(runRef.current,'Stopped. Any existing broker order may still settle.');}
 useWorkspaceSession(onWorkspaceSession,locked,running,running||arming,stop);
 useEffect(()=>{
  if(readOnly||!workspaceVisible||locked||!validExplorerTransfer(explorerTransfer,'over-under',symbol))return;
  setMode('manual');setManualKey(explorerTransfer.key);onTransferApplied?.(null);
 },[readOnly,workspaceVisible,locked,explorerTransfer,symbol,onTransferApplied]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(armRef.current)armRef.current.cancelled=true;if(runRef.current)finish(runRef.current,'Analysis closed.');};},[]);
 useEffect(()=>{
  let alive=true,fetching=false;
  const update=()=>{const a=accountNow();setAccount(p=>same(p,a)?p:a);
   const token=OAuthTokenExchangeService.getAccessToken();
   if(!a.verified&&token&&!fetching&&!isAdminTestRequested()&&!isAdminTestActive()){
    fetching=true;DerivWSAccountsService.fetchAccountsList(token).catch(()=>{}).finally(()=>{fetching=false;if(alive){const n=accountNow();setAccount(p=>same(p,n)?p:n);}});
   }};
  update();const timer=setInterval(update,3000);return()=>{alive=false;clearInterval(timer);};
 },[]);
 useEffect(()=>{
  const r=runRef.current;if(r&&(!same(account,r.account)||symbol!==r.symbol||readOnly))finish(r,'Market or account changed. Trading stopped.');
  if(armRef.current&&(!same(account,armRef.current.account)||symbol!==armRef.current.symbol||readOnly))armRef.current.cancelled=true;
  setRecords(read(key(account.id)).filter(own));setJournal(read(jkey(account.id)).filter(ownLog));
  if(!r||!same(account,r.account))archive.current=new Map();
  setBlocked(account.id?(sessionStorage.getItem(block(account.id))|| (read(key(account.id)).some(unresolved)?'Previous order requires statement reconciliation.':'')):'');
 },[account.id,account.currency,account.mode,account.verified,symbol,readOnly]);
 useEffect(()=>{
  let cancelled=false,timer,index=0;const api=api_base.api,scan={active:false,error:'',attempted:0};scanRef.current=scan;
  qr.current={};setQuotes({});
  if(!symbol||!account.verified||!api||!validStake(amount)||readOnly){setQuoteStatus('Live payouts unavailable until a Deriv account and valid stake are selected.');return;}
  const canSend=()=>!cancelled&&scanVisible.current&&socket(account,api)&&market.current===symbol&&!runRef.current?.busy;
  const cycle=async()=>{
   if(cancelled)return;
   if(!canSend()){timer=setTimeout(cycle,500);return;}
   const delay=overUnderWaitMs('scan',runRef.current?.running?4:1);
   if(delay>0){setQuoteStatus('Payout scanning paused — API budget · estimated '+Math.ceil(delay/1000)+'s');timer=setTimeout(cycle,Math.min(1000,delay));return;}
   // Refresh one barrier per turn, leaving an execution window between requests.
   // Manual mode only needs its own barrier. Never overlap scanning and buying.
   const run=runRef.current,plan=run?.recovery?resolveRecoveryPlan(run.recovery,{family:'over-under',mode:run.mode}):null;
   if(run?.recovery?.pending||run?.sizing&&run.open.size){timer=setTimeout(cycle,500);return;}
   const list=plan?.active?recoveryCatalog(plan).filter(c=>run.availableTypes.has(c.type)):effectiveMode==='manual'?CONTRACTS.filter(c=>c.key===manualKey):CONTRACTS;
   if(!list.length){timer=setTimeout(cycle,500);return;}
   const c=list[index%list.length];index++;
   scan.active=true;scan.attempted++;setQuoteStatus('Retrieving '+c.side+' '+c.barrier+' payout…');
   const next={...qr.current};
   try{next[c.key]=await (plan?.active?quoteRecovery:quote)({api,symbol,currency:account.currency,stake:run?.sizing?run.stake:amount,contract:c,canSend,kind:'scan'});scan.error='';}
   catch(e){if(!safeToPause(e))delete next[c.key];scan.error=c.side+' '+c.barrier+': '+err(e);}
   finally{scan.active=false;}
   if(cancelled)return;
   qr.current=next;setQuotes(next);
   setQuoteStatus(Object.keys(next).length+' / 18 broker quotes retrieved.'+(scan.error?' Latest quote error: '+scan.error:''));
   // Spread out successful scans; with cached quotes give the trader time to act.
   timer=setTimeout(cycle,index%list.length===0?10000:(runRef.current?.running?3000:1200));
  };
  void cycle();return()=>{cancelled=true;clearTimeout(timer);scan.active=false;};
 },[account.id,account.currency,account.mode,account.verified,symbol,amount,refresh,readOnly,effectiveMode,manualKey]);
 function publishRecovered(id,result){
  if(!result||!mounted.current||accountNow().id!==id)return;
  setRecords(result.rows.filter(own));
  setBlocked(result.blocked?(result.unknown?'An earlier purchase has no verified contract ID. Check the Deriv statement.':result.marker||'Reconciling previous broker contracts…'):'');
  const changedSession=result.rows.some(row=>archive.current.has(row.localId)&&JSON.stringify(archive.current.get(row.localId))!==JSON.stringify(row));
if(result.recovered||changedSession){
   for(const row of result.rows)if(archive.current.has(row.localId))archive.current.set(row.localId,row);
   const m=analysisSessionMetrics([...archive.current.values()]);
   if(archive.current.size)setSummary(prev=>({...prev,count:m.settled,profit:m.profit,purchased:m.purchased,wins:m.wins,lost:m.losses,open:m.open,pending:m.pending,exposure:m.exposure}));
   if(result.recovered)log(id,'Verified '+result.recovered+' previous contract settlement(s) directly with Deriv.');
   if(!armRef.current&&!runRef.current)setStatus(result.blocked?'Reconciling previous broker contracts…':'Previous contracts reconciled. Press Run to start a new session.');
  }
 }
 useEffect(()=>{
  if(!account.verified||readOnly)return;
  let cancelled=false;
  const sweep=async()=>{
   if(cancelled||runRef.current||armRef.current)return;
   const api=api_base.api,connection=api?.connection;if(!api)return;
   const canObserve=()=>!cancelled&&mounted.current&&socket(account,api)&&api.connection===connection;
   const result=await reconcileAnalysis(brokerRecoveryOptions({accountId:account.id,api,identity:overallIdentity(account),canObserve}));
   if(canObserve()&&!runRef.current&&!armRef.current)publishRecovered(account.id,result);
  };
  void sweep();const timer=setInterval(()=>void sweep(),1500);
  return()=>{cancelled=true;clearInterval(timer);};
 },[account.id,account.currency,account.mode,account.verified,readOnly]);
 const runError=message=>{setStatus(message);notifyTradingExecutionError('Analysis Auto Trader',message);};
 async function start(){
  onRunMarketCheck?.();
  setExpandRequest(n=>n+1);
  showReports();
  if(!symbol)return runError('No market selected. Reconnecting market data automatically; select a market before authorizing a run.');
  if(readOnly||mode==='observe'||runRef.current||armRef.current||!account.verified)return runError('Select a trading mode and connect a Deriv account.');
  const count=Number(limit),maxLoss=Number(loss),tp=Number(target),min=Number(minimum)/100,streak=Number(lossLimit),concurrentCap=execution==='sequential'&&!bulk?1:Number(maxConcurrent),requested=Number(batchSize),repeat=trigger==='manual'?'single':repetition;
  const advancedErrors=advancedRunErrors({recoveryConfig,stakeSizing,maxTrades:count,lossLimit:streak,execution,bulk});
  if(advancedErrors.length)return runError(advancedErrors.join(' '));
  const sizingErrors=validateStakeSizing(stakeSizing,recoveryConfig.enabled);
  if(sizingErrors.length)return runError(sizingErrors.join(' '));
  if(variableSizing&&(bulk||execution!=='sequential'))return runError('Variable stake sizing requires sequential single-contract execution. Disable bulk and select Sequential.');
  if(variableSizing&&account.currency!=='USD')return runError('Variable stake sizing currently supports USD accounts only.');
  const recoveryErrors=validateRecoveryConfig(recoveryConfig);
  if(recoveryErrors.length)return runError(recoveryErrors.join(' '));
  if(recoveryConfig.enabled&&(bulk||execution!=='sequential'))return runError('Recovery requires sequential single-contract execution. Disable bulk trading and select Sequential.');
  if(!marketAllowed)return runError(SAME_TICK_MARKET_NOTICE);
  if(bulk&&(!Number.isInteger(requested)||requested<1||requested>2000||!['same-tick','continuous'].includes(batchExecution)||!['single','repeat'].includes(repeat)||!['automatic','manual'].includes(trigger)))return runError('Enter a batch size of 1–2,000 and valid batch settings.');
  if(!validStake(amount)||!validSessionLimits(count,streak)||lossLimit.trim()===''||!['sequential','concurrent'].includes(execution)||!Number.isFinite(maxLoss)||maxLoss<amount||maxLoss>50000||!Number.isFinite(tp)||tp<=0||tp>50000||!Number.isFinite(min)||min<0||min>1)return runError('Valid stake, 1–20,000 trades, 0–20,000 consecutive-loss limit, loss stop at least one stake, positive take profit and 0–100% minimum required.');
  if(!validConcurrency(concurrentCap))return runError('Maximum simultaneous trades must be a whole number from 1 to 20,000.');
  if(!validRoiFilter(roiFilter,minRoi)||(roiFilter==='custom'&&customRoi.trim()===''))return runError('Enter a valid custom ROI between -100% and 1000%.');
  const a=accountNow(),api=api_base.api;if(!api||!same(a,account)||!socket(a,api))return runError('Account changed or another trader is running.');
  try{sessionStorage.setItem('over-under:check','1');sessionStorage.removeItem('over-under:check');}catch{return runError('Browser storage is required for safe execution.');}
  if(!window.confirm('AUTHORIZE DERIV OVER & UNDER '+(bulk&&trigger==='manual'?'MANUAL BULK PURCHASE':'AUTO TRADING')+'\n'+a.mode.toUpperCase()+' account '+a.id+' · '+marketName+'\nMode '+effectiveMode+(effectiveMode==='manual'?' '+manualKey:'')+'\nROI filter: '+filterLabel+(roiFilter==='custom'?' '+signed(minRoi):'')+(roiFilter==='off'?' — negative estimated returns may be traded.':'')+'\nExecution: '+execution+' · maximum simultaneous trades '+concurrentCap+' (subject to balance and broker limits) · consecutive-loss limit '+(streak||'disabled')+(execution==='concurrent'||bulk?'\nStop loss and take profit stop new buys only. Open contracts may settle afterwards and losses may exceed the stop loss.':'')+(bulk?'\nBulk '+requested+' contracts · '+batchExecution+' · '+repeat+' · '+trigger+' trigger · requested batch stake '+(amount*requested).toFixed(2)+' '+a.currency+'\nActual dispatch depends on funds, broker capacity and fresh ticks. Same-tick settlement is not guaranteed.':'')+(recoveryConfig.enabled?'\nRecovery enabled: '+recoveryConfig.method+' · '+recoveryConfig.selection+' · '+recoveryConfig.pattern+' · '+recoveryConfig.afterLosses+' consecutive losses · max '+recoveryConfig.maxAttempts+' attempts. Selected recovery settings: '+JSON.stringify(recoveryConfig):'')+(variableSizing?'\nVariable stake sizing: '+JSON.stringify(stakeSizing)+' · base stake '+amount+' · maximum per contract '+stakeSizing.maxStake:'\nFixed stake '+amount)+' '+a.currency+' · maximum '+count+' trades\nMaximum gross stake '+((variableSizing?Number(stakeSizing.maxStake):amount)*count).toFixed(2)+' · loss stop '+maxLoss+' · profit target '+tp+'\nUncalibrated estimates may be wrong. Actual purchases can lose the entire stake. Continue?'))return setStatus('Cancelled. No purchases sent.');
  const arm={account:a,symbol,cancelled:false};armRef.current=arm;setArming(true);setStatus('Verifying Deriv account and contract availability…');
  try{
   if(sessionStorage.getItem(block(a.id))||read(key(a.id)).some(unresolved)){
    const connection=api.connection;
    const canObserve=()=>mounted.current&&socket(a,api)&&api.connection===connection;
    const canContinue=()=>canObserve()&&!arm.cancelled&&market.current===symbol&&!feed.current.readOnly;
    setStatus('Reconciling previous broker contracts — new run queued for up to 30 seconds. Press Stop to cancel.');
    const ready=await waitForAnalysisRecovery(brokerRecoveryOptions({accountId:a.id,api,identity:overallIdentity(a),canObserve}),canContinue,result=>{
     publishRecovered(a.id,result);if(canContinue())setStatus('Reconciling previous session · '+result.remaining+' outstanding. Press Stop to cancel.');
    });
    if(!ready||!canContinue())throw Error('New run not started. Previous contracts will continue to reconcile; orders without an ID require statement review.');
   }
   const token=OAuthTokenExchangeService.getAccessToken();if(!token)throw Error('Sign in again with Deriv.');
   const verified=(await DerivWSAccountsService.fetchAccountsList(token)).find(x=>x.account_id===a.id);
   if(!verified||verified.account_type!==a.mode||verified.currency!==a.currency)throw Error('Selected account could not be verified.');
   const canSend=()=>mounted.current&&!arm.cancelled&&market.current===symbol&&socket(a,api);
   if(!canSend())throw Error('Account verification cancelled.');
   const routeCurrent=await resolveAnalysisPurchaseGuard({...tradingRoute('analysis', a.id,a.mode,()=>OAuthTokenExchangeService.getAccessToken(),false),simulated:false,mode:a.mode,accountId:a.id,getSessionToken:()=>OAuthTokenExchangeService.getAccessToken(),canSend,canReceive:()=>mounted.current&&socket(a,api),readTick:()=>latest.current,reserveQuoteCapacity:()=>reserveAnalysisMasterQuote(api)});
   if(!canSend()||!routeCurrent())throw Error(ANALYSIS_ROUTE_CHANGED);
   const masterBatchError=analysisMasterBatchError({master:!!routeCurrent.prepareQuote,bulk,batchExecution,batchSize:requested,limit:count});
   if(masterBatchError)throw Error(masterBatchError);
   let availableTypes=new Set();
   const initialBalance=await preflight({api,symbol,accountId:a.id,currency:a.currency,stake:amount,canSend,onContracts:types=>{availableTypes=new Set(types);}});
   if(recoveryConfig.enabled&&recoveryConfig.method!=='strategy'&&recoveryConfig.selection==='specific'){
    const steps=recoveryConfig.pattern==='fixed'?[recoveryConfig.fixed]:recoveryConfig.sequence;
    if(steps.some(c=>!availableTypes.has(c.type)))throw Error('A configured recovery contract is unavailable on this market.');
   }else if(recoveryConfig.enabled&&recoveryConfig.method!=='strategy'){
    if(recoveryConfig.families.some(family=>!EXPLORER_FAMILIES[family]?.some(c=>availableTypes.has(c.type))))throw Error('A selected recovery contract family is unavailable on this market.');
   }
   const sizing=variableSizing?createSizingState(stakeSizing,recoveryConfig.enabled):null;
   const initialSizing=sizing?liveSizedStake(sizing,{baseStake:amount,balance:initialBalance,brokerBalance:initialBalance,profit:0,stopLoss:maxLoss,currency:a.currency}):null;
   if(initialSizing&&!initialSizing.allowed)throw Error(initialSizing.reason);
   if(!canSend())throw Error('Account changed.');
   setStatus('Synchronizing with Deriv server time…');
   const clock=await syncBrokerClock({api,canSend});
   if(!canSend()||!routeCurrent())throw Error('Account or purchase route changed.');
   if(sessionStorage.getItem(block(a.id))||read(key(a.id)).some(unresolved))throw Error('Previous purchases still require reconciliation.');
   if(!acquireBulkRun(a.id))throw Error('Another trader is active on this account.');
   archive.current=new Map();
   monitorOwner.current={id:a.id,currency:a.currency,symbol};
   runRef.current={routeCurrent,sizing,baseStake:amount,recovery:recoveryConfig.enabled?createRecoveryState(recoveryConfig):null,availableTypes,account:a,api,symbol,clock,mode:effectiveMode,manualKey,min,roiFilter,minRoi,stake:initialSizing?.stake??amount,limit:count,maxLoss,target:tp,execution,maxConcurrent:concurrentCap,lossLimit:streak,profit:0,count:0,purchased:0,wins:0,lost:0,losses:0,balance:initialBalance,brokerBalance:initialBalance,reserved:0,bulk,batchSize:requested,batchExecution,repetition:repeat,trigger,pending:0,inFlight:0,attempted:0,batchCount:0,batch:null,batchStats:newBatchStats(),open:new Map(),startedAt:performance.now(),lastTick:latest.current?.id||'',running:true,busy:false,locked:true,waitSince:Date.now(),lastWaitLog:0};
   runRef.current.overallTracker=beginOverall(overallIdentity(a),'over-under',symbol,{mode,manualKey,stake,limit,loss,target,minimum,execution,lossLimit,maxConcurrent,roiFilter,customRoi,bulk,batchSize,batchExecution,repetition:repeat,trigger,...(sizing?{stakeSizing:sizing.config}:{}),...(recoveryConfig.enabled?{recoveryConfig}: {})},initialBalance);
   publish(runRef.current);setRunning(true);setStatus('Waiting for fresh ticks and eligible contracts.');log(a.id,'Deriv server clock synchronized (uncertainty ±'+Math.round(clock.uncertainty)+'ms).');log(a.id,'Authorized '+effectiveMode+' / '+execution+' · simultaneous trade cap '+concurrentCap+' on '+symbol+'; maximum '+count+' trades; ROI filter '+filterLabel+(roiFilter==='custom'?' '+signed(minRoi):'')+'.');
  }catch(e){if(mounted.current){setStatus(err(e));if(!arm.cancelled)notifyTradingExecutionError('Analysis Auto Trader',err(e));}log(a.id,err(e));}finally{if(armRef.current===arm)armRef.current=null;if(mounted.current)setArming(false);}
 }
 function scheduleBulk(r){
  const observe=()=>socket(r.account,r.api);
  const live=()=>feed.current.tickStatus==='streaming'&&!feed.current.marketRecovering&&!feed.current.readOnly&&latest.current?.id?.startsWith(r.symbol+':')&&isFreshBrokerTick(r.clock,latest.current,performance.now())&&modelRef.current?.tickId===latest.current?.id;
  const allowed=()=>r.running&&r.routeCurrent()&&mounted.current&&observe()&&market.current===r.symbol&&allowsNextDigitMarket(r.symbol,true,r.batchExecution)&&!stopReason(r);
  const close=b=>{if(!b.closed){b.closed=true;log(r.account.id,'Batch '+b.id+' dispatch closed · '+b.confirmed+'/'+b.requested+' confirmed');}finalizeBatch(r.batchStats,b);publish(r);};
  if(!allowsNextDigitMarket(r.symbol,true,r.batchExecution))return finish(r,SAME_TICK_MARKET_NOTICE,true);
  let b=r.batch;
  if(b&&!b.closed&&!b.pending&&(b.confirmed>=b.requested||r.batchExecution==='same-tick'&&b.dispatched))close(b);
  if(b?.closed&&r.repetition==='single'){
   if(b.pending||b.workers)return;
   if(b.confirmed)return finish(r,'Single batch complete · '+b.confirmed+'/'+b.requested+' confirmed');
  }
  if(r.execution==='sequential'&&b?.closed&&r.open.size)return waiting(r,'Waiting for previous batch settlement');
  if(r.pending||r.busy)return;
  const delay=overUnderWaitMs('purchase',r.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS:2);
  if(delay>0)return cooling(r,delay);
  if(r.cooling){r.cooling=false;log(r.account.id,'API capacity available; resuming bulk execution.');}
  if(!live()||!modelRef.current)return waiting(r,'Waiting for synchronized live tick and analysis');
  if(scanRef.current?.active)return waiting(r,'Waiting for payout scan to finish');
  if(!availablePurchaseSlots(r)){
   if(!r.open.size&&!affordable(r))return finish(r,'Insufficient available session funds',true);
   return waiting(r,'Waiting for available contract slots or funds');
  }
  const signal=latest.current;
  if(signal.id===r.lastTick)return;
  const options={mode:r.mode,manualKey:r.manualKey,min:r.min,stake:r.stake,roiFilter:r.roiFilter,minRoi:r.minRoi};
  if(!b||b.closed){
   const candidate=rank(modelRef.current,qr.current,options).find(c=>c.eligible);
   if(!candidate)return waiting(r,'No eligible bulk contract under selected strategy and filters');
   b={id:++r.batchCount,signal,contract:candidate,requested:Math.min(r.batchSize,r.limit-r.purchased),attempted:0,confirmed:0,settled:0,pending:0,workers:0,unknown:0,profit:0,closed:false,dispatched:false,finalized:false,exitGroups:new Map()};
   r.batch=b;log(r.account.id,'Batch '+b.id+' selected '+describe(candidate)+' · '+b.requested+' requested');
  }
  const batch=b,c=b.contract,sameTick=r.batchExecution==='same-tick';
  let launched=false;
  r.lastTick=signal.id;r.busy=true;r.waitSince=0;r.lastWaitLog=0;publish(r);
  const prepare=()=>allowed()&&!batch.closed&&live()&&(!sameTick||isFreshBrokerTick(r.clock,signal,performance.now()));
  const eligibleQuote=q=>q?.key===c.key&&q.symbol===r.symbol&&q.currency===r.account.currency&&q.stake===r.stake&&rank(modelRef.current,{[c.key]:q},{...options,mode:'manual',manualKey:c.key}).some(x=>x.key===c.key&&x.eligible);
  void(async()=>{
   try{
    setStatus('Preparing batch '+batch.id+' · verifying broker balance…');
    r.brokerBalance=await readBrokerBalance({api:r.api,accountId:r.account.id,currency:r.account.currency,canSend:prepare});
    if(!prepare())throw skip('Batch preparation signal expired');
    const desired=Math.min(availablePurchaseSlots(r),batch.requested-batch.confirmed);
    if(desired<1){if(!r.open.size&&!affordable(r))finish(r,'Insufficient available broker balance',true);return;}
    const count=analysisBatchCapacity(desired,n=>overUnderWaitMs('purchase',n),!!r.routeCurrent.prepareQuote);
    if(!count){cooling(r,overUnderWaitMs('purchase',r.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS:2));return;}
    if(count<desired)log(r.account.id,(r.routeCurrent.prepareQuote?'Server quote wave and API':'API')+' capacity currently permits '+count+'/'+desired+' quote/buy operations.');
    setStatus('Preparing '+count+' separate '+c.side+' '+c.barrier+' quotes…');
    let quotes=await prepareOverUnderBatch({api:r.api,symbol:r.symbol,currency:r.account.currency,stake:r.stake,contract:c,count,canSend:prepare});
    if(!prepare())throw skip('Batch preparation expired');
    quotes=quotes.filter(q=>eligibleQuote(q)&&Date.now()-q.at<=3500);
    if(!quotes.length)throw skip('No distinct eligible fresh proposals; no buy sent');
    let dispatchTick=latest.current;
    if(sameTick){
     setStatus(quotes.length+' proposals ready · waiting for next live dispatch tick…');
     dispatchTick=await waitForBatchDispatchTick({readTick:()=>latest.current,canWait:prepare,isFresh:t=>live()&&t.id===latest.current?.id,quotes:quotes.map(q=>({quotedAt:q.at}))});
     if(!dispatchTick||!prepare())throw skip('Quotes expired before synchronized dispatch');
    }
    if(!allowed()||!live())throw skip('Account, signal or market changed');
    const actual=Math.min(quotes.length,availablePurchaseSlots(r),batch.requested-batch.confirmed);
    quotes=quotes.slice(0,actual);
    if(!actual)return;
    r.lastTick=dispatchTick.id;batch.dispatched=true;launched=true;
    r.pending+=actual;r.reserved+=actual*r.stake;r.inFlight+=actual;
    batch.pending+=actual;batch.workers+=actual;batch.attempted+=actual;
    publish(r);
    log(r.account.id,'Batch '+batch.id+' dispatch '+actual+' prepared '+c.side+' '+c.barrier+' buys · tick '+dispatchTick.id);
    setStatus('Dispatching '+actual+' '+c.side+' '+c.barrier+' purchases…');
    await Promise.all(quotes.map(async q=>{
     let row={...makePendingBulkRecord({localId:'over-under:'+r.account.id+':'+r.startedAt+':bulk:'+(++r.attempted),number:r.attempted,symbol:r.symbol,symbolName:marketName,contractType:c.side,prediction:String(c.barrier)}),batchId:batch.id,signalTickId:batch.signal.id,dispatchTickId:dispatchTick.id};
     let released=false,confirmed=false;
     const release=()=>{
      if(released)return;released=true;r.pending--;batch.pending--;r.reserved=Math.max(0,r.reserved-r.stake);
      if(!r.pending){r.busy=false;if(sameTick||batch.confirmed>=batch.requested||!r.running)close(batch);}
      publish(r);
     };
     const canBuy=()=>allowed()&&!batch.closed&&live()&&(!sameTick||latest.current?.id===dispatchTick.id)&&r.pending>0&&r.open.size+r.pending<=concurrencyLimit(r)&&r.purchased+r.pending<=r.limit&&Math.min(r.balance,r.brokerBalance)+1e-9>=r.reserved&&eligibleQuote(q);
     try{
      save(r.account.id,row);
      const result=await execute({api:r.api,q,canBuy,canObserve:observe,prepareServerPurchase:r.routeCurrent.prepareQuote?(quoted,fresh)=>{
       const tick=latest.current;
       const plan=r.routeCurrent.prepareQuote({...quoted,quotedAt:quoted.at,contractType:c.type,barrier:c.barrier},tick,fresh);
       row={...row,dispatchTickId:tick?.id};return plan;
      }:null,beforeBuy:({operationId})=>save(r.account.id,{...row,status:'buying',price:q.ask,...(operationId?{operationId}:{})},true),onBought:({contractId,price})=>{
       confirmed=true;r.purchased++;r.balance-=price;r.brokerBalance-=price;r.open.set(row.localId,{contractId,price});
       recordBatchConfirmation(r.batchStats,batch);
       try{save(r.account.id,{...row,status:'open',contractId,price},true);}catch(e){try{sessionStorage.setItem(block(r.account.id),err(e));}catch{}if(mounted.current)setBlocked(err(e));finish(r,'Confirmed order persistence failed; stopped.',true);}
       release();log(r.account.id,'Batch '+batch.id+' broker confirmed #'+contractId);
       if(stopReason(r))finish(r,stopReason(r));
      }});
      save(r.account.id,{...(archive.current.get(row.localId)||row),...result});
      r.open.delete(row.localId);r.count++;r.profit+=result.profit;r.balance+=result.payout;r.brokerBalance+=result.payout;
      r.losses=result.profit<0?r.losses+1:0;if(result.profit<0)r.lost++;else r.wins++;
      recordBatchSettlement(r.batchStats,batch,result);finalizeBatch(r.batchStats,batch);
      log(r.account.id,'Batch '+batch.id+' settled #'+result.contractId+' '+result.status+' '+money(result.profit,r.account.currency));
      if(stopReason(r))finish(r,stopReason(r));
     }catch(e){
      const unknown=confirmed||e?.unconfirmed===true,safe=!unknown&&(e?.staleSignal||safeToPause(e));
      save(r.account.id,{...(archive.current.get(row.localId)||row),status:unknown?'unconfirmed':safe?'skipped':'failed',reason:err(e)});
      r.open.delete(row.localId);log(r.account.id,'Batch '+batch.id+' '+err(e));
      if(unknown){batch.unknown++;try{sessionStorage.setItem(block(r.account.id),err(e));}catch{}if(mounted.current)setBlocked(err(e));finish(r,'Unconfirmed order — check Deriv statement: '+err(e),true);}
      else if(safeToPause(e)&&r.running)cooling(r,overUnderWaitMs('purchase',r.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS:2));
      else if(!safe)finish(r,'Stopped: '+err(e),true);
     }finally{release();batch.workers--;r.inFlight--;finalizeBatch(r.batchStats,batch);drain(r);}
    }));
   }catch(e){
    log(r.account.id,'Batch '+batch.id+' preparation: '+err(e));
    if(r.running){if(safeToPause(e))cooling(r,overUnderWaitMs('purchase',r.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS:2));else if(!e?.staleSignal)finish(r,'Stopped: '+err(e),true);else setStatus(err(e));}
    if(sameTick&&!launched)close(batch);
   }finally{
    // Old settlement workers must not clear the lock of a later dispatch.
    if(!launched)r.busy=false;
    drain(r);
   }
  })();
 }
 useEffect(()=>{
  const r=runRef.current;if(!r?.running||r.busy)return;
  if(stopReason(r))return finish(r,stopReason(r));
  if(!socket(r.account,r.api)||market.current!==r.symbol||readOnly)return finish(r,'Deriv account or market changed.',true);
  if(!r.routeCurrent())return finish(r,ANALYSIS_ROUTE_CHANGED,true);
  if(r.bulk){scheduleBulk(r);return;}
  const delay=overUnderWaitMs('purchase',r.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS:3);
  if(delay>0){cooling(r,delay);return;}
  if(r.cooling){r.cooling=false;r.lastTick=latestTick?.id||'';r.waitSince=0;r.lastWaitLog=0;log(r.account.id,'API request capacity available; resuming with fresh market ticks.');setStatus('API cooldown ended — waiting for a fresh tick.');return;}
  if(!hasPurchaseSlot(r))return waiting(r,r.execution==='sequential'?'Sequential: waiting for settlement':'Concurrent trade limit reached · '+r.open.size+'/'+concurrencyLimit(r)+' open · waiting for a settlement');
  if(r.sizing){
   if(scanRef.current?.active)return waiting(r,'Waiting for current payout scan before sizing the next stake');
   const decision=sizingDecision(r);
   if(!decision.allowed)return finish(r,decision.reason,true);
   if(decision.stake!==r.stake){r.stake=decision.stake;qr.current={};setQuotes({});publish(r);log(r.account.id,'Next stake '+money(r.stake,r.account.currency)+' · sizing '+r.sizing.config.method);return;}
  }
  if(!affordable(r)&&r.open.size)return waiting(r,'Waiting for available balance; '+r.open.size+' open contract(s)');
  if(!affordable(r)&&!r.open.size)return finish(r,'Insufficient available session balance',true);
  if(!model||marketRecovering||tickStatus!=='streaming'||!latestTick){waiting(r,'Waiting for at least 100 valid market ticks and a live stream.');return;}
  if(scanRef.current?.active)return waiting(r,'Refreshing broker payout '+(scanRef.current.attempted||0)+' · '+Object.keys(qr.current).length+'/18 cached');
  if(latestTick.id!==model.tickId||!latestTick.id.startsWith(symbol+':'))return waiting(r,'Waiting for synchronized live market tick.');
  if(latestTick.id===r.lastTick)return waiting(r,'Waiting for the next live tick.');
  const signal=latestTick,recent=()=>isFreshBrokerTick(r.clock,signal,performance.now()),observe=()=>socket(r.account,r.api);
  if(market.current!==r.symbol)return finish(r,'Market changed. Trading stopped.');
  if(!recent())return waiting(r,'Live tick outside broker-synchronized safety window (age '+(brokerTickAge(r.clock,signal,performance.now())/1000).toFixed(2)+'s). Check market stream.');
  if(!observe())return finish(r,'Deriv socket or account changed.',true);
  if(!canStartPurchase(r))return;
  const options={mode:r.mode,manualKey:r.manualKey,min:r.min,stake:r.stake,roiFilter:r.roiFilter,minRoi:r.minRoi};
  const plan=r.recovery?resolveRecoveryPlan(r.recovery,{family:'over-under',mode:r.mode}):null;
  if(plan&&!plan.allowed)return r.recovery.mode==='stopped'?finish(r,plan.reason):waiting(r,plan.reason);
  if(plan?.active&&!recoveryCatalog(plan).some(c=>r.availableTypes.has(c.type)))return finish(r,'Selected recovery contracts are unavailable on this market.',true);
  const recoveryRank=(freshQuotes)=>{const m=recoveryModelRef.current;return rankRecoveryCandidates({plan,model:m?{...m,rows:m.rows.filter(c=>r.availableTypes.has(c.type))}:null,quotes:freshQuotes,symbol:r.symbol,tickId:latest.current?.id,currency:r.account.currency,stake:r.stake,min:r.min,roiFilter:r.roiFilter,minRoi:r.minRoi}).rows;};
  const candidates=plan?.active?recoveryRank(qr.current):rank(model,qr.current,options);
  const available=candidates.filter(c=>c.quote).length,eligible=candidates.filter(c=>c.eligible).length;
  const c=candidates.find(x=>x.eligible);
  if(!c){const near=r.mode==='manual'?candidates.find(x=>x.key===r.manualKey):candidates.find(x=>x.quote)||candidates[0];
   return waiting(r,'No eligible contract · '+available+'/18 fresh quotes · '+describe(near)+' · '+(near?.reasons.join('; ')||'Waiting for valid quotes')+(scanRef.current?.error?' · '+scanRef.current.error:''));
  }
  r.lastTick=latestTick.id;r.waitSince=0;r.lastWaitLog=0;
  r.busy=true;r.reserved=r.stake;publish(r);
  let row={...makePendingBulkRecord({localId:'over-under:'+r.account.id+':'+signal.id+':'+Date.now(),number:r.purchased+1,symbol:r.symbol,symbolName:marketName,contractType:c.side,prediction:c.barrier===null?null:String(c.barrier)}),...advancedTradeFields(r,plan)};
  if(r.recovery){r.recovery=reserveRecoveryTrade(r.recovery,row.localId);if(r.recovery.pending?.id!==row.localId){r.busy=false;r.reserved=0;publish(r);return;}}
  save(r.account.id,row);
  let purchaseReleased=false,confirmed=false;
  const base=()=>r.running&&r.routeCurrent()&&mounted.current&&observe()&&market.current===r.symbol&&recent()&&!stopReason(r);
  const releasePurchase=()=>{if(purchaseReleased)return;purchaseReleased=true;r.busy=false;r.reserved=0;publish(r);};
  const balanceCovers=()=>Math.min(r.balance,r.brokerBalance)+1e-9>=r.reserved;
  void(async()=>{
   try{
    setStatus('Checking available broker balance…');
    const balance=await readBrokerBalance({api:r.api,accountId:r.account.id,currency:r.account.currency,canSend:base});
    r.brokerBalance=balance;publish(r);
    if(r.sizing){const checked=sizingDecision(r);if(!checked.allowed){finish(r,checked.reason,true);throw skip('Sized stake rejected by current broker balance or risk budget.');}if(checked.stake!==r.stake)throw skip('Available balance changed; recalculate stake and refresh payouts before buying.');}
    if(!balanceCovers()){
     if(!r.open.size)finish(r,'Insufficient available broker balance',true);
     throw skip('Insufficient available broker balance; no purchase sent.');
    }
    if(!base())throw skip('Signal changed before quotation.');
    setStatus('Refreshing '+c.side+(c.barrier===null?'':' '+c.barrier)+' payout…');
    const q=await (plan?.active?quoteRecovery:quote)({api:r.api,symbol:r.symbol,currency:r.account.currency,stake:r.stake,contract:c,canSend:base});
    const currentRank=()=>plan?.active?recoveryRank({...qr.current,[c.key]:q}):rank(modelRef.current,{...qr.current,[c.key]:q},options);
    const sizingStillAllowed=()=>{if(!r.sizing)return true;const d=sizingDecision(r);return d.allowed&&d.stake===r.stake&&q.stake===r.stake;};
    const canBuy=()=>base()&&r.busy&&r.open.size<concurrencyLimit(r)&&balanceCovers()&&sizingStillAllowed()&&modelRef.current?.symbol===r.symbol&&modelRef.current?.tickId===latest.current?.id&&latest.current?.id?.startsWith(r.symbol+':')&&isFreshBrokerTick(r.clock,latest.current,performance.now())&&(r.roiFilter==='off'?currentRank().some(x=>x.key===c.key&&x.eligible):currentRank().find(x=>x.eligible)?.key===c.key);
    if(!canBuy())throw skip('Ranking changed or signal expired.');
    const selected=currentRank().find(x=>x.key===c.key);
    if(plan?.active)log(r.account.id,'Recovery cycle '+r.recovery.cycle+' · attempt '+plan.attempt+' · '+describe(selected)+' · requested stake '+money(r.stake,r.account.currency));
    log(r.account.id,'Selected '+describe(selected)+' · '+MODE_REASONS[plan?.active?plan.mode:r.mode]+' at signal selection · '+available+'/18 quotes, '+eligible+' eligible · ROI filter '+r.roiFilter+' · broker ask/payout '+q.ask+'/'+q.payout);
    const result=await execute({api:r.api,q,canBuy,canObserve:observe,prepareServerPurchase:r.routeCurrent.prepareQuote?(quoted,fresh)=>{
       const tick=latest.current;
       const plan=r.routeCurrent.prepareQuote({...quoted,quotedAt:quoted.at,contractType:c.type,barrier:c.barrier},tick,fresh);
       row={...row,dispatchTickId:tick?.id};return plan;
      }:null,beforeBuy:({operationId})=>save(r.account.id,{...row,status:'buying',price:q.ask,...(operationId?{operationId}:{})},true),onBought:({contractId,price})=>{
     confirmed=true;r.purchased++;r.balance=Math.max(0,r.balance-price);r.brokerBalance=Math.max(0,r.brokerBalance-price);
     r.open.set(row.localId,{contractId,price});
     try{save(r.account.id,{...row,status:'open',contractId,price},true);}catch(e){try{sessionStorage.setItem(block(r.account.id),err(e));}catch{}if(mounted.current)setBlocked(err(e));finish(r,'Could not persist confirmed order. Trading stopped.',true);}
     log(r.account.id,'Broker confirmed #'+contractId+' '+c.side+(c.barrier===null?'':' '+c.barrier));
     releasePurchase();publish(r);
     if(stopReason(r))finish(r,stopReason(r));
    }});
    const saved=archive.current.get(row.localId)||row;save(r.account.id,{...saved,...result});
    r.open.delete(row.localId);r.count++;r.profit+=result.profit;r.balance+=result.payout;
    // Credit the local broker snapshot only for a verified settlement. The next
    // purchase still requests an authoritative broker balance.
    r.brokerBalance+=result.payout;
    r.losses=result.profit<0?r.losses+1:0;if(result.profit<0)r.lost++;else r.wins++;
    const priorRecoveryExit=r.recovery?.lastExit;
    if(r.recovery){const previous=r.recovery;r.recovery=settleRecoveryTrade(previous,{ticketId:row.localId,contractId:result.contractId,verified:true,status:result.profit===0?'void':result.profit<0?'lost':'won',profit:result.profit});if(r.recovery.pending)finish(r,'Recovery settlement could not be verified by the state machine.',true);else if(r.running&&r.recovery.mode==='stopped')finish(r,r.recovery.reason);else if(previous.mode!==r.recovery.mode)log(r.account.id,r.recovery.mode==='recovering'?'Recovery activated after '+r.recovery.lossStreak+' losses.':'Recovery exited; original strategy restored.');}
    if(r.sizing&&r.running){r.sizing=settleSizing(r.sizing,{contractId:result.contractId,verified:true,profit:result.profit,recoveryExited:!!r.recovery?.lastExit&&r.recovery.lastExit!==priorRecoveryExit});}
    log(r.account.id,'Broker settlement #'+result.contractId+' '+result.status+' '+money(result.profit,r.account.currency));
    publish(r);
    if(mounted.current&&r.running&&!r.cooling)setStatus(c.side+(c.barrier===null?'':' '+c.barrier)+' · '+result.status+' · '+money(result.profit,r.account.currency));
    if(stopReason(r))finish(r,stopReason(r));
   }catch(e){
    const saved=archive.current.get(row.localId)||row;const unknown=confirmed||e?.unconfirmed===true;
    save(r.account.id,{...saved,status:unknown?'unconfirmed':e?.staleSignal?'skipped':'failed',reason:err(e)});log(r.account.id,err(e));
    r.open.delete(row.localId);
    if(unknown){try{sessionStorage.setItem(block(r.account.id),err(e));}catch{}if(mounted.current)setBlocked(err(e));finish(r,'Unconfirmed order — check Deriv statement: '+err(e),true);}
    else if(r.running&&safeToPause(e,!!r.sizing||!!r.recovery)){if(r.recovery)r.recovery=releaseRejectedRecoveryTrade(r.recovery,row.localId);if(mounted.current)cooling(r,overUnderWaitMs('purchase',r.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS:3));}
    else if(e?.staleSignal&&r.running){if(r.recovery)r.recovery=releaseRejectedRecoveryTrade(r.recovery,row.localId);if(mounted.current)setStatus(err(e));}
    else finish(r,'Stopped: '+err(e),true);
   }finally{releasePurchase();drain(r);}
  })();
 },[latestTick?.id,model,quotes,tickStatus,symbol,account.id,account.verified,running,busy,heartbeat,readOnly]);
 function acknowledge(){
  if(locked||!account.id||!window.confirm('Only clear this block after verifying every unresolved purchase against your Deriv account statement. Continue?'))return;
  const rows=read(key(account.id)).map(x=>unresolved(x)?{...x,status:'unconfirmed',reconciled:true,reason:'Statement manually checked; no settlement inferred.'}:x);
  try{sessionStorage.setItem(key(account.id),JSON.stringify(rows));sessionStorage.removeItem(block(account.id));}catch{return setStatus('Could not persist reconciliation.');}
  setRecords(rows.filter(own));setBlocked('');setStatus('Acknowledged. Automatic trading is OFF.');
 }
 function reset(){if(locked||blocked||read(key(account.id)).some(unresolved))return;try{sessionStorage.setItem(key(account.id),JSON.stringify(read(key(account.id)).filter(x=>!own(x)||unresolved(x))));sessionStorage.setItem(jkey(account.id),JSON.stringify(read(jkey(account.id)).filter(x=>!ownLog(x))));}catch{return;}setRecords(read(key(account.id)).filter(own));setJournal([]);}
 const overallAccount=overallIdentity(account),overallFamily='over-under',previousExecution=readOverall(overallAccount)?.last[overallFamily];
 const canRerun=!!previousExecution?.ended&&!locked&&!blocked&&account.verified&&!readOnly&&!runRef.current&&!armRef.current;
 function rerun(){
  if(!canRerun)return;
  if(previousExecution.symbol!==symbol)return setStatus('Select the previous market '+previousExecution.symbol+' before rerunning.');
  const advanced=restoreAdvancedSettings(previousExecution.settings);
  if(!advanced)return runError('Saved recovery or stake sizing settings are invalid. Configure a new run.');
  if(!sameAdvancedSettings(advanced,{recoveryConfig,stakeSizing})){if(!onRestoreAdvanced)return runError('Cannot restore advanced settings in this workspace.');onRestoreAdvanced(advanced);setStatus('Recovery and stake sizing restored. Press Rerun again to review the remaining settings.');return;}
  const {recoveryConfig:_savedRecovery,stakeSizing:_savedSizing,...c}=previousExecution.settings;
  const previous={...c,bulk:c.bulk??false,batchSize:c.batchSize??'60',batchExecution:c.batchExecution??'same-tick',repetition:c.repetition??'single',trigger:c.trigger??'automatic'};
  if(!sameConfiguration(previous,{mode,manualKey,stake,limit,loss,target,minimum,execution,lossLimit,maxConcurrent,roiFilter,customRoi,bulk,batchSize,batchExecution,repetition:trigger==='manual'?'single':repetition,trigger})){setMode(c.mode);setManualKey(c.manualKey);setStake(c.stake);setLimit(c.limit);setLoss(c.loss);setTarget(c.target);setMinimum(c.minimum);setExecution(c.execution);setLossLimit(c.lossLimit);setMaxConcurrent(c.maxConcurrent);setFilterChoice({accountId:account.id,value:c.roiFilter});setCustomRoi(c.customRoi);setBulk(previous.bulk);setBatchSize(previous.batchSize);setBatchExecution(previous.batchExecution);setRepetition(previous.repetition);setTrigger(previous.trigger);setStatus('Previous configuration restored. Press Rerun again to authorize it.');return;}
  void start();
 }
 const monitorMatches=monitorOwner.current?.id===account.id&&monitorOwner.current?.currency===account.currency&&monitorOwner.current?.symbol===symbol;
 const resetSettings=()=>{if(readOnly||locked||runRef.current||armRef.current)return;onResetAdvanced?.();setMode('smart');setManualKey('over:2');setStake('0.50');setLimit('5');setLoss('2.50');setTarget('1.00');setMinimum('0');setExecution('sequential');setLossLimit('3');setMaxConcurrent('5');setBulk(false);setBatchSize('60');setBatchExecution('same-tick');setRepetition('repeat');setTrigger('automatic');setFilterChoice(null);setCustomRoi('0');setStatus('Settings reset. Trading history unchanged.');};
 const previewRow=effectiveMode==='manual'?ranked.find(c=>c.key===manualKey):best;
 const previewRun=runRef.current;
 const advancedPreview=previewRun?describeAdvancedPreview({recovery:previewRun.recovery,sizing:previewRun.sizing,original:{family:'over-under',mode:previewRun.mode},currency:previewRun.account.currency,stake:previewRun.stake,decision:previewRun.sizing?sizingDecision(previewRun):null,pending:previewRun.busy||previewRun.open.size>0,running:previewRun.running,model:recoveryModel,quotes:qr.current,symbol,tickId:latestTick?.id,min:previewRun.min,roiFilter:previewRun.roiFilter,minRoi:previewRun.minRoi,availableTypes:previewRun.availableTypes,marketReady:tickStatus==='streaming'&&!marketRecovering}):null;
    const analysisReportSession={marketRecovering,identity:overallAccount,family:overallFamily,hasCurrent:monitorMatches,canRerun,onRerun:rerun,rows:monitorMatches?[...archive.current.values()]:[],summary:monitorMatches?{...summary,settled:summary.count,losses:summary.lost,cap:summary.maxConcurrent,limit:summary.limit||Number(limit)}:{limit:Number(limit),cap:execution==='sequential'?1:Number(maxConcurrent),execution},status,running,locked,canStop:running||arming,onStop:stop};
 return <section className='digit-analyzer__next-trader over-under quant-trader' aria-label='Over and Under analysis'>
{readOnly&&<><div className='quant-intelligence'>
<p className='digit-analyzer__auto-disclaimer'>{roiFilter==='off'?'ROI filter disabled: contracts with negative estimated returns can be selected. Higher trading frequency does not imply profitability.':'ROI filter: '+filterLabel+'.'} {MODE_REASONS[effectiveMode]}.</p>
 <div className='over-under__cards'><div><span>{best?'Highest-ranked eligible contract':mode==='observe'?'Observation only':'No eligible contract — waiting'}</span><strong>{display?display.side+' '+display.barrier:'—'}</strong><small>{best?'Eligible under selected settings':'Current model ranking, not a trade instruction'}</small></div><div><span>Estimated probability</span><strong>{percent(display?.p)}</strong><small>Heuristic uncertainty ± {percent(display?.uncertainty)}</small></div><div><span>Estimated ROI</span><strong data-financial-tone={Number.isFinite(display?.roi)?display.roi>=0?'positive':'negative':'neutral'}>{signed(display?.roi)}</strong><small>Break-even {percent(display?.breakEven)} · conservative ROI {signed(display?.conservative)}</small></div></div>
 <p className='digit-analyzer__auto-disclaimer' aria-live='off'>Contracts evaluated: {ranked.length}/18 · Fresh payouts: {quoteCount}/18 · Eligible: {eligibleCount} · {best?MODE_REASONS[mode]:display?.reasons.join('; ')||'Waiting for market data'}</p>
 <p className='digit-analyzer__auto-disclaimer'>{model?model.sampleSize+' verified market ticks · '+model.transitionCount+' matching transitions.':'Waiting for at least 100 valid market ticks.'} {quoteStatus} Actual broker ask and payout are used, without double-counting markup.</p>
 <h4>Contract rankings · 18 barriers</h4><div className='over-under__table'><table><thead><tr><th>Contract</th><th>Baseline</th><th>Observed</th><th>Estimated probability</th><th>Full payout</th><th>Break-even</th><th>Estimated ROI</th><th>Risk-adjusted ROI</th><th>Eligible / reason</th></tr></thead><tbody>{ranked.map(c=><tr key={c.key} className={best?.key===c.key?'over-under__selected':''}><td>{c.side} {c.barrier}</td><td>{percent(c.baseline)}</td><td>{percent(c.observed)}</td><td><span className='quant-probability-value'>{percent(c.p)}</span><span className='quant-probability-track' aria-hidden='true'><i style={{width:(Number.isFinite(c.p)?Math.max(0,Math.min(100,c.p*100)):0)+'%'}} /></span></td><td>{money(c.quote?.payout,account.currency)}</td><td>{percent(c.breakEven)}</td><td data-financial-tone={Number.isFinite(c.roi)?c.roi>=0?'positive':'negative':'neutral'}>{signed(c.roi)}</td><td data-financial-tone={Number.isFinite(c.risk)?c.risk>=0?'positive':'negative':'neutral'}>{signed(c.risk)}</td><td><span className={'quant-eligibility'+(c.eligible?' quant-eligibility--yes':'')}>{c.eligible?'Yes':c.reasons.join('; ')}</span></td></tr>)}</tbody></table></div>
</div>
</>}<div className='ac-trader-columns'><div className='ac-mobile-finance'><AnalysisFinancialHeadlines session={analysisReportSession} currency={account.currency||'USD'} simulated={false}/></div><div className='ac-trader-config'><NextTradeCommand advanced={advancedPreview} workspaceVisible={workspaceVisible} onShowReports={()=>{setReportsOpen(true);setExpandRequest(n=>n+1);}} marketName={marketName} stake={runRef.current?.sizing?String(runRef.current.stake):stake} contract={effectiveMode==='manual'?(manualKey.replace(':',' ')):best?best.side+' '+best.barrier:'Waiting for eligible contract'} probability={previewRow?.p??null} roi={previewRow?.roi??null} detail={blocked?'Previous purchase needs review.':mode==='observe'?'Observation only':best?'Eligible under current filters':previewRow?.reasons?.join('; ')||quoteStatus} state={running?'Running':arming?'Preparing':busy?'Settling':blocked?'Review required':mode==='observe'?'Observing':!account.verified?'Connect account':'Idle'} currency={account.currency} readOnly={readOnly} startLabel={arming?'Verifying Deriv…':bulk&&trigger==='manual'?'Buy '+batchSize+' contracts':bulk?'Run Bulk Trader':'Start Auto Trader'} canStart={!(locked||mode==='observe'||readOnly||!account.verified||!marketAllowed||bulk&&trigger==='manual'&&!best)} startBlockedReason={!locked&&!readOnly?(mode==='observe'?'Select a trading mode instead of Observation only.':!account.verified?'Connect a verified Deriv account before trading.':!marketAllowed?SAME_TICK_MARKET_NOTICE:bulk&&trigger==='manual'&&!best?'No contract meets the current filters. Review payouts and trade settings.':undefined):undefined} canStop={running||arming} canRerun={canRerun} canReset={!locked&&!readOnly} onStart={()=>void start()} onStop={stop} onRerun={rerun} onReset={resetSettings}/>
<div className='quant-execution'>
{!account.verified&&<p className='digit-analyzer__auto-account' role='status'>Connect a Deriv Options account.</p>}
 <TradeSetupCard marketSetup={marketSetup}><label>Stake ({account.currency||'account currency'})<input type='number' min='.01' max='1000' step='.01' value={stake} disabled={locked} onChange={e=>setStake(e.target.value)}/></label><label>Maximum trades<input type='number' min='1' max={MAX_SESSION_TRADES} value={limit} disabled={locked} onChange={e=>setLimit(e.target.value)}/></label></TradeSetupCard>
{roiFilter==='off'&&<p className='digit-analyzer__auto-warning'>ROI filter disabled: contracts with negative estimated returns can be selected. Higher trading frequency does not imply profitability.</p>}
{restricted&&!marketAllowed&&<p className='digit-analyzer__auto-warning' role='alert'>{SAME_TICK_MARKET_NOTICE}</p>}
<div className='quant-settings'><TradingSettingCard kind='strategy' summary={(MODES.find(([v])=>v===mode)?.[1]||mode)+(effectiveMode==='manual'?' · '+manualKey.replace(':',' '):'')+(effectiveMode!==mode?' · Manual purchase':'')}><div className='digit-analyzer__auto-form'><StrategyOptions options={MODES} value={mode} disabled={locked} onChange={setMode}/>
 {effectiveMode==='manual'&&<label>Contract<select value={manualKey} disabled={locked} onChange={e=>setManualKey(e.target.value)}>{CONTRACTS.map(c=><option key={c.key} value={c.key}>{c.side} {c.barrier}</option>)}</select></label>}</div></TradingSettingCard>{recoverySetup}{sizingSetup}<TradingSettingCard kind='execution' summary={describeExecution(execution,maxConcurrent,bulk)}><div className='digit-analyzer__auto-form'>
 <ExecutionChoice value={execution} disabled={locked} onChange={setExecution}/>
 {(execution==='concurrent'||bulk)&&<label>Maximum open + pending contracts<input type='number' min='1' max={MAX_SESSION_TRADES} step='1' value={maxConcurrent} disabled={locked} onChange={e=>setMaxConcurrent(e.target.value)}/><small>Open contracts and pending purchases share this limit. Actual purchases depend on available funds and API capacity.</small></label>}
 </div></TradingSettingCard><TradingSettingCard kind='bulk' summary={bulkSummary(bulk,batchSize,batchExecution,repetition,trigger==='manual')} toggle={{checked:bulk,disabled:locked,onChange:setBulk}}><div className='digit-analyzer__auto-form'>{!bulk&&<p className='quant-static-setting'>Single contract per signal. Enable bulk trading to configure batches.</p>}{bulk&&<><label>Contracts per batch<input type='number' min='1' max='2000' step='1' value={batchSize} disabled={locked} onChange={e=>setBatchSize(e.target.value)}/></label><label>Batch execution<select value={batchExecution} disabled={locked} onChange={e=>setBatchExecution(e.target.value)}><option value='same-tick'>Same-tick targeting (2s markets)</option><option value='continuous'>Continuous batch</option></select></label><label>Execution trigger<select value={trigger} disabled={locked} onChange={e=>setTrigger(e.target.value)}><option value='automatic'>Automatic</option><option value='manual'>Manual purchase</option></select></label><label>Session behaviour<select value={trigger==='manual'?'single':repetition} disabled={locked||trigger==='manual'} onChange={e=>setRepetition(e.target.value)}><option value='repeat'>Trade until session limit</option><option value='single'>One batch only</option></select></label><p className='quant-static-setting'>{trigger==='manual'?'Manual purchase executes one batch per authorization.':'Trade until session limit repeats eligible batches until Maximum trades or an existing stopping condition is reached.'}</p>{restricted&&<p role={marketAllowed?undefined:'alert'}>{marketAllowed?'Standard two-second markets only.':SAME_TICK_MARKET_NOTICE}</p>}<p>Requested batch stake: {money(amount*Number(batchSize),account.currency)}. Subject to session limit, available funds, outstanding limit and API capacity.</p></>}</div></TradingSettingCard><TradingSettingCard kind='risk' summary={riskSummary({loss,target,streak:lossLimit,minimum,filter:roiFilter,custom:customRoi,currency:account.currency})}><div className='digit-analyzer__auto-form'><label>Consecutive-loss limit (0 = disabled)<input type='number' min='0' max={MAX_SESSION_TRADES} step='1' value={lossLimit} disabled={locked} onChange={e=>setLossLimit(e.target.value)}/></label>
 
 <label>Take profit<input type='number' min='.01' step='.01' value={target} disabled={locked} onChange={e=>setTarget(e.target.value)}/></label>
 <label>Stop loss<input type='number' min='.01' step='.01' value={loss} disabled={locked} onChange={e=>setLoss(e.target.value)}/></label>
 <label>ROI filter<select value={roiFilter} disabled={locked} onChange={e=>setFilterChoice({accountId:account.id,value:e.target.value})}>{ROI_FILTERS.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 {roiFilter==='custom'&&<label>Minimum estimated ROI (%)<input type='number' min='-100' max='1000' step='.01' value={customRoi} disabled={locked} onChange={e=>setCustomRoi(e.target.value)}/></label>}
 <label>Minimum estimated probability (%)<input type='number' min='0' max='100' value={minimum} disabled={locked} onChange={e=>setMinimum(e.target.value)}/></label></div></TradingSettingCard></div>
 {(execution==='concurrent'||bulk)&&<p className='digit-analyzer__auto-warning'>Concurrent or bulk mode: stop loss and take profit stop new purchases after settled results reach the trigger. Outstanding contracts may increase final losses beyond the stop loss. {bulk?'Bulk purchases are concurrent; same-tick settlement is best effort.':'One pending buy confirmation at a time; open contracts settle independently.'}</p>}
 {bulk&&trigger==='manual'&&<div className='digit-analyzer__auto-summary'><strong>Selected contract: {best?best.side+' '+best.barrier:manualKey}</strong><strong>Estimated probability: {percent(best?.p)}</strong><strong>Indicative broker payout per contract: {money(best?.quote?.payout,account.currency)}</strong><strong>Requested stake / maximum batch loss: {money(amount*Number(batchSize),account.currency)}</strong><strong>Illustrative net if every requested contract wins: {money(best?.quote?(best.quote.payout-best.quote.ask)*Number(batchSize):null,account.currency)}</strong><small>Fresh proposals are checked before purchase. A single manual authorization permits at most one batch; fewer contracts may be purchased.</small></div>}
 <div className='digit-analyzer__auto-actions quant-secondary-actions'><button className='digit-analyzer__auto-show-reports' type='button' disabled={locked||!account.verified} onClick={()=>setRefresh(n=>n+1)}>Refresh payouts</button><button className='digit-analyzer__auto-show-reports' type='button' data-desktop-report-trigger onClick={showReports}>Summary / Transactions / Journal</button></div>
<p className='digit-analyzer__auto-status' data-tone={/cooldown|temporarily paused|unconfirmed|settling|insufficient/i.test(status)?'warning':/error|failed|blocked/i.test(status)?'danger':'neutral'} role='status'>{status}</p>
 {blocked&&<div className='digit-analyzer__auto-warning'><strong>Trading blocked — previous purchase requires review.</strong><p>{blocked}</p><button type='button' disabled={locked} onClick={acknowledge}>I checked my Deriv statement — clear block</button></div>}
</div>
</div><div className='ac-trader-results'><div className='quant-reporting'>
<div ref={reportsRef} className='digit-analyzer__auto-reports over-under__reports'><BulkReports workspaceVisible={workspaceVisible} analysisClayLayout={true} analysisExport={<button type='button' disabled={!summary.purchased&&!archive.current.size} onClick={exportSession}>Download full session CSV</button>} records={records} journal={journal} accountId={account.id} currency={account.currency||'USD'} balance={summary.balance} isRunning={locked} onReset={reset} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} inline={true} expandRequest={expandRequest} analysisSession={analysisReportSession} reportTitle='Over & Under Auto Trader Reports' emptyMessage={status}/></div>
 
 <p className='digit-analyzer__auto-disclaimer'>Estimated probabilities and ROI are uncalibrated estimates, not verified future win rates. Historical random fluctuations may have no predictive value. All outcomes are broker-confirmed; independent settlement monitoring, concurrent bulk purchases subject to capacity, no retry of ambiguous buys. Consecutive losses count in settlement order. Stops new orders at session limits or when leaving the Analysis Tool; switching internal workspaces does not stop a session.</p>
</div>

 </div></div>
</section>;
}

