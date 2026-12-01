/** Historical research only. No account, network or order execution dependencies. */
export type HistoricalTick = Readonly<{ epoch: number; digit: number }>;
export type DigitContract = Readonly<{ type: 'over' | 'under'; barrier: number }>;
export type StrategyContext = Readonly<{
    previousTick: HistoricalTick;
    lastWon: boolean | null;
    completed: number;
    balanceCents: number;
    profitCents: number;
    variables: Map<string, number>;
    cycleValues: Map<string, number>;
}>;
export type HistoricalStrategy = (context: StrategyContext) => DigitContract | null;

export const strictOver2: HistoricalStrategy = () => ({ type: 'over', barrier: 2 });

export type BacktestConfig = Readonly<{
    startingBalanceCents: number;
    stakeCents: number;
    maxTrades: number;
    maxLossCents: number;
    /** Explicit scenario quote, inclusive of stake, AFTER all customer trading costs. */
    payoutCents: (contract: DigitContract) => number;
    initialize?: (context: StrategyContext) => void;
    continueAfterSettlement?: (context: StrategyContext) => boolean;
}>;

export type BalancePoint = Readonly<{ trade: number; balanceCents: number }>;

export type BacktestResult = {
    balanceHistory: BalancePoint[];
    contractCounts: Record<string, number>;
    lowestBalanceCents: number;
    highestBalanceCents: number;
    completed: number;
    wins: number;
    losses: number;
    winRate: number | null;
    closingBalanceCents: number;
    profitCents: number;
    turnoverCents: number;
    maxDrawdownCents: number;
    longestLossStreak: number;
    stopReason: 'trade_limit' | 'insufficient_balance' | 'loss_limit' | 'history_exhausted' | 'strategy_stop';
    lastSettlementEpoch: number | null;
};

const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0;
export function backtest(ticks: readonly HistoricalTick[], config: BacktestConfig, strategy: HistoricalStrategy): BacktestResult {
    const { startingBalanceCents, stakeCents, maxTrades, maxLossCents } = config;
    if (![startingBalanceCents, stakeCents, maxTrades, maxLossCents].every(positiveInteger) ||
        maxLossCents > startingBalanceCents || maxTrades > 1_000_000 ||
        !Number.isSafeInteger(stakeCents * maxTrades)) {
        throw new Error('Invalid backtest configuration');
    }
    for (let i = 0; i < ticks.length; i++) {
        const tick = ticks[i];
        if (!positiveInteger(tick.epoch) || !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
            (i > 0 && tick.epoch <= ticks[i - 1].epoch)) {
            throw new Error('Ticks must be valid and strictly chronological');
        }
    }
    let balance = startingBalanceCents;
    let peak = balance;
    let lowest = balance;
    const stride = Math.max(1, Math.ceil(maxTrades / 1000));
    const balanceHistory: BalancePoint[] = [{ trade: 0, balanceCents: balance }];
    let maxDrawdownCents = 0;
    let completed = 0;
    const contractCounts: Record<string, number> = {};
    let wins = 0;
    let lossStreak = 0;
    let longestLossStreak = 0;
    let lastWon: boolean | null = null;
    let lastSettlementEpoch: number | null = null;
    const variables = new Map<string, number>();
    const cycleValues = new Map<string, number>();
    if (ticks.length && config.initialize) config.initialize({
        previousTick: { ...ticks[0] }, lastWon: null, completed: 0, balanceCents: balance, profitCents: 0, variables, cycleValues,
    });
    let stopReason: BacktestResult['stopReason'] = 'history_exhausted';
    // Decide from the previous tick only; settle on the next observed tick.
    for (let i = 1; i < ticks.length; i++) {
        if (completed >= maxTrades) { stopReason = 'trade_limit'; break; }
        if (balance < stakeCents) { stopReason = 'insufficient_balance'; break; }
        // Do not open a contract whose maximum loss would exceed the session budget.
        if (startingBalanceCents - balance + stakeCents > maxLossCents) { stopReason = 'loss_limit'; break; }
        const contract = strategy({ previousTick: { ...ticks[i - 1] }, lastWon, completed, balanceCents: balance, profitCents: balance - startingBalanceCents, variables, cycleValues });
        if (contract === null) continue;
        if (!['over', 'under'].includes(contract.type) || !Number.isInteger(contract.barrier) ||
            contract.barrier < 0 || contract.barrier > 9 ||
            (contract.type === 'over' && contract.barrier === 9) || (contract.type === 'under' && contract.barrier === 0)) throw new Error('Unsupported digit contract');
        const payout = config.payoutCents(contract);
        if (!positiveInteger(payout) || payout <= stakeCents) throw new Error('Invalid net payout quote');
        const digit = ticks[i].digit;
        lastWon = contract.type === 'over' ? digit > contract.barrier : digit < contract.barrier;
        balance += lastWon ? payout - stakeCents : -stakeCents;
        if (!Number.isSafeInteger(balance)) throw new Error('Balance exceeded safe integer precision');
        completed++;
        const key = contract.type + ':' + contract.barrier;
        contractCounts[key] = (contractCounts[key] ?? 0) + 1;
        lastSettlementEpoch = ticks[i].epoch;
        if (lastWon) { wins++; lossStreak = 0; }
        else { lossStreak++; longestLossStreak = Math.max(longestLossStreak, lossStreak); }
        peak = Math.max(peak, balance);
        lowest = Math.min(lowest, balance);
        if (completed % stride === 0) balanceHistory.push({ trade: completed, balanceCents: balance });
        maxDrawdownCents = Math.max(maxDrawdownCents, peak - balance);
        if (config.continueAfterSettlement && !config.continueAfterSettlement({
            previousTick: { ...ticks[i] }, lastWon, completed, balanceCents: balance, profitCents: balance - startingBalanceCents, variables, cycleValues,
        })) { stopReason = 'strategy_stop'; break; }
    }
    if (stopReason === 'strategy_stop') { /* preserve explicit bot stop */ }
    else if (completed >= maxTrades) stopReason = 'trade_limit';
    else if (balance < stakeCents) stopReason = 'insufficient_balance';
    else if (startingBalanceCents - balance + stakeCents > maxLossCents) stopReason = 'loss_limit';
    if (balanceHistory[balanceHistory.length - 1].trade !== completed) {
        balanceHistory.push({ trade: completed, balanceCents: balance });
    }
    return {
        balanceHistory, contractCounts, lowestBalanceCents: lowest, highestBalanceCents: peak,
        completed, wins, losses: completed - wins, winRate: completed ? wins / completed : null,
        closingBalanceCents: balance, profitCents: balance - startingBalanceCents,
        turnoverCents: completed * stakeCents, maxDrawdownCents, longestLossStreak,
        stopReason, lastSettlementEpoch,
    };
}
