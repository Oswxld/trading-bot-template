import {useEffect,useMemo,useRef,useState} from 'react';
import {api_base} from '@/external/bot-skeleton/services/api/api-base';
import {acquireBulkRun,releaseBulkRun} from '@/pages/bulk-trader/bulk-request-safety';
import {makePendingBulkRecord,upsertBulkRecord} from '@/pages/bulk-trader/bulk-trade-records';
import BulkReports from '@/pages/bulk-trader/bulk-reports';
import QuantTradingActions from './quant-trading-actions';
import { reconcileAnalysis, waitForAnalysisRecovery } from '../services/analysis-settlement-recovery';
import { analysisSessionMetrics } from '@/pages/bulk-trader/analysis-session-metrics';
import { overallIdentity, readOverall, beginOverall, recordOverall, completeOverall, sameConfiguration } from '@/pages/bulk-trader/analysis-overall-ledger';
import {estimate,rank,CONTRACTS,MATCH_CONTRACTS,MODES,MODE_REASONS,ROI_FILTERS,validStake,validRoiFilter} from '../services/over-under-model';
import {MAX_SESSION_TRADES,validConcurrency,validSessionLimits,pruneReport} from '../services/over-under-session';
import {paperAccount,samePaperAccount,paperBalance,paperRequest,paperQuote,paperSettlement,paperCapacity,paperStopReason} from '../services/paper-analysis-order';
import './over-under-trader.scss';
const read=k=>{try{const x=JSON.parse(sessionStorage.getItem(k)||'[]');return Array.isArray(x)?x:[];}catch{return [];}};
const pct=x=>Number.isFinite(x)?(100*x).toFixed(2)+'%':'—';
const money=x=>Number.isFinite(x)?x.toFixed(2)+' simulated USD':'—';
const signed=x=>Number.isFinite(x)?(x>=0?'+':'')+pct(x):'—';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const unresolved=x=>!x.reconciled&&['buying','open','unconfirmed'].includes(x.status);
let serial=0;
export default function PaperAnalysisTrader({family,symbol,marketName,ticks,latestTick,tickStatus,prediction,marketRecovering=false,onRunMarketCheck}){
 const matches=family==='matches',contracts=matches?MATCH_CONTRACTS:CONTRACTS,title=matches?'Matches & Differs':'Over & Under';
 const [account,setAccount]=useState(paperAccount),[mode,setMode]=useState(matches?'next-digit':'smart'),[manual,setManual]=useState(matches?'match:5':'over:2'),[side,setSide]=useState('match');
 const [stake,setStake]=useState('0.50'),[limit,setLimit]=useState('5'),[loss,setLoss]=useState('2.50'),[target,setTarget]=useState('1.00'),[streak,setStreak]=useState('3'),[execution,setExecution]=useState('sequential'),[cap,setCap]=useState('5'),[min,setMin]=useState('0'),[filter,setFilter]=useState('off'),[roi,setRoi]=useState('0');
 const [expandRequest,setExpandRequest]=useState(0);
 const monitorOwner=useRef(null);
 const [quotes,setQuotes]=useState({}),[status,setStatus]=useState('Simulated auto trading is OFF.'),[locked,setLocked]=useState(false),[running,setRunning]=useState(false),[records,setRecords]=useState([]),[journal,setJournal]=useState([]),[reportsOpen,setReportsOpen]=useState(true),[summary,setSummary]=useState(null),[beat,setBeat]=useState(0),[refresh,setRefresh]=useState(0),[blocked,setBlocked]=useState(false);
 const runRef=useRef(null),mounted=useRef(true),arming=useRef(false),scanRef=useRef(false),cache=useRef({}),full=useRef(new Map()),reportRef=useRef(null),last=useRef({id:'',at:0}),current=useRef(null);
 if(latestTick?.id&&last.current.id!==latestTick.id)last.current={id:latestTick.id,at:performance.now()};
 const amount=Number(stake),model=useMemo(()=>tickStatus==='streaming'?estimate(symbol,ticks,contracts):null,[symbol,ticks,tickStatus,contracts]);
 const selected=mode==='next-digit'&&prediction?.status==='ready'&&prediction.symbol===symbol?side+':'+prediction.nextDigit:mode==='next-digit'?'':manual;
 const opts={mode:mode==='next-digit'?'manual':mode,manualKey:selected,min:Number(min)/100,stake:amount,roiFilter:filter,minRoi:Number(roi)/100};
 const ranking=rank(model,quotes,opts),best=ranking.find(c=>c.eligible),display=best||ranking.find(c=>c.quote)||ranking[0];
 const quoteCount=ranking.filter(c=>c.quote).length,eligibleCount=ranking.filter(c=>c.eligible).length;
 const modeReason=mode==='next-digit'?'Most common observed successor; selected simulated contract side':MODE_REASONS[mode];
 const filterLabel=ROI_FILTERS.find(([v])=>v===filter)?.[1]||filter;
 current.current={symbol,latestTick,tickStatus,model,opts,selected};
 const storage=(a,kind)=>a.key+':'+family+':'+kind;
 function update(r){
  if(!mounted.current||runRef.current!==r)return;
  const balance=paperBalance(r.account);
  setSummary({execution:r.execution,perMinute:r.purchased/Math.max(1,(performance.now()-r.startedAt)/1000)*60,purchased:r.purchased,settled:r.settled,wins:r.wins,losses:r.settled-r.wins,profit:r.profit,open:r.open.size,pending:r.pending?1:0,cap:r.execution==='sequential'?1:r.cap,limit:r.limit,balance,slots:paperCapacity(r,balance),exposure:(r.pending?r.stake:0)+[...r.open.values()].reduce((n,x)=>n+x.price,0)});
  setLocked(r.running||r.pending||r.open.size>0);setRunning(r.running);
 }
 function log(a,message){
  const rows=[{id:++serial,timestamp:Date.now(),message:'[SIMULATED] '+message},...read(storage(a,'journal'))].slice(0,300);
  try{sessionStorage.setItem(storage(a,'journal'),JSON.stringify(rows));}catch{}
  if(mounted.current&&samePaperAccount(a,paperAccount()))setJournal(rows);
 }
 function save(a,row,required=false){
  const previous=read(storage(a,'reports'));
  if(runRef.current&&samePaperAccount(a,runRef.current.account)){const provenance=recordOverall(runRef.current.overallTracker,row);if(provenance)row={...row,overallRecovery:provenance};}
  const rows=pruneReport(upsertBulkRecord(previous,row,previous.length+1));
  try{sessionStorage.setItem(storage(a,'reports'),JSON.stringify(rows));}catch(e){if(required)throw Error('Cannot persist simulated order safety record.');}
  if(runRef.current&&samePaperAccount(a,runRef.current.account)){full.current.set(row.localId,{...full.current.get(row.localId),...row});}
  if(mounted.current&&samePaperAccount(a,paperAccount()))setRecords(rows);
 }
 function drain(r){
  update(r);
  if(!r.running&&!r.pending&&!r.open.size&&runRef.current===r){releaseBulkRun(r.account.id);completeOverall(r.overallTracker);runRef.current=null;if(mounted.current){setLocked(false);setRunning(false);setStatus(r.reason+' · '+r.settled+' settled / '+r.purchased+' simulated purchases');}}
 }
 function stop(r,reason){
  if(!r)return;r.running=false;r.reason=r.reason||reason;
  if(mounted.current){setRunning(false);setStatus(r.reason+(r.pending||r.open.size?' · settling existing simulated orders…':''));}
  drain(r);
 }
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;arming.current=false;stop(runRef.current,'Analysis closed');};},[]);
 useEffect(()=>{const timer=setInterval(()=>{const a=paperAccount();setAccount(p=>samePaperAccount(p,a)||(!p&&!a)?p:a);setBeat(n=>n+1);},500);return()=>clearInterval(timer);},[]);
 useEffect(()=>{
  const r=runRef.current;if(r&&(!samePaperAccount(r.account,account)||r.symbol!==symbol))stop(r,'Simulated account or market changed');
  setRecords(account?read(storage(account,'reports')):[]);setJournal(account?read(storage(account,'journal')):[]);
  setBlocked(!!account&&read(storage(account,'reports')).some(unresolved));if(!r)setSummary(null);
 },[account?.key,account?.api,symbol]);
 useEffect(()=>{
  let canceled=false,timer,index=0;cache.current={};setQuotes({});
  if(!account||!symbol||!validStake(amount))return;
  const ready=()=>!canceled&&samePaperAccount(account,paperAccount())&&current.current.symbol===symbol&&!runRef.current?.pending;
  const cycle=async()=>{
   if(canceled)return;
   if(!ready()){timer=setTimeout(cycle,500);return;}
   const list=mode==='manual'||mode==='next-digit'?contracts.filter(c=>c.key===current.current.selected):contracts;
   if(!list.length){timer=setTimeout(cycle,500);return;}
   const c=list[index++%list.length];scanRef.current=true;
   try{const q=await paperQuote(account,symbol,amount,c,ready);if(ready()){cache.current={...cache.current,[c.key]:q};setQuotes(cache.current);}}catch(e){if(ready())setStatus('Simulated payout unavailable: '+e.message);}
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
   if(result.recovered)log(a,'Verified '+result.recovered+' previous simulated settlement(s) using the isolated simulator.');
   if(!arming.current&&!runRef.current)setStatus(result.blocked?'Reconciling simulated contracts…':'Simulated contracts reconciled. Press Run to start a new session.');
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
 async function start(){
  onRunMarketCheck?.();
  setReportsOpen(true);setExpandRequest(n=>n+1);
  if(!symbol)return setStatus('No market selected. Reconnecting market data automatically; choose a supported market before running.');
  if(arming.current||runRef.current||!account||!samePaperAccount(account,paperAccount())||mode==='observe')return;
  const n=Number(limit),l=Number(loss),t=Number(target),m=Number(min),c=execution==='sequential'?1:Number(cap),st=Number(streak);
  if(!validStake(amount)||!validSessionLimits(n,st)||!validConcurrency(c)||streak.trim()===''||!Number.isFinite(l)||l<amount||!Number.isFinite(t)||t<=0||!Number.isFinite(m)||m<0||m>100||!validRoiFilter(filter,Number(roi)/100)||(filter==='custom'&&roi.trim()===''))return setStatus('Check stake, session limit (1–20,000), simultaneous limit, stops and filters.');
  arming.current=true;setLocked(true);setStatus('Verifying isolated simulated account…');setReportsOpen(true);
  try{
   const ok=()=>mounted.current&&arming.current&&samePaperAccount(account,paperAccount())&&current.current.symbol===symbol&&!api_base.is_running;
   if(read(storage(account,'reports')).some(unresolved)){
    const canObserve=()=>mounted.current&&samePaperAccount(account,paperAccount())&&!api_base.is_running;
    setStatus('Reconciling previous simulated orders — press Stop to cancel queued run.');
    const ready=await waitForAnalysisRecovery(recoveryOptions(account,canObserve),ok,result=>{publishRecovered(account,result);if(ok())setStatus('Reconciling simulated session · '+result.remaining+' outstanding.');});
    if(!ready||!ok())throw Error('Simulated run not started. Outstanding orders remain under review.');
   }
   const markets=await paperRequest(account,{active_symbols:'brief'},ok);
   if(!markets?.active_symbols?.some(x=>x.symbol===symbol))throw Error('This public market is not supported by the Admin Test Kit simulator. Choose a supported volatility market.');
   const available=await paperRequest(account,{contracts_for:symbol},ok);
   if(!available?.contracts_for?.available?.some(x=>contracts.some(c=>c.type===x.contract_type)))throw Error('Simulated contracts unavailable.');
   if(!ok()||paperBalance(account)<amount)throw Error('Insufficient simulated funds or account changed.');
   if(read(storage(account,'reports')).some(unresolved))throw Error('Previous simulated orders still require reconciliation.');
   if(!acquireBulkRun(account.id))throw Error('Another trader is active on this simulated account.');
   full.current=new Map();
   monitorOwner.current={key:account.key,symbol};
   const r={account,symbol,startedAt:performance.now(),stake:amount,limit:n,loss:l,target:t,streakLimit:st,execution,cap:c,purchased:0,settled:0,wins:0,profit:0,streak:0,pending:false,open:new Map(),lastTick:last.current.id,running:true};
   r.overallTracker=beginOverall(overallIdentity(account,true,account.owner),family,symbol,{mode,manual,side,stake,limit,loss,target,streak,execution,cap,min,filter,roi},paperBalance(account));
   runRef.current=r;update(r);log(account,'Started '+title+' / '+execution+'; max '+n+' simulated trades; simultaneous cap '+c+'. No real funds.');
   setStatus('Waiting for fresh public market observation.');requestAnimationFrame(()=>reportRef.current?.scrollIntoView?.({behavior:'smooth',block:'start'}));
  }catch(e){if(mounted.current){setStatus(e.message);setLocked(false);}}finally{arming.current=false;}
 }
 useEffect(()=>{
  const r=runRef.current;if(!r?.running)return;
  if(!samePaperAccount(r.account,paperAccount())||r.symbol!==symbol||api_base.is_running)return stop(r,'Simulated account or market changed');
  const reason=paperStopReason(r);if(reason)return stop(r,reason);
  if(r.pending||scanRef.current)return;
  const balance=paperBalance(r.account);
  if(!Number.isFinite(balance))return stop(r,'Simulated balance unavailable');
  if(paperCapacity(r,balance)<1){if(!r.open.size)return stop(r,'Insufficient simulated balance');setStatus('Waiting for simulated funds / open contract slots');return;}
  if(!model||tickStatus!=='streaming'||!latestTick||latestTick.id===r.lastTick||model.tickId!==latestTick.id||performance.now()-last.current.at>5000)return;
  const chosen=rank(model,cache.current,opts).find(x=>x.eligible);
  if(!chosen){setStatus('Waiting for eligible simulated quote under selected settings');return;}
  r.lastTick=latestTick.id;r.pending=true;update(r);
  const row={...makePendingBulkRecord({localId:'paper:'+family+':'+Date.now()+':'+(++serial),number:r.purchased+1,symbol,symbolName:marketName,contractType:chosen.side,prediction:String(chosen.barrier)}),simulated:true,executionSource:'SIMULATED — NO REAL FUNDS'};
  let confirmed=false,buySent=false,released=false;
  const release=()=>{if(!released){released=true;r.pending=false;update(r);}};
  const observe=()=>samePaperAccount(r.account,paperAccount());
  const allowed=()=>r.running&&mounted.current&&observe()&&!api_base.is_running&&current.current.symbol===r.symbol&&current.current.tickStatus==='streaming'&&performance.now()-last.current.at<=5000&&!paperStopReason(r);
  void(async()=>{
   try{
    const q=await paperQuote(r.account,symbol,r.stake,chosen,allowed);
    const eligible=rank(current.current.model,{...cache.current,[chosen.key]:q},current.current.opts).some(x=>x.key===chosen.key&&x.eligible);
    if(!allowed()||!eligible||!Number.isFinite(paperBalance(r.account))||paperBalance(r.account)+1e-9<r.stake||r.open.size>=r.cap){setStatus('Signal, funds or slot changed; waiting for next tick');return;}
    save(r.account,{...row,status:'buying',price:q.ask},true);buySent=true;
    const reply=await paperRequest(r.account,{buy:q.id,price:q.ask},allowed);
    const id=String(reply?.buy?.contract_id||''),price=Number(reply?.buy?.buy_price);
    if(!id||!Number.isFinite(price)||price<=0||price>r.stake+1e-9)throw Error('Simulated purchase response was incomplete.');
    confirmed=true;r.purchased++;r.open.set(row.localId,{id,price});
    save(r.account,{...row,status:'open',contractId:id,price},true);log(r.account,'Local simulator confirmed '+chosen.side+' '+chosen.barrier+' #'+id);
    release();if(paperStopReason(r))stop(r,paperStopReason(r));
    let result=null;
    for(let i=0;i<30&&observe();i++){await pause(1000);if(!observe())break;result=paperSettlement(r.account,id,await paperRequest(r.account,{proposal_open_contract:1,contract_id:Number(id)},observe));if(result)break;}
    if(!result)throw Error('Simulated settlement unavailable; review the test kit records.');
    save(r.account,{...row,...result,contractId:id,price,payout:Math.max(0,price+result.profit)});r.open.delete(row.localId);r.settled++;r.profit=Number((r.profit+result.profit).toFixed(2));r.streak=result.profit<0?r.streak+1:0;if(result.profit>=0)r.wins++;
    log(r.account,'Fictional settlement #'+id+' '+result.status+' '+money(result.profit));if(mounted.current&&r.running)setStatus('Simulated '+result.status+' · '+money(result.profit));if(paperStopReason(r))stop(r,paperStopReason(r));
   }catch(e){
    if(buySent){const old=full.current.get(row.localId)||row;save(r.account,{...old,status:'unconfirmed',reason:e.message});if(mounted.current)setBlocked(true);}
    r.open.delete(row.localId);log(r.account,e.message);stop(r,confirmed||buySent?'Unconfirmed simulated order — review test records':'Simulated execution stopped: '+e.message);
   }finally{release();drain(r);}
  })();
 },[beat,latestTick?.id,model,quotes,account?.key,symbol,tickStatus]);
 function reset(){if(locked||!account||blocked||read(storage(account,'reports')).some(unresolved))return;sessionStorage.removeItem(storage(account,'reports'));sessionStorage.removeItem(storage(account,'journal'));setRecords([]);setJournal([]);full.current.clear();setSummary(null);}
 function acknowledge(){if(locked||!account||!window.confirm('Review the isolated simulator records before clearing this paper-only block. Continue?'))return;const rows=read(storage(account,'reports')).map(x=>unresolved(x)?{...x,reconciled:true,status:'unconfirmed',reason:'Simulated records manually reviewed; no settlement inferred.'}:x);try{sessionStorage.setItem(storage(account,'reports'),JSON.stringify(rows));setRecords(rows);setBlocked(false);}catch{}}
 function download(){const columns=['executionSource','number','timestamp','symbol','contractType','prediction','contractId','price','profit','payout','status'];const csv=x=>{const v=String(x??'');return '"'+(/^[=+@\-]/.test(v)?"'":'')+v.replace(/"/g,'""')+'"';};const rows=[...full.current.values()];const url=URL.createObjectURL(new Blob([[columns.join(','),...rows.map(x=>columns.map(k=>csv(x[k])).join(','))].join('\r\n')],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='SIMULATED-'+family+'-session.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const modes=matches?[['next-digit','Next-digit prediction'],...MODES]:MODES;
 const view=summary||{execution,perMinute:0,purchased:0,settled:0,wins:0,losses:0,profit:0,open:0,pending:0,cap:execution==='sequential'?1:Number(cap)||0,limit:Number(limit)||0,balance:account?paperBalance(account):NaN,slots:0,exposure:0};
 const overallAccount=overallIdentity(account,true,account?.owner),previousExecution=readOverall(overallAccount)?.last[family];
 const canRerun=!!previousExecution?.ended&&!locked&&!blocked&&!!account&&!runRef.current&&!arming.current;
 function rerun(){
  if(!canRerun)return;
  if(previousExecution.symbol!==symbol)return setStatus('Select the previous market '+previousExecution.symbol+' before rerunning.');
  const c=previousExecution.settings;
  if(!sameConfiguration(c,{mode,manual,side,stake,limit,loss,target,streak,execution,cap,min,filter,roi})){setMode(c.mode);setManual(c.manual);setSide(c.side);setStake(c.stake);setLimit(c.limit);setLoss(c.loss);setTarget(c.target);setStreak(c.streak);setExecution(c.execution);setCap(c.cap);setMin(c.min);setFilter(c.filter);setRoi(c.roi);setStatus('Previous simulated configuration restored. Press Rerun again.');return;}
  void start();
 }
 const monitorMatches=!!account&&monitorOwner.current?.key===account.key&&monitorOwner.current?.symbol===symbol;
 return <section className='digit-analyzer__next-trader over-under quant-trader' aria-label={'Simulated '+title}>
<div className='quant-intelligence'>
<p className='digit-analyzer__auto-disclaimer'>{filter==='off'?'ROI filter disabled: contracts with negative estimated returns can be selected.':'ROI filter: '+filterLabel+'.'} {modeReason}. All payouts shown here are illustrative.</p>
 <div className='over-under__cards'><div><span>{best?'Highest-ranked eligible contract':mode==='observe'?'Observation only':'No eligible contract — waiting'}</span><strong>{display?display.side+' '+display.barrier:'—'}</strong><small>{best?'Eligible under selected settings':'Current model ranking, not a trade instruction'}</small></div><div><span>Estimated probability</span><strong>{pct(display?.p)}</strong><small>Heuristic uncertainty ± {pct(display?.uncertainty)}</small></div><div><span>Estimated ROI (simulated payout)</span><strong data-financial-tone={Number.isFinite(display?.roi)?display.roi>=0?'positive':'negative':'neutral'}>{signed(display?.roi)}</strong><small>Break-even {pct(display?.breakEven)} · conservative ROI {signed(display?.conservative)}</small></div></div>
 <p className='digit-analyzer__auto-disclaimer' aria-live='off'>Contracts evaluated: {ranking.length}/{contracts.length} · Fresh simulated payouts: {quoteCount}/{contracts.length} · Eligible: {eligibleCount} · {best?modeReason:display?.reasons.join('; ')||'Waiting for market data'}</p>
 <p className='digit-analyzer__auto-disclaimer'>{model?model.sampleSize+' verified public market ticks · '+model.transitionCount+' matching transitions.':'Waiting for at least 100 valid market ticks.'} Illustrative simulator ask and payout are not actual Deriv prices.</p>
 <h4>Contract rankings · illustrative simulated payouts</h4><div className='over-under__table'><table><thead><tr><th>Contract</th><th>Baseline</th><th>Observed</th><th>Estimated probability</th><th>Simulated full payout</th><th>Break-even</th><th>Estimated ROI</th><th>Risk-adjusted ROI</th><th>Eligible / reason</th></tr></thead><tbody>{ranking.map(c=><tr key={c.key} className={best?.key===c.key?'over-under__selected':''}><td>{c.side} {c.barrier}</td><td>{pct(c.baseline)}</td><td>{pct(c.observed)}</td><td><span className='quant-probability-value'>{pct(c.p)}</span><span className='quant-probability-track' aria-hidden='true'><i style={{width:(Number.isFinite(c.p)?Math.max(0,Math.min(100,c.p*100)):0)+'%'}} /></span></td><td>{money(c.quote?.payout)}</td><td>{pct(c.breakEven)}</td><td data-financial-tone={Number.isFinite(c.roi)?c.roi>=0?'positive':'negative':'neutral'}>{signed(c.roi)}</td><td data-financial-tone={Number.isFinite(c.risk)?c.risk>=0?'positive':'negative':'neutral'}>{signed(c.risk)}</td><td><span className={'quant-eligibility'+(c.eligible?' quant-eligibility--yes':'')}>{c.eligible?'Yes':c.reasons.join('; ')}</span></td></tr>)}</tbody></table></div>
</div>
<div className='quant-performance'>
<h3 className='quant-panel-title'>Session performance</h3>
<div className='digit-analyzer__auto-summary'><strong className='quant-metric'><span className='quant-metric-label'>Execution: </span><span className='quant-metric-value'>{view.execution}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Simulated confirmed purchases: </span><span className='quant-metric-value'>{view.purchased}/{view.limit}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Session settlements: </span><span className='quant-metric-value'>{view.settled}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Open: </span><span className='quant-metric-value'>{view.open} · Pending: {view.pending} · Limit: {view.cap}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Available purchase slots: </span><span className='quant-metric-value'>{view.slots}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Exposure: </span><span className='quant-metric-value'>{money(view.exposure)}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Available simulated funds: </span><span className='quant-metric-value'>{money(view.balance)}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Wins: </span><span className='quant-metric-value'>{view.wins} · Losses: {view.losses}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Simulated win rate: </span><span className='quant-metric-value'>{view.settled?pct(view.wins/view.settled):'—'}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Net P/L: </span><span className='quant-metric-value'>{money(view.profit)}</span></strong><strong className='quant-metric'><span className='quant-metric-label'>Average purchases/min: </span><span className='quant-metric-value'>{view.perMinute.toFixed(1)}</span></strong></div>
 <button type='button' disabled={!full.current.size} onClick={download}>Download simulated session CSV</button>
 <p className='digit-analyzer__auto-disclaimer'>Session totals include every confirmed simulated purchase and settlement. Report tabs show recent locally retained records; download the current simulated session before leaving or refreshing.</p>
</div>
<div className='quant-execution'>
<div className='digit-analyzer__next-trader-header'><div><span className='digit-analyzer__next-kicker'>{title.toUpperCase()} · 1 TICK · SIMULATED</span><h3>{title} Analysis</h3><p>Compare {contracts.length} digit contracts using live public market observations and simulated payouts.</p></div><span className={'digit-analyzer__auto-badge'+(running?' digit-analyzer__auto-badge--on':'')}>{running?'SIMULATED AUTO TRADING':'SIMULATED TRADING OFF'}</span></div>
 <div className='digit-analyzer__auto-status' role='note'><strong>SIMULATED — NO REAL FUNDS</strong><p>Public market ticks are used for analysis only. All orders, payouts, balances, contract entry/exit spots and outcomes are fictional. The Admin Test Kit win/loss slider controls settlements; they do not measure prediction accuracy or represent genuine Deriv trading.</p></div>
 <p className='digit-analyzer__auto-account'>Account: <strong>{account?account.id+' · SIMULATED '+account.mode.toUpperCase()+' · USD':'Waiting for the authenticated Admin Test Kit account.'}</strong>{account?' · Balance '+money(paperBalance(account)):''}</p>
 <div className='quant-settings'><details className='quant-settings-group' open><summary>Strategy</summary><div className='digit-analyzer__auto-form'><label>Trading mode<select value={mode} disabled={locked} onChange={e=>setMode(e.target.value)}>{modes.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 {mode==='next-digit'&&<label>Prediction contract<select value={side} disabled={locked} onChange={e=>setSide(e.target.value)}><option value='match'>Matches predicted digit</option><option value='differ'>Differs from predicted digit</option></select></label>}
 {mode==='manual'&&<label>Contract<select value={manual} disabled={locked} onChange={e=>setManual(e.target.value)}>{contracts.map(c=><option key={c.key} value={c.key}>{c.side} {c.barrier}</option>)}</select></label>}</div></details><details className='quant-settings-group' open><summary>Execution</summary><div className='digit-analyzer__auto-form'><label>Stake (simulated USD)<input type='number' min='.01' step='.01' value={stake} disabled={locked} onChange={e=>setStake(e.target.value)}/></label>
 <label>Execution mode<select value={execution} disabled={locked} onChange={e=>setExecution(e.target.value)}><option value='sequential'>Sequential (one open contract)</option><option value='concurrent'>Concurrent (balance-based)</option></select></label>
 {execution==='concurrent'&&<label>Maximum simultaneous trades<input type='number' min='1' max={MAX_SESSION_TRADES} step='1' value={cap} disabled={locked} onChange={e=>setCap(e.target.value)}/><small>Open contracts and pending purchases share this limit. Actual simulated purchases depend on available simulated funds.</small></label>}
 <label>Maximum trades<input type='number' min='1' max={MAX_SESSION_TRADES} step='1' value={limit} disabled={locked} onChange={e=>setLimit(e.target.value)}/></label></div></details><details className='quant-settings-group' open><summary>Risk management</summary><div className='digit-analyzer__auto-form'><label>Consecutive-loss limit (0 disables)<input type='number' min='0' max={MAX_SESSION_TRADES} value={streak} disabled={locked} onChange={e=>setStreak(e.target.value)}/></label>
 
 <label>Take profit<input type='number' min='.01' step='.01' value={target} disabled={locked} onChange={e=>setTarget(e.target.value)}/></label>
 <label>Stop loss<input type='number' min='.01' step='.01' value={loss} disabled={locked} onChange={e=>setLoss(e.target.value)}/></label>
 <label>ROI filter<select value={filter} disabled={locked} onChange={e=>setFilter(e.target.value)}>{ROI_FILTERS.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 {filter==='custom'&&<label>Minimum estimated ROI (%)<input type='number' min='-100' max='1000' step='.01' value={roi} disabled={locked} onChange={e=>setRoi(e.target.value)}/></label>}
 <label>Minimum estimated probability (%)<input type='number' min='0' max='100' value={min} disabled={locked} onChange={e=>setMin(e.target.value)}/></label></div></details></div>
 {execution==='concurrent'&&<p className='digit-analyzer__auto-warning'>Open simulated contracts may settle after the stop-loss or take-profit trigger. A purchase confirmation occupies one pending slot until the local simulator responds.</p>}
 <div className='digit-analyzer__auto-actions quant-secondary-actions'><button className='digit-analyzer__auto-show-reports' type='button' disabled={locked||!account} onClick={()=>setRefresh(n=>n+1)}>Refresh simulated payouts</button><button className='digit-analyzer__auto-show-reports' type='button' onClick={()=>{setReportsOpen(true);requestAnimationFrame(()=>reportRef.current?.scrollIntoView?.({behavior:'smooth'}));}}>Summary / Transactions / Journal</button></div>
<p role='status' className='digit-analyzer__auto-status' data-tone={/cooldown|temporarily paused|unconfirmed|settling|insufficient/i.test(status)?'warning':/error|failed|blocked/i.test(status)?'danger':'neutral'}>{status}</p>
 {blocked&&<div className='digit-analyzer__auto-warning'>Unresolved simulated purchase. Review the test kit records. <button type='button' disabled={locked} onClick={acknowledge}>I reviewed simulated records</button></div>}
</div>
<div className='quant-reporting'>
<div ref={reportRef} className='digit-analyzer__auto-reports over-under__reports'><BulkReports records={records} journal={journal} accountId={account?.id||''} currency='USD' balance={account?paperBalance(account):null} isRunning={locked} onReset={reset} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} inline={true} simulated={true} expandRequest={expandRequest} analysisSession={{marketRecovering,identity:overallAccount,family,hasCurrent:monitorMatches,wallet:account?paperBalance(account):null,canRerun,onRerun:rerun,rows:monitorMatches?[...full.current.values()]:[],summary:monitorMatches?view:{limit:Number(limit),cap:execution==='sequential'?1:Number(cap),execution,balance:account?paperBalance(account):undefined},status,running,locked,canStop:locked,onStop:()=>{arming.current=false;stop(runRef.current,'Stopped by user');}}} reportTitle={'SIMULATED — '+title+' Reports'} emptyMessage={status} resetMessage='Clear local simulated analysis reports? Simulated account balances are not reset.'/></div>
 {records.length>0&&<div className='digit-analyzer__auto-history'><h4>Recent simulated {title} orders</h4><ul>{records.slice(0,8).map(r=><li key={r.localId}><span>{r.symbol} · {r.contractType} {r.prediction} · {r.contractId?'#'+r.contractId:'No confirmed ID'}</span><strong>{r.status.toUpperCase()} · {money(r.profit)}</strong></li>)}</ul></div>}
 <p className='digit-analyzer__auto-disclaimer'>SIMULATED: all trades and settlements are fictional. The Admin Test Kit win/loss slider controls results; these do not establish prediction accuracy. No genuine Deriv orders are submitted.</p>
</div>
<QuantTradingActions><button type='button' disabled={locked||!account||mode==='observe'} onClick={()=>void start()}>{arming.current?'Verifying simulated account…':'Run Auto Trader (simulated)'}</button><button className='digit-analyzer__auto-stop' type='button' disabled={!locked} onClick={()=>{arming.current=false;stop(runRef.current,'Stopped by user');}}>Stop</button></QuantTradingActions>
 </section>;
}
