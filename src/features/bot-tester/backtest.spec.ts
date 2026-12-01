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
        expect(result.balanceHistory).toEqual([{ trade: 0, balanceCents: 1000 }, { trade: 1, balanceCents: 900 }, { trade: 2, balanceCents: 931 }, { trade: 3, balanceCents: 831 }]);
        expect(result.maxDrawdownCents).toBe(169);
    });
});

describe('trade journal and performance analytics', () => {
    it('records actual executed trades and reconciles journal, contract statistics and balance', () => {
        const result = backtest(history(9, 2, 3, 0, 9), { ...config, captureJournal: true }, strictOver2);
        expect(result.journal).toHaveLength(4);
        expect(result.journal[0]).toEqual({ trade: 1, entryEpoch: 1, purchaseEpoch: 1, purchaseDigit: 9, settlementEpoch: 2, entryDigit: 9, settlementDigit: 2,
            contract: 'over:2', stakeCents: 100, quotedPayoutCents: 131, receivedCents: 0, won: false, profitCents: -100, balanceCents: 900 });
        expect(result.journal[1]).toMatchObject({ receivedCents: 131, won: true, profitCents: 31, balanceCents: 931 });
        expect(result.journal.reduce((sum, row) => sum + row.profitCents, 0)).toBe(result.profitCents);
        expect(result.contractPerformance['over:2']).toEqual({ trades: 4, wins: 2, losses: 2, turnoverCents: 400, profitCents: -138 });
        expect(result).toMatchObject({ grossProfitCents: 62, grossLossCents: 200, profitFactor: .31, averageProfitCents: -34.5,
            longestWinStreak: 1, firstEntryEpoch: 1, elapsedSeconds: 4 });
        expect(result.maxDrawdownRatio).toBeCloseTo(.169);
    });
    it('counts variable stakes, distinct contract outcomes, winning streaks and skipped time', () => {
        const result = backtest(history(9, 0, 1, 8, 7), {
            ...config, dynamicStake: true, captureJournal: true,
            payoutCents: (_contract, stake) => stake * 2,
        }, ctx => ctx.previousTick.digit === 9 ? null : ctx.previousTick.digit === 0
            ? { type: 'under', barrier: 5, stakeCents: 50 }
            : { type: 'over', barrier: 5, stakeCents: 200 });
        expect(result.journal.map(row => row.stakeCents)).toEqual([50, 200, 200]);
        expect(result.contractPerformance).toEqual({
            'under:5': { trades: 1, wins: 1, losses: 0, turnoverCents: 50, profitCents: 50 },
            'over:5': { trades: 2, wins: 2, losses: 0, turnoverCents: 400, profitCents: 400 },
        });
        expect(result).toMatchObject({ longestWinStreak: 3, grossLossCents: 0, profitFactor: null, firstEntryEpoch: 2, elapsedSeconds: 3 });
    });
    it('leaves journal optional and distinguishes no trades from all wins', () => {
        expect(backtest(history(9, 8), config, strictOver2).journal).toEqual([]);
        expect(backtest(history(9, 8), config, () => null)).toMatchObject({ elapsedSeconds: null, firstEntryEpoch: null, profitFactor: null, averageProfitCents: null, longestWinStreak: 0 });
    });
});

