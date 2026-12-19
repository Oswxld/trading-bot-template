import type { AnalyzerMarket,AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';
import PublicMarketDataClient from '../../features/digit-analyzer/services/public-market-data-client';
import { fetchSyntheticMarketCatalog } from '../../features/digit-analyzer/services/market-catalog';
import { LiveTickStream } from '../../features/digit-analyzer/services/live-tick-stream';
import { normalizeHistoricalTicks } from '../../features/digit-analyzer/utils/normalize-history';
import { SIGNAL_CONTRACTS,SIGNAL_SAMPLE_SIZES,scoreMarketSignals,rankQualifiedSignals,quoteFor,type SignalContract,type SignalQuote,type SignalScanConfig,type SignalScanResult,type ValidatedSignal } from './signal-scoring';

export const MAX_SCAN_MARKETS=16,MAX_SCAN_QUOTES=60,SCAN_BUDGET_MS=75000;
const HISTORY_BUDGET_MS=35000,QUOTE_BUDGET_MS=40000,CLOCK_RESERVE_MS=6000;
export type ScanPreferences=Omit<SignalScanConfig,'now'|'plannedMarkets'> & Readonly<{symbols?:readonly string[];marketGroup?:'standard'|'fast'}>;
export type BrokerClock=Readonly<{epochMs:number;at:number;uncertainty:number}>;
export type ReadOnlyQuotePort=Readonly<{
 currency:string;source:SignalQuote['source'];valid:()=>boolean;
 clock:(allowed:()=>boolean)=>Promise<BrokerClock>;
 quote:(symbol:string,contract:SignalContract,stake:number,allowed:()=>boolean)=>Promise<SignalQuote|null>;
}>;
export type MarketScanRow=Readonly<{market:AnalyzerMarket;ticks:readonly AnalyzerTick[];result:SignalScanResult|null;error:string|null;streaming:boolean;lastLiveAt?:number}>;
export type QuoteStop='not-started'|'complete'|'coverage-cap'|'no-account'|'account-changed'|'cooldown'|'time-budget'|'no-history';
export type QuoteDiagnostics=Readonly<{planned:number;invalid:number;failed:number;freshAtEvaluation:number;expiredAtEvaluation:number;stop:QuoteStop;clock:'pending'|'synchronized'|'unavailable'}>;
export type ScanSnapshot=Readonly<{diagnostics?:QuoteDiagnostics;phase:'idle'|'scanning'|'ready'|'error';rows:readonly MarketScanRow[];plannedMarkets:number;requestedQuotes:number;attemptedQuotes:number;receivedQuotes:number;message:string}>;
const diagnostics=():QuoteDiagnostics=>({planned:0,invalid:0,failed:0,freshAtEvaluation:0,expiredAtEvaluation:0,stop:'not-started',clock:'pending'});
const empty=():ScanSnapshot=>({diagnostics:diagnostics(),phase:'idle',rows:[],plannedMarkets:0,requestedQuotes:0,attemptedQuotes:0,receivedQuotes:0,message:''});
const marketAllowed=(m:AnalyzerMarket)=>m.isOpen===true&&(/^R_(10|25|50|75|100)$/.test(m.symbol)||/^1HZ\d+V$/.test(m.symbol));
/** Interleave families before exhausting the budget on a single contract
 * list. Explicit filters still constrain every request. Rotation changes only
 * the order of bounded coverage, never eligibility or historical evidence. */
export function prioritizedContracts(contracts:readonly SignalContract[],rotation=0){
 const priority=['under:5','over:4','under:7','over:2','under:3','over:6','under:8','over:1','under:2','over:7','under:6','over:3','under:4','over:5','under:9','over:0','under:1','over:8'];
 const families=['parity','over-under','matches'] as const;
 const groups=families.map(f=>contracts.filter(c=>c.family===f).sort((a,b)=>{
  if(f==='over-under')return priority.indexOf(a.key)-priority.indexOf(b.key);
  if(f==='matches'){const index=(x:SignalContract)=>(x.barrier??0)*2+Number(x.type==='DIGITMATCH');return index(a)-index(b);}
  return a.key.localeCompare(b.key);
 }));
 const rotate=<T,>(items:readonly T[],offset:number)=>items.length?Array.from({length:items.length},(_,i)=>items[(i+offset)%items.length]):[];
 const orderedGroups=rotate(groups,rotation%families.length).map(g=>rotate(g,Math.floor(rotation/families.length)));
 return Array.from({length:Math.max(0,...orderedGroups.map(g=>g.length))},(_,i)=>orderedGroups.flatMap(g=>g[i]?[g[i]]:[])).flat();
}
export function freezeScanPlan(catalog:readonly AnalyzerMarket[],preferences:ScanPreferences,rotation=0){
 const p=Object.freeze({...preferences,symbols:preferences.symbols?Object.freeze([...preferences.symbols]):undefined});
 if(!SIGNAL_SAMPLE_SIZES.includes(p.sampleSize)||p.symbols?.some(s=>!/^\w{2,30}$/.test(s)))throw Error('Invalid scan plan');
 const markets=[...new Map(catalog.filter(m=>marketAllowed(m)&&(!p.symbols||p.symbols.includes(m.symbol))&&(!p.marketGroup||(p.marketGroup==='fast')===m.symbol.startsWith('1HZ'))).map(m=>[m.symbol,Object.freeze({...m})])).values()].sort((a,b)=>a.symbol.localeCompare(b.symbol));
 if(markets.length>MAX_SCAN_MARKETS)throw Error('Select no more than '+MAX_SCAN_MARKETS+' open markets');
 const contracts=SIGNAL_CONTRACTS.filter(c=>(!p.family||c.family===p.family)&&(!p.contractKey||c.key===p.contractKey));
 if(!contracts.length)throw Error('No supported contracts match the scan');
 // Deterministic interleaving preserves market coverage; never pretend unquoted contracts were evaluated.
 const offset=markets.length?rotation%markets.length:0;
 const marketOrder=[...markets.slice(offset),...markets.slice(0,offset)];
 const quoteTasks=prioritizedContracts(contracts,rotation).flatMap(contract=>marketOrder.map(m=>({symbol:m.symbol,contract})));
 return {preferences:p,markets,quoteTasks:quoteTasks.slice(0,MAX_SCAN_QUOTES),requestedQuotes:quoteTasks.length};
}
export function freshSignalTick(clock:BrokerClock|null,tick:AnalyzerTick|undefined,now:number){
 if(!clock||!tick||!Number.isFinite(now)||!Number.isFinite(clock.epochMs)||!Number.isFinite(clock.at)||!Number.isFinite(clock.uncertainty)||clock.uncertainty<0||now<clock.at||now-clock.at>180000)return false;
 const age=clock.epochMs+now-clock.at-tick.epoch*1000;
 return age>=-Math.max(1000,clock.uncertainty)&&age<=5000;
}
/** Use the entire server-clock uncertainty interval, not device wall time.
 * A quote that arrives outside the source tick cannot be purchased. */
export function insideEntryWindow(clock:BrokerClock|null,tick:AnalyzerTick,step:1|2,now:number){
 if(!clock||!freshSignalTick(clock,tick,now))return false;
 const estimated=clock.epochMs+now-clock.at,begin=tick.epoch*1000,end=begin+step*1000;
 return estimated-clock.uncertainty>=begin&&estimated+clock.uncertainty<end;
}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);

