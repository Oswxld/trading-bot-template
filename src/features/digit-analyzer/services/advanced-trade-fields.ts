import type { RecoveryState } from './recovery-state';
import type { SizingState } from './stake-sizing';
export type AdvancedTradeFields={
 analysisPhase?:'normal'|'recovery';recoveryCycle?:number;recoveryAttempt?:number;
 recoveryStrategy?:string;sizingMethod?:string;requestedStake?:number;
};
// Snapshot provenance before purchase; never mutate the execution state.
export function advancedTradeFields(run:{recovery?:RecoveryState|null;sizing?:SizingState|null;stake:number},plan:{active:boolean;mode:string|null;attempt:number|null}|null):AdvancedTradeFields{
 if(!run.recovery&&!run.sizing)return {};
 const active=!!plan?.active&&run.recovery?.mode==='recovering';
 return {analysisPhase:active?'recovery':'normal',...(active?{recoveryCycle:run.recovery!.cycle,recoveryAttempt:plan!.attempt??undefined,recoveryStrategy:plan!.mode??undefined}:{}),sizingMethod:run.sizing?.config.method??'fixed',requestedStake:run.stake};
}
