import type { HistoricalTick } from './backtest';
import { validPrice } from './market-prices';

export type CandleField = 'open' | 'high' | 'low' | 'close' | 'epoch';
export type Candle = Readonly<{ epoch: number; endEpoch: number; open: number; high: number; low: number; close: number }>;
export type IndicatorSpec = Readonly<{ interval: number; field: CandleField; kind: 'read' | 'sma' | 'ema' | 'rsi' | 'bb' | 'macd'; period: number; slow?: number; signal?: number; result?: number; up?: number; down?: number }>;
export type IndicatorReader = (epoch: number) => readonly (number | undefined)[];
export const CANDLE_INTERVALS = [60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400];

/** Only full UTC-aligned buckets, never a partial opening or trailing candle.
 * Availability starts at the next bucket boundary, not the last tick's time. */
export function buildCandles(ticks: readonly HistoricalTick[], interval: number, cadence: number): Candle[] {
    if (!CANDLE_INTERVALS.includes(interval) || ![1, 2].includes(cadence)) throw new Error('Unsupported candle interval or cadence');
    const result: Candle[] = [];
    let bucket = -1, count = 0, open = 0, high = 0, low = 0, close = 0, first = 0, last = 0;
    const finish = () => {
        if (count === interval / cadence && first >= bucket && first < bucket + cadence && last >= bucket + interval - cadence && last < bucket + interval) {
            result.push({ epoch: bucket, endEpoch: bucket + interval, open, high, low, close });
        }
    };
    for (const tick of ticks) {
        if (!validPrice(tick.price, tick.digit)) throw new Error('Candle analysis requires complete historical prices. Download fresh Deriv history.');
        if (last && tick.epoch !== last + cadence) throw new Error('Candle analysis requires consecutive market ticks');
        const next = Math.floor(tick.epoch / interval) * interval;
        const price = Number(tick.price);
        if (bucket !== next) {
            finish(); bucket = next; count = 0; first = tick.epoch; open = high = low = price;
        }
        high = Math.max(high, price); low = Math.min(low, price); close = price; count++; last = tick.epoch;
    }
    if (bucket >= 0) finish();
    return result;
}

type Series = (number | undefined)[];
function ema(values: Series, period: number): Series {
    let n = 0, sum = 0, previous: number | undefined;
    return values.map(value => {
        if (value === undefined) return undefined;
        if (previous === undefined) {
            sum += value; n++;
            if (n < period) return undefined;
            previous = sum / period;
        } else previous += (value - previous) * 2 / (period + 1);
        return previous;
    });
}
export function indicatorSeries(candles: readonly Candle[], spec: IndicatorSpec): Series {
    const values = candles.map(c => c[spec.field]);
    const p = spec.period;
    if (!Number.isInteger(p) || p < 1 || p > 500) throw new Error('Indicator period must be 1 to 500');
    if (spec.kind === 'read') return values.map((_, i) => values[i - p + 1]);
    if (spec.kind === 'ema') return ema(values, p);
    if (spec.kind === 'rsi') {
        let gain = 0, loss = 0;
        return values.map((value, i) => {
            if (!i) return undefined;
            const diff = value - values[i - 1];
            if (i <= p) { gain += Math.max(diff, 0) / p; loss += Math.max(-diff, 0) / p; }
            else { gain = (gain * (p - 1) + Math.max(diff, 0)) / p; loss = (loss * (p - 1) + Math.max(-diff, 0)) / p; }
            if (i < p) return undefined;
            return loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
        });
    }
    if (spec.kind === 'macd') {
        const fast = ema(values, p), slow = ema(values, spec.slow!);
        const line = fast.map((value, i) => value === undefined || slow[i] === undefined ? undefined : value - slow[i]!);
        const signal = ema(line, spec.signal!);
        return line.map((value, i) => spec.result === 1 ? value : spec.result === 2 ? signal[i] : value === undefined || signal[i] === undefined ? undefined : value - signal[i]!);
    }
    return values.map((_, i) => {
        if (i + 1 < p) return undefined;
        let total = 0;
        for (let j = i - p + 1; j <= i; j++) total += values[j];
        const mean = total / p;
        if (spec.kind === 'sma' || spec.result === 0) return mean;
        let squares = 0;
        for (let j = i - p + 1; j <= i; j++) squares += (values[j] - mean) ** 2;
        const sd = Math.sqrt(squares / p);
        return spec.result === 1 ? mean + spec.up! * sd : mean - spec.down! * sd;
    });
}

export function prepareIndicators(ticks: readonly HistoricalTick[], specs: readonly IndicatorSpec[], cadence: number): IndicatorReader {
    const candles = new Map<number, Candle[]>();
    const series = specs.map(spec => {
        let group = candles.get(spec.interval);
        if (!group) { group = buildCandles(ticks, spec.interval, cadence); candles.set(spec.interval, group); }
        return { group, values: indicatorSeries(group, spec) };
    });
    let previousEpoch = -1;
    let previous: readonly (number | undefined)[] = [];
    return epoch => {
        if (epoch === previousEpoch) return previous;
        previousEpoch = epoch;
        previous = series.map(({ group, values }) => {
            let lo = 0, hi = group.length;
            while (lo < hi) { const mid = (lo + hi) >>> 1; if (group[mid].endEpoch <= epoch) lo = mid + 1; else hi = mid; }
            return values[lo - 1];
        });
        return previous;
    };
}
