import {validateRecoveryConfig} from './recovery-config';
import type {RecoveryConfig,RecoveryContract} from './recovery-config';

// Pure session state machine. The execution adapter must use authoritative
// settlements, never a prediction, timeout, quote rejection or UI result.
// Loss-dependent decisions require one outstanding contract at a time.
export type RecoveryMode='off'|'normal'|'recovering'|'stopped';
export type RecoveryTicket={id:string;cycle:number;attempt:number|null;contract:RecoveryContract|null};
export type RecoveryState={
 config:RecoveryConfig;mode:RecoveryMode;lossStreak:number;streakLoss:number;
 cycle:number;attempts:number;cyclePnl:number;pending:RecoveryTicket|null;
 seen:Set<string>;reason:string;lastExit:{cycle:number;attempts:number;net:number;reason:string}|null;
};
export type RecoverySettlement={ticketId:string;contractId:string;verified:boolean;status:'won'|'lost'|'void';profit:number};
export function createRecoveryState(config:RecoveryConfig):RecoveryState{
 const snapshot={...config,strategies:[...config.strategies],families:[...config.families],fixed:{...config.fixed},sequence:config.sequence.map(c=>({...c}))};
 const errors=validateRecoveryConfig(snapshot);
 return {config:snapshot,mode:errors.length?'stopped':snapshot.enabled?'normal':'off',lossStreak:0,streakLoss:0,cycle:0,attempts:0,cyclePnl:0,pending:null,seen:new Set(),reason:errors.join(' '),lastExit:null};
}
const money=(n:number)=>Math.round(n*1e8)/1e8;
const exact=(s:RecoveryState)=>s.config.method!=='strategy'&&s.config.selection==='specific';
const ordered=(s:RecoveryState)=>exact(s)&&s.config.pattern==='sequence';
export function recoveryDecision(s:RecoveryState):{allowed:boolean;reason:string;attempt:number|null;contract:RecoveryContract|null}{
 if(s.mode==='stopped')return {allowed:false,reason:s.reason,attempt:null,contract:null};
 if(s.pending)return {allowed:false,reason:'Waiting for verified settlement',attempt:null,contract:null};
 if(s.mode!=='recovering')return {allowed:true,reason:'',attempt:null,contract:null};
 if(s.attempts>=s.config.maxAttempts)return {allowed:false,reason:'Maximum recovery attempts reached',attempt:null,contract:null};
 if(ordered(s)&&s.attempts>=s.config.sequence.length)return {allowed:false,reason:'Recovery sequence exhausted',attempt:null,contract:null};
 const contract=exact(s)?(ordered(s)?s.config.sequence[s.attempts]:s.config.fixed):null;
 return {allowed:true,reason:'',attempt:s.attempts+1,contract:contract?{...contract}:null};
}
export function reserveRecoveryTrade(s:RecoveryState,id:string):RecoveryState{
 const decision=recoveryDecision(s);
 if(s.mode==='off'||!decision.allowed||typeof id!=='string'||!id.trim()||s.seen.has('ticket:'+id))return s;
 return {...s,pending:{id,cycle:s.cycle,attempt:decision.attempt,contract:decision.contract},seen:new Set([...s.seen,'ticket:'+id])};
}
// Call only when the broker definitively confirms no contract was purchased.
// A timeout, disconnect or ambiguous purchase must instead halt new dispatch.
export function releaseRejectedRecoveryTrade(s:RecoveryState,id:string):RecoveryState{
 return s.mode!=='stopped'&&s.pending?.id===id?{...s,pending:null}:s;
}
export function haltRecovery(s:RecoveryState,reason:string):RecoveryState{
 return s.mode==='stopped'?s:{...s,mode:'stopped',reason:reason||'Recovery halted'};
}
export function settleRecoveryTrade(s:RecoveryState,result:RecoverySettlement):RecoveryState{
 const ticket=s.pending;
 if(!ticket||result.ticketId!==ticket.id||result.verified!==true||typeof result.contractId!=='string'||!result.contractId.trim()||
  s.seen.has('contract:'+result.contractId)||!Number.isFinite(result.profit)||!['won','lost','void'].includes(result.status)||
  (result.status==='won'&&result.profit<=0)||(result.status==='lost'&&result.profit>=0)||(result.status==='void'&&result.profit!==0))return s;
 const next={...s,pending:null,seen:new Set([...s.seen,'contract:'+result.contractId])};
 // Late settlements can drain a stopped session, but cannot restart recovery.
 if(s.mode==='stopped'||s.mode==='off')return next;
 if(ticket.attempt===null){
  if(result.status==='void')return next;
  if(result.status==='won')return {...next,lossStreak:0,streakLoss:0};
  const lossStreak=s.lossStreak+1,streakLoss=money(s.streakLoss+result.profit);
  if(lossStreak<s.config.afterLosses)return {...next,lossStreak,streakLoss};
  return {...next,mode:'recovering',lossStreak,streakLoss,cycle:s.cycle+1,attempts:0,cyclePnl:streakLoss,reason:''};
 }
 if(s.mode!=='recovering'||ticket.cycle!==s.cycle||ticket.attempt!==s.attempts+1)return haltRecovery(next,'Recovery settlement sequence mismatch');
 // A voided confirmed contract consumes an attempt but cannot trigger a win.
 const attempts=s.attempts+1,cyclePnl=money(s.cyclePnl+result.profit);
 const updated={...next,attempts,cyclePnl};
 const recovered=s.config.exit==='win'?result.status==='won':cyclePnl>=0;
 if(recovered)return {...updated,mode:'normal',lossStreak:0,streakLoss:0,attempts:0,cyclePnl:0,reason:'',
  lastExit:{cycle:s.cycle,attempts,net:cyclePnl,reason:s.config.exit==='win'?'First settled win':'Recovery cycle net recovered'}};
 const decision=recoveryDecision(updated);
 return decision.allowed?updated:haltRecovery(updated,decision.reason);
}
