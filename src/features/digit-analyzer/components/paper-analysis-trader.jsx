import { notifyTradingExecutionError } from '@/services/trading-execution-errors';
import {useEffect,useMemo,useRef,useState} from 'react';
import {api_base} from '@/external/bot-skeleton/services/api/api-base';
import {acquireBulkRun,releaseBulkRun} from '@/pages/bulk-trader/bulk-request-safety';
import {makePendingBulkRecord,upsertBulkRecord} from '@/pages/bulk-trader/bulk-trade-records';
import BulkReports from '@/pages/bulk-trader/bulk-reports';
import { TradingSettingCard, StrategyOptions, ExecutionChoice, executionSummary as describeExecution, riskSummary } from './trading-setting-card';
import { NextTradeCommand, TradeSetupCard } from './next-trade-command';
import { AnalysisFinancialHeadlines } from '@/pages/bulk-trader/analysis-performance-summary';
import {useWorkspaceSession} from './analysis-workspace-session';
import {validExplorerTransfer} from './explorer-transfer';
import { reconcileAnalysis, waitForAnalysisRecovery } from '../services/analysis-settlement-recovery';
import { analysisSessionMetrics } from '@/pages/bulk-trader/analysis-session-metrics';
import { overallIdentity, readOverall, beginOverall, recordOverall, completeOverall, sameConfiguration } from '@/pages/bulk-trader/analysis-overall-ledger';
import {estimate,rank,CONTRACTS,MATCH_CONTRACTS,MODES,ROI_FILTERS,validStake,validRoiFilter} from '../services/over-under-model';
import {MAX_SESSION_TRADES,validConcurrency,validSessionLimits,pruneReport} from '../services/over-under-session';
import {paperAccount,samePaperAccount,paperBalance,paperRequest,paperQuote,paperRecoveryQuote,paperSettlement,paperCapacity,paperStopReason} from '../services/paper-analysis-order';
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
const read=k=>{try{const x=JSON.parse(sessionStorage.getItem(k)||'[]');return Array.isArray(x)?x:[];}catch{return [];}};
const pct=x=>Number.isFinite(x)?(100*x).toFixed(2)+'%':'—';
const money=x=>Number.isFinite(x)?x.toFixed(2)+' USD':'—';
const signed=x=>Number.isFinite(x)?(x>=0?'+':'')+pct(x):'—';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const unresolved=x=>!x.reconciled&&['buying','open','unconfirmed'].includes(x.status);
let serial=0;
export default function PaperAnalysisTrader({family,symbol,marketName,ticks,latestTick,tickStatus,prediction,marketRecovering=false,onRunMarketCheck,workspaceVisible=true,onWorkspaceSession,explorerTransfer,onTransferApplied,marketSetup,recoverySetup,recoveryConfig=defaultRecoveryConfig(),sizingSetup,stakeSizing=defaultStakeSizing(),onRestoreAdvanced,onResetAdvanced}){
 const matches=family==='matches',contracts=matches?MATCH_CONTRACTS:CONTRACTS,title=matches?'Matches & Differs':'Over & Under';
 const [account,setAccount]=useState(paperAccount),[mode,setMode]=useState(matches?'next-digit':'smart'),[manual,setManual]=useState(matches?'match:5':'over:2'),[side,setSide]=useState('match');
 const [stake,setStake]=useState('0.50'),[limit,setLimit]=useState('5'),[loss,setLoss]=useState('2.50'),[target,setTarget]=useState('1.00'),[streak,setStreak]=useState('3'),[execution,setExecution]=useState('sequential'),[cap,setCap]=useState('5'),[min,setMin]=useState('0'),[filter,setFilter]=useState('off'),[roi,setRoi]=useState('0');
 const [expandRequest,setExpandRequest]=useState(0);
 const monitorOwner=useRef(null);
 const [quotes,setQuotes]=useState({}),[status,setStatus]=useState('Auto trading is OFF.'),[locked,setLocked]=useState(false),[running,setRunning]=useState(false),[records,setRecords]=useState([]),[journal,setJournal]=useState([]),[reportsOpen,setReportsOpen]=useState(true),[summary,setSummary]=useState(null),[beat,setBeat]=useState(0),[refresh,setRefresh]=useState(0),[blocked,setBlocked]=useState(false);
 const scanVisible=useRef(workspaceVisible||locked);scanVisible.current=workspaceVisible||locked;
 const runRef=useRef(null),mounted=useRef(true),arming=useRef(false),scanRef=useRef(false),cache=useRef({}),full=useRef(new Map()),reportRef=useRef(null),last=useRef({id:'',at:0}),current=useRef(null);
 if(latestTick?.id&&last.current.id!==latestTick.id)last.current={id:latestTick.id,at:performance.now()};
 const variableSizing=stakeSizing.method!=='fixed';
 const sizingDecision=r=>{const balance=paperBalance(r.account);return liveSizedStake(r.sizing,{baseStake:r.baseStake,balance,brokerBalance:balance,profit:r.profit,stopLoss:r.loss,currency:'USD'});};
 const sizingStillAllowed=r=>{if(!r.sizing)return true;const d=sizingDecision(r);return d.allowed&&d.stake===r.stake;};
 const amount=Number(stake),model=useMemo(()=>tickStatus==='streaming'?estimate(symbol,ticks,contracts):null,[symbol,ticks,tickStatus,contracts]);
 const selected=mode==='next-digit'&&prediction?.status==='ready'&&prediction.symbol===symbol?side+':'+prediction.nextDigit:mode==='next-digit'?'':manual;
 const opts={mode:mode==='next-digit'?'manual':mode,manualKey:selected,min:Number(min)/100,stake:runRef.current?.sizing?runRef.current.stake:amount,roiFilter:filter,minRoi:Number(roi)/100};
 const ranking=rank(model,quotes,opts),best=ranking.find(c=>c.eligible);
 const recoveryModel=useMemo(()=>recoveryConfig.enabled&&tickStatus==='streaming'?estimate(symbol,ticks,RECOVERY_CATALOG):null,[recoveryConfig.enabled,symbol,ticks,tickStatus]);
 current.current={symbol,latestTick,tickStatus,marketRecovering,model,recoveryModel,opts,selected};
 const storage=(a,kind)=>a.key+':'+family+':'+kind;
 function update(r){
  if(!mounted.current||runRef.current!==r)return;
  const balance=paperBalance(r.account);
  setSummary({execution:r.execution,perMinute:r.purchased/Math.max(1,(performance.now()-r.startedAt)/1000)*60,purchased:r.purchased,settled:r.settled,wins:r.wins,losses:r.settled-r.wins,profit:r.profit,open:r.open.size,pending:r.pending?1:0,cap:r.execution==='sequential'?1:r.cap,limit:r.limit,balance,slots:paperCapacity(r,balance),exposure:(r.pending?r.stake:0)+[...r.open.values()].reduce((n,x)=>n+x.price,0)});
  setLocked(r.running||r.pending||r.open.size>0);setRunning(r.running);
 }
 function log(a,message){
  const rows=[{id:++serial,timestamp:Date.now(),message},...read(storage(a,'journal'))].slice(0,300);
  try{sessionStorage.setItem(storage(a,'journal'),JSON.stringify(rows));}catch{}
  if(mounted.current&&samePaperAccount(a,paperAccount()))setJournal(rows);
 }
 function save(a,row,required=false){
  const previous=read(storage(a,'reports'));
  if(runRef.current&&samePaperAccount(a,runRef.current.account)){const provenance=recordOverall(runRef.current.overallTracker,row);if(provenance)row={...row,overallRecovery:provenance};}
  const rows=pruneReport(upsertBulkRecord(previous,row,previous.length+1));
  try{sessionStorage.setItem(storage(a,'reports'),JSON.stringify(rows));}catch(e){if(required)throw Error('Cannot persist order safety record.');}
  if(runRef.current&&samePaperAccount(a,runRef.current.account)){full.current.set(row.localId,{...full.current.get(row.localId),...row});}
  if(mounted.current&&samePaperAccount(a,paperAccount()))setRecords(rows);
 }
 function drain(r){
  update(r);
  if(!r.running&&!r.pending&&!r.open.size&&runRef.current===r){releaseBulkRun(r.account.id);completeOverall(r.overallTracker);runRef.current=null;if(mounted.current){setLocked(false);setRunning(false);setStatus(r.reason+' · '+r.settled+' settled / '+r.purchased+' purchases');}}
 }
 function stop(r,reason,executionError=false){
  if(!r)return;if(r.recovery)r.recovery=haltRecovery(r.recovery,reason);if(executionError&&mounted.current)notifyTradingExecutionError('Analysis Auto Trader',reason);r.running=false;r.reason=r.reason||reason;
  if(mounted.current){setRunning(false);setStatus(r.reason+(r.pending||r.open.size?' · settling existing orders…':''));}
  drain(r);
 }
 const stopFromWorkspace=()=>{arming.current=false;stop(runRef.current,'Stopped by user');};
 useWorkspaceSession(onWorkspaceSession,locked,running,locked,stopFromWorkspace);
 useEffect(()=>{
  if(!workspaceVisible||locked||!validExplorerTransfer(explorerTransfer,family,symbol))return;
  setMode('manual');setManual(explorerTransfer.key);onTransferApplied?.(null);
 },[workspaceVisible,locked,explorerTransfer,family,symbol,onTransferApplied]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;arming.current=false;stop(runRef.current,'Analysis closed');};},[]);
 useEffect(()=>{const timer=setInterval(()=>{const a=paperAccount();setAccount(p=>samePaperAccount(p,a)||(!p&&!a)?p:a);setBeat(n=>n+1);},500);return()=>clearInterval(timer);},[]);
 useEffect(()=>{
  const r=runRef.current;if(r&&(!samePaperAccount(r.account,account)||r.symbol!==symbol))stop(r,'Account or market changed');
  setRecords(account?read(storage(account,'reports')):[]);setJournal(account?read(storage(account,'journal')):[]);
  setBlocked(!!account&&read(storage(account,'reports')).some(unresolved));if(!r)setSummary(null);
 },[account?.key,account?.api,symbol]);
 useEffect(()=>{
  let canceled=false,timer,index=0;cache.current={};setQuotes({});
  if(!account||!symbol||!validStake(amount))return;
  const ready=()=>!canceled&&scanVisible.current&&samePaperAccount(account,paperAccount())&&current.current.symbol===symbol&&!runRef.current?.pending;
  const cycle=async()=>{
   if(canceled)return;
   if(!ready()){timer=setTimeout(cycle,500);return;}
   const run=runRef.current,plan=run?.recovery?resolveRecoveryPlan(run.recovery,{family,mode:run.originalMode}):null;
   if(run?.recovery?.pending||run?.sizing&&run.open.size){timer=setTimeout(cycle,500);return;}
   const list=plan?.active?recoveryCatalog(plan).filter(c=>run.availableTypes.has(c.type)):mode==='manual'||mode==='next-digit'?contracts.filter(c=>c.key===current.current.selected):contracts;
   if(!list.length){timer=setTimeout(cycle,500);return;}
   const c=list[index++%list.length];scanRef.current=true;
   const scanStake=run?.sizing?run.stake:amount;
   try{const q=await (plan?.active?paperRecoveryQuote:paperQuote)(account,symbol,scanStake,c,ready);if(ready()&&(!run?.sizing||runRef.current===run&&run.stake===scanStake)){cache.current={...cache.current,[c.key]:q};setQuotes(cache.current);}}catch(e){if(ready())setStatus('Payout unavailable: '+e.message);}
   finally{scanRef.current=false;}
   if(!canceled)timer=setTimeout(cycle,1200);
  };
  void cycle();return()=>{canceled=true;clearTimeout(timer);scanRef.current=false;};
 },[account?.key,account?.api,symbol,amount,mode,manual,side,contracts,refresh]);
 function recoveryOptions(a,canObserve){
  return {accountId:a.id,key:storage(a,'reports'),identity:overallIdentity(a,true,a.owner),canObserve,
   requestStatus:(id,allowed)=>paperRequest(a,{proposal_open_contract:1,contract_id:Number(id)},allowed)};
 }
 function publishRecovered(a,result){
  if(!result||!mounted.current||!samePaperAccount(a,paperAccount()))return;
  setRecords(result.rows);setBlocked(result.blocked);
  const changedSession=result.rows.some(row=>full.current.has(row.localId)&&JSON.stringify(full.current.get(row.localId))!==JSON.stringify(row));
if(result.recovered||changedSession){
   for(const row of result.rows)if(full.current.has(row.localId))full.current.set(row.localId,row);
   const m=analysisSessionMetrics([...full.current.values()]);
   if(full.current.size)setSummary(prev=>prev?{...prev,settled:m.settled,profit:m.profit,purchased:m.purchased,wins:m.wins,losses:m.losses,open:m.open,pending:m.pending,exposure:m.exposure,balance:paperBalance(a)}:prev);
   if(result.recovered)log(a,'Verified '+result.recovered+' previous settlement(s).');
   if(!arming.current&&!runRef.current)setStatus(result.blocked?'Reconciling contracts…':'Contracts reconciled. Press Run to start a new session.');
  }
 }
 useEffect(()=>{
  if(!account)return;
  let cancelled=false;
  const canObserve=()=>!cancelled&&mounted.current&&samePaperAccount(account,paperAccount())&&!api_base.is_running;
  const sweep=async()=>{
   if(!canObserve()||runRef.current||arming.current)return;
   const result=await reconcileAnalysis(recoveryOptions(account,canObserve));
   if(canObserve()&&!runRef.current&&!arming.current)publishRecovered(account,result);
  };
  void sweep();const timer=setInterval(()=>void sweep(),1500);
  return()=>{cancelled=true;clearInterval(timer);};
 },[account?.key,account?.api,family]);
 const runError=message=>{setStatus(message);notifyTradingExecutionError('Analysis Auto Trader',message);};
 async function start(){
  onRunMarketCheck?.();
  setReportsOpen(true);setExpandRequest(n=>n+1);
  if(!symbol)return runError('No market selected. Reconnecting market data automatically; choose a supported market before running.');
  if(arming.current||runRef.current)return;
  if(!account||!samePaperAccount(account,paperAccount()))return runError('Connect the selected simulated account before trading.');
  if(mode==='observe')return runError('Select a trading mode instead of Observation only.');
  const sizingErrors=validateStakeSizing(stakeSizing,recoveryConfig.enabled);
  if(sizingErrors.length)return runError(sizingErrors.join(' '));
  if(variableSizing&&execution!=='sequential')return runError('Variable stake sizing requires sequential single-contract execution. Select Sequential.');
  const recoveryErrors=validateRecoveryConfig(recoveryConfig);
  if(recoveryErrors.length)return runError(recoveryErrors.join(' '));
  if(recoveryConfig.enabled&&execution!=='sequential')return runError('Recovery requires sequential single-contract execution. Select Sequential.');
  const n=Number(limit),l=Number(loss),t=Number(target),m=Number(min),c=execution==='sequential'?1:Number(cap),st=Number(streak);
  const advancedErrors=advancedRunErrors({recoveryConfig,stakeSizing,maxTrades:n,lossLimit:st,execution,bulk:false});
  if(advancedErrors.length)return runError(advancedErrors.join(' '));
  if(!validStake(amount)||!validSessionLimits(n,st)||!validConcurrency(c)||streak.trim()===''||!Number.isFinite(l)||l<amount||!Number.isFinite(t)||t<=0||!Number.isFinite(m)||m<0||m>100||!validRoiFilter(filter,Number(roi)/100)||(filter==='custom'&&roi.trim()===''))return runError('Check stake, session limit (1–20,000), simultaneous limit, stops and filters.');
  arming.current=true;setLocked(true);setStatus('Verifying account…');setReportsOpen(true);
  try{
   const ok=()=>mounted.current&&arming.current&&samePaperAccount(account,paperAccount())&&current.current.symbol===symbol&&!api_base.is_running;
   if(read(storage(account,'reports')).some(unresolved)){
    const canObserve=()=>mounted.current&&samePaperAccount(account,paperAccount())&&!api_base.is_running;
    setStatus('Reconciling previous orders — press Stop to cancel queued run.');
    const ready=await waitForAnalysisRecovery(recoveryOptions(account,canObserve),ok,result=>{publishRecovered(account,result);if(ok())setStatus('Reconciling session · '+result.remaining+' outstanding.');});
    if(!ready||!ok())throw Error('Run not started. Outstanding orders remain under review.');
   }
   const markets=await paperRequest(account,{active_symbols:'brief'},ok);
   if(!markets?.active_symbols?.some(x=>x.symbol===symbol))throw Error('This market is not supported. Choose a supported volatility market.');
   const available=await paperRequest(account,{contracts_for:symbol},ok);
   if(!available?.contracts_for?.available?.some(x=>contracts.some(c=>c.type===x.contract_type)))throw Error('Contracts unavailable.');
   const availableTypes=new Set(available.contracts_for.available.map(c=>c.contract_type));
   if(recoveryConfig.enabled&&recoveryConfig.method!=='strategy'){
    if(recoveryConfig.selection==='specific'){
     const steps=recoveryConfig.pattern==='fixed'?[recoveryConfig.fixed]:recoveryConfig.sequence;
     if(steps.some(c=>!availableTypes.has(c.type)))throw Error('A configured recovery contract is unavailable on this simulated market.');
    }else if(recoveryConfig.families.some(f=>!EXPLORER_FAMILIES[f].some(c=>availableTypes.has(c.type))))throw Error('A selected recovery family is unavailable on this simulated market.');
   }
   const initialBalance=paperBalance(account);
   const sizing=variableSizing?createSizingState(stakeSizing,recoveryConfig.enabled):null;
   const firstSizing=sizing?liveSizedStake(sizing,{baseStake:amount,balance:initialBalance,brokerBalance:initialBalance,profit:0,stopLoss:l,currency:'USD'}):null;
   if(firstSizing&&!firstSizing.allowed)throw Error(firstSizing.reason);
   if(!ok()||!Number.isFinite(initialBalance)||initialBalance<(firstSizing?.stake??amount))throw Error('Insufficient funds or account changed.');
   if(read(storage(account,'reports')).some(unresolved))throw Error('Previous orders still require reconciliation.');
   if(!acquireBulkRun(account.id))throw Error('Another trader is active on this account.');
   full.current=new Map();
   monitorOwner.current={key:account.key,symbol};
   const r={sizing,baseStake:amount,recovery:recoveryConfig.enabled?createRecoveryState(recoveryConfig):null,originalMode:mode,availableTypes,account,symbol,startedAt:performance.now(),stake:firstSizing?.stake??amount,limit:n,loss:l,target:t,streakLimit:st,execution,cap:c,purchased:0,settled:0,wins:0,profit:0,streak:0,pending:false,open:new Map(),lastTick:last.current.id,running:true};
   r.overallTracker=beginOverall(overallIdentity(account,true,account.owner),family,symbol,{mode,manual,side,stake,limit,loss,target,streak,execution,cap,min,filter,roi,...(sizing?{stakeSizing:sizing.config}:{}),...(recoveryConfig.enabled?{recoveryConfig}:{})},initialBalance);
   runRef.current=r;if(sizing){cache.current={};setQuotes({});}update(r);log(account,'Started '+title+' / '+execution+'; max '+n+' trades; simultaneous cap '+c+'.');
   setStatus('Waiting for fresh public market observation.');requestAnimationFrame(()=>{if(window.innerWidth>750&&reportRef.current?.getClientRects().length)reportRef.current.scrollIntoView?.({behavior:'smooth',block:'start'});});
  }catch(e){if(mounted.current){setStatus(e.message);if(arming.current)notifyTradingExecutionError('Analysis Auto Trader',e);setLocked(false);}}finally{arming.current=false;}
 }
 useEffect(()=>{
  const r=runRef.current;if(!r?.running)return;
  if(!samePaperAccount(r.account,paperAccount())||r.symbol!==symbol||api_base.is_running)return stop(r,'Account or market changed');
  const reason=paperStopReason(r);if(reason)return stop(r,reason);
  if(r.pending||scanRef.current||r.recovery?.pending||r.sizing&&r.open.size)return;
  const balance=paperBalance(r.account);
  if(!Number.isFinite(balance))return stop(r,'Balance unavailable',true);
  if(r.sizing){const d=sizingDecision(r);if(!d.allowed)return stop(r,d.reason,true);if(d.stake!==r.stake){r.stake=d.stake;cache.current={};setQuotes({});update(r);log(r.account,'SIMULATED next stake '+money(r.stake)+' · '+r.sizing.config.method);return;}}
  if(paperCapacity(r,balance)<1){if(!r.open.size)return stop(r,'Insufficient balance',true);setStatus('Waiting for funds / open contract slots');return;}
  if(!model||marketRecovering||tickStatus!=='streaming'||!latestTick||latestTick.id===r.lastTick||model.tickId!==latestTick.id||performance.now()-last.current.at>5000)return;
  const plan=r.recovery?resolveRecoveryPlan(r.recovery,{family,mode:r.originalMode}):null;
  if(plan&&!plan.allowed){if(r.recovery.mode==='stopped'||!r.recovery.pending)stop(r,plan.reason);return;}
  if(plan?.active&&!recoveryCatalog(plan).some(c=>r.availableTypes.has(c.type)))return stop(r,'Selected recovery contracts are unavailable on this simulated market.',true);
  const recoveryRank=quotes=>{const m=current.current.recoveryModel;return rankRecoveryCandidates({plan,model:m?{...m,rows:m.rows.filter(c=>r.availableTypes.has(c.type))}:null,quotes,symbol:r.symbol,tickId:current.current.latestTick?.id,currency:'USD',stake:r.stake,min:opts.min,roiFilter:opts.roiFilter,minRoi:opts.minRoi});};
  const runOpts={...opts,stake:r.stake};
  const chosen=plan?.active?recoveryRank(cache.current).candidate:rank(model,cache.current,runOpts).find(x=>x.eligible);
  if(!chosen){setStatus(plan?.active?'Recovery attempt '+plan.attempt+' · waiting for eligible quote under current filters':'Waiting for eligible quote under selected settings');return;}
  r.lastTick=latestTick.id;r.pending=true;update(r);
  const row={...makePendingBulkRecord({localId:'paper:'+family+':'+Date.now()+':'+(++serial),number:r.purchased+1,symbol,symbolName:marketName,contractType:chosen.side,prediction:chosen.barrier===null?null:String(chosen.barrier)}),...advancedTradeFields(r,plan),simulated:true};
  if(r.recovery){r.recovery=reserveRecoveryTrade(r.recovery,row.localId);if(r.recovery.pending?.id!==row.localId){r.pending=false;return stop(r,'Recovery reservation failed.',true);}}
  let confirmed=false,buySent=false,released=false;
  const release=()=>{if(!released){released=true;r.pending=false;update(r);}};
  const observe=()=>samePaperAccount(r.account,paperAccount());
  const allowed=()=>r.running&&mounted.current&&observe()&&!api_base.is_running&&current.current.symbol===r.symbol&&current.current.tickStatus==='streaming'&&!current.current.marketRecovering&&performance.now()-last.current.at<=5000&&!paperStopReason(r);
  void(async()=>{
   try{
    const q=await (plan?.active?paperRecoveryQuote:paperQuote)(r.account,symbol,r.stake,chosen,allowed);
    const eligible=plan?.active?recoveryRank({...cache.current,[chosen.key]:q}).candidate?.key===chosen.key:rank(current.current.model,{...cache.current,[chosen.key]:q},{...current.current.opts,stake:r.stake}).some(x=>x.key===chosen.key&&x.eligible);
    if(!allowed()||!eligible||!sizingStillAllowed(r)||!Number.isFinite(paperBalance(r.account))||paperBalance(r.account)+1e-9<r.stake||r.open.size>=r.cap){if(r.recovery)r.recovery=releaseRejectedRecoveryTrade(r.recovery,row.localId);setStatus('Signal, funds or slot changed; waiting for next tick');return;}
    if(plan?.active)log(r.account,'SIMULATED recovery cycle '+r.recovery.cycle+' · attempt '+plan.attempt+' · '+chosen.side+(chosen.barrier===null?'':' '+chosen.barrier)+' · '+plan.mode+' · requested stake '+money(r.stake));
    const canBuy=()=>allowed()&&sizingStillAllowed(r)&&(!(r.recovery||r.sizing)||(Date.now()>=q.at&&Date.now()-q.at<=4000&&q.stake===r.stake&&(!r.recovery||r.recovery.pending?.id===row.localId)&&r.open.size===0&&paperBalance(r.account)+1e-9>=r.stake&&(plan?.active?recoveryRank({...cache.current,[chosen.key]:q}).candidate?.key===chosen.key:rank(current.current.model,{...cache.current,[chosen.key]:q},{...current.current.opts,stake:r.stake}).some(x=>x.key===chosen.key&&x.eligible))));
    if(!canBuy()){if(r.recovery)r.recovery=releaseRejectedRecoveryTrade(r.recovery,row.localId);return;}
    save(r.account,{...row,status:'buying',price:q.ask},true);
    const reply=await paperRequest(r.account,{buy:q.id,price:q.ask},()=>{if(!canBuy())return false;buySent=true;return true;});
    const id=String(reply?.buy?.contract_id||''),price=Number(reply?.buy?.buy_price);
    if(!id||!Number.isFinite(price)||price<=0||price>r.stake+1e-9)throw Error('Purchase response was incomplete.');
    confirmed=true;r.purchased++;r.open.set(row.localId,{id,price});
    save(r.account,{...row,status:'open',contractId:id,price},true);log(r.account,'Confirmed '+chosen.side+(chosen.barrier===null?'':' '+chosen.barrier)+' #'+id);
    release();if(paperStopReason(r))stop(r,paperStopReason(r));
    let result=null;
    for(let i=0;i<30&&observe();i++){await pause(1000);if(!observe())break;result=paperSettlement(r.account,id,await paperRequest(r.account,{proposal_open_contract:1,contract_id:Number(id)},observe));if(result)break;}
    if(!result)throw Error('Settlement unavailable; review the order records.');
    save(r.account,{...row,...result,contractId:id,price,payout:Math.max(0,price+result.profit)});r.open.delete(row.localId);r.settled++;r.profit=Number((r.profit+result.profit).toFixed(2));r.streak=result.profit<0?r.streak+1:0;if(result.profit>=0)r.wins++;
    const priorExit=r.recovery?.lastExit;
    if(r.recovery){const previous=r.recovery;r.recovery=settleRecoveryTrade(previous,{ticketId:row.localId,contractId:id,verified:true,status:result.profit===0?'void':result.profit<0?'lost':'won',profit:result.profit});if(r.recovery.pending)stop(r,'Recovery settlement could not be verified by the state machine.',true);else if(r.running&&r.recovery.mode==='stopped')stop(r,r.recovery.reason);else if(previous.mode!==r.recovery.mode&&r.running)log(r.account,r.recovery.mode==='recovering'?'SIMULATED recovery activated after '+r.recovery.lossStreak+' losses.':'SIMULATED recovery exited; original strategy restored.');}
    if(r.sizing&&r.running)r.sizing=settleSizing(r.sizing,{contractId:id,verified:true,profit:result.profit,recoveryExited:!!r.recovery?.lastExit&&r.recovery.lastExit!==priorExit});
    log(r.account,'Settled #'+id+' '+result.status+' '+money(result.profit));if(mounted.current&&r.running)setStatus('Settled '+result.status+' · '+money(result.profit));if(paperStopReason(r))stop(r,paperStopReason(r));
   }catch(e){
    if(buySent){const old=full.current.get(row.localId)||row;save(r.account,{...old,status:'unconfirmed',reason:e.message});if(mounted.current)setBlocked(true);}
    else{const old=full.current.get(row.localId);if(old?.status==='buying')save(r.account,{...old,status:'failed',reason:e.message});if(r.recovery)r.recovery=releaseRejectedRecoveryTrade(r.recovery,row.localId);}
    r.open.delete(row.localId);log(r.account,e.message);stop(r,confirmed||buySent?'Unconfirmed order — review records':'Execution stopped: '+e.message,true);
   }finally{release();drain(r);}
  })();
 },[beat,latestTick?.id,model,quotes,account?.key,symbol,tickStatus]);
 function reset(){if(locked||!account||blocked||read(storage(account,'reports')).some(unresolved))return;sessionStorage.removeItem(storage(account,'reports'));sessionStorage.removeItem(storage(account,'journal'));setRecords([]);setJournal([]);full.current.clear();setSummary(null);}
 function acknowledge(){if(locked||!account||!window.confirm('Review the order records before clearing this block. Continue?'))return;const rows=read(storage(account,'reports')).map(x=>unresolved(x)?{...x,reconciled:true,status:'unconfirmed',reason:'Records manually reviewed; no settlement inferred.'}:x);try{sessionStorage.setItem(storage(account,'reports'),JSON.stringify(rows));setRecords(rows);setBlocked(false);}catch{}}
 function download(){const columns=['number','timestamp','symbol','contractType','prediction','contractId','price','profit','payout','status','analysisPhase','recoveryCycle','recoveryAttempt','recoveryStrategy','sizingMethod','requestedStake'];const csv=x=>{const v=String(x??'');return '"'+(/^[=+@\-]/.test(v)?"'":'')+v.replace(/"/g,'""')+'"';};const rows=[...full.current.values()];const url=URL.createObjectURL(new Blob([[columns.join(','),...rows.map(x=>columns.map(k=>csv(x[k])).join(','))].join('\r\n')],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download=family+'-session.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const modes=matches?[['next-digit','Next-digit prediction'],...MODES]:MODES;
 const view=summary||{execution,perMinute:0,purchased:0,settled:0,wins:0,losses:0,profit:0,open:0,pending:0,cap:execution==='sequential'?1:Number(cap)||0,limit:Number(limit)||0,balance:account?paperBalance(account):NaN,slots:0,exposure:0};
 const overallAccount=overallIdentity(account,true,account?.owner),previousExecution=readOverall(overallAccount)?.last[family];
 const canRerun=!!previousExecution?.ended&&!locked&&!blocked&&!!account&&!runRef.current&&!arming.current;
 function rerun(){
  if(!canRerun)return;
  if(previousExecution.symbol!==symbol)return setStatus('Select the previous market '+previousExecution.symbol+' before rerunning.');
  const advanced=restoreAdvancedSettings(previousExecution.settings);
  if(!advanced)return runError('Saved recovery or stake sizing settings are invalid. Configure a new run.');
  if(!sameAdvancedSettings(advanced,{recoveryConfig,stakeSizing})){if(!onRestoreAdvanced)return runError('Cannot restore advanced settings in this workspace.');onRestoreAdvanced(advanced);setStatus('Recovery and stake sizing restored. Press Rerun again to review the remaining settings.');return;}
  const {recoveryConfig:_savedRecovery,stakeSizing:_savedSizing,...c}=previousExecution.settings;
  if(!sameConfiguration(c,{mode,manual,side,stake,limit,loss,target,streak,execution,cap,min,filter,roi})){setMode(c.mode);setManual(c.manual);setSide(c.side);setStake(c.stake);setLimit(c.limit);setLoss(c.loss);setTarget(c.target);setStreak(c.streak);setExecution(c.execution);setCap(c.cap);setMin(c.min);setFilter(c.filter);setRoi(c.roi);setStatus('Previous configuration restored. Press Rerun again.');return;}
  void start();
 }
 const monitorMatches=!!account&&monitorOwner.current?.key===account.key&&monitorOwner.current?.symbol===symbol;
 const resetSettings=()=>{if(locked||runRef.current||arming.current)return;onResetAdvanced?.();setMode(matches?'next-digit':'smart');setManual(matches?'match:5':'over:2');setSide('match');setStake('0.50');setLimit('5');setLoss('2.50');setTarget('1.00');setStreak('3');setExecution('sequential');setCap('5');setMin('0');setFilter('off');setRoi('0');setStatus('Settings reset. Trading history unchanged.');};
 const previewRow=mode==='manual'?ranking.find(c=>c.key===manual):best;
 const previewRun=runRef.current;
 const advancedPreview=previewRun?describeAdvancedPreview({recovery:previewRun.recovery,sizing:previewRun.sizing,original:{family,mode:previewRun.originalMode},currency:'USD',stake:previewRun.stake,decision:previewRun.sizing?sizingDecision(previewRun):null,pending:previewRun.pending||previewRun.open.size>0,running:previewRun.running,model:recoveryModel,quotes:cache.current,symbol,tickId:latestTick?.id,min:opts.min,roiFilter:opts.roiFilter,minRoi:opts.minRoi,availableTypes:previewRun.availableTypes,marketReady:tickStatus==='streaming'&&!marketRecovering}):null;
    const analysisReportSession={marketRecovering,identity:overallAccount,family,hasCurrent:monitorMatches,wallet:account?paperBalance(account):null,canRerun,onRerun:rerun,rows:monitorMatches?[...full.current.values()]:[],summary:monitorMatches?view:{limit:Number(limit),cap:execution==='sequential'?1:Number(cap),execution,balance:account?paperBalance(account):undefined},status,running,locked,canStop:locked,onStop:()=>{arming.current=false;stop(runRef.current,'Stopped by user');}};
 return <section className='digit-analyzer__next-trader over-under quant-trader' aria-label={title}>
<div className='ac-trader-columns'><div className='ac-mobile-finance'><AnalysisFinancialHeadlines session={analysisReportSession} currency={'USD'} simulated={true}/></div><div className='ac-trader-config'><NextTradeCommand advanced={advancedPreview} workspaceVisible={workspaceVisible} onShowReports={()=>{setReportsOpen(true);setExpandRequest(n=>n+1);}} marketName={marketName} stake={runRef.current?.sizing?String(runRef.current.stake):stake} contract={mode==='manual'?manual.replace(':',' '):best?best.side+' '+best.barrier:'Waiting for eligible contract'} probability={previewRow?.p??null} roi={previewRow?.roi??null} detail={blocked?'Previous purchase needs review.':mode==='observe'?'Observation only':best?'Eligible under current filters':previewRow?.reasons?.join('; ')||'Waiting for data and indicative payouts'} state={running?'Running':arming.current?'Preparing':locked?'Settling':blocked?'Review required':mode==='observe'?'Observing':!account?'Connect account':'Idle'} simulated={true} currency='USD' startLabel={arming.current?'Verifying account…':'Start Auto Trader'} canStart={!locked&&!!account&&mode!=='observe'} startBlockedReason={!locked?(!account?'Connect the selected simulated account before trading.':mode==='observe'?'Select a trading mode instead of Observation only.':undefined):undefined} canStop={locked} canRerun={canRerun} canReset={!locked} onStart={()=>void start()} onStop={stopFromWorkspace} onRerun={rerun} onReset={resetSettings}/>
<div className='quant-execution'>
{!account&&<p className='digit-analyzer__auto-account' role='status'>Waiting for authenticated simulated account.</p>}
 <TradeSetupCard marketSetup={marketSetup}><label>Stake (USD)<input type='number' min='.01' step='.01' value={stake} disabled={locked} onChange={e=>setStake(e.target.value)}/></label><label>Maximum trades<input type='number' min='1' max={MAX_SESSION_TRADES} step='1' value={limit} disabled={locked} onChange={e=>setLimit(e.target.value)}/></label></TradeSetupCard>
{filter==='off'&&<p className='digit-analyzer__auto-warning'>ROI filter disabled: contracts with negative estimated returns can be selected. All payouts are indicative.</p>}
<div className='quant-settings'><TradingSettingCard kind='strategy' summary={(modes.find(([v])=>v===mode)?.[1]||mode)+(mode==='manual'?' · '+manual.replace(':',' '):mode==='next-digit'?' · '+(side==='match'?'Matches':'Differs'):'')}><div className='digit-analyzer__auto-form'><StrategyOptions options={modes} value={mode} disabled={locked} onChange={setMode}/>
 {mode==='next-digit'&&<label>Prediction contract<select value={side} disabled={locked} onChange={e=>setSide(e.target.value)}><option value='match'>Matches predicted digit</option><option value='differ'>Differs from predicted digit</option></select></label>}
 {mode==='manual'&&<label>Contract<select value={manual} disabled={locked} onChange={e=>setManual(e.target.value)}>{contracts.map(c=><option key={c.key} value={c.key}>{c.side} {c.barrier}</option>)}</select></label>}</div></TradingSettingCard>{recoverySetup}{sizingSetup}<TradingSettingCard kind='execution' summary={describeExecution(execution,cap)}><div className='digit-analyzer__auto-form'>
 <ExecutionChoice value={execution} disabled={locked} onChange={setExecution}/>
 {execution==='concurrent'&&<label>Maximum simultaneous trades<input type='number' min='1' max={MAX_SESSION_TRADES} step='1' value={cap} disabled={locked} onChange={e=>setCap(e.target.value)}/><small>Open contracts and pending purchases share this limit. Actual purchases depend on available funds.</small></label>}
 </div></TradingSettingCard><TradingSettingCard kind='risk' summary={riskSummary({loss,target,streak,minimum:min,filter,custom:roi,currency:'USD'})}><div className='digit-analyzer__auto-form'><label>Consecutive-loss limit (0 disables)<input type='number' min='0' max={MAX_SESSION_TRADES} value={streak} disabled={locked} onChange={e=>setStreak(e.target.value)}/></label>
 
 <label>Take profit<input type='number' min='.01' step='.01' value={target} disabled={locked} onChange={e=>setTarget(e.target.value)}/></label>
 <label>Stop loss<input type='number' min='.01' step='.01' value={loss} disabled={locked} onChange={e=>setLoss(e.target.value)}/></label>
 <label>ROI filter<select value={filter} disabled={locked} onChange={e=>setFilter(e.target.value)}>{ROI_FILTERS.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 {filter==='custom'&&<label>Minimum estimated ROI (%)<input type='number' min='-100' max='1000' step='.01' value={roi} disabled={locked} onChange={e=>setRoi(e.target.value)}/></label>}
 <label>Minimum estimated probability (%)<input type='number' min='0' max='100' value={min} disabled={locked} onChange={e=>setMin(e.target.value)}/></label></div></TradingSettingCard></div>
 {execution==='concurrent'&&<p className='digit-analyzer__auto-warning'>Open contracts may settle after the stop-loss or take-profit trigger. A purchase confirmation occupies one pending slot until confirmed.</p>}
 <div className='digit-analyzer__auto-actions quant-secondary-actions'><button className='digit-analyzer__auto-show-reports' type='button' disabled={locked||!account} onClick={()=>setRefresh(n=>n+1)}>Refresh payouts</button><button className='digit-analyzer__auto-show-reports' type='button' data-desktop-report-trigger onClick={()=>{setReportsOpen(true);requestAnimationFrame(()=>reportRef.current?.scrollIntoView?.({behavior:'smooth'}));}}>Summary / Transactions / Journal</button></div>
<p role='status' className='digit-analyzer__auto-status' data-tone={/cooldown|temporarily paused|unconfirmed|settling|insufficient/i.test(status)?'warning':/error|failed|blocked/i.test(status)?'danger':'neutral'}>{status}</p>
 {blocked&&<div className='digit-analyzer__auto-warning'>Unresolved purchase. Review the order records. <button type='button' disabled={locked} onClick={acknowledge}>I reviewed records</button></div>}
</div>
</div><div className='ac-trader-results'><div className='quant-reporting'>
<div ref={reportRef} className='digit-analyzer__auto-reports over-under__reports'><BulkReports workspaceVisible={workspaceVisible} analysisClayLayout={true} analysisExport={<button type='button' disabled={!full.current.size} onClick={download}>Download session CSV</button>} records={records} journal={journal} accountId={account?.id||''} currency='USD' balance={account?paperBalance(account):null} isRunning={locked} onReset={reset} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} inline={true} simulated={true} expandRequest={expandRequest} analysisSession={analysisReportSession} reportTitle={title+' Reports'} emptyMessage={status} resetMessage='Clear local analysis reports? Account balances are not reset.'/></div>
 
</div>

 </div></div>
</section>;
}
