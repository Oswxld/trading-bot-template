import { backtest } from './backtest';
import type { BacktestConfig, BacktestResult, HistoricalStrategy, HistoricalTick } from './backtest';

export type SessionSummary = {
    session: number;
    startEpoch: number;
    endEpoch: number;
    completed: number;
    wins: number;
    losses: number;
    profitCents: number;
    closingBalanceCents: number;
    maxDrawdownRatio: number;
    stopReason: BacktestResult['stopReason'];
    elapsedSeconds: number | null;
};

export type MultiSessionResult = {
    sessions: SessionSummary[];
    windowTicks: number;
    excludedTailTicks: number;
    ticksCovered: number;
    profitable: number;
    unprofitable: number;
    flat: number;
    noTrades: number;
    totalTrades: number;
    totalWins: number;
    totalLosses: number;
    totalProfitCents: number;
    averageProfitCents: number;
    medianProfitCents: number;
    bestProfitCents: number;
    worstProfitCents: number;
    worstDrawdownRatio: number;
    stopCounts: Record<BacktestResult['stopReason'], number>;
};

/** Equal, chronological, disjoint windows. Each run starts with a fresh
 * virtual balance and fresh strategy variables. Unused ticks after an early
 * stop stay in that window; no selection based on future outcomes.
 */
export function backtestSessions(
    ticks: readonly HistoricalTick[],
    config: BacktestConfig,
    strategy: HistoricalStrategy,
    windowTicks: number,
): MultiSessionResult {
    if (!Number.isSafeInteger(windowTicks) || windowTicks < 2 || windowTicks > ticks.length) {
        throw new Error('Session window must be an integer between 2 and the number of loaded ticks');
    }
    const count = Math.floor(ticks.length / windowTicks);
    if (count < 2 || count > 10000) throw new Error('Choose a window producing between 2 and 10,000 complete sessions');
    // Validate chronology across window boundaries, including any excluded tail.
    for (let i = 0; i < ticks.length; i++) {
        const tick = ticks[i];
        if (!Number.isSafeInteger(tick.epoch) || tick.epoch < 1 || !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
            (i > 0 && tick.epoch <= ticks[i - 1].epoch)) throw new Error('Ticks must be valid and strictly chronological');
    }
    const sessions: SessionSummary[] = [];
    const stopCounts: MultiSessionResult['stopCounts'] = {
        trade_limit: 0, insufficient_balance: 0, loss_limit: 0, history_exhausted: 0, strategy_stop: 0,
    };
    let profitable = 0, unprofitable = 0, flat = 0, noTrades = 0;
    let totalTrades = 0, totalWins = 0, totalLosses = 0, totalProfitCents = 0, worstDrawdownRatio = 0;
    for (let i = 0; i < count; i++) {
        const window = ticks.slice(i * windowTicks, (i + 1) * windowTicks);
        let report: BacktestResult;
        try {
            report = backtest(window, { ...config, captureJournal: false }, strategy);
        } catch (reason) {
            throw new Error('Session ' + (i + 1) + ': ' + (reason instanceof Error ? reason.message : 'Replay failed'));
        }
        sessions.push({
            session: i + 1, startEpoch: window[0].epoch, endEpoch: window[window.length - 1].epoch,
            completed: report.completed, wins: report.wins, losses: report.losses,
            profitCents: report.profitCents, closingBalanceCents: report.closingBalanceCents,
            maxDrawdownRatio: report.maxDrawdownRatio, stopReason: report.stopReason, elapsedSeconds: report.elapsedSeconds,
        });
        if (!report.completed) noTrades++;
        else if (report.profitCents > 0) profitable++;
        else if (report.profitCents < 0) unprofitable++;
        else flat++;
        totalTrades += report.completed;
        totalWins += report.wins;
        totalLosses += report.losses;
        totalProfitCents += report.profitCents;
        if (!Number.isSafeInteger(totalProfitCents)) throw new Error('Aggregate P/L exceeds safe integer precision');
        worstDrawdownRatio = Math.max(worstDrawdownRatio, report.maxDrawdownRatio);
        stopCounts[report.stopReason]++;
    }
    const sorted = sessions.map(s => s.profitCents).sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return {
        sessions, windowTicks, ticksCovered: count * windowTicks, excludedTailTicks: ticks.length % windowTicks,
        profitable, unprofitable, flat, noTrades, totalTrades, totalWins, totalLosses, totalProfitCents,
        averageProfitCents: totalProfitCents / count,
        medianProfitCents: sorted.length % 2 ? sorted[middle] : sorted[middle - 1] / 2 + sorted[middle] / 2,
        bestProfitCents: sorted[sorted.length - 1], worstProfitCents: sorted[0], worstDrawdownRatio, stopCounts,
    };
}
