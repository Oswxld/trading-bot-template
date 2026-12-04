import {useEffect,useMemo,useRef,useState} from 'react';
import {api_base} from '@/external/bot-skeleton/services/api/api-base';
import {DerivWSAccountsService} from '@/services/derivws-accounts.service';
import {OAuthTokenExchangeService} from '@/services/oauth-token-exchange.service';
import {isAdminTestActive,isAdminTestRequested} from '@/services/admin-test-kit';
import {acquireBulkRun,releaseBulkRun} from '@/pages/bulk-trader/bulk-request-safety';
import {makePendingBulkRecord,upsertBulkRecord} from '@/pages/bulk-trader/bulk-trade-records';
import BulkReports from '@/pages/bulk-trader/bulk-reports';
import {estimate,rank,CONTRACTS,MODES,validStake,ROI_FILTERS,MODE_REASONS,defaultRoiFilter,validRoiFilter,brokerTickAge,isFreshBrokerTick} from '../services/over-under-model';
import {quote,preflight,execute,skip,syncBrokerClock} from '../services/over-under-order';
import './over-under-trader.scss';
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
export default function OverUnderTrader({symbol,marketName,ticks,latestTick,tickStatus,readOnly=false}){
 const [account,setAccount]=useState(accountNow),[mode,setMode]=useState('smart'),[manualKey,setManualKey]=useState('over:2'),[stake,setStake]=useState('0.50'),[limit,setLimit]=useState('5'),[loss,setLoss]=useState('2.50'),[target,setTarget]=useState('1.00'),[minimum,setMinimum]=useState('0');
 const [filterChoice,setFilterChoice]=useState(null),[customRoi,setCustomRoi]=useState('0');
 const roiFilter=filterChoice?.accountId===account.id?filterChoice.value:defaultRoiFilter(account.mode,mode),minRoi=Number(customRoi)/100;
 const filterLabel=ROI_FILTERS.find(([v])=>v===roiFilter)?.[1]||roiFilter;
 const [quotes,setQuotes]=useState({}),[quoteStatus,setQuoteStatus]=useState('Connect a genuine account for broker payout quotes.'),[refresh,setRefresh]=useState(0);
 const [status,setStatus]=useState('Automatic trading is OFF.'),[running,setRunning]=useState(false),[arming,setArming]=useState(false),[busy,setBusy]=useState(false),[reportsOpen,setReportsOpen]=useState(true),[blocked,setBlocked]=useState('');
 const [records,setRecords]=useState(()=>read(key(accountNow().id)).filter(own)),[journal,setJournal]=useState(()=>read(jkey(accountNow().id)).filter(ownLog)),[summary,setSummary]=useState({count:0,profit:0});
 const mounted=useRef(false),runRef=useRef(null),armRef=useRef(null),scanRef=useRef(null),latest=useRef(latestTick),market=useRef(symbol),modelRef=useRef(null),qr=useRef({});
 const reportsRef=useRef(null),[reportsFocus,setReportsFocus]=useState(0),[heartbeat,setHeartbeat]=useState(0);
 useEffect(()=>{if(!running)return;const timer=setInterval(()=>setHeartbeat(n=>n+1),500);return()=>clearInterval(timer);},[running]);
 latest.current=latestTick;market.current=symbol;
 function showReports(){setReportsOpen(true);setReportsFocus(n=>n+1);}
 useEffect(()=>{
  if(!reportsOpen||reportsFocus===0)return;
  const frame=window.requestAnimationFrame(()=>reportsRef.current?.scrollIntoView?.({behavior:'smooth',block:'start'}));
  return()=>window.cancelAnimationFrame(frame);
 },[reportsOpen,reportsFocus]);
 const amount=Number(stake),locked=running||arming||busy;
 const model=useMemo(()=>tickStatus==='streaming'?estimate(symbol,ticks):null,[symbol,ticks,tickStatus]);modelRef.current=model;
 const opts={mode,manualKey,min:Number(minimum)/100,stake:amount,roiFilter,minRoi};
 const ranked=rank(model,quotes,opts),best=ranked.find(r=>r.eligible),display=best||ranked.find(r=>r.quote)||ranked[0];
 const quoteCount=ranked.filter(r=>r.quote).length,eligibleCount=ranked.filter(r=>r.eligible).length;
 function describe(row){return row?row.side+' '+row.barrier+' · estimated probability '+percent(row.p)+' · break-even '+percent(row.breakEven)+' · estimated ROI '+signed(row.roi)+' · conservative ROI '+signed(row.conservative)+' · risk-adjusted ROI '+signed(row.risk):'No model candidate';}
 function waiting(r,message){
  if(!r.waitSince)r.waitSince=Date.now();
  const seconds=Math.floor((Date.now()-r.waitSince)/1000);
  setStatus(message+' · waiting '+Math.floor(seconds/60)+'m '+seconds%60+'s');
  if(!r.lastWaitLog||Date.now()-r.lastWaitLog>=30000){log(r.account.id,message);r.lastWaitLog=Date.now();}
 }
 function save(id,row,required=false){
  const rows=upsertBulkRecord(read(key(id)),row,500);
  try{sessionStorage.setItem(key(id),JSON.stringify(rows));}catch{if(required)throw Error('Cannot persist order safety record. Buy not sent.');}
  if(mounted.current&&accountNow().id===id)setRecords(rows.filter(own));
 }
 function log(id,message){
  if(!id)return;const rows=[{id:++jid,timestamp:Date.now(),message:'[Over & Under] '+message},...read(jkey(id))].slice(0,300);
  try{sessionStorage.setItem(jkey(id),JSON.stringify(rows));}catch{}
  if(mounted.current&&accountNow().id===id)setJournal(rows.filter(ownLog));
 }
 function finish(r,message){
  r.running=false;if(mounted.current){setRunning(false);setStatus(message);}
  if(!r.busy&&r.locked){releaseBulkRun(r.account.id);r.locked=false;if(runRef.current===r)runRef.current=null;}
 }
 function stop(){if(armRef.current){armRef.current.cancelled=true;setStatus('Stopping verification…');}if(runRef.current)finish(runRef.current,'Stopped. Any existing broker order may still settle.');}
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
  setBlocked(account.id?(sessionStorage.getItem(block(account.id))|| (read(key(account.id)).some(unresolved)?'Previous order requires statement reconciliation.':'')):'');
 },[account.id,account.currency,account.mode,account.verified,symbol,readOnly]);
 useEffect(()=>{
  let cancelled=false,timer,index=0;const api=api_base.api,scan={active:false,error:'',attempted:0};scanRef.current=scan;
  qr.current={};setQuotes({});
  if(!symbol||!account.verified||!api||!validStake(amount)||readOnly){setQuoteStatus('Live payouts unavailable until a genuine account and valid stake are selected.');return;}
  const canSend=()=>!cancelled&&socket(account,api)&&market.current===symbol&&!runRef.current?.busy;
  const cycle=async()=>{
   if(cancelled)return;
   if(!canSend()){timer=setTimeout(cycle,500);return;}
   // Refresh one barrier per turn, leaving an execution window between requests.
   // Manual mode only needs its own barrier. Never overlap scanning and buying.
   const list=mode==='manual'?CONTRACTS.filter(c=>c.key===manualKey):CONTRACTS;
   const c=list[index%list.length];index++;
   scan.active=true;scan.attempted++;setQuoteStatus('Retrieving '+c.side+' '+c.barrier+' payout…');
   const next={...qr.current};
   try{next[c.key]=await quote({api,symbol,currency:account.currency,stake:amount,contract:c,canSend});scan.error='';}
   catch(e){delete next[c.key];scan.error=c.side+' '+c.barrier+': '+err(e);}
   finally{scan.active=false;}
   if(cancelled)return;
   qr.current=next;setQuotes(next);
   setQuoteStatus(Object.keys(next).length+' / 18 broker quotes retrieved.'+(scan.error?' Latest quote error: '+scan.error:''));
   // Spread out successful scans; with cached quotes give the trader time to act.
   timer=setTimeout(cycle,index%list.length===0?10000:1200);
  };
  void cycle();return()=>{cancelled=true;clearTimeout(timer);scan.active=false;};
 },[account.id,account.currency,account.mode,account.verified,symbol,amount,refresh,readOnly,mode,manualKey]);
 async function start(){
  showReports();
  if(readOnly||mode==='observe'||runRef.current||armRef.current||!account.verified||!symbol)return setStatus('Select a trading mode and connect a genuine account.');
  const count=Number(limit),maxLoss=Number(loss),tp=Number(target),min=Number(minimum)/100;
  if(!validStake(amount)||!Number.isInteger(count)||count<1||count>50||!Number.isFinite(maxLoss)||maxLoss<amount||maxLoss>50000||!Number.isFinite(tp)||tp<=0||tp>50000||!Number.isFinite(min)||min<0||min>1)return setStatus('Valid stake, 1–50 trades, loss stop at least one stake, positive take profit and 0–100% minimum required.');
  if(!validRoiFilter(roiFilter,minRoi)||(roiFilter==='custom'&&customRoi.trim()===''))return setStatus('Enter a valid custom ROI between -100% and 1000%.');
  const a=accountNow(),api=api_base.api;if(!api||!same(a,account)||!socket(a,api))return setStatus('Account changed or another trader is running.');
  try{if(sessionStorage.getItem(block(a.id))||read(key(a.id)).some(unresolved)){setBlocked('Check previous broker order before restarting.');return;}sessionStorage.setItem('over-under:check','1');sessionStorage.removeItem('over-under:check');}catch{return setStatus('Browser storage is required for safe execution.');}
  if(!window.confirm('AUTHORIZE DERIV OVER & UNDER AUTO TRADING\n'+a.mode.toUpperCase()+' account '+a.id+' · '+marketName+'\nMode '+mode+(mode==='manual'?' '+manualKey:'')+'\nROI filter: '+filterLabel+(roiFilter==='custom'?' '+signed(minRoi):'')+(roiFilter==='off'?' — negative estimated returns may be traded.':'')+'\nStake '+amount+' '+a.currency+' · maximum '+count+' trades\nMaximum gross stake '+(amount*count).toFixed(2)+' · loss stop '+maxLoss+' · profit target '+tp+'\nUncalibrated estimates may be wrong. Actual purchases can lose the entire stake. Continue?'))return setStatus('Cancelled. No purchases sent.');
  const arm={account:a,symbol,cancelled:false};armRef.current=arm;setArming(true);setStatus('Verifying Deriv account and contract availability…');
  try{
   const token=OAuthTokenExchangeService.getAccessToken();if(!token)throw Error('Sign in again with Deriv.');
   const verified=(await DerivWSAccountsService.fetchAccountsList(token)).find(x=>x.account_id===a.id);
   if(!verified||verified.account_type!==a.mode||verified.currency!==a.currency)throw Error('Selected account could not be verified.');
   const canSend=()=>mounted.current&&!arm.cancelled&&market.current===symbol&&socket(a,api);
   if(!canSend())throw Error('Account verification cancelled.');
   await preflight({api,symbol,accountId:a.id,currency:a.currency,stake:amount,canSend});
   if(!canSend())throw Error('Account changed.');
   setStatus('Synchronizing with Deriv server time…');
   const clock=await syncBrokerClock({api,canSend});
   if(!canSend())throw Error('Account changed.');
   if(!acquireBulkRun(a.id))throw Error('Another trader is active on this account.');
   runRef.current={account:a,api,symbol,clock,mode,manualKey,min,roiFilter,minRoi,stake:amount,limit:count,maxLoss,target:tp,profit:0,count:0,losses:0,lastTick:latest.current?.id||'',running:true,busy:false,locked:true,waitSince:Date.now(),lastWaitLog:0};
   setSummary({count:0,profit:0});setRunning(true);setStatus('Waiting for fresh ticks and eligible contracts.');log(a.id,'Deriv server clock synchronized (uncertainty ±'+Math.round(clock.uncertainty)+'ms).');log(a.id,'Authorized '+mode+' on '+symbol+'; maximum '+count+' trades; ROI filter '+filterLabel+(roiFilter==='custom'?' '+signed(minRoi):'')+'.');
  }catch(e){if(mounted.current)setStatus(err(e));log(a.id,err(e));}finally{if(armRef.current===arm)armRef.current=null;if(mounted.current)setArming(false);}
 }
 useEffect(()=>{
  const r=runRef.current;if(!r?.running||r.busy)return;
  if(!model||tickStatus!=='streaming'||!latestTick){waiting(r,'Waiting for at least 100 valid market ticks and a live stream.');return;}
  if(scanRef.current?.active)return waiting(r,'Refreshing broker payout '+(scanRef.current.attempted||0)+' · '+Object.keys(qr.current).length+'/18 cached');
  if(latestTick.id!==model.tickId||!latestTick.id.startsWith(symbol+':'))return waiting(r,'Waiting for synchronized live market tick.');
  if(latestTick.id===r.lastTick)return waiting(r,'Waiting for the next live tick.');
  const signal=latestTick,recent=()=>isFreshBrokerTick(r.clock,signal,performance.now()),observe=()=>socket(r.account,r.api);
  if(market.current!==r.symbol)return finish(r,'Market changed. Trading stopped.');
  if(!recent())return waiting(r,'Live tick outside broker-synchronized safety window (age '+(brokerTickAge(r.clock,signal,performance.now())/1000).toFixed(2)+'s). Check market stream.');
  if(!observe())return finish(r,'Deriv socket or account changed.');
  if(r.count>=r.limit||r.profit>=r.target||r.profit-r.stake < -r.maxLoss-1e-8||r.losses>=3)return finish(r,'Session limit reached.');
  const options={mode:r.mode,manualKey:r.manualKey,min:r.min,stake:r.stake,roiFilter:r.roiFilter,minRoi:r.minRoi};
  const candidates=rank(model,qr.current,options);
  const available=candidates.filter(c=>c.quote).length,eligible=candidates.filter(c=>c.eligible).length;
  const c=candidates.find(x=>x.eligible);
  if(!c){const near=r.mode==='manual'?candidates.find(x=>x.key===r.manualKey):candidates.find(x=>x.quote)||candidates[0];
   return waiting(r,'No eligible contract · '+available+'/18 fresh quotes · '+describe(near)+' · '+(near?.reasons.join('; ')||'Waiting for valid quotes')+(scanRef.current?.error?' · '+scanRef.current.error:''));
  }
  r.lastTick=latestTick.id;r.waitSince=0;r.lastWaitLog=0;
  r.busy=true;setBusy(true);setReportsOpen(true);
  const row=makePendingBulkRecord({localId:'over-under:'+r.account.id+':'+signal.id+':'+Date.now(),number:r.count+1,symbol:r.symbol,symbolName:marketName,contractType:c.side,prediction:String(c.barrier)});
  save(r.account.id,row);
  const base=()=>r.running&&mounted.current&&observe()&&market.current===r.symbol&&recent()&&r.profit-r.stake>=-r.maxLoss-1e-8;
  void(async()=>{
   try{
    setStatus('Refreshing '+c.side+' '+c.barrier+' payout…');
    const q=await quote({api:r.api,symbol:r.symbol,currency:r.account.currency,stake:r.stake,contract:c,canSend:base});
    const currentRank=()=>rank(modelRef.current,{...qr.current,[c.key]:q},options);
    const canBuy=()=>base()&&modelRef.current?.symbol===r.symbol&&modelRef.current?.tickId===latest.current?.id&&latest.current?.id?.startsWith(r.symbol+':')&&isFreshBrokerTick(r.clock,latest.current,performance.now())&&(r.roiFilter==='off'?currentRank().some(x=>x.key===c.key&&x.eligible):currentRank().find(x=>x.eligible)?.key===c.key);
    if(!canBuy())throw skip('Ranking changed or signal expired.');
    const selected=currentRank().find(x=>x.key===c.key);
    log(r.account.id,'Selected '+describe(selected)+' · '+MODE_REASONS[r.mode]+' at signal selection · '+available+'/18 quotes, '+eligible+' eligible at selection · ROI filter '+r.roiFilter+(r.roiFilter==='custom'?' '+signed(r.minRoi):'')+' · broker ask/payout '+q.ask+'/'+q.payout);
    const result=await execute({api:r.api,q,canBuy,canObserve:observe,beforeBuy:()=>save(r.account.id,{...row,status:'buying',price:q.ask},true),onBought:({contractId,price})=>{save(r.account.id,{...row,status:'open',contractId,price});log(r.account.id,'Broker confirmed #'+contractId+' '+c.side+' '+c.barrier);}});
    const saved=read(key(r.account.id)).find(x=>x.localId===row.localId)||row;save(r.account.id,{...saved,...result});
    log(r.account.id,'Broker settlement #'+result.contractId+' '+result.status+' '+money(result.profit,r.account.currency));r.count++;r.profit+=result.profit;r.losses=result.profit<0?r.losses+1:0;
    if(mounted.current){setSummary({count:r.count,profit:r.profit});setStatus(c.side+' '+c.barrier+' · '+result.status+' · '+money(result.profit,r.account.currency));}
    if(r.count>=r.limit||r.profit>=r.target||r.profit-r.stake < -r.maxLoss-1e-8||r.losses>=3)finish(r,'Session ended: '+r.count+' trades, net '+money(r.profit,r.account.currency));
   }catch(e){
    const saved=read(key(r.account.id)).find(x=>x.localId===row.localId)||row;const unknown=e?.unconfirmed===true;
    save(r.account.id,{...saved,status:unknown?'unconfirmed':e?.staleSignal?'skipped':'failed',reason:err(e)});log(r.account.id,err(e));
    if(unknown){try{sessionStorage.setItem(block(r.account.id),err(e));}catch{}if(mounted.current)setBlocked(err(e));finish(r,'Unconfirmed order — check Deriv statement.');}
    else if(e?.staleSignal&&r.running){if(mounted.current)setStatus('Signal changed. Waiting for the next opportunity.');}
    else finish(r,'Stopped: '+err(e));
   }finally{r.busy=false;if(mounted.current)setBusy(false);if(!r.running&&r.locked){releaseBulkRun(r.account.id);r.locked=false;if(runRef.current===r)runRef.current=null;}}
  })();
 },[latestTick?.id,model,quotes,tickStatus,symbol,account.id,account.verified,running,busy,heartbeat]);
 function acknowledge(){
  if(locked||!account.id||!window.confirm('Only clear this block after verifying every unresolved purchase against your genuine Deriv account statement. Continue?'))return;
  const rows=read(key(account.id)).map(x=>unresolved(x)?{...x,status:'unconfirmed',reconciled:true,reason:'Statement manually checked; no settlement inferred.'}:x);
  try{sessionStorage.setItem(key(account.id),JSON.stringify(rows));sessionStorage.removeItem(block(account.id));}catch{return setStatus('Could not persist reconciliation.');}
  setRecords(rows.filter(own));setBlocked('');setStatus('Acknowledged. Automatic trading is OFF.');
 }
 function reset(){if(locked||blocked)return;try{sessionStorage.setItem(key(account.id),JSON.stringify(read(key(account.id)).filter(x=>!own(x)||unresolved(x))));sessionStorage.setItem(jkey(account.id),JSON.stringify(read(jkey(account.id)).filter(x=>!ownLog(x))));}catch{return;}setRecords(read(key(account.id)).filter(own));setJournal([]);}
 return <section className='digit-analyzer__next-trader over-under' aria-label='Over and Under analysis'>
 <div className='digit-analyzer__next-trader-header'><div><span className='digit-analyzer__next-kicker'>OVER &amp; UNDER · 1 TICK</span><h3>Over &amp; Under Analysis</h3><p>Compare all 18 strict digit barriers using live market observations and broker payouts.</p></div><span className={'digit-analyzer__auto-badge'+(running?' digit-analyzer__auto-badge--on':'')}>{running?'AUTO TRADING ON':'AUTO TRADING OFF'}</span></div>
 <p className='digit-analyzer__auto-account'>Account: <strong>{account.verified?account.id+' · '+account.mode.toUpperCase()+' · '+account.currency:'Connect a genuine Deriv Options account.'}</strong></p>
 <div className='digit-analyzer__auto-form'>
 <label>Trading mode<select value={mode} disabled={locked} onChange={e=>setMode(e.target.value)}>{MODES.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 {mode==='manual'&&<label>Contract<select value={manualKey} disabled={locked} onChange={e=>setManualKey(e.target.value)}>{CONTRACTS.map(c=><option key={c.key} value={c.key}>{c.side} {c.barrier}</option>)}</select></label>}
 <label>Stake ({account.currency||'account currency'})<input type='number' min='.01' max='1000' step='.01' value={stake} disabled={locked} onChange={e=>setStake(e.target.value)}/></label>
 <label>Maximum trades<input type='number' min='1' max='50' value={limit} disabled={locked} onChange={e=>setLimit(e.target.value)}/></label>
 <label>Take profit<input type='number' min='.01' step='.01' value={target} disabled={locked} onChange={e=>setTarget(e.target.value)}/></label>
 <label>Stop loss<input type='number' min='.01' step='.01' value={loss} disabled={locked} onChange={e=>setLoss(e.target.value)}/></label>
 <label>ROI filter<select value={roiFilter} disabled={locked} onChange={e=>setFilterChoice({accountId:account.id,value:e.target.value})}>{ROI_FILTERS.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 {roiFilter==='custom'&&<label>Minimum estimated ROI (%)<input type='number' min='-100' max='1000' step='.01' value={customRoi} disabled={locked} onChange={e=>setCustomRoi(e.target.value)}/></label>}
 <label>Minimum estimated probability (%)<input type='number' min='0' max='100' value={minimum} disabled={locked} onChange={e=>setMinimum(e.target.value)}/></label>
 </div>
 <p className='digit-analyzer__auto-disclaimer'>{roiFilter==='off'?'ROI filter disabled: contracts with negative estimated returns can be selected. Higher trading frequency does not imply profitability.':'ROI filter: '+filterLabel+'.'} {MODE_REASONS[mode]}.</p>
 <div className='over-under__cards'><div><span>{best?'Highest-ranked eligible contract':mode==='observe'?'Observation only':'No eligible contract — waiting'}</span><strong>{display?display.side+' '+display.barrier:'—'}</strong><small>{best?'Eligible under selected settings':'Current model ranking, not a trade instruction'}</small></div><div><span>Estimated probability</span><strong>{percent(display?.p)}</strong><small>Heuristic uncertainty ± {percent(display?.uncertainty)}</small></div><div><span>Estimated ROI</span><strong>{signed(display?.roi)}</strong><small>Break-even {percent(display?.breakEven)} · conservative ROI {signed(display?.conservative)}</small></div></div>
 <p className='digit-analyzer__auto-disclaimer' aria-live='off'>Contracts evaluated: {ranked.length}/18 · Fresh payouts: {quoteCount}/18 · Eligible: {eligibleCount} · {best?MODE_REASONS[mode]:display?.reasons.join('; ')||'Waiting for market data'}</p>
 <p className='digit-analyzer__auto-disclaimer'>{model?model.sampleSize+' verified market ticks · '+model.transitionCount+' matching transitions.':'Waiting for at least 100 valid market ticks.'} {quoteStatus} Actual broker ask and payout are used, without double-counting markup.</p>
 <div className='digit-analyzer__auto-actions'><button type='button' disabled={locked||mode==='observe'||readOnly||!account.verified||!!blocked} onClick={()=>void start()}>{arming?'Verifying Deriv…':'Run Auto Trader'}</button><button className='digit-analyzer__auto-stop' type='button' disabled={!running&&!arming} onClick={stop}>Stop</button><button className='digit-analyzer__auto-show-reports' type='button' disabled={locked||!account.verified} onClick={()=>setRefresh(n=>n+1)}>Refresh payouts</button><button className='digit-analyzer__auto-show-reports' type='button' onClick={showReports}>Summary / Transactions / Journal</button></div>
 <p className='digit-analyzer__auto-status' role='status'>{status}</p>
 {blocked&&<div className='digit-analyzer__auto-warning'><strong>Trading blocked — previous purchase requires review.</strong><p>{blocked}</p><button type='button' disabled={locked} onClick={acknowledge}>I checked my Deriv statement — clear block</button></div>}
 <div className='digit-analyzer__auto-summary'><strong>Session settlements: {summary.count}</strong><strong>Net P/L: {money(summary.profit,account.currency)}</strong></div>
 <div ref={reportsRef} className='digit-analyzer__auto-reports over-under__reports'><BulkReports records={records} journal={journal} accountId={account.id} currency={account.currency||'USD'} balance={null} isRunning={locked} onReset={reset} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} inline={true} reportTitle='Over & Under Auto Trader Reports' emptyMessage={status}/></div>
 <h4>Contract rankings · 18 barriers</h4><div className='over-under__table'><table><thead><tr><th>Contract</th><th>Baseline</th><th>Observed</th><th>Estimated probability</th><th>Full payout</th><th>Break-even</th><th>Estimated ROI</th><th>Risk-adjusted ROI</th><th>Eligible / reason</th></tr></thead><tbody>{ranked.map(c=><tr key={c.key} className={best?.key===c.key?'over-under__selected':''}><td>{c.side} {c.barrier}</td><td>{percent(c.baseline)}</td><td>{percent(c.observed)}</td><td>{percent(c.p)}</td><td>{money(c.quote?.payout,account.currency)}</td><td>{percent(c.breakEven)}</td><td>{signed(c.roi)}</td><td>{signed(c.risk)}</td><td>{c.eligible?'Yes':c.reasons.join('; ')}</td></tr>)}</tbody></table></div>
 {records.length>0&&<div className='digit-analyzer__auto-history'><h4>Recent Over &amp; Under orders</h4><ul>{records.slice(0,8).map(r=><li key={r.localId}><span>{r.symbol} · {r.contractType} {r.prediction} · {r.contractId?'#'+r.contractId:'No confirmed ID'}</span><strong>{r.status.toUpperCase()} · {money(r.profit,account.currency)}</strong></li>)}</ul></div>}
 <p className='digit-analyzer__auto-disclaimer'>Estimated probabilities and ROI are uncalibrated estimates, not verified future win rates. Historical random fluctuations may have no predictive value. All outcomes are broker-confirmed; one purchase at a time, no retry of ambiguous buys. Stops at session limits, after three consecutive losses or when leaving this mode.</p>
 </section>;
}
