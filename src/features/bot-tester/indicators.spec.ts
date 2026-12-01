import { readFileSync } from 'fs';
import { resolve } from 'path';
import { buildCandles, indicatorSeries, prepareIndicators } from './indicators';
import type { IndicatorSpec } from './indicators';
import { compileWorkspace } from './workspace-strategy';
import { backtest } from './backtest';

const history = (count: number, start = 60) => Array.from({ length: count }, (_, i) => {
    const price = (100 + Math.floor(i / 30)).toFixed(2);
    return { epoch: start + i * 2, digit: 0, price };
});
const spec: IndicatorSpec = { interval: 60, field: 'close', kind: 'sma', period: 2 };

describe('completed candle indicator replay', () => {
    it('discards incomplete opening and closing buckets and preserves OHLC', () => {
        const ticks = history(64, 56);
        const candles = buildCandles(ticks, 60, 2);
        expect(candles.map(c => [c.epoch, c.endEpoch])).toEqual([[60, 120], [120, 180]]);
        expect(candles[0]).toMatchObject({ open: 100, low: 100, high: 101, close: 101 });
    });
    it('does not expose a completed candle before its closing boundary', () => {
        const reader = prepareIndicators(history(100), [spec], 2);
        expect(reader(179)).toEqual([undefined]);
        expect(reader(180)).toEqual([100.5]);
        expect(reader(239)).toEqual([100.5]);
        expect(reader(240)).toEqual([101.5]);
    });
    it('uses the correct warmup and known indicator values', () => {
        const candles = buildCandles(history(180), 60, 2);
        expect(indicatorSeries(candles, spec)).toEqual([undefined, 100.5, 101.5, 102.5, 103.5, 104.5]);
        expect(indicatorSeries(candles, { ...spec, kind: 'ema' })[5]).toBeCloseTo(104.5);
        expect(indicatorSeries(candles, { ...spec, kind: 'rsi' })[2]).toBe(100);
        expect(indicatorSeries(candles, { ...spec, kind: 'bb', up: 2, down: 2, result: 1 })[1]).toBe(101.5);
        expect(indicatorSeries(candles, { ...spec, kind: 'macd', slow: 3, signal: 2, result: 0 })[3]).toBeCloseTo(0);
    });
    it.each(['moving-average', 'rsi-direction', 'bollinger-bands', 'macd-momentum'])('compiles bundled %s and waits for historical warmup', name => {
        const xml = readFileSync(resolve(process.cwd(), 'src/xml/ready-bots/' + name + '.xml'), 'utf8');
        const bot = compileWorkspace(new DOMParser().parseFromString(xml, 'application/xml').documentElement, 'AUD');
        expect(bot.indicatorSpecs?.length).toBeGreaterThan(0);
        expect(bot.prepareHistory).toBeDefined();
        const config = { startingBalanceCents: 10000, stakeCents: 35, maxTrades: 100, maxLossCents: 10000,
            payoutCents: () => 65, durationTicks: bot.durationTicks, directionalEntry: true,
            prepareHistory: bot.prepareHistory, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement, captureJournal: true };
        expect(backtest(history(10), config, bot.strategy).completed).toBe(0);
        const result = backtest(history(3000), config, bot.strategy);
        expect(result.completed).toBeLessThanOrEqual(20);
        if (name === 'moving-average' || name === 'rsi-direction') {
            expect(result.completed).toBeGreaterThan(0);
            expect(result.journal[0].entryEpoch).toBeGreaterThanOrEqual(60 + (name === 'moving-average' ? 21 : 15) * 60);
        }
    });
    it('rejects missing price data or gaps rather than inventing candles', () => {
        expect(() => buildCandles([{ epoch: 60, digit: 0 }], 60, 2)).toThrow('complete historical prices');
        expect(() => buildCandles([history(3)[0], history(3)[2]], 60, 2)).toThrow('consecutive');
    });
});
