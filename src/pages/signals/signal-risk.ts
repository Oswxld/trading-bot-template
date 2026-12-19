import type {PaperLimits,PaperState} from './signal-paper';
import {MAX_PAPER_STAKE} from './signal-recovery';

/** All financial values are integer cents. Trailing protection activates
 * only after the configured positive peak profit, then ratchets upward. */
export function trailingFloor(c:PaperLimits,s:PaperState):number|null{
 if(c.trailingActivation===null||c.trailingDrop===null)return null;
 const peakProfit=s.peak-c.starting;
 return peakProfit>=c.trailingActivation?peakProfit-c.trailingDrop:null;
}
export function terminalRisk(c:PaperLimits,s:PaperState,now:number):string|null{
 if(c.takeWins!==null&&s.wins>=c.takeWins)return 'Winning trades target reached';
 if(s.wins+s.losses+s.voids>=c.maxTrades)return 'Maximum trades reached';
 if(c.takeAmount!==null&&s.profit>=c.takeAmount)return 'Take profit reached';
 if(c.durationMs!==null&&s.startedAt!==null&&now-s.startedAt>=c.durationMs)return 'Session duration reached';
 if(c.stopLoss!==null&&s.profit<=-c.stopLoss)return 'Stop loss limit';
 if(c.maxDrawdown!==null&&s.peak-s.balance>=c.maxDrawdown)return 'Maximum drawdown limit';
 if(s.balance<(c.minBalance??0))return 'Minimum balance limit';
 const floor=trailingFloor(c,s);
 if(floor!==null&&s.profit<=floor)return 'Trailing profit stop reached';
 return null;
}
/** Evaluate worst-case loss of a single prospective contract, never
 * clamp a recovery stake or assume that its outcome will be profitable. */
export function prospectiveRisk(c:PaperLimits,s:PaperState,now:number):string|null{
 const terminal=terminalRisk(c,s,now);if(terminal)return terminal;
 const cost=s.nextStake;
 if(cost===null||!Number.isSafeInteger(cost)||cost<1||cost>MAX_PAPER_STAKE)return 'Recovery stake exceeds supported size';
 if(c.stopLoss!==null&&s.profit-cost< -c.stopLoss)return 'Stop loss limit';
 if(c.maxDrawdown!==null&&s.peak-s.balance+cost>c.maxDrawdown)return 'Maximum drawdown limit';
 if(c.maxStake!==null&&cost>c.maxStake)return 'Maximum stake limit';
 if(s.balance-cost<(c.minBalance??0))return 'Insufficient virtual balance or minimum balance limit';
 const floor=trailingFloor(c,s);
 if(floor!==null&&s.profit-cost<floor)return 'Next trade could exceed trailing profit stop';
 // Recovery-specific reset/pause rules must never take priority over hard limits.
 if(c.recovery.lossLimit!==null&&s.recovery.loss+cost>c.recovery.lossLimit)return 'Next trade could exceed recovery cycle loss limit';
 return null;
}
export function takeProfitProgress(c:PaperLimits|null,s:PaperState){
 if(!c)return null;
 if(c.takeWins!==null)return {mode:'wins' as const,current:s.wins,target:c.takeWins,fraction:Math.min(1,s.wins/c.takeWins)};
 if(c.takeAmount!==null)return {mode:'money' as const,current:s.profit,target:c.takeAmount,fraction:Math.max(0,Math.min(1,s.profit/c.takeAmount))};
 return null;
}
