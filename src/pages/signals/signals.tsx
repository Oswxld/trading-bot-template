import {useEffect,useRef,useState} from 'react';
import {SignalDigits,Stat,Icon,labels,percent,roi} from './signal-ui';
import SignalTrader from './signal-trader';
import {defaultTraderConfig,configFromSignal,traderScanPreferences,type TraderConfig} from './trader-config';
import {SignalMarketScanner,type MarketScanRow,type ReadOnlyQuotePort,type ScanPreferences,type ScanSnapshot} from './market-scanner';
import {createSignalBrokerQuotePort} from './broker-quote-port';
import {SIGNAL_CONTRACTS,SIGNAL_SAMPLE_SIZES,signalRankingScore,isStrictBrokerSignal,type DiscoveryMode,type EvidenceFilter,type SignalFamily,type ValidatedSignal} from './signal-scoring';
import {loadSignal,loadedSignalCurrent,type LoadedSignal} from './signal-transfer';
import {createSignalLease,signalValidity,effectiveValidity,canResumePaper,validityMinutes,rescanConfig,type SignalLease} from './signal-lifecycle';
import {SignalPaperSession,paperLimits,brokerLimits,type PaperState} from './signal-paper';
import {SignalBrokerSession,type BrokerSnapshot,type SignalBrokerTransport} from './signal-broker-session';
import {createSignalBrokerTransport,inspectSignalPurchaseEvidence} from './signal-broker-transport';
import {matchAccount} from '../match-hunter/broker-transport';
import {SIGNAL_BROKER_EXECUTION_ENABLED} from './broker-release';
import {emptyTotals,archiveTotals,type RecordedTotals} from './report-model';
import './signals.scss';

