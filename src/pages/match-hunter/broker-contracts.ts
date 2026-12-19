import type {AnalyzerTick} from '../../features/digit-analyzer/types/digit-analyzer.types';
import type {PaperConfig} from './paper-session';
import {validateTakeProfit,type RiskSnapshot} from './paper-risk';
import type {RecoveryState} from './recovery';
import type {LegResult} from './round-settlement';
import type {QuoteBasis} from './round-preview';

// Shared broker contracts and validation; no alternative execution engine.
export type Evidence=Readonly<{digit:number;contractId:string|null;roundId:string;operationId?:string;state:'buying'|'unconfirmed'|'open'}>;
export type BrokerContract={contract_id?:unknown;underlying_symbol?:unknown;underlying?:unknown;contract_type?:unknown;barrier?:unknown;profit?:unknown;status?:unknown;exit_spot?:unknown;exit_spot_time?:unknown;exit_tick_time?:unknown};
export type TransportDiagnostics={streamStatus:string;settlement:{subscriptionConfirmations:number;statusEventConfirmations:number;lookupConfirmations:number;lookupAttempts:number;unconfirmed:number}|null;budgetStart:unknown;budgetEnd:unknown;cooldowns:readonly {at:number;lastAt:number;observations:number;waitMs:number;minuteUsed:number;hourUsed:number;brokerBackoffMs:number;brokerRetryMs:number}[];brokerRateLimits:readonly unknown[]};
export type MasterRoundPlan=Readonly<{orders:readonly {digit:number;operationId:string;send():Promise<{id:string;price:number;payout:number}>}[];start():void}>;
export interface BrokerTransport{
 readonly simulated?:boolean;
 executionDiagnostics?():TransportDiagnostics;
 accountId:string;kind:'real'|'demo';identity():boolean;canTrade():boolean;acquire():void;release():void;
 preflight(symbol:string,allowed:()=>boolean):Promise<number>;capacity(slots:number):number;
 prepareMasterRound?(symbol:string,digits:readonly number[],stake:number,tick:AnalyzerTick,allowed:()=>boolean):MasterRoundPlan|null;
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
 totalStakeCents:number;totalPayoutCents:number;maxDrawdownCents:number;
}>;
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
const validModel=(m:string)=>['ensemble','frequency','mean'].includes(m);
export function validateBrokerConfig(c:PaperConfig){
 if(!positive(c.stakeCents)||!positive(c.maxRounds)||c.maxRounds>2000||!validModel(c.model)||!c.symbol)throw Error('Invalid stake, market, model or round limit');
 validateTakeProfit(c);
 for(const n of [c.takeCents,c.lossCents,c.maxStakeCents,c.exposureCents,c.minBalanceCents,c.drawdownLimitCents,c.cycleExposureCents,c.trailingActivationCents,c.trailingDropCents,c.recovery?.targetCents,c.recovery?.lossLimitCents])if(n!==undefined&&!positive(n))throw Error('Risk and recovery amounts must be positive');
 if((c.trailingActivationCents===undefined)!==(c.trailingDropCents===undefined))throw Error('Both trailing settings are required');
 if(c.maxDurationSeconds!==undefined&&(!positive(c.maxDurationSeconds)||c.maxDurationSeconds>86400))throw Error('Invalid session duration');
 if(c.recovery&&((c.recovery.maxAttempts!==null&&(!positive(c.recovery.maxAttempts)||c.recovery.maxAttempts>2000))||!['reset','pause','stop'].includes(c.recovery.action)))throw Error('Invalid recovery limit');
}
