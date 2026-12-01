import { splitChronologicalHistory, validateChronologicalHoldout } from './holdout-validation';
import { strictOver2 } from './backtest';
import type { BacktestConfig } from './backtest';

const config: BacktestConfig = { startingBalanceCents: 1000, stakeCents: 100, maxTrades: 100, maxLossCents: 1000, payoutCents: () => 200 };
const ticks = [9, 8, 7, 6, 5, 4, 9, 0, 1, 2].map((digit, i) => ({ digit, epoch: i + 1 }));

describe('chronological holdout validation', () => {
    it('does not shuffle, overlap or settle across the split boundary', () => {
        const split = splitChronologicalHistory(ticks, 40);
        expect(split.development.map(t => t.epoch)).toEqual([1, 2, 3, 4, 5, 6]);
        expect(split.holdout.map(t => t.epoch)).toEqual([7, 8, 9, 10]);
        const result = validateChronologicalHoldout(ticks, config, strictOver2, 40);
        expect(result.development).toMatchObject({ trades: 5, wins: 5, profitCents: 500, firstEpoch: 1, lastEpoch: 6 });
        expect(result.holdout).toMatchObject({ trades: 3, wins: 0, profitCents: -300, firstEpoch: 7, lastEpoch: 10 });
    });
    it('initializes fresh state in each period and preserves strategy stops', () => {
        const init = jest.fn((ctx: Parameters<NonNullable<BacktestConfig['initialize']>>[0]) => { ctx.variables.set('count', 0); });
        const result = validateChronologicalHoldout(ticks, { ...config, initialize: init, continueAfterSettlement: () => false }, ctx => {
            expect(ctx.variables.get('count')).toBe(0);
            ctx.variables.set('count', 1);
            return { type: 'over', barrier: 2 };
        }, 40);
        expect(init).toHaveBeenCalledTimes(2);
        expect(result.development.trades).toBe(1);
        expect(result.holdout.trades).toBe(1);
    });
    it('uses equal window lengths, excludes incomplete tails and resets each window', () => {
        const history = Array.from({ length: 17 }, (_, i) => ({ epoch: i + 1, digit: i < 10 ? 9 : 0 }));
        const result = validateChronologicalHoldout(history, config, strictOver2, 40, 3);
        expect(result.development).toMatchObject({ sessions: 3, tickCount: 10, excludedTailTicks: 1, trades: 6, profitCents: 600 });
        expect(result.holdout).toMatchObject({ sessions: 2, tickCount: 7, excludedTailTicks: 1, trades: 4, profitCents: -400 });
    });
    it('rejects invalid percentages, insufficient periods and bad chronology at the boundary', () => {
        expect(() => splitChronologicalHistory(ticks, 5)).toThrow('10 to 50');
        expect(() => splitChronologicalHistory(ticks, 40, 3)).toThrow('Not enough');
        expect(() => splitChronologicalHistory(ticks, 40, 0)).toThrow('Invalid session');
        expect(() => splitChronologicalHistory(ticks.map((tick, i) => i === 6 ? { ...tick, epoch: 6 } : tick), 40)).toThrow('chronological');
    });
});
