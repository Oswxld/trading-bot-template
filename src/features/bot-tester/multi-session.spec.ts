import { backtestSessions } from './multi-session';
import { strictOver2 } from './backtest';
import type { BacktestConfig } from './backtest';

const config: BacktestConfig = { startingBalanceCents: 1000, stakeCents: 100, maxTrades: 10, maxLossCents: 1000, payoutCents: () => 200 };
const history = (...digits: number[]) => digits.map((digit, i) => ({ digit, epoch: 100 + i * 2 }));

describe('multi-session historical evaluation', () => {
    it('uses nonoverlapping full windows, independent balances, and reports the excluded tail', () => {
        const result = backtestSessions(history(9, 8, 7, 9, 0, 1, 9), config, strictOver2, 3);
        expect(result).toMatchObject({
            ticksCovered: 6, excludedTailTicks: 1, profitable: 1, unprofitable: 1, flat: 0, noTrades: 0,
            totalTrades: 4, totalWins: 2, totalLosses: 2, totalProfitCents: 0,
            averageProfitCents: 0, medianProfitCents: 0, bestProfitCents: 200, worstProfitCents: -200,
            worstDrawdownRatio: .2,
        });
        expect(result.sessions).toMatchObject([
            { session: 1, startEpoch: 100, endEpoch: 104, closingBalanceCents: 1200 },
            { session: 2, startEpoch: 106, endEpoch: 110, closingBalanceCents: 800 },
        ]);
    });
    it('resets variables and honors strategy stops instead of restarting within a window', () => {
        const result = backtestSessions(history(9, 8, 7, 6, 9, 0, 1, 2), {
            ...config,
            initialize: ctx => { ctx.variables.set('counter', 0); },
            continueAfterSettlement: ctx => {
                const count = (ctx.variables.get('counter') ?? 0) + 1;
                ctx.variables.set('counter', count);
                return count < 1;
            },
        }, strictOver2, 4);
        expect(result.sessions.map(session => session.completed)).toEqual([1, 1]);
        expect(result.stopCounts.strategy_stop).toBe(2);
        expect(result.totalTrades).toBe(2);
        expect(result.sessions.map(session => session.profitCents)).toEqual([100, -100]);
    });
    it('separates no-trade sessions from break-even sessions', () => {
        const result = backtestSessions(history(9, 8, 0, 9, 8, 0), config, () => null, 3);
        expect(result).toMatchObject({ noTrades: 2, flat: 0, totalTrades: 0, totalProfitCents: 0 });
        expect(backtestSessions(history(9, 8, 0, 9, 8, 0), config, strictOver2, 3).flat).toBe(2);
    });
    it('rejects invalid window sizes and chronology across window boundaries', () => {
        expect(() => backtestSessions(history(9, 8, 7, 6), config, strictOver2, 3)).toThrow('2 and 10,000');
        expect(() => backtestSessions(history(9, 8, 7, 6), config, strictOver2, 1)).toThrow('integer between 2');
        expect(() => backtestSessions([{ epoch: 1, digit: 9 }, { epoch: 2, digit: 8 }, { epoch: 2, digit: 7 }, { epoch: 3, digit: 6 }], config, strictOver2, 2)).toThrow('chronological');
    });
});