describe('execution delay scenarios', () => {
    it('freezes the original decision across purchase delay and settles one tick after modeled purchase', () => {
        const seen: number[] = [];
        const result = backtest(history(9, 0, 8, 7, 2), { ...config, purchaseDelayTicks: 1, captureJournal: true }, ctx => {
            seen.push(ctx.previousTick.digit);
            return ctx.previousTick.digit >= 5 ? { type: 'over', barrier: 2 } : { type: 'under', barrier: 5 };
        });
        expect(seen).toEqual([9, 8]);
        expect(result.journal.map(row => [row.entryEpoch, row.purchaseEpoch, row.settlementEpoch, row.entryDigit, row.purchaseDigit, row.settlementDigit, row.contract, row.won])).toEqual([
            [1, 2, 3, 9, 0, 8, 'over:2', true], [3, 4, 5, 8, 7, 2, 'over:2', false],
        ]);
        expect(result).toMatchObject({ completed: 2, elapsedSeconds: 4, purchaseDelayTicks: 1, settlementCooldownTicks: 0 });
    });
    it('waits between settlements and decisions and never executes a partially observed contract', () => {
        const result = backtest(history(9, 8, 7, 6, 5, 4, 3, 2), {
            ...config, purchaseDelayTicks: 1, settlementCooldownTicks: 2, captureJournal: true,
        }, strictOver2);
        expect(result.journal.map(row => [row.entryEpoch, row.purchaseEpoch, row.settlementEpoch])).toEqual([[1, 2, 3], [5, 6, 7]]);
        expect(result).toMatchObject({ completed: 2, elapsedSeconds: 6, stopReason: 'history_exhausted' });
    });
    it('preserves actual settlement information in after-purchase rules and honors their stop', () => {
        const result = backtest(history(9, 0, 8, 7, 2), {
            ...config, purchaseDelayTicks: 1, settlementCooldownTicks: 2,
            continueAfterSettlement: ctx => { expect(ctx.previousTick.digit).toBe(8); return false; },
        }, strictOver2);
        expect(result).toMatchObject({ completed: 1, stopReason: 'strategy_stop', lastSettlementEpoch: 3 });
    });
    it('does not call strategy when a settlement cannot fit; rejects malformed delays', () => {
        const strategy = jest.fn(strictOver2);
        expect(backtest(history(9, 8), { ...config, purchaseDelayTicks: 1 }, strategy).completed).toBe(0);
        expect(strategy).not.toHaveBeenCalled();
        for (const delay of [-1, .5, 101, NaN]) {
            expect(() => backtest(history(9, 8), { ...config, purchaseDelayTicks: delay }, strictOver2)).toThrow('whole ticks');
            expect(() => backtest(history(9, 8), { ...config, settlementCooldownTicks: delay }, strictOver2)).toThrow('whole ticks');
        }
    });
});

describe('multi-tick digit contract duration', () => {
    it('settles on the final duration tick, ignoring interim digits, without overlapping contracts', () => {
        const seen: number[] = [];
        const result = backtest(history(9, 0, 1, 8, 9, 8, 2, 7), {
            ...config, durationTicks: 3, captureJournal: true,
        }, ctx => { seen.push(ctx.previousTick.digit); return strictOver2(ctx); });
        expect(seen).toEqual([9, 8]);
        expect(result.journal.map(row => [row.entryEpoch, row.purchaseEpoch, row.settlementEpoch, row.settlementDigit, row.won])).toEqual([
            [1, 1, 4, 8, true], [4, 4, 7, 2, false],
        ]);
        expect(result).toMatchObject({ completed: 2, durationTicks: 3, elapsedSeconds: 6, profitCents: -69 });
    });
    it('combines purchase delay, duration and cooldown without settling beyond the dataset', () => {
        const result = backtest(history(9, 1, 0, 8, 7, 6, 5, 4, 3, 2, 9), {
            ...config, durationTicks: 3, purchaseDelayTicks: 1, settlementCooldownTicks: 1, captureJournal: true,
        }, strictOver2);
        expect(result.journal.map(row => [row.entryEpoch, row.purchaseEpoch, row.settlementEpoch])).toEqual([[1, 2, 5], [6, 7, 10]]);
        expect(result).toMatchObject({ completed: 2, elapsedSeconds: 9 });
    });
    it('rejects invalid durations and never decides on incomplete contracts', () => {
        const strategy = jest.fn(strictOver2);
        expect(backtest(history(9, 8, 7), { ...config, durationTicks: 3 }, strategy).completed).toBe(0);
        expect(strategy).not.toHaveBeenCalled();
        for (const durationTicks of [0, 11, 1.5, NaN]) expect(() => backtest(history(9, 8), { ...config, durationTicks }, strictOver2)).toThrow('1 to 10');
    });
});
