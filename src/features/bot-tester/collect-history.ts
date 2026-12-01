import type { PublicMarketDataClient, PublicMarketResponse } from '../digit-analyzer/services/public-market-data-client';
import { normalizeLiveTick } from '../digit-analyzer/utils/normalize-tick';
import type { HistoricalTick } from './backtest';

import type { TesterSymbol } from './workspace-strategy';

import { tickInterval } from './markets';
export { marketName, tickInterval } from './markets';
const PAGE_SIZE = 5000;
const MAX_TICKS = 1_000_000;

export function decodeHistory(response: PublicMarketResponse, limit: number, start?: number, end?: number, symbol: TesterSymbol = '1HZ100V', preservePrices = false): HistoricalTick[] {
    if (response.msg_type !== 'history' || response.subscription) throw new Error('Expected an unsubscribed history response');
    const history = response.history as { prices?: unknown[]; times?: unknown[] } | undefined;
    if (!history || !Array.isArray(history.prices) || !Array.isArray(history.times) ||
        history.prices.length !== history.times.length || history.times.length > limit ||
        !Number.isInteger(response.pip_size) || Number(response.pip_size) < 0 || Number(response.pip_size) > 12) {
        throw new Error('Malformed historical tick data or missing precision');
    }
    const ticks: HistoricalTick[] = [];
    for (let i = 0; i < history.times.length; i++) {
        const normalized = normalizeLiveTick({
            msg_type: 'tick',
            tick: { symbol, epoch: history.times[i], quote: history.prices[i], pip_size: response.pip_size },
        }, symbol, i + 1);
        if (!normalized || (start !== undefined && normalized.epoch < start) ||
            (end !== undefined && normalized.epoch > end) ||
            (i > 0 && normalized.epoch !== ticks[i - 1].epoch + tickInterval(symbol))) {
            throw new Error('Invalid, overlapping or missing ticks; cannot safely replay this history');
        }
        ticks.push({ epoch: normalized.epoch, digit: normalized.digit, ...(preservePrices ? { price: normalized.quote } : {}) });
    }
    return ticks;
}

/** Fetch backward in bounded, non-overlapping windows. Fail closed on missing data.
 * The caller owns the public-only connection and can cancel by closing it.
 */
export async function collectHistory(
    client: Pick<PublicMarketDataClient, 'request'>,
    count: number,
    onProgress: (loaded: number) => void = () => undefined,
    cancelled: () => boolean = () => false,
    pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 250)),
    symbol: TesterSymbol = '1HZ100V',
    preservePrices = false
): Promise<HistoricalTick[]> {
    if (!Number.isInteger(count) || count < 2 || count > MAX_TICKS) throw new Error('History count must be 2 to 1 million');
    const pages: HistoricalTick[][] = [];
    let loaded = 0;
    let end: number | undefined;
    while (loaded < count) {
        if (cancelled()) throw new Error('History download cancelled');
        const size = Math.min(PAGE_SIZE, count - loaded);
        const start = end === undefined ? undefined : Math.max(1, end - (size - 1) * tickInterval(symbol));
        const request = end === undefined
            ? { ticks_history: symbol, count: size, end: 'latest' as const, style: 'ticks' as const }
            : { ticks_history: symbol, count: size, end: String(end), start: start!, style: 'ticks' as const };
        const response = await client.request(request);
        if (cancelled()) throw new Error('History download cancelled');
        const page = decodeHistory(response, size, start, end, symbol, preservePrices);
        if (!page.length || (end !== undefined && page[page.length - 1].epoch !== end)) {
            throw new Error('History incomplete at ' + (end ?? 'latest') + '; no missing data will be fabricated');
        }
        pages.push(page);
        loaded += page.length;
        end = page[0].epoch - tickInterval(symbol);
        onProgress(loaded);
        if (loaded < count) {
            if (end < 1) throw new Error('Historical boundary reached before requested count');
            await pause();
        }
    }
    return pages.reverse().flat();
}
