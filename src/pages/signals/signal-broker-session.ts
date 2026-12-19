import type {AnalyzerTick} from '../../features/digit-analyzer/types/digit-analyzer.types';
import {signalContractWins,isStrictBrokerSignal,type SignalContract,type ValidatedSignal} from './signal-scoring';
import type {PaperLimits,PaperState} from './signal-paper';
import {emptyRecovery,nextRecoveryStake,recordRecovery,acceptCycleLoss} from './signal-recovery';
import {terminalRisk,prospectiveRisk} from './signal-risk';

export type OrderQuote=Readonly<{id:string;ask:number;payout:number;at:number}>;
export type Evidence=Readonly<{symbol:string;key:string;entryEpoch:number;stake:number;contractId:string|null;operationId?:string;state:'buying'|'open'|'unconfirmed'}>;
export interface SignalBrokerTransport{
 accountId:string;kind:'demo'|'real';identity():boolean;canTrade():boolean;acquire():void;release():void;
 capacity(slots?:number):number;preflight(symbol:string,contract:SignalContract,allowed:()=>boolean):Promise<number>;
 balance(allowed:()=>boolean):Promise<number>;quote(symbol:string,contract:SignalContract,stake:number,allowed:()=>boolean):Promise<OrderQuote>;
 prepareMasterPurchase?(q:OrderQuote,tick:AnalyzerTick,allowed:()=>boolean):{operationId:string;send():Promise<{id:string;price:number}>}|null;
 save(rows:Evidence[]):void;buy(q:OrderQuote,allowed:()=>boolean):Promise<{id:string;price:number}>;
 classify(e:unknown):'unconfirmed'|'not-purchased';settle(id:string):Promise<Record<string,unknown>>;
}
export type BrokerTrade=Readonly<{id:string;symbol:string;key:string;price:number;profit:number;status:'won'|'lost';entryEpoch:number;exitEpoch:number;entrySpot?:string|null;exitSpot?:string|null;timingVerified:boolean}>;
export type BrokerSnapshot=Readonly<{accountId:string;kind:'demo'|'real';running:boolean;busy:boolean;reason:string;risk:PaperState;trades:readonly BrokerTrade[];unconfirmed:boolean}>;
const cents=(v:unknown)=>{if(v===null||v===undefined||v==='')throw Error('Missing amount');const n=Number(v),c=Math.round(n*100);if(!Number.isSafeInteger(c)||Math.abs(n*100-c)>1e-6)throw Error('Invalid settlement precision');return c;};
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
/** One confirmed purchase at a time. This module is deliberately not wired
 * into the Run button until broker integration and regression tests pass. */
