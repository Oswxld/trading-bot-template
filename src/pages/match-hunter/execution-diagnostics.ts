import type {AnalyzerTick} from '../../features/digit-analyzer/types/digit-analyzer.types';
import type {Forecast} from './prediction-engine';
import type {LegResult} from './round-settlement';
export const DIAGNOSTIC_TICKS=100;
export const DIAGNOSTIC_ROUNDS=30;
export const DIAGNOSTIC_STAKE_CENTS=35;
export const DIAGNOSTIC_LOSS_CENTS=1050;
export const DIAGNOSTIC_SECONDS=300;
export const diagnosticClock=()=>performance.now();
export type TickTiming={receivedAt:number;predictionMs:number};
export type TickStatus='no-forecast'|'busy-buy'|'busy-settlement'|'busy-finalizing'|'cooldown'|'risk-blocked'|'stale'|'attempted'|'not-attempted';
export type DiagnosticRow={sourceId:string;sourceEpoch:number;sourceQuote:string;targetEpoch:number;targetQuote:string|null;digits:number[];status:TickStatus;predictionMs:number|null;observedDigit:number|null;targetReceivedAt:number|null;ambiguous:boolean;receivedAt:number;buyStartMs:number|null;buyRepliesMs:(number|null)[];buyOutcomes:string[];exitEpochs:(number|null)[];contractIds:string[];brokerLegs:{digit:number;status:'won'|'lost';profitCents:number}[];settlementMs:number|null;readyMs:number|null;settledAtMonotonic:number|null;readyAtMonotonic:number|null;audit:string;profitCents:number|null;reason:string};
export type DiagnosticSnapshot={version:'confirmed-direct-v1';symbol:string;model:string;sampleSize:number|null;startedAt:number;rows:DiagnosticRow[]};
const elapsed=(end:number,start:number)=>Math.round((end-start)*100)/100;
export class ExecutionDiagnostics{
 private rows:DiagnosticRow[]=[];
 private targets=new Map<number,DiagnosticRow>();
 private current:DiagnosticRow|null=null;
 private phase:'buy'|'settlement'|'finalizing'='buy';
 constructor(private readonly symbol:string,private readonly model:string,private readonly startedAt:number,private readonly sampleSize:number|null=null){}
 get full(){return this.rows.length>=DIAGNOSTIC_TICKS;}
 get busyStatus():TickStatus{return this.phase==='buy'?'busy-buy':this.phase==='settlement'?'busy-settlement':'busy-finalizing';}
 observe(tick:AnalyzerTick,receivedAt:number){
  const row=this.targets.get(tick.epoch);
  if(row){if(row.targetReceivedAt!==null){row.ambiguous=true;row.observedDigit=null;row.targetQuote=null;row.settlementMs=null;row.readyMs=null;}else{row.observedDigit=tick.digit;row.targetQuote=tick.quote;row.targetReceivedAt=receivedAt;if(!row.ambiguous){if(row.settledAtMonotonic!==null)row.settlementMs=elapsed(row.settledAtMonotonic,receivedAt);if(row.readyAtMonotonic!==null)row.readyMs=elapsed(row.readyAtMonotonic,receivedAt);}}}
 }
 record(tick:AnalyzerTick,forecast:Forecast|null,timing:TickTiming,status:TickStatus,reason=''){
  if(this.full)return null;
  const targetEpoch=tick.epoch+(/^1HZ\d+V$/.test(this.symbol)?1:2);
  const row:DiagnosticRow={sourceId:tick.id,sourceEpoch:tick.epoch,sourceQuote:tick.quote,targetEpoch,targetQuote:null,digits:[...(forecast?.digits??[])],status,predictionMs:Number.isFinite(timing.predictionMs)?timing.predictionMs:null,observedDigit:null,targetReceivedAt:null,ambiguous:false,receivedAt:timing.receivedAt,buyStartMs:null,buyRepliesMs:[null,null,null],buyOutcomes:['','',''],exitEpochs:[],contractIds:[],brokerLegs:[],settlementMs:null,readyMs:null,settledAtMonotonic:null,readyAtMonotonic:null,audit:'',profitCents:null,reason};
  this.rows.push(row);
  if(forecast){const previous=this.targets.get(targetEpoch);if(previous){previous.ambiguous=true;previous.observedDigit=null;previous.targetQuote=null;row.ambiguous=true;}else this.targets.set(targetEpoch,row);}
  return row;
 }
 begin(row:DiagnosticRow|null,at:number){if(!row)return;this.current=row;this.phase='buy';row.status='attempted';row.buyStartMs=elapsed(at,row.receivedAt);}
 reply(index:number,at:number,outcome:string){const r=this.current;if(r&&r.buyStartMs!==null){r.buyRepliesMs[index]=elapsed(at,r.receivedAt+r.buyStartMs);r.buyOutcomes[index]=outcome;}}
 settling(){this.phase='settlement';}
 settled(results:readonly LegResult[],audit:string,profitCents:number,at:number){
  this.phase='finalizing';const r=this.current;if(!r)return;
  r.exitEpochs=results.map(x=>x.state==='settled'?x.leg.exitEpoch:null);
  r.contractIds=results.map(x=>x.state==='settled'?x.leg.contractId:'');
  r.brokerLegs=results.flatMap(x=>x.state==='settled'?[{digit:x.leg.digit,status:x.leg.status,profitCents:x.leg.profitCents}]:[]);
  r.audit=audit;r.profitCents=profitCents;
  if(results.length===3&&results.every(x=>x.state==='settled')){r.settledAtMonotonic=at;if(r.targetReceivedAt!==null&&!r.ambiguous)r.settlementMs=elapsed(at,r.targetReceivedAt);}
 }
 finish(at:number,reason:string,ready:boolean){const r=this.current;if(!r)return;if(ready){r.readyAtMonotonic=at;if(r.targetReceivedAt!==null&&!r.ambiguous)r.readyMs=elapsed(at,r.targetReceivedAt);}if(!r.audit)r.reason=reason;this.current=null;}
 snapshot():DiagnosticSnapshot{return {version:'confirmed-direct-v1',symbol:this.symbol,model:this.model,sampleSize:this.sampleSize,startedAt:this.startedAt,rows:this.rows.map(r=>({...r,digits:[...r.digits],buyRepliesMs:[...r.buyRepliesMs],buyOutcomes:[...r.buyOutcomes],exitEpochs:[...r.exitEpochs],contractIds:[...r.contractIds],brokerLegs:r.brokerLegs.map(l=>({...l}))}))};}
}
export function percentile(values:number[],p:number):number|null{if(!values.length)return null;const ordered=[...values].sort((a,b)=>a-b);return ordered[Math.max(0,Math.ceil(p*ordered.length)-1)];}
export function diagnosticSummary(snapshot:DiagnosticSnapshot){
 const rows=snapshot.rows,attempted=rows.filter(r=>r.status==='attempted'),eligible=rows.filter(r=>r.digits.length===3);
 const values=(key:'predictionMs'|'buyStartMs'|'settlementMs'|'readyMs')=>rows.flatMap(r=>r[key]===null?[]:[r[key]!]);
 const replies=attempted.flatMap(r=>r.buyRepliesMs.flatMap((n,i)=>n!==null&&r.buyOutcomes[i]==='confirmed'?[n]:[]));
 const metrics=(v:number[])=>({count:v.length,median:percentile(v,.5),p95:percentile(v,.95)});
 return {observed:rows.length,eligible:eligible.length,attempted:attempted.length,synchronized:attempted.filter(r=>r.audit==='synchronized').length,offTarget:attempted.filter(r=>r.audit==='off-target').length,split:attempted.filter(r=>r.audit==='split-tick').length,unverified:attempted.filter(r=>r.audit==='unverified'||r.audit==='incomplete').length,pending:attempted.filter(r=>!r.audit).length,busyBuy:rows.filter(r=>r.status==='busy-buy').length,busySettlement:rows.filter(r=>r.status==='busy-settlement').length,busyFinalizing:rows.filter(r=>r.status==='busy-finalizing').length,cooldown:rows.filter(r=>r.status==='cooldown').length,skippedHits:eligible.filter(r=>r.status!=='attempted'&&!r.ambiguous&&r.observedDigit!==null&&r.digits.includes(r.observedDigit)).length,prediction:metrics(values('predictionMs')),dispatchPreparation:metrics(values('buyStartMs')),buyReply:metrics(replies),settlement:metrics(values('settlementMs')),ready:metrics(values('readyMs'))};
}
export function diagnosticCsv(snapshot:DiagnosticSnapshot){
 const quote=(v:unknown)=>'"'+(typeof v==='string'&&/^[=+@\-\t\r]/.test(v)?"'"+v:String(v??'')).replace(/"/g,'""')+'"';
 const keys=['sourceEpoch','targetEpoch','digits','status','predictionMs','observedDigit','ambiguous','buyStartMs','buyRepliesMs','buyOutcomes','exitEpochs','contractIds','settlementMs','readyMs','audit','profitCents','reason'] as const;
 return [['version','market','model','sampleSize','startedAt',...keys],...snapshot.rows.map(r=>[snapshot.version,snapshot.symbol,snapshot.model,snapshot.sampleSize,snapshot.startedAt,...keys.map(k=>Array.isArray(r[k])?(r[k] as unknown[]).join('|'):r[k])])].map(row=>row.map(quote).join(',')).join('\r\n');
}
