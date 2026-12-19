import type {AnalyzerTick} from '../../features/digit-analyzer/types/digit-analyzer.types';
import type {Forecast,PredictionFrame,PredictionModel} from './prediction-engine';
import {validateBrokerConfig,type BrokerTransport,type Evidence,type BrokerContract,type BrokerState,type BrokerRound,type TransportDiagnostics,type MasterRoundPlan} from './broker-contracts';
import type {PaperConfig} from './paper-session';
import {terminalRisk} from './paper-risk';
import {auditRound,type LegResult} from './round-settlement';
import {DIAGNOSTIC_TICKS,DIAGNOSTIC_ROUNDS,DIAGNOSTIC_STAKE_CENTS,DIAGNOSTIC_LOSS_CENTS,DIAGNOSTIC_SECONDS,diagnosticClock,percentile} from './execution-diagnostics';

import {localRecoveryDebt,localRecoveryDecision,conservativeRatio,normalRecoveryState,normalLocalDecision,type PayoutRatio} from './local-recovery-plan';

type Purchase={id:string;price:number;payout:number};
type Round={id:string;stake:number;debtAtDispatch:number;forecast:Forecast;target:number;observed:AnalyzerTick|null;ambiguous:boolean;buys:Map<number,Purchase>;results:Map<number,LegResult>;local:number|null;actual:number|null;reserved:number;started:number;completed:number|null;targetAt:number|null;targetIndex:number|null;completedIndex:number|null;replyMs:number[];audit:string;settledAt?:number;balanceAfter?:number;recoveryAttempt?:number};
type Opportunity={sourceId:string;sourceEpoch:number;sourceQuote:string;target:number;targetQuote:string|null;digits:readonly number[];attempted:boolean;digit:number|null;ambiguous:boolean;skipReason:string};
export type LocalBrokerReport={transportDiagnostics?:TransportDiagnostics;normalRun?:boolean;baseStakeCents?:number;runConfig?:PaperConfig;startedAt?:number;running:boolean;ready:boolean;reason:string;symbol:string;model:PredictionModel;sampleSize:number|null;accountId:string;kind:'demo'|'real';recoveryEnabled:boolean;nextStakeCents:number|null;nextStakeReason:string;observations:number;eligible:number;attempted:number;purchases:number;settled:number;skippedBuy:number;skippedCooldown:number;skippedStale:number;skippedRisk:number;pending:number;peakPending:number;profitCents:number;reservedCents:number;provisionalDebtCents:number;conflicts:number;falseWins:number;falseLosses:number;corrections:number;maxCorrectionDelayMs:number;maxCorrectionDelayTicks:number;buyReplyMedianMs:number|null;buyReplyP95Ms:number|null;settlementMedianMs:number|null;settlementP95Ms:number|null;skippedHits:number;offTarget:number;splitTick:number;unresolved:number;opportunities:{sourceEpoch:number;sourceQuote:string;targetEpoch:number;targetQuote:string|null;digits:number[];attempted:boolean;observedDigit:number|null;ambiguous:boolean;status:string;purchases:number;confirmed:number;profitCents:number|null;audit:string}[];rounds:{stakeCents:number;debtAtDispatch:number;sourceEpoch:number;targetEpoch:number;local:number|null;actual:number|null;audit:string;confirmed:number;completedMs:number|null}[]};
const cents=(v:unknown)=>{if(v===null||v===undefined||v==='')throw Error('Missing amount');const n=Number(v),c=Math.round(n*100);if(!Number.isSafeInteger(c)||Math.abs(n*100-c)>1e-6)throw Error('Invalid amount');return c;};
const epoch=(v:unknown)=>{const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null;};
const reason=(e:unknown)=>e instanceof Error?e.message:String(e);
/** Single local-first broker engine. Normal runs support verified real and
 * demo accounts; bounded standalone diagnostics remain Demo-only.
 * Provisional outcomes guide recovery, never spendable balance or reported P/L.
 */