export class SignalBrokerSession{
 private state:BrokerSnapshot;private held=false;private task=false;private stopReason='';private last:AnalyzerTick|null=null;
 private observed:AnalyzerTick|null=null;private expectedEpoch=0;private deadline=0;private evidence:Evidence|null=null;
 private signal:ValidatedSignal;private timer:ReturnType<typeof setInterval>|null=null;private lastActivity=0;
 constructor(private readonly port:SignalBrokerTransport,limits:PaperLimits,signal:ValidatedSignal,private readonly publish:(s:BrokerSnapshot)=>void=()=>{},private readonly clock=Date.now,private readonly mono=()=>performance.now(),private readonly entryCurrent:(tick:AnalyzerTick)=>boolean=()=>false){
  this.signal=signal;this.state={accountId:port.accountId,kind:port.kind,running:false,busy:false,reason:'Not armed',trades:[],unconfirmed:false,risk:{running:false,reason:'Not armed',terminalReason:null,nextStake:limits.stake,recovery:emptyRecovery(),limits,startedAt:null,balance:0,profit:0,peak:0,maxDrawdown:0,grossProfit:0,grossLoss:0,wins:0,losses:0,voids:0,totalStake:0,totalPayout:0,pending:null,trades:[],journal:[]}};
 }
 snapshot(){return this.state;}
 private set(p:Partial<BrokerSnapshot>){this.state={...this.state,...p};this.publish(this.state);}
 private log(message:string){this.risk({journal:[...this.state.risk.journal,message].slice(-500)});}
 private risk(p:Partial<PaperState>){this.set({risk:{...this.state.risk,...p}});}
 private finish(){if(this.task)return;if(this.timer)clearInterval(this.timer);this.timer=null;if(this.held){this.held=false;this.port.release();}this.set({running:false,busy:false,reason:this.stopReason||'Stopped',risk:{...this.state.risk,running:false,reason:this.stopReason||'Stopped'}});}
 stop(reason='Stopped by user'){if(!this.stopReason)this.log(reason);this.stopReason ||=reason;this.set({reason:this.stopReason});this.finish();}
 private allowed=()=>this.state.running&&!this.stopReason&&this.port.canTrade()&&this.mono()<this.deadline&&this.clock()<this.signal.quoteExpiresAt&&this.mono()-this.lastActivity<=5000;
 async start(last:AnalyzerTick,expiresAt:number){
  if(this.state.running||this.stopReason||this.held||this.state.risk.startedAt!==null)throw Error('Create a new explicitly armed broker session');
  if(!last.id.startsWith(this.signal.symbol+':')||!Number.isFinite(expiresAt)||expiresAt<=this.mono())throw Error('Current live signal required');
  if(!isStrictBrokerSignal(this.signal))throw Error('Only strictly validated signals may be armed for authenticated trading.');
  const q=this.signal.candidate.quote;if(!q||q.currency!=='USD'||q.source!=='broker'||this.clock()>=this.signal.quoteExpiresAt)throw Error('Fresh USD signal required');
  this.deadline=expiresAt;this.last=last;this.lastActivity=this.mono();this.task=true;this.set({running:true,busy:true,reason:'Verifying account and contract'});
  try{this.port.acquire();this.held=true;const balance=await this.port.preflight(this.signal.symbol,this.signal.candidate.contract,this.allowed);
   if(!this.allowed()||!Number.isSafeInteger(balance)||balance<0)throw Error('Preflight failed');
   const c={...this.state.risk.limits!,starting:balance};this.risk({limits:c,startedAt:this.mono(),balance,peak:balance,running:true});
   const blocked=prospectiveRisk(c,this.state.risk,this.mono());if(blocked)throw Error(blocked);
   this.log('Verified '+this.port.kind+' USD account balance and contract availability');this.set({busy:false,reason:'Waiting for new entry tick'});this.timer=setInterval(()=>this.check(),250);
  }catch(e){this.stop(message(e));}finally{this.task=false;if(this.stopReason)this.finish();}
 }
 check(){if(!this.state.running)return;if(!this.allowed()||this.mono()-this.lastActivity>5000||this.clock()>=this.signal.quoteExpiresAt)this.stop('Signal, account or market feed no longer current');else if(!this.task){const blocked=prospectiveRisk(this.state.risk.limits!,this.state.risk,this.mono());if(blocked)this.stop(blocked);}}
 onTick(tick:AnalyzerTick,fresh:boolean){
  if(!this.state.running||!tick.id.startsWith(this.signal.symbol+':')||tick.epoch<=(this.last?.epoch??0))return;
  if(!fresh){this.stop('Stale live tick');return;}this.last=tick;this.lastActivity=this.mono();
  if(this.expectedEpoch===tick.epoch)this.observed=tick;
  if(this.task||!this.allowed()||tick.digit!==this.signal.candidate.entryDigit||this.clock()>=this.signal.quoteExpiresAt)return;
  const risk=prospectiveRisk(this.state.risk.limits!,this.state.risk,this.mono());if(risk){this.stop(risk);return;}
  if(this.port.capacity(2)>0){this.set({reason:'API cooldown · waiting for a new entry'});return;}
  this.task=true;this.set({busy:true,reason:'Checking current quote'});
  void this.order(tick).catch(e=>this.stop(message(e))).finally(()=>{this.task=false;this.expectedEpoch=0;if(this.stopReason)this.finish();else this.set({busy:false,reason:'Waiting for new entry tick'});});
 }
 private async order(tick:AnalyzerTick){
  const signal=this.signal,c=this.state.risk.limits!,stake=this.state.risk.nextStake!,contract=signal.candidate.contract,step=signal.symbol.startsWith('1HZ')?1:2;
  const fresh=()=>this.allowed()&&this.last?.id===tick.id&&this.entryCurrent(tick)&&!prospectiveRisk(c,this.state.risk,this.mono());
  if(!fresh())return;
  let q:OrderQuote;
  try{q=await this.port.quote(signal.symbol,contract,stake,fresh);}catch(e){if(!fresh())return;throw e;}
  if(!fresh())return;
  if(q.ask!==stake||!q.id||!Number.isSafeInteger(q.payout)||q.payout<=q.ask||!Number.isFinite(q.at)||this.clock()<q.at||this.clock()-q.at>4000)throw Error('Mismatched quote');
  const r=this.state.risk.recovery,net=q.payout-q.ask;
  if(c.recovery.mode==='cumulative'&&r.loss>0&&net<r.loss+r.target){
   const next=nextRecoveryStake(c.stake,r,c.recovery,n=>Math.floor(n*q.payout/q.ask));
   this.risk({nextStake:next});return; // reprice on a future eligible tick, never increase the current order
  }
  if(prospectiveRisk(c,this.state.risk,this.mono())||this.port.capacity(1)>0||!fresh())return;
  const canBuy=()=>fresh()&&this.clock()>=q.at&&this.clock()-q.at<=4000;
  let masterPlan:ReturnType<NonNullable<SignalBrokerTransport['prepareMasterPurchase']>>;
  try{masterPlan=this.port.prepareMasterPurchase?.(q,tick,canBuy)??null;}
  catch(e){if((e as {staleSignal?:boolean})?.staleSignal===true)return;throw e;}
  this.expectedEpoch=tick.epoch+step;this.observed=null;
  this.evidence={symbol:signal.symbol,key:contract.key,entryEpoch:tick.epoch,stake,contractId:null,state:'buying',...(masterPlan?{operationId:masterPlan.operationId}:{})};
  try{this.port.save([this.evidence]);}catch(e){this.evidence=null;throw e;} // failure prevents dispatch
  let b:{id:string;price:number};
  try{b=masterPlan?await masterPlan.send():await this.port.buy(q,canBuy);}
  catch(e){const id=(e as {contractId?:string})?.contractId??null;if(id||this.port.classify(e)==='unconfirmed'){this.evidence={...this.evidence,contractId:id,state:'unconfirmed'};this.set({unconfirmed:true});this.port.save([this.evidence]);throw Error('Purchase unconfirmed; check Deriv statement.');}try{this.port.save([]);this.evidence=null;}catch{this.set({unconfirmed:true});throw Error('Could not clear purchase evidence; review statement');}if(masterPlan&&(e as {staleSignal?:boolean})?.staleSignal===true)return;throw e;}
  this.evidence={...this.evidence,contractId:b.id,state:'open'};try{this.port.save([this.evidence]);}catch{this.set({unconfirmed:true});throw Error('Purchase confirmed but evidence could not be updated; check Deriv statement.');}
  this.log('Confirmed purchase '+b.id+' · '+(b.price/100).toFixed(2)+' USD');this.set({reason:'Reconciling actual contract'});
  try{
   const raw=await this.port.settle(b.id),status=raw.status,profit=cents(raw.profit);
   if(!this.port.identity()||String(raw.contract_id)!==b.id||(status!=='won'&&status!=='lost')||String(raw.underlying_symbol??raw.underlying??'')!==signal.symbol||raw.contract_type!==contract.type||(contract.barrier!==null&&(raw.barrier==null||Number(raw.barrier)!==contract.barrier))||b.price!==stake||(status==='lost'?profit!==-stake:profit<=0||profit>q.payout-stake))throw Error('Settlement identity or financial result mismatch');
   const exitEpoch=Number(raw.exit_tick_time??raw.exit_spot_time),observed=this.observed as AnalyzerTick|null;
   if(!Number.isSafeInteger(exitEpoch)||exitEpoch<=0)throw Error('Missing verified exit time');
   const timingVerified=!!observed&&exitEpoch===this.expectedEpoch&&observed.epoch===exitEpoch&&signalContractWins(contract.key,observed.digit)===(status==='won');
   const s=this.state.risk,balance=s.balance+profit,peak=Math.max(s.peak,balance);
   const trade:BrokerTrade={id:b.id,symbol:signal.symbol,key:contract.key,price:b.price,profit,status,entryEpoch:tick.epoch,exitEpoch,entrySpot:raw.entry_spot==null?null:String(raw.entry_spot),exitSpot:raw.exit_spot==null?null:String(raw.exit_spot),timingVerified};
   this.risk({balance,peak,profit:s.profit+profit,maxDrawdown:Math.max(s.maxDrawdown,peak-balance),grossProfit:s.grossProfit+Math.max(0,profit),grossLoss:s.grossLoss+Math.max(0,-profit),wins:s.wins+Number(status==='won'),losses:s.losses+Number(status==='lost'),totalStake:s.totalStake+b.price,totalPayout:s.totalPayout+b.price+profit});
   this.set({trades:[...this.state.trades,trade]});this.log('Settled '+b.id+' · '+status+' · '+(profit/100).toFixed(2)+' USD · '+(timingVerified?'timing verified':'timing not verified'));this.port.save([]);this.evidence=null;
   if(!timingVerified){this.stop('Actual settlement recorded; entry timing not verified');return;}
   const actual=await this.port.balance(()=>this.port.identity());if(actual!==balance){this.stop('Broker balance changed outside session; reconcile before continuing');return;}
   const result=recordRecovery(r,c.recovery,stake,profit,Math.floor(c.stake*net/stake));
   const ledger=result.limit&&c.recovery.action==='reset'?acceptCycleLoss(result.ledger):result.ledger;
   this.risk({recovery:ledger,nextStake:nextRecoveryStake(c.stake,ledger,c.recovery,n=>Math.floor(n*q.payout/q.ask))});
   const blocked=terminalRisk(c,this.state.risk,this.mono());if(blocked)this.stop(blocked);else if(result.limit&&c.recovery.action!=='reset')this.stop('Recovery limit reached; review session before continuing');
  }catch(e){if(this.evidence){this.set({unconfirmed:true});this.port.save([{...this.evidence,state:'unconfirmed'}]);}throw e;}
 }
}

