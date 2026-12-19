import type {AnalyzerTick} from '../../features/digit-analyzer/types/digit-analyzer.types';
import {signalContractWins,type ValidatedSignal} from './signal-scoring';
import type {TraderConfig} from './trader-config';
import {MAX_PAPER_STAKE,emptyRecovery,acceptCycleLoss,nextRecoveryStake,recordRecovery,type RecoveryLedger,type RecoveryRules} from './signal-recovery';
import {terminalRisk,prospectiveRisk} from './signal-risk';
import {PAPER_SIGNAL_SUSPENDED} from './signal-lifecycle';
export type PaperLimits=Readonly<{stake:number;starting:number;maxTrades:number;stopLoss:number|null;maxStake:number|null;maxDrawdown:number|null;minBalance:number|null;takeAmount:number|null;takeWins:number|null;durationMs:number|null;trailingActivation:number|null;trailingDrop:number|null;recovery:RecoveryRules}>;
export type PaperTrade=Readonly<{number:number;symbol:string;contractKey:string;entry:AnalyzerTick;exit:AnalyzerTick|null;stake:number;payout:number;profit:number;status:'won'|'lost'|'void'}>;
type Pending=Readonly<{symbol:string;key:string;entry:AnalyzerTick;stake:number;payout:number;at:number}>;
export type PaperState=Readonly<{running:boolean;reason:string;terminalReason:string|null;nextStake:number|null;recovery:RecoveryLedger;limits:PaperLimits|null;startedAt:number|null;balance:number;profit:number;peak:number;maxDrawdown:number;grossProfit:number;grossLoss:number;wins:number;losses:number;voids:number;totalStake:number;totalPayout:number;pending:Pending|null;trades:readonly PaperTrade[];journal:readonly string[]}>;
const empty=():PaperState=>({running:false,reason:'No paper session started',terminalReason:null,nextStake:null,recovery:emptyRecovery(),limits:null,startedAt:null,balance:0,profit:0,peak:0,maxDrawdown:0,grossProfit:0,grossLoss:0,wins:0,losses:0,voids:0,totalStake:0,totalPayout:0,pending:null,trades:[],journal:[]});
function cents(value:string,label:string,optional=false):number|null{
 if(optional&&!value.trim())return null;
 if(!/^\d+(?:\.\d{1,2})?$/.test(value.trim()))throw Error(label+' must be a positive amount with at most two decimal places.');
 const n=Math.round(Number(value)*100);if(!Number.isSafeInteger(n)||n<1||n>100000000)throw Error('Invalid '+label);return n;
}
function integer(value:string,label:string,max:number,optional=false):number|null{
 if(optional&&!value.trim())return null;const n=Number(value);
 if(!/^\d+$/.test(value.trim())||!Number.isSafeInteger(n)||n<1||n>max)throw Error(label+' must be a whole number from 1 to '+max);return n;
}
function sessionLimits(c:TraderConfig,broker:boolean):PaperLimits{
 if(c.execution!==(broker?'broker':'paper'))throw Error('Execution mode mismatch.');
 if(!['fixed','martingale','cumulative'].includes(c.recovery))throw Error('Invalid recovery mode.');
 if(c.takeEnabled&&!['manual','wins'].includes(c.takeMode))throw Error('Choose a single take-profit mode.');
 if(!['reset','pause','stop'].includes(c.failure))throw Error('Invalid recovery failure action.');
 const trailingActivation=cents(c.trailingActivation,'Trailing activation profit',true),trailingDrop=cents(c.trailingStop,'Trailing allowed drop',true);
 if((trailingActivation===null)!==(trailingDrop===null))throw Error('Set both trailing activation and allowed drop, or leave both empty.');
 const stake=cents(c.stake,'Base stake')!,starting=broker?100000000:cents(c.paperBalance,'Starting balance')!;
 if(stake>MAX_PAPER_STAKE||stake>starting)throw Error('Base stake exceeds supported size or virtual balance.');
 const maxTrades=integer(c.maxTrades,'Maximum trades',2000)!;
 const duration=integer(c.sessionMinutes,'Session minutes',1440,true);
 const active=c.recovery!=='fixed',multiplier=c.recovery==='martingale'?Number(c.multiplier):1;
 if(c.recovery==='martingale'&&(!/^\d+(?:\.\d{1,2})?$/.test(c.multiplier.trim())||!Number.isFinite(multiplier)||multiplier<1||multiplier>100))throw Error('Martingale multiplier must be from 1 to 100 (up to two decimals).');
 const recovery:RecoveryRules=Object.freeze({mode:c.recovery,multiplier,maxAttempts:!active||c.unlimitedAttempts?null:integer(c.maxAttempts,'Recovery attempts',2000),target:c.recovery==='cumulative'&&c.recoveryTarget==='custom'?cents(c.recoveryProfit,'Recovery profit'):null,lossLimit:active?cents(c.cycleLimit,'Recovery cycle loss limit',true):null,action:active?c.failure:'stop'});
 return Object.freeze({stake,starting,maxTrades,stopLoss:cents(c.stopLoss,'Stop loss',true),maxStake:cents(c.maxStake,'Maximum stake',true),maxDrawdown:cents(c.maxDrawdown,'Maximum drawdown',true),minBalance:cents(c.minBalance,'Minimum balance',true),takeAmount:c.takeEnabled&&c.takeMode==='manual'?cents(c.takeAmount,'Take profit'):null,takeWins:c.takeEnabled&&c.takeMode==='wins'?integer(c.takeWins,'Target wins',maxTrades):null,durationMs:duration===null?null:duration*60000,trailingActivation,trailingDrop,recovery});
}
export const paperLimits=(c:TraderConfig)=>sessionLimits(c,false);
/** Starting balance is a validation placeholder only; broker preflight replaces it before any order. */
export const brokerLimits=(c:TraderConfig)=>sessionLimits(c,true);
export function indicativePaperPayout(signal:ValidatedSignal,stake:number):number|null{
 const q=signal.candidate.quote;
 if(!q||q.source!=='broker'||q.currency!=='USD'||q.symbol!==signal.symbol||q.key!==signal.candidate.contract.key||q.duration!==1||!Number.isFinite(q.ask)||q.ask<=0||!Number.isFinite(q.payout)||q.payout<=q.ask||!Number.isSafeInteger(stake)||stake<1)return null;
 const payout=Math.floor(stake*q.payout/q.ask+1e-8);return Number.isSafeInteger(payout)&&payout>stake&&payout<=100000000?payout:null;
}
export class SignalPaperSession{
 private state=empty();private signal:ValidatedSignal|null=null;private lastEpoch=0;private deadline=0;
 constructor(private readonly now:()=>number=()=>performance.now()){}
 snapshot(){return this.state;}
 private event(message:string){this.state={...this.state,journal:[...this.state.journal,message].slice(-500)};}
 private risk(prospective=false){
  const s=this.state,c=s.limits;if(!c)return 'No session';
  return prospective?prospectiveRisk(c,s,this.now()):terminalRisk(c,s,this.now());
 }
 private hardStop(reason:string){
  this.state={...this.state,terminalReason:reason};return this.stop(reason);
 }
 start(c:PaperLimits,signal:ValidatedSignal,last:AnalyzerTick,expiresAt:number,resumed=false){
  if(this.state.running)throw Error('Paper session already running.');
  if(this.state.terminalReason)throw Error(this.state.terminalReason+'; reset required.');
  if(!last.id.startsWith(signal.symbol+':')&&!last.id.startsWith('history:'+signal.symbol+':'))throw Error('Market mismatch');
  if(!Number.isFinite(expiresAt)||expiresAt<=this.now()||indicativePaperPayout(signal,c.stake)===null)throw Error('A current USD indicative payout is required.');
  if(this.state.limits&&JSON.stringify(this.state.limits)!==JSON.stringify(c))throw Error('Reset the paper session before changing financial settings.');
  if(this.state.limits?.recovery.action==='stop'&&this.state.recovery.loss>0&&((this.state.limits.recovery.maxAttempts!==null&&this.state.recovery.attempts>=this.state.limits.recovery.maxAttempts)||(this.state.limits.recovery.lossLimit!==null&&this.state.recovery.loss>=this.state.limits.recovery.lossLimit)))throw Error('Recovery limit reached; reset required.');
  if(this.state.recovery.paused)throw Error('Acknowledge the unrecovered cycle loss before running again.');
  if(!this.state.limits)this.state={...empty(),limits:c,startedAt:this.now(),balance:c.starting,peak:c.starting,nextStake:c.stake};
  this.state={...this.state,nextStake:nextRecoveryStake(c.stake,this.state.recovery,c.recovery,n=>indicativePaperPayout(signal,n))};
  const blocked=this.risk(true);if(blocked){this.state={...this.state,terminalReason:blocked,reason:blocked};throw Error(blocked+'; reset the session to start again.');}
  this.signal=signal;this.lastEpoch=last.epoch;this.deadline=expiresAt;this.state={...this.state,running:true,reason:'Waiting for a new entry tick'};this.event(resumed?'Paper session resumed after fresh scan · prior ledger and risk limits retained':'Paper session armed · virtual USD only; modeled indicative payout.');
  return this.state;
 }
 private finish(exit:AnalyzerTick|null,status:PaperTrade['status']){
  const s=this.state,p=s.pending;if(!p)return;
  const payout=status==='won'?p.payout:status==='void'?p.stake:0,profit=payout-p.stake,balance=s.balance+profit,peak=Math.max(s.peak,balance);
  const trade:PaperTrade={number:s.trades.length+1,symbol:p.symbol,contractKey:p.key,entry:p.entry,exit,stake:p.stake,payout,profit,status};
  this.state={...s,pending:null,balance,peak,profit:s.profit+profit,maxDrawdown:Math.max(s.maxDrawdown,peak-balance),grossProfit:s.grossProfit+Math.max(0,profit),grossLoss:s.grossLoss+Math.max(0,-profit),wins:s.wins+Number(status==='won'),losses:s.losses+Number(status==='lost'),voids:s.voids+Number(status==='void'),totalStake:s.totalStake+(status==='void'?0:p.stake),totalPayout:s.totalPayout+(status==='void'?0:payout),trades:[...s.trades,trade]};
  this.event('Virtual trade '+trade.number+' · '+status+' · '+(profit/100).toFixed(2)+' USD');
  if(status==='void'||!s.limits||!this.signal)return;
  const c=s.limits,signal=this.signal,baseProfit=(indicativePaperPayout(signal,c.stake)??c.stake)-c.stake;
  const result=recordRecovery(s.recovery,c.recovery,p.stake,profit,baseProfit);
  this.state={...this.state,recovery:result.ledger,nextStake:nextRecoveryStake(c.stake,result.ledger,c.recovery,n=>indicativePaperPayout(signal,n))};
  const terminal=this.risk(false);if(terminal){this.hardStop(terminal);return;}
  if(result.limit){this.recoveryLimit('Recovery limit reached');return;}
  if(result.ledger.loss>0)this.event('Recovery active · unrecovered '+(result.ledger.loss/100).toFixed(2)+' USD · next stake '+(this.state.nextStake===null?'unavailable':(this.state.nextStake/100).toFixed(2)+' USD'));
  else if(s.recovery.loss>0)this.event('Recovery cycle ended · base stake restored; any unrecovered loss remains in session P/L.');
 }
 private recoveryLimit(reason:string){
  const c=this.state.limits;if(!c)return;
  if(c.recovery.action==='reset'){this.state={...this.state,recovery:acceptCycleLoss(this.state.recovery),nextStake:c.stake};this.event(reason+' · cycle loss accepted; base stake restored');return;}
  if(c.recovery.action==='pause')this.state={...this.state,recovery:{...this.state.recovery,paused:true}};
  if(c.recovery.action==='stop'){this.hardStop(reason+' · reset required');return;}
  this.stop(reason+' · acknowledge cycle loss to continue'); 
 }
 acknowledgeRecovery(){if(this.state.running||!this.state.recovery.paused||!this.state.limits)return this.state;this.state={...this.state,recovery:acceptCycleLoss(this.state.recovery),nextStake:this.state.limits.stake,reason:'Cycle loss accepted; press Run to continue'};this.event(this.state.reason);return this.state;}
 stop(reason='Stopped by user'){if(!this.state.running)return this.state;if(this.state.pending)this.finish(null,'void');this.state={...this.state,running:false,reason};this.event(reason);return this.state;}
 reset(){if(this.state.running)throw Error('Stop paper simulation before reset.');this.signal=null;this.lastEpoch=0;return this.state=empty();}
 heartbeat(allowEntry:boolean,feedLive:boolean){
  if(!this.state.running)return this.state;
  if(!feedLive)return this.stop('Market feed unavailable · pending virtual trade voided');
  if(this.state.pending){if(this.now()-this.state.pending.at>5000)return this.stop('Next tick not verified · virtual trade voided');return this.state;}
  if(!allowEntry||this.now()>=this.deadline)return this.stop(PAPER_SIGNAL_SUSPENDED);
  const blocked=this.risk(true);if(blocked==='Next trade could exceed recovery cycle loss limit'&&this.state.recovery.loss>0){this.recoveryLimit(blocked);const again=this.risk(true);if(this.state.running&&again)return this.hardStop(again);return this.state;}return blocked?this.hardStop(blocked):this.state;
 }
 accept(tick:AnalyzerTick,fresh:boolean,allowEntry:boolean){
  const s=this.state,signal=this.signal,c=s.limits;if(!s.running||!signal||!c)return s;
  if(!tick.id.startsWith(signal.symbol+':')||tick.epoch<=this.lastEpoch)return s;this.lastEpoch=tick.epoch;
  if(!fresh)return this.stop('Stale live tick · virtual trade voided');
  if(s.pending){if(tick.epoch-s.pending.entry.epoch!==(signal.symbol.startsWith('1HZ')?1:2)||this.now()-s.pending.at>5000){this.finish(null,'void');return this.stop('Missing next tick · virtual trade voided');}this.finish(tick,signalContractWins(s.pending.key,tick.digit)?'won':'lost');}
  if(!this.state.running)return this.state;
  let risk=this.risk(true);if(risk==='Next trade could exceed recovery cycle loss limit'&&this.state.recovery.loss>0){this.recoveryLimit(risk);if(!this.state.running)return this.state;risk=this.risk(true);}if(risk)return this.hardStop(risk);
  if(!allowEntry||this.now()>=this.deadline)return this.stop(PAPER_SIGNAL_SUSPENDED);
  if(tick.digit===signal.candidate.entryDigit){const stake=this.state.nextStake;if(stake===null)return this.stop('Recovery stake unavailable');const payout=indicativePaperPayout(signal,stake);if(payout===null)return this.stop('Indicative payout unavailable');this.state={...this.state,pending:{symbol:signal.symbol,key:signal.candidate.contract.key,entry:tick,stake,payout,at:this.now()},reason:'Virtual trade pending next tick'};this.event('Entry '+tick.digit+' observed · virtual stake '+(stake/100).toFixed(2)+' USD');}
  else this.state={...this.state,reason:'Waiting for entry digit '+signal.candidate.entryDigit};
  return this.state;
 }
}
