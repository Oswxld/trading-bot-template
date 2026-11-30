import { backtest, strictOver2 } from './backtest';

const config = {
    startingBalanceCents: 1000,
    stakeCents: 100,
    maxTrades: 1000,
    maxLossCents: 1000,
    payoutCents: () => 131,
};
const history = (...digits: number[]) => digits.map((digit, i) => ({ epoch: i + 1, digit }));

describe('historical bot tester', () => {
    it('settles strictly above 2 on the next tick and accounts in cents', () => {
        const result = backtest(history(9, 2, 3, 0, 9), config, strictOver2);
        expect(result).toMatchObject({
            completed: 4, wins: 2, losses: 2, winRate: 0.5,
            closingBalanceCents: 862, profitCents: -138, turnoverCents: 400,
            maxDrawdownCents: 169, longestLossStreak: 1, stopReason: 'history_exhausted',
            lastSettlementEpoch: 5,
        });
    });
    it('does not place orders without sufficient virtual balance', () => {
        const result = backtest(history(9, 2, 0, 1), {
            ...config, startingBalanceCents: 150, maxLossCents: 150,
        }, strictOver2);
        expect(result).toMatchObject({ completed: 1, closingBalanceCents: 50, stopReason: 'insufficient_balance' });
    });
    it('honors the worst-case session loss budget', () => {
        const result = backtest(history(9, 2, 0, 8), { ...config, maxLossCents: 150 }, strictOver2);
        expect(result).toMatchObject({ completed: 1, stopReason: 'loss_limit' });
    });
    it('gives strategies only information available before settlement', () => {
        const seen: number[] = [];
        const result = backtest(history(9, 2, 8, 0), { ...config, maxTrades: 1 }, context => {
            seen.push(context.previousTick.digit);
            return context.previousTick.digit === 9 ? { type: 'over', barrier: 2 } : null;
        });
        expect(seen).toEqual([9]);
        expect(result).toMatchObject({ completed: 1, wins: 0, stopReason: 'trade_limit' });
    });
    it('rejects duplicate timestamps and invalid digits', () => {
        expect(() => backtest([{epoch: 1, digit: 2}, {epoch: 1, digit: 4}], config, strictOver2)).toThrow();
        expect(() => backtest(history(0, 10), config, strictOver2)).toThrow();
    });
    it('reports no win rate when nothing is traded', () => {
        expect(backtest(history(4, 5), config, () => null).winRate).toBeNull();
    });
});

describe('balance trajectory', () => {
    it('includes the start, every small-test settlement and the exact extremes', () => {
        const result = backtest(history(9, 2, 3, 0, 9), config, strictOver2);
        expect(result.balanceHistory).toEqual([
            { trade: 0, balanceCents: 1000 }, { trade: 1, balanceCents: 900 },
            { trade: 2, balanceCents: 931 }, { trade: 3, balanceCents: 831 },
            { trade: 4, balanceCents: 862 },
        ]);
        expect(result.lowestBalanceCents).toBe(831);
        expect(result.highestBalanceCents).toBe(1000);
    });
    it('retains the final point even when sampling and ending early', () => {
        const result = backtest(history(9, 2, 3, 0), { ...config, maxTrades: 10000 }, strictOver2);
        expect(result.balanceHistory).toEqual([{ trade: 0, balanceCents: 1000 }, { trade: 3, balanceCents: 831 }]);
        expect(result.maxDrawdownCents).toBe(169);
    });
});
