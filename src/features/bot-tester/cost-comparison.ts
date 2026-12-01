import { backtest } from './backtest';
import type { BacktestConfig, BacktestResult, HistoricalStrategy, HistoricalTick } from './backtest';
import { backtestSessions } from './multi-session';
import type { MultiSessionResult } from './multi-session';
import { scenarioQuote, scaledScenarioQuote } from './scenario-pricing';

export type CostScenarioSummary = {
    sessions: number;
    profitCents: number;
    averageSessionProfitCents: number;
    averageTradeProfitCents: number | null;
    winRate: number | null;
    worstDrawdownRatio: number;
    profitableSessions: number;
    lossLimitStops: number;
    insufficientBalanceStops: number;
};

export type CostComparison = {
    additionalBasisPoints: number;
    baseline: CostScenarioSummary;
    configured: CostScenarioSummary;
};

export function summarizeCostScenario(result: BacktestResult | MultiSessionResult): CostScenarioSummary {
    if ('sessions' in result) return {
        sessions: result.sessions.length,
        profitCents: result.totalProfitCents,
        averageSessionProfitCents: result.averageProfitCents,
        averageTradeProfitCents: result.totalTrades ? result.totalProfitCents / result.totalTrades : null,
        winRate: result.totalTrades ? result.totalWins / result.totalTrades : null,
        worstDrawdownRatio: result.worstDrawdownRatio,
        profitableSessions: result.profitable,
        lossLimitStops: result.stopCounts.loss_limit,
        insufficientBalanceStops: result.stopCounts.insufficient_balance,
    };
    return {
        sessions: 1, profitCents: result.profitCents, averageSessionProfitCents: result.profitCents,
        averageTradeProfitCents: result.averageProfitCents, winRate: result.winRate,
        worstDrawdownRatio: result.maxDrawdownRatio, profitableSessions: Number(result.profitCents > 0),
        lossLimitStops: Number(result.stopReason === 'loss_limit'),
        insufficientBalanceStops: Number(result.stopReason === 'insufficient_balance'),
    };
}

/** Compare customer outcomes, not provider revenue. The baseline is a fresh
 * replay of the same ticks, bot and risk limits, with only the extra modeled
 * payout deduction removed. Current quote pricing is still an assumption.
 */
export function compareTradingCosts(
    ticks: readonly HistoricalTick[],
    config: BacktestConfig,
    strategy: HistoricalStrategy,
    grossInputs: Readonly<Record<string, number>>,
    additionalBasisPoints: number,
    configuredResult: BacktestResult | MultiSessionResult,
    windowTicks?: number,
): CostComparison {
    if (!Number.isInteger(additionalBasisPoints) || additionalBasisPoints <= 0 || additionalBasisPoints > 300) {
        throw new Error('Cost comparison requires additional modeled markup above 0% and at most 3%');
    }
    const baselineConfig: BacktestConfig = {
        ...config,
        captureJournal: false,
        markupCents: () => 0,
        payoutCents: (contract, actualStake) => {
            const gross = grossInputs[contract.type + ':' + contract.barrier];
            if (gross === undefined) throw new Error('Missing baseline payout reference for ' + contract.type + ' ' + contract.barrier);
            return (config.dynamicStake
                ? scaledScenarioQuote(actualStake, config.stakeCents, gross, 0)
                : scenarioQuote(actualStake, gross, 0)).netPayoutCents;
        },
    };
    const baseline = windowTicks === undefined
        ? backtest(ticks, baselineConfig, strategy)
        : backtestSessions(ticks, baselineConfig, strategy, windowTicks);
    return { additionalBasisPoints, baseline: summarizeCostScenario(baseline), configured: summarizeCostScenario(configuredResult) };
}
