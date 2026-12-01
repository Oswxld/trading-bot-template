import { backtest, isDirectionalContract } from './backtest';
import type { BacktestConfig, BacktestResult, HistoricalTick } from './backtest';
import { backtestSessions } from './multi-session';
import type { MultiSessionResult } from './multi-session';
import type { WorkspaceStrategy, TesterCurrency, TesterSymbol } from './workspace-strategy';
import { summarizeCostScenario } from './cost-comparison';

export type ComparisonBot = Readonly<{ name: string; xml: string; bot: WorkspaceStrategy }>;
export type StrategyComparisonRow = ReturnType<typeof summarizeCostScenario> & {
    name: string;
    trades: number;
    wins: number;
    losses: number;
};
export const MAX_COMPARISON_BOTS = 4;

export function validateComparisonBot(bot: WorkspaceStrategy, symbol: TesterSymbol, currency: TesterCurrency, referenceStake: number, dynamicStake: boolean, durationTicks = 1, directionalEntry = false) {
    if (bot.contracts.some(isDirectionalContract) !== directionalEntry) throw new Error('Comparison bots must use the same settlement family (digit or Rise/Fall)');
    if (bot.durationTicks !== durationTicks) throw new Error('Comparison bots must use the same contract duration');
    if (bot.symbol !== symbol) throw new Error('Comparison bots must use the same market');
    if (bot.currency !== currency) throw new Error('Comparison bots must use the same account currency');
    if (bot.dynamicStake !== dynamicStake || (!dynamicStake && bot.stakeCents !== referenceStake)) {
        throw new Error('Comparison bots must use the same fixed stake or all use variable stakes with the same reference pricing');
    }
}

function summarize(name: string, result: BacktestResult | MultiSessionResult): StrategyComparisonRow {
    return {
        name, ...summarizeCostScenario(result),
        trades: 'sessions' in result ? result.totalTrades : result.completed,
        wins: 'sessions' in result ? result.totalWins : result.wins,
        losses: 'sessions' in result ? result.totalLosses : result.losses,
    };
}

/** Preserve each bot's own initialization, strategy and stop rules.
 * Share the data, pricing, timing and external risk settings; no live orders.
 */
export function compareStrategies(
    ticks: readonly HistoricalTick[],
    config: BacktestConfig,
    primary: BacktestResult | MultiSessionResult,
    primaryName: string,
    bots: readonly ComparisonBot[],
    symbol: TesterSymbol,
    currency: TesterCurrency,
    windowTicks?: number,
): StrategyComparisonRow[] {
    if (!bots.length || bots.length > MAX_COMPARISON_BOTS) throw new Error('Select one to four comparison bots');
    const rows = [summarize(primaryName, primary)];
    for (const item of bots) {
        try {
            validateComparisonBot(item.bot, symbol, currency, config.stakeCents, !!config.dynamicStake, config.durationTicks ?? 1, !!config.directionalEntry);
            const ownConfig: BacktestConfig = {
                ...config, captureJournal: false,
                prepareHistory: item.bot.prepareHistory,
                initialize: item.bot.initialize,
                continueAfterSettlement: item.bot.continueAfterSettlement,
            };
            const result = windowTicks === undefined
                ? backtest(ticks, ownConfig, item.bot.strategy)
                : backtestSessions(ticks, ownConfig, item.bot.strategy, windowTicks);
            rows.push(summarize(item.name, result));
        } catch (reason) {
            throw new Error(item.name + ': ' + (reason instanceof Error ? reason.message : 'Comparison failed'));
        }
    }
    return rows;
}