/** One controller owns one anonymous socket; quotes are separate read-only,
 * account-bound requests. No purchases, authorization, or session execution. */
export class SignalMarketScanner{
 private client:PublicMarketDataClient|null=null;
 private generation=0;
 private rotation=0;
 private state=empty();
 private clock:BrokerClock|null=null;
 private port:ReadOnlyQuotePort|null=null;
 private unsubscribe:(()=>void)|null=null;
 constructor(private readonly publish:(s:ScanSnapshot)=>void=()=>{},private readonly factory:()=>PublicMarketDataClient=()=>new PublicMarketDataClient(),private readonly wall:()=>number=Date.now,private readonly mono:()=>number=()=>performance.now()){}
 snapshot(){return this.state;}
 isLive(row:MarketScanRow){const now=this.mono();return row.streaming&&this.client?.getState()==='live'&&row.lastLiveAt!==undefined&&now>=row.lastLiveAt&&now-row.lastLiveAt<=5000;}
 isFresh(row:MarketScanRow){return this.isLive(row)&&freshSignalTick(this.clock,row.ticks[row.ticks.length-1],this.mono());}
 /** This does not require the scan-only quote port to be idle: the
  * execution controller must hold its own account lock and identity guard. */
 entryCurrent(signal:ValidatedSignal,tick:AnalyzerTick){
  const row=this.state.rows.find(r=>r.market.symbol===signal.symbol);
  return this.state.phase==='ready'&&!!row&&row.result?.signal===signal&&this.isFresh(row)&&row.ticks[row.ticks.length-1]?.id===tick.id&&tick.digit===signal.candidate.entryDigit&&this.wall()>=signal.evaluatedAt&&this.wall()<signal.quoteExpiresAt&&insideEntryWindow(this.clock,tick,signal.symbol.startsWith('1HZ')?1:2,this.mono());
 }
 private set(next:Partial<ScanSnapshot>){this.state={...this.state,...next};this.publish(this.state);}
 private diagnostic(next:Partial<QuoteDiagnostics>){this.set({diagnostics:{...this.state.diagnostics??diagnostics(),...next}});}
 private row(symbol:string,next:Partial<MarketScanRow>){this.set({rows:this.state.rows.map(r=>r.market.symbol===symbol?{...r,...next}:r)});}
 cancel(){
  ++this.generation;this.unsubscribe?.();this.unsubscribe=null;this.client?.dispose();this.client=null;this.clock=null;this.port=null;this.state=empty();this.publish(this.state);
 }
 /** Rankings are dynamic: a quote expiry, stale stream or owner change removes
  * actionability without rewriting the frozen historical evidence. */
 qualified(){
  if(this.state.phase!=='ready'||this.client?.getState()!=='live'||!this.port?.valid())return [];
  const now=this.wall(),mono=this.mono();
  return rankQualifiedSignals(this.state.rows.flatMap(r=>this.isLive(r)&&r.result?.signal&&now>=r.result.signal.evaluatedAt&&now<r.result.signal.quoteExpiresAt&&freshSignalTick(this.clock,r.ticks[r.ticks.length-1],mono)?[r.result]:[]));
 }
 async scan(preferences:ScanPreferences,port:ReadOnlyQuotePort|null=null){
  this.cancel();const generation=this.generation,client=this.factory();this.client=client;this.port=port;
  const p=Object.freeze({...preferences,symbols:preferences.symbols?Object.freeze([...preferences.symbols]):undefined});
  const current=()=>generation===this.generation&&client===this.client;
  const started=this.mono(),end=started+SCAN_BUDGET_MS,historyEnd=started+HISTORY_BUDGET_MS;
  const accountValid=()=>!!port?.valid()&&port.currency===p.currency&&port.source===p.quoteSource;
  const allowed=()=>current()&&this.mono()<end&&accountValid()&&client.getState()==='live';
  const guard=()=>{if(!current())throw Error('Scan cancelled');};
  const quotes:Record<string,Record<string,SignalQuote>>={};
  this.set({phase:'scanning',message:'Discovering open volatility markets'});
  try{
   const catalog=await fetchSyntheticMarketCatalog(client);guard();
   this.unsubscribe=client.onStateChange(state=>{if(current()&&state!=='live'){this.clock=null;this.set({phase:'error',message:'Market feed disconnected',rows:this.state.rows.map(r=>({...r,streaming:false}))});}});
   const plan=freezeScanPlan(catalog,p,this.rotation++);
   this.set({plannedMarkets:plan.markets.length,requestedQuotes:plan.requestedQuotes,diagnostics:{...diagnostics(),planned:plan.quoteTasks.length},rows:plan.markets.map(m=>({market:m,ticks:[],result:null,error:null,streaming:false})),message:plan.markets.length?'Collecting historical ticks and subscribing to live markets':'No explicitly open supported markets'});
   if(!plan.markets.length){this.set({phase:'ready'});return this.state;}
   // One request at a time; separate logical subscriptions on the SAME socket.
   for(const market of plan.markets){
    guard();if(this.mono()>=historyEnd){this.row(market.symbol,{error:'Historical data time budget reached'});continue;}
    if(client.getState()!=='live')throw Error('Market feed disconnected');
    try{
     const reply=await client.request({ticks_history:market.symbol,count:p.sampleSize,end:'latest',style:'ticks'});guard();
     if(reply.subscription){client.close();throw Error('Unexpected historical subscription');}
     const ticks=normalizeHistoricalTicks(reply,market.symbol,p.sampleSize);
     // History is read first. Quote collection cannot consume the history
     // budget; live subscriptions keep these observations current.
     this.row(market.symbol,{ticks});
     const stream=new LiveTickStream(client);
     await stream.subscribe(market.symbol,tick=>{
      if(!current()||client.getState()!=='live')return;
      const row=this.state.rows.find(r=>r.market.symbol===market.symbol);if(!row)return;
      const last=row.ticks[row.ticks.length-1];
      if(last&&tick.epoch<last.epoch)return;
      if(last&&tick.epoch===last.epoch){if(last.quote===tick.quote)this.row(market.symbol,{streaming:true,lastLiveAt:this.mono()});return;}
      this.row(market.symbol,{ticks:[...row.ticks,tick].slice(-p.sampleSize),streaming:true,lastLiveAt:this.mono()});
     });guard();
     this.row(market.symbol,{streaming:client.getState()==='live'});
    }catch(e){guard();this.row(market.symbol,{error:errorText(e),streaming:false});if(client.getState()!=='live')throw e;}
   }
   guard();
   const targets=plan.quoteTasks.filter(task=>this.state.rows.some(r=>r.market.symbol===task.symbol&&r.ticks.length===p.sampleSize&&r.streaming));
   const quoteEnd=Math.min(end-CLOCK_RESERVE_MS,this.mono()+QUOTE_BUDGET_MS);
   const canQuote=()=>allowed()&&this.mono()<quoteEnd;
   let stop:QuoteStop=!accountValid()?'no-account':!targets.length?'no-history':'complete';
   this.set({message:'Collecting fresh indicative payouts'});
   if(stop==='complete'){
    for(const task of targets){
     if(!canQuote()){stop=accountValid()?'time-budget':'account-changed';break;}
     this.set({attemptedQuotes:this.state.attemptedQuotes+1});
     try{
      const q=await port!.quote(task.symbol,task.contract,p.referenceStake,canQuote);
      guard();if(!accountValid()){stop='account-changed';break;}
      const normalized=quoteFor(task.symbol,task.contract.key,q??undefined,{...p,plannedMarkets:plan.markets.length,now:this.wall()});
      if(normalized){(quotes[task.symbol]??={})[task.contract.key]=normalized;this.set({receivedQuotes:this.state.receivedQuotes+1});}
      else this.diagnostic({invalid:(this.state.diagnostics?.invalid??0)+1});
     }catch(e){
      guard();this.diagnostic({failed:(this.state.diagnostics?.failed??0)+1});
      if((e as {overUnderCooldown?:boolean})?.overUnderCooldown){stop='cooldown';break;}
      if(!accountValid()){stop='account-changed';break;}
      if(!canQuote()){stop='time-budget';break;}
     }
    }
    if(stop==='complete'&&plan.quoteTasks.length<plan.requestedQuotes)stop='coverage-cap';
   }
   this.diagnostic({stop});
   if(allowed())try{this.clock=await port!.clock(allowed);guard();}catch{this.clock=null;guard();}
   const clockReady=!!this.clock&&accountValid()&&Number.isFinite(this.clock.epochMs)&&Number.isFinite(this.clock.at)&&Number.isFinite(this.clock.uncertainty)&&this.clock.uncertainty>=0&&this.mono()>=this.clock.at&&this.mono()-this.clock.at<=180000;
   if(!clockReady)this.clock=null;
   this.diagnostic({clock:clockReady?'synchronized':'unavailable'});
   // Freeze the final historical evaluation only after gathering quotes and
   // synchronizing the clock. Quote freshness is checked at evaluation again.
   let fresh=0,expired=0;
   for(const row of this.state.rows){
    guard();if(!row.ticks.length)continue;
    const now=this.wall(),config={...p,plannedMarkets:plan.markets.length,now};
    const stored=quotes[row.market.symbol]??{};
    const valid=Object.fromEntries(Object.entries(stored).filter(([key,q])=>!!quoteFor(row.market.symbol,key,q,config)));
    fresh+=Object.keys(valid).length;expired+=Object.keys(stored).length-Object.keys(valid).length;
    const result=scoreMarketSignals(row.market.symbol,row.ticks,accountValid()?valid:{},config);
    this.row(row.market.symbol,{result});
   }
   this.diagnostic({freshAtEvaluation:accountValid()?fresh:0,expiredAtEvaluation:expired});
   guard();if(client.getState()!=='live')throw Error('Market feed disconnected');
   this.set({phase:'ready',message:'Scan complete · '+(accountValid()?fresh:0)+' fresh quotes at evaluation'});
  }catch(e){if(current()){this.clock=null;this.set({phase:'error',message:errorText(e),rows:this.state.rows.map(r=>({...r,streaming:false}))});client.close();}}
  return this.state;
 }
}
