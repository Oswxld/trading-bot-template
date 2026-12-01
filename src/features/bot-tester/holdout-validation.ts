import { backtest } from './backtest';
import type { BacktestConfig, HistoricalStrategy, HistoricalTick } from './backtest';
import { backtestSessions } from './multi-session';
import { summarizeCostScenario } from './cost-comparison';
import type { CostScenarioSummary } from './cost-comparison';

export type ValidationPeriod = CostScenarioSummary & {
    firstEpoch: number;
    lastEpoch: number;
    tickCount: number;
    trades: number;
    wins: number;
    losses: number;
    excludedTailTicks: number;
};
export type HoldoutReport = {
    development: ValidationPeriod;
    holdout: ValidationPeriod;
    holdoutPercent: number;
    windowTicks?: number;
};

export function splitChronologicalHistory(ticks: readonly HistoricalTick[], holdoutPercent: number, windowTicks?: number) {
    if (!Number.isInteger(holdoutPercent) || holdoutPercent < 10 || holdoutPercent > 50) {
        throw new Error('Holdout percentage must be a whole number from 10 to 50');
    }
    if (windowTicks !== undefined && (!Number.isSafeInteger(windowTicks) || windowTicks < 2)) {
        throw new Error('Invalid session window size');
    }
    const boundary = Math.floor(ticks.length * (100 - holdoutPercent) / 100);
    const minimum = windowTicks === undefined ? 2 : 2 * windowTicks;
    if (boundary < minimum || ticks.length - boundary < minimum) {
        throw new Error('Not enough historical ticks in both periods for the selected holdout and session window');
    }
    for (let i = 0; i < ticks.length; i++) {
        const tick = ticks[i];
        if (!Number.isSafeInteger(tick.epoch) || tick.epoch < 1 || !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
            (i > 0 && tick.epoch <= ticks[i - 1].epoch)) throw new Error('History must be valid and strictly chronological');
    }
    return { development: ticks.slice(0, boundary), holdout: ticks.slice(boundary) };
}

export function validateChronologicalHoldout(
    ticks: readonly HistoricalTick[],
    config: BacktestConfig,
    strategy: HistoricalStrategy,
    holdoutPercent: number,
    windowTicks?: number,
): HoldoutReport {
    const split = splitChronologicalHistory(ticks, holdoutPercent, windowTicks);
    const evaluate = (period: readonly HistoricalTick[]): ValidationPeriod => {
        const settings = { ...config, captureJournal: false };
        const result = windowTicks === undefined
            ? backtest(period, settings, strategy)
            : backtestSessions(period, settings, strategy, windowTicks);
        return {
            ...summarizeCostScenario(result),
            firstEpoch: period[0].epoch, lastEpoch: period[period.length - 1].epoch, tickCount: period.length,
            trades: 'sessions' in result ? result.totalTrades : result.completed,
            wins: 'sessions' in result ? result.totalWins : result.wins,
            losses: 'sessions' in result ? result.totalLosses : result.losses,
            excludedTailTicks: 'sessions' in result ? result.excludedTailTicks : 0,
        };
    };
    return { development: evaluate(split.development), holdout: evaluate(split.holdout), holdoutPercent, windowTicks };
}
