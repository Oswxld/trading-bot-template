import { backtest, strictOver2 } from './backtest';
import type { BacktestConfig } from './backtest';
import { backtestSessions } from './multi-session';
import { compareTradingCosts } from './cost-comparison';
import { scenarioQuote, scaledScenarioQuote } from './scenario-pricing';

const gross = { 'over:2': 150 };
const config: BacktestConfig = {
    startingBalanceCents: 1000, stakeCents: 100, maxTrades: 10, maxLossCents: 1000,
    payoutCents: () => scenarioQuote(100, 150, 300).netPayoutCents,
};
const history = (...digits: number[]) => digits.map((digit, i) => ({ digit, epoch: 100 + i * 2 }));

describe('customer trading cost comparison', () => {
    it('compares actual replay results, deducting extra modeled costs only from winning payouts', () => {
        const ticks = history(9, 8, 0, 7);
        const result = backtest(ticks, config, strictOver2);
        const comparison = compareTradingCosts(ticks, config, strictOver2, gross, 300, result);
        expect(comparison.baseline.profitCents).toBe(0);
        expect(comparison.configured.profitCents).toBe(-10);
        expect(comparison.baseline.winRate).toBe(2 / 3);
        expect(comparison.configured.winRate).toBe(2 / 3);
    });
    it('reruns internal profit stops rather than extrapolating the configured trade path', () => {
        const ticks = history(9, 8, 7, 0);
        const stoppingConfig = { ...config, continueAfterSettlement: (ctx: { profitCents: number }) => ctx.profitCents < 50 };
        const result = backtest(ticks, stoppingConfig, strictOver2);
        const comparison = compareTradingCosts(ticks, stoppingConfig, strictOver2, gross, 300, result);
        expect(comparison.baseline.profitCents).toBe(50);
        expect(comparison.configured.profitCents).toBe(90);
        expect(comparison.baseline.averageTradeProfitCents).toBe(50);
        expect(comparison.configured.averageTradeProfitCents).toBe(45);
    });
    it('compares the same complete chronological windows in batch mode', () => {
        const ticks = history(9, 8, 0, 9, 7, 6, 9);
        const result = backtestSessions(ticks, config, strictOver2, 3);
        const comparison = compareTradingCosts(ticks, config, strictOver2, gross, 300, result, 3);
        expect(comparison.baseline.sessions).toBe(2);
        expect(comparison.configured.sessions).toBe(2);
        expect(comparison.baseline.profitCents).toBe(50);
        expect(comparison.configured.profitCents).toBe(35);
        expect(comparison.baseline.averageSessionProfitCents).toBe(25);
    });
    it('preserves variable stakes and rejects unsupported comparison rates', () => {
        const ticks = history(9, 8, 7);
        const dynamicConfig = { ...config, dynamicStake: true, payoutCents: (_contract: unknown, stake: number) => scaledScenarioQuote(stake, 100, 150, 300).netPayoutCents };
        const strategy = () => ({ type: 'over' as const, barrier: 2, stakeCents: 200 });
        const result = backtest(ticks, dynamicConfig, strategy);
        expect(compareTradingCosts(ticks, dynamicConfig, strategy, gross, 300, result).baseline.profitCents).toBe(200);
        expect(compareTradingCosts(ticks, dynamicConfig, strategy, gross, 300, result).configured.profitCents).toBe(182);
        expect(() => compareTradingCosts(ticks, dynamicConfig, strategy, gross, 0, result)).toThrow('above 0%');
    });
});
