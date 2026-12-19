/** Shared prospective and terminal checks for the paper session. All money
 * uses integer cents; limits are checked before committing virtual exposure. */
export type RiskConfig=Readonly<{maxRounds:number;takeCents?:number;takeWins?:number;lossCents?:number;maxStakeCents?:number;exposureCents?:number;minBalanceCents?:number;drawdownLimitCents?:number;cycleExposureCents?:number;maxDurationSeconds?:number;trailingActivationCents?:number;trailingDropCents?:number}>;
export type RiskSnapshot=Readonly<{wins:number;losses:number;profitCents:number;balanceCents:number;peakCents:number;nextStakeCents:number;recovery:{lossCents:number};startedAt:number|null}>;
/** Mirrors Custom Trader: activate at the session peak profit and ratchet the
 * threshold upward with each new peak. Use settled profit, not open exposure. */
export function trailingThreshold(c:RiskConfig,s:RiskSnapshot):number|null{
    if(c.trailingActivationCents===undefined||c.trailingDropCents===undefined)return null;
    const peakProfit=s.profitCents+(s.peakCents-s.balanceCents);
    return peakProfit>=c.trailingActivationCents?peakProfit-c.trailingDropCents:null;
}
/** Mutually exclusive session take-profit goals. Validate before either engine starts. */
export function validateTakeProfit(c:RiskConfig):void{
    if(c.takeCents!==undefined&&c.takeWins!==undefined)throw Error('Choose only one take-profit mode');
    if(c.takeWins!==undefined&&(!Number.isSafeInteger(c.takeWins)||c.takeWins<1||c.takeWins>2000||c.takeWins>c.maxRounds))throw Error('Target winning rounds must be a whole number between 1 and maximum rounds');
}
export function terminalRisk(c:RiskConfig,s:RiskSnapshot,now:number):string|null{
    if(c.takeWins!==undefined&&s.wins>=c.takeWins)return 'Winning rounds target reached';
    if(s.wins+s.losses>=c.maxRounds)return 'Maximum rounds reached';
    if(c.takeCents!==undefined&&s.profitCents>=c.takeCents)return 'Take profit reached';
    if(c.lossCents!==undefined&&s.profitCents<=-c.lossCents)return 'Stop loss reached';
    const trail=trailingThreshold(c,s);
    if(trail!==null&&s.profitCents<=trail)return 'Trailing profit stop reached';
    if(c.drawdownLimitCents!==undefined&&s.peakCents-s.balanceCents>=c.drawdownLimitCents)return 'Maximum drawdown reached';
    if(c.maxDurationSeconds!==undefined&&s.startedAt!==null&&now-s.startedAt>=c.maxDurationSeconds*1000)return 'Session time limit reached';
    return null;
}
export function prospectiveRisk(c:RiskConfig,s:RiskSnapshot,now:number):string|null{
    const terminal=terminalRisk(c,s,now);if(terminal)return terminal;
    const stake=s.nextStakeCents,cost=stake*3;
    if(!Number.isSafeInteger(cost)||cost<=0)return 'Invalid next stake';
    if(c.lossCents!==undefined&&s.profitCents-cost < -c.lossCents)return 'Next round could exceed stop loss';
    if(c.maxStakeCents!==undefined&&stake>c.maxStakeCents)return 'Maximum stake reached';
    if(c.exposureCents!==undefined&&cost>c.exposureCents)return 'Maximum exposure reached';
    if(c.cycleExposureCents!==undefined&&s.recovery.lossCents+cost>c.cycleExposureCents)return 'Maximum cycle exposure reached';
    if(c.drawdownLimitCents!==undefined&&s.peakCents-s.balanceCents+cost>c.drawdownLimitCents)return 'Next round could exceed maximum drawdown';
    if(s.balanceCents-cost<(c.minBalanceCents??0))return 'Insufficient virtual balance or minimum balance reached';
    return null;
}
