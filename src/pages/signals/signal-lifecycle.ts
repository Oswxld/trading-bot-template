import type {LoadedSignal} from './signal-transfer';
import type {TraderConfig} from './trader-config';
export type SignalLease=Readonly<{draft:LoadedSignal;startedAt:number;expiresAt:number;durationMs:number}>;
export type SignalValidity=Readonly<{state:'none'|'active'|'expiring'|'expired';remainingMs:number;fraction:number}>;
export function validityMinutes(value:string):number{
 if(!/^\d+$/.test(value.trim()))throw Error('Signal validity must be a whole number of minutes from 1 to 1440.');
 const n=Number(value);
 if(!Number.isInteger(n)||n<1||n>1440)throw Error('Signal validity must be a whole number of minutes from 1 to 1440.');
 return n;
}
/** Monotonic lease is separate from the 90-second indicative quote lifetime.
 * A lease does not authorize execution or extend the freshness of any quote. */
export function createSignalLease(draft:LoadedSignal,minutes:string,now:number):SignalLease{
 const durationMs=validityMinutes(minutes)*60000;
 if(!Number.isFinite(now)||now<0)throw Error('Invalid signal clock');
 return Object.freeze({draft,startedAt:now,expiresAt:now+durationMs,durationMs});
}
export function signalValidity(lease:SignalLease|null,now:number):SignalValidity{
 if(!lease)return {state:'none',remainingMs:0,fraction:0};
 if(!Number.isFinite(now)||now<lease.startedAt||now>=lease.expiresAt)return {state:'expired',remainingMs:0,fraction:0};
 const remainingMs=lease.expiresAt-now;
 return {state:remainingMs<=Math.min(60000,lease.durationMs*.2)?'expiring':'active',remainingMs,fraction:remainingMs/lease.durationMs};
}
export function formatValidity(ms:number):string{
 const seconds=Math.max(0,Math.ceil(ms/1000));
 return String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}
/** Keep explicit user filters. If contract selection is automatic, optionally
 * pin the previous contract for the next scan; never pin an automatic market. */
export function rescanConfig(config:TraderConfig,draft:LoadedSignal):TraderConfig{
 return config.restrictContract&&!config.contractKey&&draft.signal.candidate.contract.family===config.family
  ? {...config,contractKey:draft.contractKey}:config;
}

export const PAPER_SIGNAL_SUSPENDED='Signal expired or suspended · rescan and run again';
export function effectiveValidity(lease:SignalLease|null,mono:number,wall:number):SignalValidity{
 const v=signalValidity(lease,mono);
 if(!lease||v.state==='none'||v.state==='expired')return v;
 const quote=lease.draft.signal.quoteExpiresAt;
 if(!Number.isFinite(wall)||!Number.isFinite(quote)||wall<lease.draft.loadedAt||wall>=quote)return {state:'expired',remainingMs:0,fraction:0};
 const remainingMs=Math.min(v.remainingMs,quote-wall);
 return {state:remainingMs<=Math.min(60000,lease.durationMs*.2)?'expiring':'active',remainingMs,fraction:Math.min(1,remainingMs/lease.durationMs)};
}
export function canResumePaper(armed:boolean,enabled:boolean,expired:boolean,s:import('./signal-paper').PaperState){
 return armed&&enabled&&expired&&!s.running&&!s.pending&&!s.terminalReason&&!s.recovery.paused&&!!s.limits&&s.reason===PAPER_SIGNAL_SUSPENDED;
}