const families:readonly {key:SignalFamily|'all';label:string}[]=[{key:'all',label:'All Contracts'},{key:'over-under',label:'Over / Under'},{key:'parity',label:'Even / Odd'},{key:'matches',label:'Matches / Differs'}];
type Filters={family:SignalFamily|'all';contractKey:string;marketGroup:'all'|'standard'|'fast';sampleSize:ScanPreferences['sampleSize'];discoveryMode:DiscoveryMode;minStrength:EvidenceFilter};
const defaults:Filters={family:'all',contractKey:'',marketGroup:'all',sampleSize:1000,discoveryMode:'balanced',minStrength:'any'};
const discoveryLabels:Record<DiscoveryMode,string>={strict:'Strict',balanced:'Balanced',exploratory:'Exploratory'};
const defaultPort=()=>createSignalBrokerQuotePort() as ReadOnlyQuotePort|null;
function MarketCard({row,signal,rank,live,sampleSize,onAnalysis,onLoad}:{row:MarketScanRow;signal?:ValidatedSignal;rank?:number;live:boolean;sampleSize:number;onAnalysis:()=>void;onLoad:(signal:ValidatedSignal)=>void}){
 const last=row.ticks[row.ticks.length-1],entry=signal?.candidate.entryDigit;
 return <article className="sh-card sh-market" aria-label={row.market.displayName+(rank?' ranked '+rank:'')}>
  <header className="sh-market-head"><div><h3>{row.market.displayName}</h3><p className="sh-mono">{last?.quote??'—'} · {row.ticks.length.toLocaleString()} / {sampleSize.toLocaleString()} ticks</p></div>
   <div className="sh-badges"><span className="sh-pill" data-tone={live?'green':'neutral'}>{live?'Live':row.error?'Unavailable':'Not live'}</span>{rank&&<span className="sh-pill" data-tone="amber">#{rank}</span>}</div></header>
  <SignalDigits row={row} entry={entry} live={live}/>
  {signal?<><div className="sh-badges"><span className="sh-pill" data-tone={signal.strictValidated?'green':'neutral'}>{signal.candidate.contract.label}</span><span className="sh-pill" data-tone={signal.discoveryMode==='strict'?'green':'amber'}>{discoveryLabels[signal.discoveryMode]}{signal.discoveryMode!=='strict'?' · Paper only':''}</span><span className="sh-pill" data-tone="violet">Entry {entry}</span>{last?.digit===entry&&live&&<span className="sh-pill" data-tone="violet">Entry detected</span>}</div>
   <div className="sh-stats"><Stat label="Historical holdout win rate" value={percent(signal.validation.rate)}/><Stat label="Estimated net ROI" value={roi(signal.estimatedRoi)}/><Stat label="Validation observations" value={signal.validation.observations}/><Stat label="Historical evidence" value={signal.strength==='strong'?'Strong':signal.strength==='moderate'?'Moderate':'Weak / unvalidated edge'}/></div></>:<div className="sh-no-signal"><strong>{row.result?.signal?'Signal no longer actionable':'No qualifying signal'}</strong><p>{row.error??(row.result?.signal?'Rescan for fresh quotes and live data.':row.result?.reason??'Collecting observations…')}</p></div>}
  <p className="sh-coverage">Fresh quotes at evaluation: {row.result?.quotedContracts??0}/{row.result?.requestedContracts??'—'}</p>
  <div className="sh-actions"><button type="button" className="sh-primary" disabled={!signal} onClick={()=>{if(signal)onLoad(signal);}}>Load into Signal Trader</button><button type="button" disabled={!row.result} onClick={onAnalysis}>View Analysis</button></div>
 </article>;
}
function AnalysisDrawer({row,signal,rank,live,onClose,onLoad}:{row:MarketScanRow;signal?:ValidatedSignal;rank?:number;live:boolean;onClose:()=>void;onLoad:(signal:ValidatedSignal)=>void}){
 const panel=useRef<HTMLElement|null>(null);
 useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null;panel.current?.querySelector('button')?.focus();
  return()=>{if(previous?.isConnected)previous.focus();};
 },[]);
 const result=row.result,evidence=result?.selected,contract=evidence?.contract??result?.candidates[0]?.contract;
 const alternatives=(result?.candidates??[]).filter(c=>c.contract.key===contract?.key&&c.entryDigit!==evidence?.entryDigit&&c.discovery.observations>0).slice(0,3);
 return <div className="sh-overlay" onClick={onClose}><section ref={panel} className="sh-card sh-drawer" role="dialog" aria-modal="true" aria-label="Signal analysis" onClick={e=>e.stopPropagation()} onKeyDown={e=>{
  if(e.key==='Escape'){e.preventDefault();onClose();}
  if(e.key==='Tab'){const items=Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]),first=items[0],last=items[items.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}
 }}>
  <header className="sh-market-head"><div><span className="sh-pill" data-tone="violet">{rank?'#'+rank+' Ranked Signal':'Monitored market'}</span><h2>{row.market.displayName}</h2></div><button type="button" onClick={onClose}>Close</button></header>
  <div className="sh-badges">{contract&&<span className="sh-pill" data-tone={signal?'green':'neutral'}>{contract.label}</span>}{evidence&&<span className="sh-pill" data-tone="violet">Entry {evidence.entryDigit}</span>}<span className="sh-pill" data-tone={signal?'green':'amber'}>{signal?signal.strength==='strong'?'Strong historical evidence':signal.strength==='moderate'?'Moderate historical evidence':'Weak historical evidence · paper only':'Not actionable'}</span></div>
  <SignalDigits row={row} entry={signal?.candidate.entryDigit} live={live}/>
  <p>{result?.reason}</p>
  <div className="sh-stats">
   <Stat label="Discovery win rate" value={percent(evidence?.discovery.rate)}/><Stat label="Discovery observations" value={evidence?.discovery.observations??'—'}/>
   <Stat label="Held-out win rate" value={percent(result?.validation?.rate)}/><Stat label="Validation observations" value={result?.validation?.observations??'—'}/>
   <Stat label="Estimated net ROI" value={roi(result?.signal?.estimatedRoi)}/><Stat label="Conservative historical ROI" value={roi(result?.signal?.conservativeRoi)}/>
   <Stat label="Break-even win rate" value={percent(evidence?.breakEven)}/><Stat label="Adjusted p-value (historical test)" value={result?.adjustedP==null?'—':result.adjustedP<.001?'< 0.001':result.adjustedP.toFixed(3)}/>
  </div>
  <section className="sh-evidence-block"><h3>All 10 entry digits · {contract?.label??'No contract'}</h3><p>Discovery conditional win rates, not validated alternatives. Purple marks the selected historical candidate.</p>
   {Array.from({length:10},(_,digit)=>{const c=result?.candidates.find(x=>x.contract.key===contract?.key&&x.entryDigit===digit),rate=c?.discovery.rate;return <div className="sh-bar-row" key={digit} data-selected={digit===evidence?.entryDigit}><strong>{digit}</strong><div className="sh-bar-track" aria-hidden="true"><span style={{width:100*(rate??0)+'%'}}/></div><span>{percent(rate)}</span><small>{c?.discovery.observations??'—'} obs</small></div>;})}
  </section>
  <section className="sh-evidence-block"><h3>Historical validation</h3><p>{result?.validation?result.validation.wins+' / '+result.validation.observations+' winning held-out transitions.':'No held-out candidate was evaluated.'} {result?.signal?.strictValidated?'Passed strict historical validation.':result?.signal?'Descriptive paper setup; strict validation not passed.':'No qualifying candidate.'}</p><p>Discovery pairs: {result?.discoveryPairs??0} · Validation pairs: {result?.validationPairs??0} · Skipped: {result?.skippedPairs??0}</p><p>Quote coverage: {result?.quotedContracts??0}/{result?.requestedContracts??0}</p></section>
  <section className="sh-evidence-block"><h3>Alternative entry digits</h3><p>Discovery only — not independently qualified or loadable.</p>{alternatives.length?alternatives.map(c=><div key={c.entryDigit} className="sh-market-head"><span className="sh-pill">Digit {c.entryDigit}</span><span>{percent(c.discovery.rate)} · {c.discovery.observations} obs · {roi(c.discoveryRoi)} ROI</span></div>):<p>No alternatives available.</p>}</section>
  <section className="sh-evidence-block"><h3>Recent ticks</h3><div className="sh-recent" aria-label="Recent tick digits">{row.ticks.slice(-20).map((t,i,a)=><span key={t.id} data-current={i===a.length-1}>{t.digit}</span>)}</div></section>
  <p>Historical observations do not guarantee future outcomes. Loading only pre-fills the trader.</p><button type="button" className="sh-primary" disabled={!signal} onClick={()=>{if(signal)onLoad(signal);}}>Load into Signal Trader</button>
 </section></div>;
}
export default function Signals({accountId='',authorized=false,scannerFactory,quotePortFactory=defaultPort}:{accountId?:string;authorized?:boolean;scannerFactory?:(publish:(s:ScanSnapshot)=>void)=>SignalMarketScanner;quotePortFactory?:()=>ReadOnlyQuotePort|null}){
 const [filters,setFilters]=useState<Filters>(defaults),[sort,setSort]=useState<'conservative'|'roi'|'winrate'|'evidence'>('conservative'),[mode,setMode]=useState<'hub'|'trader'>('hub'),[detail,setDetail]=useState<string|null>(null),[snapshot,setSnapshot]=useState<ScanSnapshot|null>(null),[pulse,setPulse]=useState(0);
 const [loaded,setLoaded]=useState<LoadedSignal|null>(null),[notice,setNotice]=useState('');
 const [traderConfig,setTraderConfig]=useState<TraderConfig>(defaultTraderConfig),[reportsOpen,setReportsOpen]=useState(false),[reportTab,setReportTab]=useState<'summary'|'transactions'|'journal'>('summary');
 const [lease,setLease]=useState<SignalLease|null>(null);
 const paperRef=useRef<SignalPaperSession|null>(null);if(!paperRef.current)paperRef.current=new SignalPaperSession();
 const [paper,setPaper]=useState<PaperState>(()=>paperRef.current!.snapshot());
 const paperLease=useRef<SignalLease|null>(null);
 const paperArmed=useRef(false),autoScanRef=useRef(false);
 const [autoScanning,setAutoScanning]=useState(false);
 const brokerRef=useRef<SignalBrokerSession|null>(null),brokerLease=useRef<SignalLease|null>(null);
 const [broker,setBroker]=useState<BrokerSnapshot|null>(null),[brokerReview,setBrokerReview]=useState<string>('');
 const ownerRef=useRef(accountId);ownerRef.current=accountId;
 const mountedRef=useRef(false);
 const active=()=>paperRef.current!.snapshot().running||!!brokerRef.current?.snapshot().running||autoScanRef.current;
 const paperOwner=useRef(accountId);
 const [recorded,setRecorded]=useState<{owner:string;totals:RecordedTotals}>(()=>({owner:accountId,totals:emptyTotals()}));
 const scanToken=useRef(0),expiredHandled=useRef<SignalLease|null>(null);
 const scannerRef=useRef<SignalMarketScanner|null>(null);
 const configRef=useRef(traderConfig);configRef.current=traderConfig;
 const filtersRef=useRef(filters);filtersRef.current=filters;
 const runScan=(f:Filters,scanner:SignalMarketScanner)=>{
  const port=authorized?quotePortFactory():null;
  void scanner.scan({sampleSize:f.sampleSize,family:f.family==='all'?undefined:f.family,contractKey:f.contractKey||undefined,marketGroup:f.marketGroup==='all'?undefined:f.marketGroup,currency:port?.currency??'USD',quoteSource:'broker',referenceStake:1,discoveryMode:f.discoveryMode,minStrength:f.minStrength},port);
 };
 useEffect(()=>{
  let mounted=true;mountedRef.current=true;
  const publish=(s:ScanSnapshot)=>{if(mounted){setSnapshot(s);observePaper();observeBroker();}};
  function observePaper(){const engine=paperRef.current!,bound=paperLease.current;if(!engine.snapshot().running||!bound)return;
   const row=scanner.snapshot().rows.find(r=>r.market.symbol===bound.draft.symbol),last=row?.ticks[row.ticks.length-1];
   const allowed=signalValidity(bound,performance.now()).state!=='expired'&&loadedSignalCurrent(bound.draft,scanner,accountId,authorized);
   const feed=!!row&&scanner.isFresh(row);if(last&&feed)engine.accept(last,true,allowed);setPaper(engine.heartbeat(allowed,feed));
  }
  function observeBroker(){const engine=brokerRef.current,bound=brokerLease.current;if(!engine?.snapshot().running||!bound)return;const row=scanner.snapshot().rows.find(r=>r.market.symbol===bound.draft.symbol),last=row?.ticks[row.ticks.length-1];if(bound.draft.scanner!==scanner||bound.draft.accountId!==accountId||!authorized||!row||!scanner.isFresh(row)){engine.stop('Account or market feed changed');return;}if(last)engine.onTick(last,true);engine.check();}
  const scanner=scannerFactory?scannerFactory(publish):new SignalMarketScanner(publish);
  scannerRef.current=scanner;paperArmed.current=false;autoScanRef.current=false;setAutoScanning(false);brokerRef.current?.stop('Account or scanner changed');setBrokerReview('');paperRef.current!.stop('Account or scanner changed');if(paperOwner.current!==accountId){paperRef.current!.reset();paperOwner.current=accountId;setRecorded({owner:accountId,totals:emptyTotals()});}setPaper(paperRef.current!.snapshot());paperLease.current=null;++scanToken.current;setDetail(null);setLoaded(null);setLease(null);setNotice('');runScan(filtersRef.current,scanner);
  const timer=setInterval(()=>{setPulse(p=>p+1);observePaper();observeBroker();},1000);
  return()=>{mounted=false;mountedRef.current=false;paperArmed.current=false;autoScanRef.current=false;brokerRef.current?.stop('Workspace closed');paperRef.current!.stop('Workspace closed');paperLease.current=null;++scanToken.current;clearInterval(timer);scanner.cancel();if(scannerRef.current===scanner)scannerRef.current=null;};
 },[accountId,authorized,scannerFactory,quotePortFactory]);
 const stopPaper=(reason='Stopped by user')=>{paperArmed.current=false;if(autoScanRef.current){autoScanRef.current=false;setAutoScanning(false);++scanToken.current;scannerRef.current?.cancel();setNotice('Automatic rescan stopped. Scan again to continue.');}setPaper(paperRef.current!.stop(reason));paperLease.current=null;};
 const clearDraft=()=>{brokerRef.current?.stop('Signal changed');stopPaper('Signal changed · paper session retained');setLoaded(null);setLease(null);expiredHandled.current=null;};
 const cancelScan=()=>{paperArmed.current=false;autoScanRef.current=false;setAutoScanning(false);++scanToken.current;scannerRef.current?.cancel();};
 const change=(f:Filters)=>{setFilters(f);setDetail(null);clearDraft();setNotice('');cancelScan();};
 const refresh=()=>{++scanToken.current;setDetail(null);clearDraft();setNotice('');if(scannerRef.current)runScan(filters,scannerRef.current);};
 const installDraft=(draft:LoadedSignal,c:TraderConfig,explicit:boolean)=>{
  const nextLease=createSignalLease(draft,c.minutes,performance.now());
  setLoaded(draft);setLease(nextLease);expiredHandled.current=null;
  if(explicit)setTraderConfig(prev=>configFromSignal(prev,draft));
  setNotice('');setDetail(null);setMode('trader');
 };
 const handoff=(expected:ValidatedSignal)=>{
  if(active())return;
  const draft=loadSignal(scannerRef.current,expected,accountId,authorized);
  if(!draft){setNotice('This signal is no longer current. Refresh Signals and try again.');return;}
  try{++scanToken.current;installDraft(draft,configRef.current,true);}catch(e){setNotice(e instanceof Error?e.message:'Invalid signal validity');}
 };
 const updateTrader=(next:TraderConfig,invalidate=false)=>{if(active())return;setTraderConfig(next);if(invalidate){clearDraft();setNotice('');cancelScan();}};
 const scanTrader=async(previous?:LoadedSignal,resume=false)=>{
  const scanner=scannerRef.current;if(!scanner||active())return;
  const c=configRef.current,scope=previous?rescanConfig(c,previous):c;
  let port:ReadOnlyQuotePort|null,preferences:ScanPreferences;
  try{validityMinutes(c.minutes);port=authorized?quotePortFactory():null;preferences=traderScanPreferences(scope,port?.currency??'USD');}catch(e){setNotice(e instanceof Error?e.message:'Invalid scan settings');return;}
  const token=++scanToken.current;
  if(resume){autoScanRef.current=true;setAutoScanning(true);paperLease.current=null;setLoaded(null);setLease(null);setNotice('Refreshing paper setup · session ledger retained.');}
  else{clearDraft();setNotice('');}
  setFilters({family:preferences.family??'all',contractKey:preferences.contractKey??'',marketGroup:'all',sampleSize:preferences.sampleSize,discoveryMode:preferences.discoveryMode??'strict',minStrength:preferences.minStrength??'any'});
  try{
   const result=await scanner.scan(preferences,port);
   if(token!==scanToken.current||scannerRef.current!==scanner)return;
   if(result.phase!=='ready'){setNotice(result.phase==='error'?result.message:'Scan cancelled.');return;}
   const best=scanner.qualified()[0];
   const draft=best?loadSignal(scanner,best,accountId,authorized):null;
   if(!draft){paperArmed.current=false;setNotice('No current setup found. No execution armed. Scan again when ready.');return;}
   // The selected signal is separate from the user's automatic market/contract preferences.
   installDraft(draft,configRef.current,false);
   if(resume){
    if(!paperArmed.current||!autoScanRef.current||configRef.current!==c||c.execution!=='paper'||!c.autoRescan)throw Error('Automatic continuation cancelled.');
    const next=createSignalLease(draft,c.minutes,performance.now()),row=scanner.snapshot().rows.find(r=>r.market.symbol===draft.symbol),last=row?.ticks[row.ticks.length-1];
    if(!row||!last||!scanner.isFresh(row)||!loadedSignalCurrent(draft,scanner,accountId,authorized))throw Error('New setup is not current.');
    const engine=paperRef.current!;
    setPaper(engine.start(paperLimits(c),draft.signal,last,next.expiresAt,true));paperLease.current=next;setLease(next);
    setNotice('Paper simulation resumed · cumulative session and risk limits retained.');
   }
  }catch(e){if(token===scanToken.current&&scannerRef.current===scanner){paperArmed.current=false;setPaper(paperRef.current!.snapshot());setNotice(e instanceof Error?e.message:'Unable to complete scan');}}
  finally{if(resume&&token===scanToken.current&&scannerRef.current===scanner){autoScanRef.current=false;setAutoScanning(false);if(!paperRef.current!.snapshot().running)paperArmed.current=false;}}
 };
 const resetTrader=()=>{if(active())return;const p=paperRef.current!.snapshot(),b=brokerRef.current?.snapshot()??null;setRecorded(prev=>({owner:accountId,totals:archiveTotals(prev.owner===accountId?prev.totals:emptyTotals(),paperOwner.current===accountId?p:{...p,limits:null},b?.accountId===accountId?b:null)}));setPaper(paperRef.current!.reset());brokerRef.current=null;brokerLease.current=null;setBroker(null);setBrokerReview('');setTraderConfig(defaultTraderConfig());clearDraft();setNotice('');setReportTab('summary');cancelScan();};
 const rows=snapshot?.rows??[],scanner=scannerRef.current;
 // Recompute on live updates and on the clock pulse; never keep an expired action alive.
 void pulse;
 const ranked=scanner?.qualified()??[];
 const quoteStatus=snapshot?.diagnostics;
 const quoteStopText=quoteStatus?.stop==='cooldown'?'Shared API cooldown reached':quoteStatus?.stop==='coverage-cap'?'Bounded scan coverage reached':quoteStatus?.stop==='time-budget'?'Quote time budget reached':quoteStatus?.stop==='no-account'?'Verified quote connection unavailable':quoteStatus?.stop==='account-changed'?'Quote account or connection changed':quoteStatus?.stop==='no-history'?'No complete live historical samples':'';
 const historicalSetups=rows.filter(r=>!!r.result?.signal).length;
 const expiredSetups=rows.filter(r=>r.result?.signal&&Date.now()>=r.result.signal.quoteExpiresAt).length;
 const ranking=new Map(ranked.map((s,i)=>[s.symbol,i+1])),bySymbol=new Map(ranked.map(s=>[s.symbol,s]));
 const score=(symbol:string)=>{const s=bySymbol.get(symbol);return !s?-Infinity:sort==='roi'?s.estimatedRoi:sort==='winrate'?s.validation.rate??-Infinity:sort==='evidence'?-s.adjustedP:signalRankingScore(s);};
 const ordered=[...rows].sort((a,b)=>score(b.market.symbol)-score(a.market.symbol)||a.market.displayName.localeCompare(b.market.displayName,undefined,{numeric:true}));
 const liveCount=rows.filter(r=>scanner?.isLive(r)).length;
 const latest=rows.reduce((n,r)=>Math.max(n,r.ticks[r.ticks.length-1]?.epoch??0),0);
 const renderCard=(row:MarketScanRow,featured=false)=><MarketCard key={row.market.symbol} row={row} signal={bySymbol.get(row.market.symbol)} rank={featured?ranking.get(row.market.symbol):undefined} live={!!scanner?.isLive(row)} sampleSize={filters.sampleSize} onAnalysis={()=>setDetail(row.market.symbol)} onLoad={handoff}/>;
 const selected=rows.find(r=>r.market.symbol===detail),selectedSignal=detail?bySymbol.get(detail):undefined;
 const draft=loaded?.accountId===accountId&&authorized&&loaded.scanner===scanner?loaded:null;
 const validity=effectiveValidity(lease?.draft===draft?lease:null,performance.now(),Date.now());
 const draftCurrent=validity.state!=='expired'&&loadedSignalCurrent(draft,scanner,accountId,authorized),draftRow=rows.find(r=>r.market.symbol===draft?.symbol);
 const account=matchAccount(accountId,authorized),brokerView=broker?.accountId===accountId?broker:null;
 const brokerEvidence=inspectSignalPurchaseEvidence(accountId);
 const brokerReady=SIGNAL_BROKER_EXECUTION_ENABLED&&account.ready&&['demo','real'].includes(account.kind??'')&&brokerEvidence.state==='clear'&&!brokerRef.current&&!!draft&&isStrictBrokerSignal(draft.signal)&&!draft.symbol.startsWith('1HZ');
 const runBroker=()=>{try{
  if(!brokerReady||active()||!lease||!draft||lease.draft!==draft||signalValidity(lease,performance.now()).state==='expired'||!loadedSignalCurrent(draft,scannerRef.current,accountId,authorized))throw Error('Authenticated execution is unavailable; select a current supported USD signal and verify account evidence.');
  const current=scannerRef.current!,row=current.snapshot().rows.find(r=>r.market.symbol===draft.symbol),last=row?.ticks[row.ticks.length-1];if(!row||!last||!current.isFresh(row)||!last.id.startsWith(draft.symbol+':'))throw Error('Fresh live tick required.');
  const limits=brokerLimits(configRef.current);if(account.kind==='real'&&!window.confirm('Run Signal Trader on your REAL USD account? This can place actual orders and lose money.'))return;
  if(!loadedSignalCurrent(draft,current,accountId,authorized)||signalValidity(lease,performance.now()).state==='expired')throw Error('Signal changed while confirming.');
  const port=createSignalBrokerTransport(accountId,account.kind) as SignalBrokerTransport;
  const engine=new SignalBrokerSession(port,limits,draft.signal,next=>{if(mountedRef.current&&brokerRef.current===engine&&ownerRef.current===next.accountId)setBroker(next);},Date.now,()=>performance.now(),tick=>scannerRef.current===current&&ownerRef.current===accountId&&signalValidity(lease,performance.now()).state!=='expired'&&current.entryCurrent(draft.signal,tick));
  brokerRef.current=engine;brokerLease.current=lease;setBroker(engine.snapshot());setReportsOpen(true);setReportTab('summary');setNotice('');void engine.start(last,lease.expiresAt).catch(e=>{if(mountedRef.current&&brokerRef.current===engine&&ownerRef.current===accountId)setNotice(e instanceof Error?e.message:'Broker preflight failed');});
 }catch(e){setNotice(e instanceof Error?e.message:'Broker run unavailable');}};
 const reviewBroker=async()=>{try{if(active()||!account.ready)throw Error('Stop trading and verify the selected account first.');const owner=accountId;const port=createSignalBrokerTransport(accountId,account.kind);const rows=await port.inspectKnown();if(!mountedRef.current||ownerRef.current!==owner)return;setBrokerReview(rows.length?rows.map(r=>String(r.row?.contractId??'Unknown ID')+' · '+r.status+(r.profit===null?'':' · USD '+(r.profit/100).toFixed(2))).join(' | ')+' · Evidence retained; reconcile against your Deriv statement.':'No outstanding Signal Trader purchase evidence.');}catch(e){if(mountedRef.current&&ownerRef.current===accountId)setBrokerReview(e instanceof Error?e.message:'Review unavailable');}};
 const runPaper=()=>{const engine=paperRef.current!;try{if(active())throw Error('Another session is active.');if(!lease||!draft||lease.draft!==draft||signalValidity(lease,performance.now()).state==='expired'||!loadedSignalCurrent(draft,scannerRef.current,accountId,authorized))throw Error('Scan markets and load a current qualifying signal first.');const currentScanner=scannerRef.current!,row=currentScanner.snapshot().rows.find(r=>r.market.symbol===draft.symbol),last=row?.ticks[row.ticks.length-1];if(!row||!last||!currentScanner.isFresh(row))throw Error('A fresh market feed is required.');setPaper(engine.start(paperLimits(configRef.current),draft.signal,last,lease.expiresAt));paperLease.current=lease;paperArmed.current=true;setNotice('');setReportsOpen(true);setReportTab('summary');}catch(e){setPaper(engine.snapshot());setNotice(e instanceof Error?e.message:'Unable to start paper simulation');}};
 // One scan per expiry. Never automatically resume a manually stopped,
 // risk-stopped, disconnected or paused session.
 useEffect(()=>{
  if(mode!=='trader'||!draft||!lease||lease.draft!==draft||validity.state!=='expired'||!traderConfig.autoRescan||expiredHandled.current===lease||active())return;
  const current=paperRef.current!.snapshot(),resume=traderConfig.execution==='paper'&&canResumePaper(paperArmed.current,true,true,current);
  if(paperArmed.current&&!resume){paperArmed.current=false;expiredHandled.current=lease;return;}
  if(current.terminalReason||current.recovery.paused)return;
  expiredHandled.current=lease;void scanTrader(draft,resume);
 },[mode,draft,lease,validity.state,traderConfig.autoRescan,paper.running,broker?.running,autoScanning]);
 return <main className="signals-workspace" data-mode={mode} aria-label="Signals workspace">
  <div className="sh-mode" role="group" aria-label="Signal workspace mode"><button type="button" aria-pressed={mode==='hub'} disabled={paper.running||!!broker?.running||autoScanning} onClick={()=>setMode('hub')}><Icon kind="radar"/>Signal Hub</button><button type="button" aria-pressed={mode==='trader'} onClick={()=>{setDetail(null);setMode('trader');}}><Icon kind="bolt"/>Signal Trader</button></div>
  {notice&&<p className="sh-scan-status" role="alert">{notice}</p>}
  {mode==='trader'?<SignalTrader paper={paperOwner.current===accountId?paper:{...paper,limits:null,trades:[],journal:[]}} recorded={recorded.owner===accountId?recorded.totals:emptyTotals()} broker={brokerView} brokerReady={brokerReady} brokerBlocked={brokerEvidence.state!=='clear'} brokerReview={brokerReview} onReviewBroker={()=>void reviewBroker()} autoScanning={autoScanning} busy={paper.running||!!broker?.running||autoScanning} onRun={traderConfig.execution==='broker'?runBroker:runPaper} onStop={()=>{if(brokerRef.current?.snapshot().running)brokerRef.current.stop();else stopPaper();}} onAcknowledgeRecovery={()=>{paperArmed.current=false;setPaper(paperRef.current!.acknowledgeRecovery());}} config={traderConfig} onConfig={updateTrader} draft={draft} draftCurrent={draftCurrent} validity={validity} row={draftRow} rows={rows} ranked={ranked} isLive={r=>!!scanner?.isLive(r)} phase={snapshot?.phase??'idle'} message={snapshot?.message??''} onScan={()=>void scanTrader()} onCancel={cancelScan} onLoad={handoff} onReset={resetTrader} reportsOpen={reportsOpen} onReports={setReportsOpen} reportTab={reportTab} onReportTab={setReportTab}/>:<>
   <section className="sh-card sh-header" aria-label="Signal Hub status"><div className="sh-heading"><Icon kind="radar"/><div><h1>Signal Hub</h1><p>Discover potential market entry points.</p></div></div><div className="sh-header-actions"><span className="sh-pill" data-tone={liveCount?'green':'neutral'}>{liveCount?liveCount+' live':'Feed not live'}</span><span className="sh-pill">{rows.length} markets monitored</span><span className="sh-pill" data-tone="violet">{ranked.length} {filters.discoveryMode==='strict'?'qualifying signals':'paper setups'}</span><span className="sh-mono">Updated {latest?new Date(latest*1000).toLocaleTimeString():'—'}</span><button type="button" className="sh-primary" disabled={snapshot?.phase==='scanning'} onClick={refresh}>{snapshot?.phase==='scanning'?'Scanning…':'Refresh Signals'}</button>{snapshot?.phase==='scanning'&&<button type="button" onClick={cancelScan}>Cancel scan</button>}</div></section>
   <section className="sh-card sh-filters" aria-label="Market discovery filters"><div className="sh-family" role="group" aria-label="Contract type filter">{families.map(f=><button key={f.key} type="button" aria-pressed={filters.family===f.key} onClick={()=>change({...filters,family:f.key,contractKey:''})}>{f.label}</button>)}</div>
   <div className="sh-discovery-modes" role="group" aria-label="Discovery mode">{(['strict','balanced','exploratory'] as const).map(m=><button type="button" key={m} aria-pressed={filters.discoveryMode===m} onClick={()=>change({...filters,discoveryMode:m,minStrength:'any'})}><strong>{discoveryLabels[m]}</strong><small>{m==='strict'?'Statistical validation':m==='balanced'?'Positive observed ROI · Paper':'Broad historical ranking · Paper'}</small></button>)}</div><p>{filters.discoveryMode==='strict'?'Requires strict statistical and payout gates.':filters.discoveryMode==='balanced'?'Ranks historical setups with positive discovery and holdout ROI; statistical significance is not required. Paper only.':'Ranks observed setups even when historical ROI is negative. Paper only.'}</p><div className="sh-selects">
    <label>Contract<select value={filters.contractKey} onChange={e=>change({...filters,contractKey:e.target.value})}><option value="">Any selected family</option>{SIGNAL_CONTRACTS.filter(c=>filters.family==='all'||c.family===filters.family).map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
    <label>Markets<select value={filters.marketGroup} onChange={e=>change({...filters,marketGroup:e.target.value as Filters['marketGroup']})}><option value="all">All markets</option><option value="standard">Standard volatility</option><option value="fast">1-second volatility</option></select></label>
    <label>Historical sample<select value={filters.sampleSize} onChange={e=>change({...filters,sampleSize:Number(e.target.value) as Filters['sampleSize']})}>{SIGNAL_SAMPLE_SIZES.map(n=><option key={n} value={n}>{n.toLocaleString()} ticks</option>)}</select></label>
    <label>Minimum evidence<select value={filters.minStrength} onChange={e=>change({...filters,minStrength:e.target.value as Filters['minStrength']})}><option value="any">Any evidence (mode rules apply)</option><option value="moderate">Moderate or strong</option><option value="strong">Strong only</option></select></label>
    <label>Sort by<select value={sort} onChange={e=>setSort(e.target.value as typeof sort)}><option value="conservative">Risk-adjusted ranking</option><option value="roi">Estimated ROI</option><option value="winrate">Historical win rate</option><option value="evidence">Historical evidence</option></select></label>
   </div><p>Changing scan filters clears the previous scan. Select Refresh Signals to apply them.</p></section>
   <section className="sh-scan-status" role="status"><strong>{snapshot?.phase==='idle'||!snapshot?'Ready to scan':snapshot.phase==='error'?'Market connection interrupted':snapshot.message}</strong><span>{snapshot?.phase==='idle'?'Choose filters and refresh.':snapshot?.phase==='error'?snapshot.message:'Payout quotes received: '+(snapshot?.receivedQuotes??0)+' / '+(snapshot?.requestedQuotes??0)}</span>{!authorized&&<span>Connect a verified Deriv account for payout-aware signals. Public ticks remain available.</span>}</section>
   {quoteStatus&&snapshot?.phase!=='idle'&&<section className="sh-card sh-quote-diagnostics" aria-label="Payout coverage diagnostics"><div className="sh-section-heading"><h2>Scan coverage</h2><span className="sh-pill" data-tone={quoteStatus.clock==='synchronized'?'green':'neutral'}>{quoteStatus.clock==='synchronized'?'Clock synchronized':'Clock '+quoteStatus.clock}</span></div><div className="sh-stats"><Stat label="Requested / planned quotes" value={(snapshot?.requestedQuotes??0)+' / '+quoteStatus.planned}/><Stat label="Attempted / received" value={(snapshot?.attemptedQuotes??0)+' / '+(snapshot?.receivedQuotes??0)}/><Stat label="Fresh at evaluation" value={quoteStatus.freshAtEvaluation}/><Stat label="Invalid / failed quotes" value={quoteStatus.invalid+' / '+quoteStatus.failed}/><Stat label="Expired at evaluation" value={quoteStatus.expiredAtEvaluation}/><Stat label="Historical setups / current" value={historicalSetups+' / '+ranked.length}/></div>{quoteStopText&&<p>{quoteStopText}. Unquoted contracts were not assessed for payout-based ROI.</p>}{expiredSetups>0&&<p>{expiredSetups} historical setup(s) now have expired quotes. Refresh to re-evaluate; no stale payouts are used.</p>}<p>Broad scans use bounded, rotating coverage across contract families. Select a specific contract for more complete market coverage.</p></section>}
   {ranked.length>0&&<section aria-label="Featured top ranked signals"><div className="sh-section-heading"><h2><Icon kind="trophy"/>{filters.discoveryMode==='strict'?'Top Ranked Qualifying Signals':'Top Ranked Paper Setups'}</h2><p>Historical observations only — not guaranteed outcomes.</p></div><div className="sh-grid sh-featured">{ranked.slice(0,3).flatMap(s=>{const r=rows.find(x=>x.market.symbol===s.symbol);return r?[renderCard(r,true)]:[];})}</div></section>}
   {snapshot?.phase==='ready'&&!ranked.length&&<section className="sh-card sh-empty"><Icon kind="search"/><h2>{filters.discoveryMode==='strict'?'No qualifying signals right now':'No current paper setups'}</h2><p>{quoteStatus?.clock==='unavailable'?'Server-clock synchronization or verified quote connection is unavailable. Refresh after checking the account connection.':quoteStatus?.freshAtEvaluation===0?'No matching fresh payout quotes were available at evaluation. '+(quoteStopText||'Refresh or narrow the scan.') :historicalSetups>0?'Historical setups exist but their live feed, account connection or quotes are no longer current. Refresh to re-evaluate.':filters.discoveryMode==='strict'?'Strict evidence thresholds were not met. Balanced and Exploratory can display weaker paper setups.':filters.discoveryMode==='balanced'?'No discovery winner met the positive held-out ROI and evidence filters. Exploratory permits negative historical ROI.':'Fresh quotes, sufficient observations and the selected evidence filter are still required.'}</p></section>}
   {rows.length>0&&<section aria-label="All monitored markets"><div className="sh-section-heading"><h2>All Monitored Markets</h2><div className="sh-legend">{(['green','blue','amber','red'] as const).map(t=><span key={t} data-tone={t}><i/>{labels[t]}</span>)}<span data-tone="violet"><i className="sh-entry-key"/>Entry digit</span><span data-tone="violet">▾ Current digit</span></div></div><div className="sh-grid">{ordered.map(r=>renderCard(r))}</div></section>}
   <p className="sh-disclaimer">Historical conditional rates and payout-based ROI are estimates, not reliable future probabilities. Partial quote coverage and repeated scanning can limit the conclusions. No orders are placed by Signal Hub.</p>
   {selected&&<AnalysisDrawer row={selected} signal={selectedSignal} rank={ranking.get(selected.market.symbol)} live={!!scanner?.isLive(selected)} onClose={()=>setDetail(null)} onLoad={handoff}/>} 
  </>}
 </main>;
}
