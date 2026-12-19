/** Integer-cent cumulative recovery arithmetic for a paper-only three-leg round.
 * Gross multiplier includes the winning leg's stake. No predictive edge implied. */
export type RecoveryConfig = Readonly<{targetCents?:number; maxAttempts:number|null; action:'reset'|'pause'|'stop'; lossLimitCents?:number}>;
export type RecoveryState = Readonly<{lossCents:number; attempts:number; acceptedLossCents:number; recoveredCycles:number}>;
export const emptyRecovery=():RecoveryState=>({lossCents:0,attempts:0,acceptedLossCents:0,recoveredCycles:0});
export function recoveryStake(baseCents:number,lossCents:number,targetCents:number|undefined,multiplier=9):number{
    if(!Number.isSafeInteger(baseCents)||baseCents<=0||!Number.isSafeInteger(lossCents)||lossCents<0||!Number.isSafeInteger(multiplier)||multiplier<=3)throw Error('Invalid recovery arithmetic');
    const target=targetCents??baseCents*(multiplier-3);
    if(!Number.isSafeInteger(target)||target<=0||!Number.isSafeInteger(target+lossCents))throw Error('Invalid recovery target');
    return lossCents===0?baseCents:Math.max(baseCents,Math.ceil((lossCents+target)/(multiplier-3)));
}
export function recordRecovery(state:RecoveryState,profitCents:number,config:RecoveryConfig):{state:RecoveryState;limit:boolean}{
    if(!Number.isSafeInteger(profitCents))throw Error('Invalid settled profit');
    const recovering=state.lossCents>0;
    if(profitCents>0&&profitCents>=state.lossCents)return {state:{...state,lossCents:0,attempts:0,recoveredCycles:state.recoveredCycles+Number(recovering)},limit:false};
    const lossCents=Math.max(0,state.lossCents-profitCents),attempts=state.attempts+Number(recovering);
    const limit=lossCents>0&&((config.maxAttempts!==null&&attempts>=config.maxAttempts)||(config.lossLimitCents!==undefined&&lossCents>=config.lossLimitCents));
    return {state:{...state,lossCents,attempts},limit};
}
export const acceptRecoveryLoss=(s:RecoveryState):RecoveryState=>({...s,acceptedLossCents:s.acceptedLossCents+s.lossCents,lossCents:0,attempts:0});
