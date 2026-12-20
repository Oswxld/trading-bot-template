import {DIAGNOSTIC_STAKE_CENTS,DIAGNOSTIC_LOSS_CENTS} from './execution-diagnostics';
export const DEMO_RECOVERY_MAX_STAKE_CENTS=105;
export type RecoveryPurchase={price:number;payout:number};
export type RecoveryLedgerRow={local:number|null;actual:number|null};
export type PayoutRatio={netCents:number;stakeCents:number};
export type RecoveryDecision={stakeCents:number|null;debtCents:number;reason:string};
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
/** Ordered fold: official P/L replaces the same round's provisional P/L.
 * Never add a late correction as an independent new loss. */
export function localRecoveryDebt(rows:readonly RecoveryLedgerRow[]):number{
 let debt=0;
 for(const r of rows){
  const p=r.actual??r.local;
  if(p===null)continue;
  if(!Number.isSafeInteger(p)||!Number.isSafeInteger(debt-p))throw Error('Invalid recovery ledger amount');
  debt=Math.max(0,debt-p);
 }
 return debt;
}
/** Use actual acknowledged gross payouts, conservatively taking the least
 * favorable digit and the least favorable previously observed ratio.
 * This is historical evidence, not a guarantee of the next payout. */
export function conservativeRatio(previous:PayoutRatio|null,buys:readonly RecoveryPurchase[]):PayoutRatio|null{
 if(buys.length!==3||buys.some(b=>!positive(b.price)||!positive(b.payout)||b.price!==buys[0].price))return previous;
 const stake=buys[0].price,net=Math.min(...buys.map(b=>b.payout))-3*stake;
 if(!positive(net))return previous;
 const next={netCents:net,stakeCents:stake};
 return previous&&previous.netCents*stake<=net*previous.stakeCents?previous:next;
}
/** Bounded diagnostic sizing only. Provisional profits never fund purchases.
 * No fixed pending round cap. An infeasible calculated stake stops rather than
 * silently clipping the stake or escalating past the hard diagnostic limits. */
export function localRecoveryDecision(debt:number,ratio:PayoutRatio|null,balance:number,confirmedProfit:number,reserved:number):RecoveryDecision{
 if(![debt,balance,confirmedProfit,reserved].every(Number.isSafeInteger)||debt<0||balance<0||reserved<0)throw Error('Invalid diagnostic risk amounts');
 const blocked=(reason:string):RecoveryDecision=>({stakeCents:null,debtCents:debt,reason});
 let stake=DIAGNOSTIC_STAKE_CENTS;
 if(debt>0){
  if(!ratio||!positive(ratio.netCents)||!positive(ratio.stakeCents))return blocked('No verified positive payout ratio for recovery');
  const target=Math.ceil(DIAGNOSTIC_STAKE_CENTS*ratio.netCents/ratio.stakeCents);
  const numerator=(debt+target)*ratio.stakeCents;
  if(!Number.isSafeInteger(numerator))return blocked('Recovery calculation exceeds numeric limits');
  stake=Math.max(stake,Math.ceil(numerator/ratio.netCents));
 }
 if(stake>DEMO_RECOVERY_MAX_STAKE_CENTS)return blocked('Calculated stake exceeds the bounded Demo recovery stake ceiling');
 const cost=stake*3;
 if(balance+confirmedProfit-reserved<cost||confirmedProfit-reserved-cost< -DIAGNOSTIC_LOSS_CENTS)return blocked('Insufficient confirmed balance or remaining diagnostic loss allowance');
 return {stakeCents:stake,debtCents:debt,reason:'Ready'};
}

/** Normal broker run: configured starting stake, ordered recovery ledger and
 * conservative worst-case pending exposure. No diagnostic stake or count cap. */
import type {PaperConfig} from './paper-session';
import {emptyRecovery,recordRecovery,type RecoveryState} from './recovery';
import {prospectiveRisk,terminalRisk,type RiskSnapshot} from './paper-risk';
export function normalRecoveryState(rows:readonly RecoveryLedgerRow[],config:PaperConfig):RecoveryState{
 let state=emptyRecovery();
 if(config.recovery)for(const row of rows){const p=row.actual??row.local;if(p!==null)state=recordRecovery(state,p,config.recovery).state;}
 return state;
}
export function normalLocalDecision(config:PaperConfig,state:RiskSnapshot,ratio:PayoutRatio|null,reserved:number,now:number):RecoveryDecision{
 const debt=state.recovery.lossCents;
 const blocked=(reason:string):RecoveryDecision=>({stakeCents:null,debtCents:debt,reason});
 if(!Number.isSafeInteger(reserved)||reserved<0)throw Error('Invalid reserved exposure');
 const terminal=terminalRisk(config,state,now);if(terminal)return blocked(terminal);
 let stake=config.stakeCents;
 if(config.recovery&&debt>0){
  if(config.recovery.maxAttempts!==null&&(state.recovery as RecoveryState).attempts>=config.recovery.maxAttempts)return blocked('Recovery attempt limit reached');
  if(config.recovery.lossLimitCents!==undefined&&debt>=config.recovery.lossLimitCents)return blocked('Recovery cycle loss limit reached');
  if(!ratio||!positive(ratio.netCents)||!positive(ratio.stakeCents))return blocked('No acknowledged positive payout ratio');
  const target=config.recovery.targetCents??Math.ceil(config.stakeCents*ratio.netCents/ratio.stakeCents);
  const numerator=(debt+target)*ratio.stakeCents;
  if(!Number.isSafeInteger(numerator))return blocked('Recovery calculation exceeds numeric limits');
  stake=Math.max(stake,Math.ceil(numerator/ratio.netCents));
 }
 const cost=stake*3;
 if(!Number.isSafeInteger(cost)||cost<=0)return blocked('Invalid next stake');
 if(config.exposureCents!==undefined&&reserved+cost>config.exposureCents)return blocked('Maximum total pending exposure reached');
 const conservative={...state,nextStakeCents:stake,profitCents:state.profitCents-reserved,balanceCents:state.balanceCents-reserved,recovery:{lossCents:debt+reserved}};
 const risk=prospectiveRisk(config,conservative,now);
 return risk?blocked(risk.replace('virtual ','broker ')):{stakeCents:stake,debtCents:debt,reason:'Ready'};
}
