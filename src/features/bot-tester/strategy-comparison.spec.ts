import { backtest, strictOver2 } from './backtest';
import type { BacktestConfig } from './backtest';
import { backtestSessions } from './multi-session';
import { compareStrategies, validateComparisonBot } from './strategy-comparison';
import type { WorkspaceStrategy } from './workspace-strategy';

const config: BacktestConfig = { startingBalanceCents: 1000, stakeCents: 100, maxTrades: 10, maxLossCents: 1000, payoutCents: () => 200 };
const ticks = [9, 8, 0, 9, 7, 6].map((digit, i) => ({ digit, epoch: i + 1 }));
const bot: WorkspaceStrategy = {
    symbol: 'R_100', currency: 'AUD', stakeCents: 100, durationTicks: 1, dynamicStake: false, dynamicPrediction: false,
    contract: { type: 'under', barrier: 5 }, contracts: [{ type: 'under', barrier: 5 }],
    initialize: ctx => { ctx.variables.set('count', 0); },
    strategy: ctx => { expect(ctx.variables.get('count')).toBe(0); return { type: 'under', barrier: 5 }; },
    continueAfterSettlement: () => false,
};
const items = [{ name: 'Under.xml', xml: '<xml/>', bot }];

describe('side-by-side historical strategy comparison', () => {
    it('preserves each bot initialization and internal stop while sharing the external configuration', () => {
        const primary = backtest(ticks, config, strictOver2);
        const rows = compareStrategies(ticks, config, primary, 'Primary', items, 'R_100', 'AUD');
        expect(rows).toMatchObject([
            { name: 'Primary', trades: 5, wins: 4, profitCents: 300 },
            { name: 'Under.xml', trades: 1, wins: 0, profitCents: -100 },
        ]);
    });
    it('uses identical non-overlapping session windows and resets each bot independently', () => {
        const primary = backtestSessions(ticks, config, strictOver2, 3);
        const rows = compareStrategies(ticks, config, primary, 'Primary', items, 'R_100', 'AUD', 3);
        expect(rows).toMatchObject([
            { sessions: 2, trades: 4, profitableSessions: 1, profitCents: 200 },
            { sessions: 2, trades: 2, profitableSessions: 0, profitCents: -200 },
        ]);
    });
    it('rejects different market, currency, fixed stake or stake mode', () => {
        expect(() => validateComparisonBot(bot, '1HZ100V', 'AUD', 100, false)).toThrow('same market');
        expect(() => validateComparisonBot(bot, 'R_100', 'USD', 100, false)).toThrow('same account currency');
        expect(() => validateComparisonBot(bot, 'R_100', 'AUD', 200, false)).toThrow('same fixed stake');
        expect(() => validateComparisonBot(bot, 'R_100', 'AUD', 100, true)).toThrow('same fixed stake');
        expect(() => validateComparisonBot(bot, 'R_100', 'AUD', 100, false, 5)).toThrow('same contract duration');
    });
});
