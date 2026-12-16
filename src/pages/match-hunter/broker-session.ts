import type { AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';
import type { Forecast, PredictionFrame } from './prediction-engine';
import type { PaperConfig } from './paper-session';
import { prospectiveRisk, terminalRisk, validateTakeProfit, type RiskSnapshot } from './paper-risk';
import { acceptRecoveryLoss, emptyRecovery, recordRecovery, type RecoveryState } from './recovery';
import { auditRound, type LegResult, type ConfirmedLeg } from './round-settlement';
import type { QuoteBasis } from './round-preview';
import { ExecutionDiagnostics, diagnosticClock, DIAGNOSTIC_ROUNDS, DIAGNOSTIC_STAKE_CENTS, DIAGNOSTIC_LOSS_CENTS, DIAGNOSTIC_SECONDS, type DiagnosticSnapshot, type DiagnosticRow, type TickTiming } from './execution-diagnostics';

export type Quote=Readonly<{id:string;digit:number;price:number;payout:number}>;
export type Evidence=Readonly<{digit:number;contractId:string|null;roundId:string;state:'buying'|'unconfirmed'|'open'}>;
export type BrokerContract={contract_id?:unknown;underlying_symbol?:unknown;underlying?:unknown;contract_type?:unknown;barrier?:unknown;profit?:unknown;status?:unknown;exit_spot?:unknown;exit_spot_time?:unknown;exit_tick_time?:unknown};
export type TransportDiagnostics={streamStatus:string;settlement:{subscriptionConfirmations:number;statusEventConfirmations:number;lookupConfirmations:number;lookupAttempts:number;unconfirmed:number}|null;budgetStart:unknown;budgetEnd:unknown;cooldowns:readonly {at:number;lastAt:number;observations:number;waitMs:number;minuteUsed:number;hourUsed:number;brokerBackoffMs:number;brokerRetryMs:number}[];brokerRateLimits:readonly unknown[]};
export interface BrokerTransport{
 executionDiagnostics?():TransportDiagnostics;
 accountId:string;kind:'real'|'demo';identity():boolean;canTrade():boolean;acquire():void;release():void;
 preflight(symbol:string,allowed:()=>boolean):Promise<number>;capacity(slots:number):number;
 directBuy(symbol:string,digit:number,stake:number,allowed:()=>boolean):Promise<{id:string;price:number;payout:number}>;
 save(rows:Evidence[]):void;
 classify(error:unknown):'unconfirmed'|'not-purchased';settle(id:string):Promise<BrokerContract>;
 reconcile():Promise<number>;
}
export type BrokerRound=Readonly<{number:number;recoveryAttempt:number;settledAt:number;balanceAfterCents:number;digits:readonly number[];results:readonly LegResult[];status:string;profitCents:number;complete:boolean}>;
export type BrokerState=RiskSnapshot&Readonly<{
 running:boolean;paused:boolean;busy:boolean;reason:string;config:PaperConfig;accountId:string;kind:'real'|'demo';
 balanceReady:boolean;recovery:RecoveryState;rounds:readonly BrokerRound[];journal:readonly string[];
 quoteBasis:QuoteBasis|null;quoteNetCents:number|null;quotePayoutCents:number|null;exposureCents:number;cooldownMs:number;confirmedCount:number;unconfirmedCount:number;
 totalStakeCents:number;totalPayoutCents:number;maxDrawdownCents:number;diagnostics?:DiagnosticSnapshot;
}>;
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
const cents=(v:unknown)=>{if(v===null||v===undefined||v==='')throw Error('Missing settlement amount');const n=Number(v),c=Math.round(n*100);if(!Number.isSafeInteger(c)||Math.abs(n*100-c)>1e-6)throw Error('Invalid settlement amount');return c;};
const epoch=(v:unknown)=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null;};
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
const validModel=(m:string)=>['ensemble','frequency','mean'].includes(m);
export function validateBrokerConfig(c:PaperConfig){
 if(!positive(c.stakeCents)||!positive(c.maxRounds)||c.maxRounds>2000||!validModel(c.model)||!c.symbol)throw Error('Invalid stake, market, model or round limit');
 validateTakeProfit(c);
 for(const n of [c.takeCents,c.lossCents,c.maxStakeCents,c.exposureCents,c.minBalanceCents,c.drawdownLimitCents,c.cycleExposureCents,c.trailingActivationCents,c.trailingDropCents,c.recovery?.targetCents,c.recovery?.lossLimitCents])if(n!==undefined&&!positive(n))throw Error('Risk and recovery amounts must be positive');
 if((c.trailingActivationCents===undefined)!==(c.trailingDropCents===undefined))throw Error('Both trailing settings are required');
 if(c.maxDurationSeconds!==undefined&&(!positive(c.maxDurationSeconds)||c.maxDurationSeconds>86400))throw Error('Invalid session duration');
 if(c.recovery&&((c.recovery.maxAttempts!==null&&(!positive(c.recovery.maxAttempts)||c.recovery.maxAttempts>2000))||!['reset','pause','stop'].includes(c.recovery.action)))throw Error('Invalid recovery limit');
}
export class BrokerSession{
 private state:BrokerState;
 private stopReason='';private lastTick:AnalyzerTick|null=null;private observed:AnalyzerTick|null=null;private expectedEpoch:number|null=null;private ambiguous=false;
 private evidence:Evidence[]=[];private released=false;private baseTarget=0;private pendingTask=false;private watchdog:ReturnType<typeof setInterval>|null=null;
 private lastActivity:number;private evidenceWriteFailed=false;private diagnostics:ExecutionDiagnostics|null=null;
 constructor(private readonly transport:BrokerTransport,config:PaperConfig,private readonly publish:(s:BrokerState)=>void,private readonly now=Date.now,private readonly newRoundId:()=>string=()=>crypto.randomUUID(),diagnosticSampleSize:number|null=null){
  validateBrokerConfig(config);
  if(diagnosticSampleSize!==null){if(transport.kind!=='demo'||config.recovery||config.stakeCents!==DIAGNOSTIC_STAKE_CENTS||config.maxRounds>DIAGNOSTIC_ROUNDS||config.lossCents===undefined||config.lossCents>DIAGNOSTIC_LOSS_CENTS||config.maxDurationSeconds===undefined||config.maxDurationSeconds>DIAGNOSTIC_SECONDS)throw Error('Diagnostics require bounded fixed-stake demo settings');this.diagnostics=new ExecutionDiagnostics(config.symbol,config.model,now(),diagnosticSampleSize);}
  this.lastActivity=now();this.state={config:{...config,recovery:config.recovery?{...config.recovery}:undefined},accountId:transport.accountId,kind:transport.kind,running:true,paused:false,busy:true,reason:'Verifying broker account',startedAt:now(),balanceReady:false,balanceCents:0,peakCents:0,profitCents:0,nextStakeCents:config.stakeCents,wins:0,losses:0,recovery:emptyRecovery(),rounds:[],journal:[],quoteBasis:null,quoteNetCents:null,quotePayoutCents:null,exposureCents:0,cooldownMs:0,confirmedCount:0,unconfirmedCount:0,totalStakeCents:0,totalPayoutCents:0,maxDrawdownCents:0,diagnostics:this.diagnostics?.snapshot()};
 }
 snapshot(){return this.state;}
 private set(p:Partial<BrokerState>){this.state={...this.state,...p,diagnostics:this.diagnostics?.snapshot()};this.publish(this.state);}
 private log(reason:string){this.set({journal:[...this.state.journal,reason].slice(-200)});}
 private finish(){if(this.pendingTask||this.released)return;this.released=true;if(this.watchdog)clearInterval(this.watchdog);this.transport.release();this.set({running:false,paused:false,busy:false,reason:this.stopReason||'Stopped',exposureCents:0});}
 stop(reason='Stopped by user'){if(!this.state.running)return;this.stopReason ||= reason;this.set({paused:false,reason:this.stopReason+(this.pendingTask?' · waiting for confirmations':'')});this.finish();}
 private allowed=()=>!this.stopReason&&this.transport.canTrade()&&this.state.running&&!this.state.paused&&!this.timeExpired();
 private timeExpired(){const d=this.state.config.maxDurationSeconds;return d!==undefined&&this.state.startedAt!==null&&this.now()-this.state.startedAt>=d*1000;}
 async start(){
  this.pendingTask=true;
  try{
   this.transport.acquire();
   this.watchdog=setInterval(()=>this.check(),500);
   const balance=await this.transport.preflight(this.state.config.symbol,this.allowed);
   if(!this.allowed())throw Error('Account or session changed during preflight');
   if(!Number.isSafeInteger(balance)||balance<0)throw Error('Invalid broker balance');
   this.set({balanceReady:true,balanceCents:balance,peakCents:balance,busy:false,reason:'Waiting for fresh forecast'});
   this.log('Verified '+this.state.kind+' USD account '+this.state.accountId);
  }catch(e){this.stop(message(e));}finally{this.pendingTask=false;if(this.stopReason)this.finish();}
 }
 check(){
  if(!this.state.running)return;
  if(!this.transport.canTrade())this.stop('Account or connection changed');
  else if(this.timeExpired())this.stop('Session time limit reached');
  else if(!this.state.paused&&this.now()-this.lastActivity>12000)this.stop('Market feed interrupted');
  else if(!this.state.busy&&!this.state.paused){const ms=this.transport.capacity(3);if(ms!==this.state.cooldownMs)this.set({cooldownMs:ms});}
 }
 resume(){
  if(!this.state.paused||this.stopReason)return;
  const stop=terminalRisk(this.state.config,this.state,this.now());if(stop){this.stop(stop);return;}
  this.baseTarget=0;this.set({paused:false,recovery:acceptRecoveryLoss(this.state.recovery),nextStakeCents:this.state.config.stakeCents,reason:'Resumed; prior cycle loss accepted'});this.log(this.state.reason);
 }
 onTick(tick:AnalyzerTick,frame:PredictionFrame,timing:TickTiming={receivedAt:diagnosticClock(),predictionMs:NaN}){
  if(!this.state.running||tick.id===this.lastTick?.id)return;
  if(!tick.id.startsWith(this.state.config.symbol+':')){this.stop('Market changed');return;}
  this.lastActivity=this.now();this.lastTick=tick;
  if(this.expectedEpoch===tick.epoch){if(this.observed)this.ambiguous=true;else this.observed=tick;}
  this.diagnostics?.observe(tick,timing.receivedAt);
  const candidate=frame.upcoming;
  const forecast=candidate&&candidate.sourceId===tick.id&&candidate.model===this.state.config.model&&candidate.symbol===this.state.config.symbol&&candidate.digits.length===3&&new Set(candidate.digits).size===3&&candidate.digits.every(d=>Number.isInteger(d)&&d>=0&&d<=9)?candidate:null;
  const record=(status:Parameters<ExecutionDiagnostics['record']>[3],reason='')=>this.diagnostics?.record(tick,forecast,timing,status,reason)??null;
  if(!this.state.balanceReady||!this.allowed())return;
  if(this.diagnostics?.full){this.stop('Diagnostic observation limit reached');return;}
  if(this.pendingTask){if(this.diagnostics){record(this.diagnostics.busyStatus);this.set({});}return;}
  if(!forecast){if(this.diagnostics){record('no-forecast');this.set({});}return;}
  const risk=prospectiveRisk(this.state.config,this.state,this.now());if(risk){record('risk-blocked',risk);this.stop(risk.replace('virtual ','broker '));return;}
  const wait=this.transport.capacity(3);if(wait>0){record('cooldown');this.set({cooldownMs:wait,reason:'API cooldown · waiting for fresh signal'});return;}
  const row=record('not-attempted');
  this.pendingTask=true;this.set({busy:true,cooldownMs:0,reason:'Preparing three direct purchases',quoteNetCents:null,quotePayoutCents:null});
  void this.round(forecast,row).catch(e=>this.stop(message(e))).finally(()=>{this.pendingTask=false;this.diagnostics?.finish(diagnosticClock(),this.stopReason||'Round ended without verified audit',!this.stopReason&&!this.state.paused);if(this.stopReason)this.finish();else this.set({busy:false,exposureCents:0,reason:this.state.paused?this.state.reason:'Waiting for fresh forecast'});});
 }
 private async round(f:Forecast,row:DiagnosticRow|null){
  const c=this.state.config,stake=this.state.nextStakeCents,roundId=this.newRoundId(),cadence=/^1HZ\d+V$/.test(f.symbol)?1:2;
  // Never queue an order past its source tick. Wall-clock age is bounded as
  // well as observation identity. Same-tick execution is not atomic.
  const fresh=()=>this.allowed()&&this.lastTick?.id===f.sourceId&&this.now()<f.sourceEpoch*1000+cadence*1000;
  if(!fresh()){if(row)row.status='stale';return;}
  const orders=f.digits.map(digit=>({digit,price:stake}));
  const cost=stake*3,loss=this.state.recovery.lossCents;
  if(!positive(cost)||this.transport.capacity(3)>0||!fresh()){if(row)row.status=!fresh()?'stale':'cooldown';return;}
  this.expectedEpoch=f.sourceEpoch+cadence;this.observed=null;this.ambiguous=false;
  this.evidence=orders.map(q=>({digit:q.digit,roundId,contractId:null,state:'buying'}));this.transport.save(this.evidence);
  this.set({exposureCents:cost,reason:'Purchasing three digit contracts directly'});
  const updateEvidence=(digit:number,entry:Evidence|null)=>{this.evidence=this.evidence.filter(e=>e.digit!==digit);if(entry)this.evidence.push(entry);try{this.transport.save(this.evidence);}catch{this.evidenceWriteFailed=true;this.stop('Could not persist purchase evidence; check account statement');}};
  this.diagnostics?.begin(row,diagnosticClock());
  const buys=await Promise.all(orders.map(async (q,index)=>{
   try{
    const b=await this.transport.directBuy(f.symbol,q.digit,q.price,fresh);
    this.diagnostics?.reply(index,diagnosticClock(),'confirmed');
    updateEvidence(q.digit,{digit:q.digit,roundId,contractId:b.id,state:'open'});
    return {q,b,state:'open' as const};
   }catch(e){
    const id=(e as {contractId?:string})?.contractId??null;
    const state=id?'unconfirmed':this.transport.classify(e);
    this.diagnostics?.reply(index,diagnosticClock(),state);
    updateEvidence(q.digit,state==='unconfirmed'?{digit:q.digit,roundId,contractId:id,state:'unconfirmed'}:null);
    return {q,b:null,state};
   }
  }));
  this.diagnostics?.settling();
  this.set({reason:'Reconciling broker settlements'});
  const ids=buys.flatMap(x=>x.b?[x.b.id]:[]);
  if(new Set(ids).size!==ids.length)throw Error('Duplicate broker contract IDs; check account statement');
  const results:LegResult[]=await Promise.all(buys.map(async x=>{
   if(!x.b)return {digit:x.q.digit,state:x.state==='not-purchased'?'not-purchased':'unconfirmed'};
   const b=x.b;
   try{
    const s=await this.transport.settle(b.id),status=s.status;
    if(String(s.contract_id)!==b.id||(status!=='won'&&status!=='lost')||(s.underlying_symbol!==undefined&&s.underlying_symbol!==f.symbol)||(s.underlying!==undefined&&s.underlying!==f.symbol)||(s.contract_type!==undefined&&s.contract_type!=='DIGITMATCH')||(s.barrier!==undefined&&Number(s.barrier)!==x.q.digit))throw Error('Settlement identity not verified');
    const profit=cents(s.profit);if(profit < -b.price||status==='won'&&profit<=0||status==='lost'&&profit!==-b.price)throw Error('Unexpected broker settlement profit');
    const leg:ConfirmedLeg={digit:x.q.digit,contractId:b.id,accountId:this.transport.accountId,symbol:f.symbol,priceCents:b.price,profitCents:profit,exitEpoch:epoch(s.exit_spot_time??s.exit_tick_time),exitSpot:s.exit_spot==null?null:String(s.exit_spot),status};
    updateEvidence(x.q.digit,null);return {digit:x.q.digit,state:'settled',leg};
   }catch{updateEvidence(x.q.digit,{digit:x.q.digit,roundId,contractId:b.id,state:'unconfirmed'});return {digit:x.q.digit,state:'unconfirmed'};}
  }));
  const purchases=buys.flatMap(x=>x.b?[x.b]:[]);
  const payout=purchases.length===3?Math.min(...purchases.map(b=>b.payout)):0;
  const net=payout-cost,quoteRatio=net/stake;
  const target=c.recovery?.targetCents??(loss?this.baseTarget:net);
  const validPayout=positive(net)&&purchases.every(b=>b.price===stake&&positive(b.payout));
  if(validPayout)this.set({quoteBasis:{symbol:f.symbol,stakeCents:stake,payoutCents:payout,quotedAt:this.now(),sourceId:f.sourceId},quoteNetCents:net,quotePayoutCents:payout});
  const audit=auditRound(f,this.transport.accountId,results,this.ambiguous?null:this.observed);
  this.expectedEpoch=null;
  const settled=results.flatMap(r=>r.state==='settled'?[r.leg]:[]),profit=settled.reduce((n,l)=>n+l.profitCents,0),balance=this.state.balanceCents+profit,peak=Math.max(this.state.peakCents,balance);
  this.diagnostics?.settled(results,audit.status,profit,diagnosticClock());
  const complete=audit.status==='synchronized',hit=complete&&settled.some(l=>l.status==='won');
  this.set({profitCents:this.state.profitCents+profit,balanceCents:balance,peakCents:peak,maxDrawdownCents:Math.max(this.state.maxDrawdownCents,peak-balance),confirmedCount:this.state.confirmedCount+settled.length,unconfirmedCount:this.evidence.length,totalStakeCents:this.state.totalStakeCents+settled.reduce((n,l)=>n+l.priceCents,0),totalPayoutCents:this.state.totalPayoutCents+settled.reduce((n,l)=>n+l.priceCents+l.profitCents,0),wins:this.state.wins+Number(hit),losses:this.state.losses+Number(complete&&!hit),rounds:[...this.state.rounds,{number:this.state.rounds.length+1,recoveryAttempt:loss>0?this.state.recovery.attempts+1:0,settledAt:this.now(),balanceAfterCents:balance,digits:f.digits,results,status:audit.status,profitCents:profit,complete}]});
  this.log('Round '+this.state.rounds.length+' · '+audit.status+' · confirmed P/L '+(profit/100).toFixed(2));
  if(this.evidenceWriteFailed){this.stop('Purchase evidence storage failed; check broker statement.');return;}
  if(!complete){this.stop('Round '+audit.status+'; no recovery rearm. Check broker statement.');return;}
  if(!validPayout){this.stop('Actual broker payout or stake failed verification; no further purchases');return;}
  if(c.recovery&&loss&&net<loss+target){this.stop('Actual payout below planned recovery target; no further purchases');return;}
  if(c.recovery){
   if(!loss&&!hit)this.baseTarget=target;
   const result=recordRecovery(this.state.recovery,profit,c.recovery);
   const next=result.state.lossCents?Math.max(c.stakeCents,Math.ceil((result.state.lossCents+(c.recovery.targetCents??this.baseTarget))/quoteRatio)):c.stakeCents;
   this.set({recovery:result.state,nextStakeCents:next});
   if(result.state.lossCents>0)this.log('Recovery active · next attempt '+(result.state.attempts+1)+' · next stake '+(next/100).toFixed(2)+' USD per digit · cycle loss '+(result.state.lossCents/100).toFixed(2)+' USD');
   else if(loss>0)this.log('Recovery cycle cleared · base stake restored');
   if(hit&&loss&&profit<loss+target){this.stop('Actual recovery payout did not meet the cycle target');return;}
   const hard=terminalRisk(c,this.state,this.now());if(hard){this.stop(hard);return;}
   if(result.limit){
    if(c.recovery.action==='stop'){this.stop('Recovery limit reached');return;}
    if(c.recovery.action==='pause'){if(!this.stopReason)this.set({paused:true,reason:'Recovery limit reached; accept loss to resume'});return;}
    this.set({recovery:acceptRecoveryLoss(result.state),nextStakeCents:c.stakeCents});this.baseTarget=0;
   }
  }
  const risk=prospectiveRisk(c,this.state,this.now());if(risk)this.stop(risk.replace('virtual ','broker '));
 }
}
