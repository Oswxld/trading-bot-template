import {defaultRecoveryConfig,validateRecoveryConfig,validDigit,FAMILIES,STRATEGIES} from './recovery-config';
import type {RecoveryConfig,RecoveryContract} from './recovery-config';
import {defaultStakeSizing,validateStakeSizing,SIZING_METHODS} from './stake-sizing';
import type {StakeSizingConfig} from './stake-sizing';

export type AdvancedSettings={recoveryConfig:RecoveryConfig;stakeSizing:StakeSizingConfig};
export const defaultAdvancedSettings=():AdvancedSettings=>({recoveryConfig:defaultRecoveryConfig(),stakeSizing:defaultStakeSizing()});
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const choice=(v:unknown,options:readonly unknown[])=>options.includes(v);
const contract=(v:unknown):v is RecoveryContract=>record(v)&&typeof v.type==='string'&&validDigit(v.type as RecoveryContract['type'],v.digit as number|null);
const stringList=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(x=>typeof x==='string');
// Do not silently repair a malformed saved strategy. Missing fields in older
// sessions mean the corresponding advanced feature was off.
export function restoreAdvancedSettings(settings:unknown):AdvancedSettings|null{
 if(!record(settings))return null;
 const defaults=defaultAdvancedSettings();
 const r=settings.recoveryConfig===undefined?defaults.recoveryConfig:settings.recoveryConfig;
 const s=settings.stakeSizing===undefined?defaults.stakeSizing:settings.stakeSizing;
 if(!record(r)||typeof r.enabled!=='boolean'||!Number.isInteger(r.afterLosses)||!Number.isInteger(r.maxAttempts)||
 !choice(r.method,['strategy','contract','both'])||!choice(r.selection,['rotate','probability','roi','smart','specific'])||
 !choice(r.pattern,['fixed','sequence'])||!choice(r.exit,['win','net-recovered'])||
 !choice(r.specificStrategy,STRATEGIES.map(([key])=>key))||!stringList(r.strategies)||!r.strategies.every(x=>choice(x,STRATEGIES.map(([key])=>key)))||
 !stringList(r.families)||!r.families.every(x=>choice(x,FAMILIES.map(([key])=>key)))||
 !contract(r.fixed)||!Array.isArray(r.sequence)||!r.sequence.every(contract)||r.sequence.length>20)return null;
 if(!record(s)||!choice(s.method,SIZING_METHODS.map(([key])=>key))||
 !['multiplier','increment','percentage','maxStake'].every(k=>typeof s[k]==='string')||
 !stringList(s.sequence)||s.sequence.length>20||!choice(s.reset,['win','recovery-exit']))return null;
 const rc=r as unknown as RecoveryConfig,sc=s as unknown as StakeSizingConfig;
 if(validateRecoveryConfig({...rc,enabled:true}).length&&rc.enabled||validateStakeSizing(sc,rc.enabled).length)return null;
 // Copy only defined schema fields, in a stable order; no counters, pending IDs or other run state.
 return {recoveryConfig:{enabled:rc.enabled,afterLosses:rc.afterLosses,method:rc.method,selection:rc.selection,strategies:[...rc.strategies],families:[...rc.families],specificStrategy:rc.specificStrategy,pattern:rc.pattern,fixed:{type:rc.fixed.type,digit:rc.fixed.digit},sequence:rc.sequence.map(x=>({type:x.type,digit:x.digit})),maxAttempts:rc.maxAttempts,exit:rc.exit},
 stakeSizing:{method:sc.method,multiplier:sc.multiplier,increment:sc.increment,percentage:sc.percentage,sequence:[...sc.sequence],maxStake:sc.maxStake,reset:sc.reset}};
}
export function sameAdvancedSettings(a:AdvancedSettings,b:AdvancedSettings):boolean{
 // Inactive controls do not affect execution and older sessions need not
 // restore dormant editor values unless an advanced feature was active.
 const active=(x:AdvancedSettings)=>({recoveryConfig:x.recoveryConfig.enabled?x.recoveryConfig:defaultRecoveryConfig(),stakeSizing:x.stakeSizing.method!=='fixed'?x.stakeSizing:defaultStakeSizing()});
 const left=restoreAdvancedSettings(active(a)),right=restoreAdvancedSettings(active(b));
 return !!left&&!!right&&JSON.stringify(left)===JSON.stringify(right);
}
export function advancedRunErrors({recoveryConfig,stakeSizing,maxTrades,lossLimit,execution,bulk}:{recoveryConfig:RecoveryConfig;stakeSizing:StakeSizingConfig;maxTrades:number;lossLimit:number;execution:string;bulk:boolean}):string[]{
 const errors=[...validateRecoveryConfig(recoveryConfig),...validateStakeSizing(stakeSizing,recoveryConfig.enabled)];
 if((recoveryConfig.enabled||stakeSizing.method!=='fixed')&&(execution!=='sequential'||bulk))errors.push('Recovery and variable stake sizing require sequential single-contract execution.');
 if(recoveryConfig.enabled){
  if(Number.isInteger(lossLimit)&&lossLimit>0&&lossLimit<=recoveryConfig.afterLosses)errors.push('The consecutive-loss limit stops the session before recovery can start. Set it above the recovery trigger or disable that limit.');
  if(Number.isInteger(maxTrades)&&maxTrades<=recoveryConfig.afterLosses)errors.push('Maximum trades must leave at least one trade after the recovery trigger.');
 }
 return errors;
}