export class LocalBrokerSession{
 private readonly kind:'demo'|'real';
 private rows:Round[]=[];private payoutRatio:PayoutRatio|null=null;private quoteAt=0;private peak=0;private maxDrawdown=0;private journal:string[]=[];private opportunities:Opportunity[]=[];private tickIndex=0;private evidence:Evidence[]=[];private ids=new Set<string>();
 private stopped='';private running=true;private ready=false;private buying=false;private released=false;private acquired=false;private starting=true;private tasks=0;
 private last:AnalyzerTick|null=null;private lastActivity:number;private started:number;private balance=0;private profit=0;private reserved=0;private watchdog:ReturnType<typeof setInterval>|null=null;
 private cooldownMs=0;private observations=0;private eligible=0;private purchases=0;private settled=0;private skippedBuy=0;private skippedCooldown=0;private skippedStale=0;private skippedRisk=0;private peakPending=0;private sequence=0;
 constructor(private readonly transport:BrokerTransport,private readonly symbol:string,private readonly model:PredictionModel,private readonly publish:(r:LocalBrokerReport)=>void,private readonly now=Date.now,private readonly clock=diagnosticClock,private readonly id:()=>string=()=>crypto.randomUUID(),private readonly sampleSize:number|null=null,private readonly recoveryEnabled=false,private readonly normalConfig?:PaperConfig){
  if(!['demo','real'].includes(transport.kind)||(!normalConfig&&transport.kind!=='demo')||!symbol||!['ensemble','frequency','mean'].includes(model))throw Error('Standalone diagnostics require a Demo account; normal runs require a verified broker account and valid market/model');
  this.kind=transport.kind;
  if(normalConfig){validateBrokerConfig(normalConfig);if(normalConfig.symbol!==symbol||normalConfig.model!==model||!!normalConfig.recovery!==recoveryEnabled)throw Error('Local run settings mismatch');if(normalConfig.recovery&&(normalConfig.recovery.maxAttempts!==null||normalConfig.recovery.lossLimitCents!==undefined)&&normalConfig.recovery.action!=='stop')throw Error('Local-first recovery limits currently support Stop only. Choose Stop, or use unlimited attempts without a cycle loss limit.');}
  this.started=this.lastActivity=now();
 }
 private riskState(){
  const config=this.normalConfig!;
  const complete=this.rows.filter(r=>r.actual!==null);
  return {wins:complete.filter(r=>r.actual!>0).length,losses:complete.filter(r=>r.actual!<=0).length,profitCents:this.profit,balanceCents:this.balance+this.profit,peakCents:this.peak,nextStakeCents:config.stakeCents,recovery:normalRecoveryState(this.rows,config),startedAt:this.started};
 }
 private decision(){
  const debt=localRecoveryDebt(this.rows);
  return this.normalConfig?normalLocalDecision(this.normalConfig,this.riskState(),this.payoutRatio,this.reserved,this.now()):this.recoveryEnabled?localRecoveryDecision(debt,this.payoutRatio,this.balance,this.profit,this.reserved):{stakeCents:DIAGNOSTIC_STAKE_CENTS,debtCents:debt,reason:'Fixed stake'};
 }
 /** Adapter for the existing financial summary, transaction and journal UI. */
 normalState():BrokerState{
  const config=this.normalConfig;if(!config)throw Error('Not a normal local run');
  const risk=this.riskState(),next=this.decision();
  const rounds:BrokerRound[]=this.rows.flatMap((r,i)=>r.completed===null?[]:[{number:i+1,recoveryAttempt:r.recoveryAttempt??0,settledAt:r.settledAt??this.now(),balanceAfterCents:r.balanceAfter??risk.balanceCents,digits:r.forecast.digits,results:[...r.results.values()],status:r.audit,profitCents:[...r.results.values()].reduce((n,l)=>n+(l.state==='settled'?l.leg.profitCents:0),0),complete:r.actual!==null&&r.audit==='synchronized'}]);
  const legs=this.rows.flatMap(r=>[...r.results.values()].flatMap(l=>l.state==='settled'?[l.leg]:[]));
  const ratio=this.payoutRatio;
  return {...risk,config,accountId:this.transport.accountId,kind:this.kind,running:this.running,paused:false,busy:this.buying,reason:this.stopped?this.stopped+(this.tasks?' · waiting for confirmations':''):(this.ready?'Engine B · local-first execution':'Verifying '+this.kind+' account'),balanceReady:this.ready,nextStakeCents:next.stakeCents??0,rounds,journal:[...this.journal],quoteBasis:ratio?{symbol:this.symbol,stakeCents:ratio.stakeCents,payoutCents:ratio.netCents+3*ratio.stakeCents,quotedAt:this.quoteAt,sourceId:this.rows[this.rows.length-1]?.forecast.sourceId??''}:null,quoteNetCents:null,quotePayoutCents:null,exposureCents:this.reserved,cooldownMs:this.cooldownMs,confirmedCount:this.settled,unconfirmedCount:this.evidence.filter(e=>e.state==='unconfirmed').length,totalStakeCents:legs.reduce((n,l)=>n+l.priceCents,0),totalPayoutCents:legs.reduce((n,l)=>n+l.priceCents+l.profitCents,0),maxDrawdownCents:this.maxDrawdown};
 }
 snapshot():LocalBrokerReport{
  const matched=this.rows.filter(r=>r.local!==null&&r.actual!==null);
  const late=matched.filter(r=>r.local!==r.actual&&r.targetAt!==null&&r.completed!==null&&r.completed>=r.targetAt);
  const replies=this.rows.flatMap(r=>r.replyMs),settlements=this.rows.flatMap(r=>r.completed!==null&&r.targetAt!==null&&!r.ambiguous&&r.actual!==null?[r.completed-r.targetAt]:[]);
  const debt=localRecoveryDebt(this.rows);
  const next=this.decision(),bySource=new Map(this.rows.map(r=>[r.forecast.sourceId,r]));
  return {transportDiagnostics:this.transport.executionDiagnostics?.(),normalRun:!!this.normalConfig,baseStakeCents:this.normalConfig?.stakeCents??DIAGNOSTIC_STAKE_CENTS,runConfig:this.normalConfig,startedAt:this.started,running:this.running,ready:this.ready,reason:this.stopped||(this.ready?'Collecting local '+this.kind+' execution':'Verifying '+this.kind+' account'),symbol:this.symbol,model:this.model,sampleSize:this.sampleSize,accountId:this.transport.accountId,kind:this.kind,recoveryEnabled:this.recoveryEnabled,nextStakeCents:next.stakeCents,nextStakeReason:next.reason,observations:this.observations,eligible:this.eligible,attempted:this.rows.length,purchases:this.purchases,settled:this.settled,skippedBuy:this.skippedBuy,skippedCooldown:this.skippedCooldown,skippedStale:this.skippedStale,skippedRisk:this.skippedRisk,pending:this.rows.filter(r=>r.completed===null).length,peakPending:this.peakPending,profitCents:this.profit,reservedCents:this.reserved,provisionalDebtCents:debt,conflicts:matched.filter(r=>r.local!==r.actual).length,falseWins:matched.filter(r=>r.local!>0&&r.actual!<=0).length,falseLosses:matched.filter(r=>r.local!<0&&r.actual!>0).length,corrections:matched.filter(r=>r.local!==r.actual).length,maxCorrectionDelayMs:Math.max(0,...late.map(r=>r.completed!-r.targetAt!)),maxCorrectionDelayTicks:Math.max(0,...late.map(r=>r.completedIndex!-r.targetIndex!)),buyReplyMedianMs:percentile(replies,.5),buyReplyP95Ms:percentile(replies,.95),settlementMedianMs:percentile(settlements,.5),settlementP95Ms:percentile(settlements,.95),skippedHits:this.opportunities.filter(r=>!r.attempted&&!r.ambiguous&&r.digit!==null&&r.digits.includes(r.digit)).length,offTarget:this.rows.filter(r=>r.audit==='off-target').length,splitTick:this.rows.filter(r=>r.audit==='split-tick').length,unresolved:this.evidence.length,opportunities:this.opportunities.map(o=>{const r=bySource.get(o.sourceId);return {sourceEpoch:o.sourceEpoch,sourceQuote:o.sourceQuote,targetEpoch:o.target,targetQuote:o.targetQuote,digits:[...o.digits],attempted:o.attempted,observedDigit:o.digit,ambiguous:o.ambiguous,status:o.attempted?'attempted':o.skipReason,purchases:r?.buys.size??0,confirmed:r?[...r.results.values()].filter(l=>l.state==='settled').length:0,profitCents:r?.actual??null,audit:r?.audit??''};}),rounds:this.rows.map(r=>({stakeCents:r.stake,debtAtDispatch:r.debtAtDispatch,sourceEpoch:r.forecast.sourceEpoch,targetEpoch:r.target,local:r.local,actual:r.actual,audit:r.audit,confirmed:[...r.results.values()].filter(l=>l.state==='settled').length,completedMs:r.completed===null?null:r.completed-r.started}))};
 }
 private emit(){this.publish(this.snapshot());}
 private allowed=()=>this.running&&!this.stopped&&this.transport.kind===this.kind&&this.transport.identity()&&this.transport.canTrade()&&(this.normalConfig?(this.normalConfig.maxDurationSeconds===undefined||this.now()-this.started<this.normalConfig.maxDurationSeconds*1000):this.now()-this.started<DIAGNOSTIC_SECONDS*1000);
 private finish(){if(!this.stopped||this.starting||this.tasks||this.released)return;this.released=true;this.running=false;if(this.watchdog)clearInterval(this.watchdog);if(this.acquired){this.acquired=false;this.transport.release();}this.emit();}
 stop(why='Stopped by user'){this.stopped ||= why;this.emit();this.finish();}
 async start(){try{this.transport.acquire();this.acquired=true;this.watchdog=setInterval(()=>{if(!this.allowed())this.stop('Session limit or account changed');else if(this.now()-this.lastActivity>12000)this.stop('Market feed interrupted');},500);const b=await this.transport.preflight(this.symbol,this.allowed);if(!this.allowed()||!Number.isSafeInteger(b)||b<0)throw Error('Broker balance or identity not verified');this.balance=b;this.peak=b;this.ready=true;this.emit();}catch(e){this.stop(reason(e));}finally{this.starting=false;this.finish();}}
 private persist(){try{this.transport.save(this.evidence);return true;}catch{this.stop('Purchase evidence could not be saved; check broker statement');return false;}}
 private update(r:Round,digit:number,entry:Evidence|null){const previous=this.evidence.find(e=>e.roundId===r.id&&e.digit===digit);this.evidence=this.evidence.filter(e=>e.roundId!==r.id||e.digit!==digit);if(entry)this.evidence.push({...entry,...(previous?.operationId?{operationId:previous.operationId}:{})});this.persist();}
 private local(r:Round){if(this.transport.simulated)return;if(!r.ambiguous&&r.observed&&r.buys.size===3){r.local=[...r.buys].reduce((n,[d,b])=>n+(d===r.observed!.digit?b.payout:0)-b.price,0);}else r.local=null;}
 onTick(tick:AnalyzerTick,frame:PredictionFrame){
  if(!this.running||tick.id===this.last?.id)return;
  if(!tick.id.startsWith(this.symbol+':')){this.stop('Market changed');return;}
  this.last=tick;this.lastActivity=this.now();this.tickIndex++;
  for(const o of this.opportunities)if(o.target===tick.epoch){if(o.digit!==null){o.ambiguous=true;o.targetQuote=null;}else {o.digit=tick.digit;o.targetQuote=tick.quote;}}
  for(const r of this.rows)if(r.target===tick.epoch){if(r.observed)r.ambiguous=true;else {r.observed=tick;r.targetAt=this.clock();r.targetIndex=this.tickIndex;}this.local(r);}
  if(!this.ready||!this.allowed()){this.emit();return;}
  if(this.normalConfig){const terminal=terminalRisk(this.normalConfig,this.riskState(),this.now());if(terminal||this.rows.length>=this.normalConfig.maxRounds){this.stop(terminal??'Maximum rounds reached');return;}}else if(this.observations>=DIAGNOSTIC_TICKS||this.rows.length>=DIAGNOSTIC_ROUNDS){this.stop('Diagnostic observation or round limit reached');return;}
  this.observations++;
  const f=frame.upcoming;
  if(!f||f.sourceId!==tick.id||f.sourceEpoch!==tick.epoch||f.symbol!==this.symbol||f.model!==this.model||f.digits.length!==3||new Set(f.digits).size!==3||f.digits.some(d=>!Number.isInteger(d)||d<0||d>9)){this.emit();return;}
  this.eligible++;
  const cadence=/^1HZ\d+V$/.test(this.symbol)?1:2;
  const opportunity:Opportunity={sourceId:f.sourceId,sourceEpoch:f.sourceEpoch,sourceQuote:tick.quote,target:f.sourceEpoch+cadence,targetQuote:null,digits:f.digits,attempted:false,digit:null,ambiguous:false,skipReason:'not-attempted'};this.opportunities.push(opportunity);
  const fresh=()=>this.allowed()&&this.last?.id===f.sourceId&&this.now()<(f.sourceEpoch+cadence)*1000;
  if(this.buying||(this.transport.simulated&&this.tasks>0)){opportunity.skipReason='busy-buy';this.skippedBuy++;this.emit();return;}
  if(!fresh()){opportunity.skipReason='stale';this.skippedStale++;this.emit();return;}
  this.cooldownMs=this.transport.capacity(3);if(this.cooldownMs>0){opportunity.skipReason='cooldown';this.skippedCooldown++;this.emit();return;}
  const decision=this.decision();
  const debt=decision.debtCents;
  if(decision.stakeCents===null){opportunity.skipReason='risk-blocked';this.skippedRisk++;if(this.normalConfig&&this.tasks&&/balance|exposure|stop loss|drawdown|trailing/i.test(decision.reason)){this.emit();return;}this.stop(decision.reason);return;}
  const stake=decision.stakeCents,cost=3*stake;
  if(this.balance+this.profit-this.reserved<cost||(!this.normalConfig&&this.profit-this.reserved-cost< -DIAGNOSTIC_LOSS_CENTS)){opportunity.skipReason='risk-blocked';this.skippedRisk++;this.emit();return;}
  let plan:MasterRoundPlan|null;
  try{plan=this.transport.prepareMasterRound?.(this.symbol,f.digits,stake,tick,fresh)??null;}
  catch(e){if((e as {staleSignal?:boolean})?.staleSignal===true){opportunity.skipReason='stale';this.skippedStale++;this.emit();return;}this.stop(reason(e));return;}
  const r:Round={id:this.id()+':'+(++this.sequence),stake,debtAtDispatch:debt,forecast:f,target:f.sourceEpoch+cadence,observed:null,ambiguous:false,buys:new Map(),results:new Map(),local:null,actual:null,reserved:cost,started:this.clock(),completed:null,targetAt:null,targetIndex:null,completedIndex:null,replyMs:[],audit:'',recoveryAttempt:this.normalConfig&&debt>0?this.riskState().recovery.attempts+1:0};
  opportunity.attempted=true;
  this.rows.push(r);this.journal.push((plan?'Prepared master round ':'Dispatched round ')+this.rows.length+' · '+(stake/100).toFixed(2)+' USD per digit');if(this.journal.length>200)this.journal.shift();this.reserved+=cost;this.buying=true;this.tasks++;this.peakPending=Math.max(this.peakPending,this.rows.filter(x=>x.completed===null).length);
  this.evidence.push(...f.digits.map(digit=>({digit,roundId:r.id,contractId:null,state:'buying' as const,...(plan?{operationId:plan.orders.find(o=>o.digit===digit)!.operationId}:{})})));
  if(!this.persist()){this.buying=false;this.tasks--;this.finish();return;}
  this.emit();
  void this.execute(r,fresh,opportunity,plan).catch(e=>this.stop(reason(e))).finally(()=>{this.tasks--;this.emit();this.finish();});
 }
 private async execute(r:Round,fresh:()=>boolean,opportunity:Opportunity,plan:MasterRoundPlan|null){
  const stake=r.stake;
  const skipUnsent=()=>{
   this.evidence=this.evidence.filter(e=>e.roundId!==r.id);
   this.reserved-=r.reserved;r.reserved=0;
   this.rows=this.rows.filter(row=>row!==r);opportunity.attempted=false;opportunity.skipReason='stale';this.skippedStale++;this.journal.push('Master round skipped: entry expired or request budget unavailable');if(this.journal.length>200)this.journal.shift();
   this.persist();this.buying=false;this.emit();
  };
  if(plan){try{plan.start();}catch(e){if((e as {staleSignal?:boolean})?.staleSignal===true){skipUnsent();return;}this.buying=false;throw e;}}
  let staleCount=0;
  try{
   await Promise.all(r.forecast.digits.map(async digit=>{
    try{const b=plan?await plan.orders.find(o=>o.digit===digit)!.send():await this.transport.directBuy(this.symbol,digit,stake,fresh);if(!/^\d+$/.test(b.id)||!Number.isSafeInteger(Number(b.id))||Number(b.id)<=0||this.ids.has(b.id)||b.price!==stake||!Number.isSafeInteger(b.payout)||b.payout<=stake)throw Object.assign(Error('Invalid or duplicate purchase acknowledgement'),{contractId:b.id});this.ids.add(b.id);r.buys.set(digit,b);r.replyMs.push(this.clock()-r.started);this.purchases++;this.update(r,digit,{digit,roundId:r.id,contractId:b.id,state:'open'});}
    catch(e){const id=(e as {contractId?:string})?.contractId??null;const unknown=!!id||this.transport.classify(e)==='unconfirmed';r.results.set(digit,{digit,state:unknown?'unconfirmed':'not-purchased'});this.update(r,digit,unknown?{digit,roundId:r.id,contractId:id,state:'unconfirmed'}:null);if(!unknown){r.reserved-=stake;this.reserved-=stake;}if(plan&&!unknown&&(e as {staleSignal?:boolean})?.staleSignal===true)staleCount++;else this.stop('Incomplete or uncertain purchase; reconcile outstanding broker contracts');}
   }));
  }finally{this.buying=false;if(r.buys.size===3){const purchases=[...r.buys.values()];if(this.recoveryEnabled&&Math.min(...purchases.map(b=>b.payout))<=3*stake)this.stop('Acknowledged payout cannot recover the three-leg stake');else {this.payoutRatio=conservativeRatio(this.payoutRatio,purchases);this.quoteAt=this.now();}}this.local(r);this.emit();}
  if(plan&&staleCount===3){skipUnsent();return;}
  if(plan&&staleCount>0)this.stop('Incomplete master round; reconcile outstanding broker contracts');
  await Promise.all([...r.buys].map(async ([digit,b])=>{
   try{const s:BrokerContract=await this.transport.settle(b.id),status=s.status;
    if(String(s.contract_id)!==b.id||(status!=='won'&&status!=='lost')||(s.underlying_symbol!==undefined&&s.underlying_symbol!==this.symbol)||(s.underlying!==undefined&&s.underlying!==this.symbol)||(s.contract_type!==undefined&&s.contract_type!=='DIGITMATCH')||(s.barrier!==undefined&&Number(s.barrier)!==digit))throw Error('Settlement identity not verified');
    const p=cents(s.profit);if(status==='won'?p<=0:p!==-b.price)throw Error('Invalid settlement profit');
    r.results.set(digit,{digit,state:'settled',leg:{digit,contractId:b.id,accountId:this.transport.accountId,symbol:this.symbol,priceCents:b.price,profitCents:p,status,exitEpoch:epoch(s.exit_spot_time??s.exit_tick_time),exitSpot:s.exit_spot==null?null:String(s.exit_spot)}});
    this.profit+=p;this.peak=Math.max(this.peak,this.balance+this.profit);this.maxDrawdown=Math.max(this.maxDrawdown,this.peak-this.balance-this.profit);this.settled++;r.reserved-=stake;this.reserved-=stake;this.update(r,digit,null);this.emit();
   }catch{r.results.set(digit,{digit,state:'unconfirmed'});this.update(r,digit,{digit,roundId:r.id,contractId:b.id,state:'unconfirmed'});this.stop('Settlement unverified; reconcile outstanding broker contracts');}
  }));
  const results=[...r.results.values()];
  const audit=auditRound(r.forecast,this.transport.accountId,results,r.ambiguous?null:r.observed);
  r.audit=audit.status;r.actual=audit.completeProfitCents;r.completed=this.clock();r.completedIndex=this.tickIndex;r.settledAt=this.now();r.balanceAfter=this.balance+this.profit;this.journal.push('Round '+(this.rows.indexOf(r)+1)+' · '+r.audit+' · '+(r.actual===null?'unverified':(r.actual/100).toFixed(2)+' USD'));if(this.journal.length>200)this.journal.shift();this.emit();
  // A verified outcome mismatch is diagnostic evidence, not a stop reason.
  if(r.actual===null)this.stop('Incomplete round evidence');
  else if(this.normalConfig){const terminal=terminalRisk(this.normalConfig,this.riskState(),this.now());if(terminal||this.rows.length>=this.normalConfig.maxRounds)this.stop(terminal??'Maximum rounds reached');}else if(this.observations>=DIAGNOSTIC_TICKS||this.rows.length>=DIAGNOSTIC_ROUNDS)this.stop('Diagnostic observation or round limit reached');
 }
}

