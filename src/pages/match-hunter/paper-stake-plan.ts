import { PAPER_PAYOUT_MULTIPLIER, validatePaperConfig, type PaperConfig } from './paper-session';
import { prospectiveRisk, terminalRisk } from './paper-risk';
import { acceptRecoveryLoss, emptyRecovery, recordRecovery, recoveryStake } from './recovery';

export const DEFAULT_STRESS_ROUNDS=5;
export const RECOMMENDATION_BUDGET_PERCENT=25;
export type LossProjection=Readonly<{rounds:number;drawdownCents:number;remainingCents:number;largestStakeCents:number;reason:string}>;

/** Deterministic consecutive-miss stress test; no probability or return forecast.
 * Uses the same integer-cent recovery and risk checks as paper execution.
 * Time limits cannot be projected without a tick timing assumption. */
export function projectPaperLosses(config:PaperConfig,horizon=config.maxRounds,continuousCycle=false):LossProjection {
    const startingBalance=validatePaperConfig(config);
    if(!Number.isInteger(horizon)||horizon<1||horizon>2000)throw Error('Stress test rounds must be 1–2000');
    let rounds=0,drawdownCents=0,largestStakeCents=0,nextStakeCents=config.stakeCents,recovery=emptyRecovery();
    let reason='Stress-test horizon reached';
    const snapshot=()=>({wins:0,losses:rounds,profitCents:-drawdownCents,balanceCents:startingBalance-drawdownCents,peakCents:startingBalance,nextStakeCents,recovery,startedAt:null});
    while(rounds<horizon){
        const blocked=prospectiveRisk(config,snapshot(),0);
        if(blocked){reason=blocked;break;}
        const cost=3*nextStakeCents;
        largestStakeCents=Math.max(largestStakeCents,nextStakeCents);
        drawdownCents+=cost;rounds++;
        const hardStop=terminalRisk(config,snapshot(),0);
        if(hardStop){reason=hardStop;break;}
        if(config.recovery){
            const result=recordRecovery(recovery,-cost,config.recovery);
            recovery=result.state;
            if(result.limit){
                if(continuousCycle||config.recovery.action!=='reset'){reason='Recovery limit reached';break;}
                recovery=acceptRecoveryLoss(recovery);
            }
            nextStakeCents=recoveryStake(config.stakeCents,recovery.lossCents,config.recovery.targetCents,PAPER_PAYOUT_MULTIPLIER);
        }
    }
    return {rounds,drawdownCents,remainingCents:startingBalance-drawdownCents,largestStakeCents,reason};
}

/** Largest cent-denominated base stake fitting the target in a single cycle,
 * while risking at most 25% of starting virtual capital and all tighter limits.
 * Single-cycle feasibility is monotone in base stake (including fixed targets);
 * reset behavior is not, so it is deliberately not used to inflate the result. */
export function recommendPaperStake(config:PaperConfig,targetRounds:number){
    const balance=validatePaperConfig(config);
    if(!Number.isInteger(targetRounds)||targetRounds<1||targetRounds>2000)throw Error('Stress test rounds must be 1–2000');
    const budgetCents=Math.floor(balance*RECOMMENDATION_BUDGET_PERCENT/100);
    const conservative={...config,startingBalanceCents:balance,minBalanceCents:Math.max(config.minBalanceCents??0,balance-budgetCents)};
    let low=1,high=Math.floor(budgetCents/3),stakeCents=0;
    while(low<=high){
        const mid=Math.floor((low+high)/2);
        const projection=projectPaperLosses({...conservative,stakeCents:mid},targetRounds,true);
        if(projection.rounds===targetRounds){stakeCents=mid;low=mid+1;}else high=mid-1;
    }
    return {stakeCents:stakeCents||null,budgetCents,targetRounds,projection:stakeCents?projectPaperLosses({...conservative,stakeCents},targetRounds,true):null};
}


// A lower bound for USD synthetic-index options, not a guarantee that every
// market or account accepts it. Deriv remains authoritative on actual minima.
export const ACCOUNT_PLANNING_MIN_STAKE_CENTS=35;
export function recommendAccountStake(config:PaperConfig,targetRounds:number){
    if(config.startingBalanceCents===undefined)throw Error('Verified account balance required');
    // Initial stake planning is a modeled consecutive-loss stress test, not
    // a verified broker payout. Actual recovery stakes are still calculated
    // by the broker engine from acknowledged purchase payouts.
    const result=recommendPaperStake(config,targetRounds);
    const basis={assumedGrossMultiplier:config.recovery?PAPER_PAYOUT_MULTIPLIER:null};
    return result.stakeCents!==null&&result.stakeCents>=ACCOUNT_PLANNING_MIN_STAKE_CENTS
        ?{...result,...basis}:{...result,...basis,stakeCents:null,projection:null};
}
