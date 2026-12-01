import type { HistoricalTick } from './backtest';
import type { TesterSymbol } from './workspace-strategy';
import { validPrice } from './market-prices';
import { isTesterSymbol, tickInterval } from './markets';

const DB_NAME = 'bot-tester-public-history-v1';
const STORE = 'datasets';
const VERSION = 1;
const MAX_TICKS = 1_000_000;

type CacheEntry = {
    version: 1;
    symbol: TesterSymbol;
    count: number;
    firstEpoch: number;
    lastEpoch: number;
    savedAt: number;
    digits: Uint8Array;
    prices?: string[];
};

const keyFor = (symbol: TesterSymbol, count: number) => symbol + ':' + count;
function validateKey(symbol: TesterSymbol, count: number) {
    if (!isTesterSymbol(symbol) || !Number.isSafeInteger(count) || count < 2 || count > MAX_TICKS) {
        throw new Error('Invalid historical cache key');
    }
}

/** Store only validated consecutive market digits. Timestamps are losslessly
 * reconstructed from the first epoch and the known market cadence.
 * No account IDs, credentials, bot XML, quotes or balances are stored here.
 */
export function encodeHistory(symbol: TesterSymbol, ticks: readonly HistoricalTick[], savedAt = Date.now()): CacheEntry {
    validateKey(symbol, ticks.length);
    if (!Number.isSafeInteger(savedAt) || savedAt <= 0) throw new Error('Invalid cache timestamp');
    const firstEpoch = ticks[0].epoch;
    if (!Number.isSafeInteger(firstEpoch) || firstEpoch < 1 || firstEpoch > 9999999999) throw new Error('Invalid historical timestamp');
    const digits = new Uint8Array(ticks.length);
    const hasPrices = ticks.some(tick => tick.price !== undefined);
    const prices = hasPrices ? new Array<string>(ticks.length) : undefined;
    for (let i = 0; i < ticks.length; i++) {
        const tick = ticks[i];
        if (tick.epoch !== firstEpoch + i * tickInterval(symbol) || tick.epoch > 9999999999 ||
            !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9) throw new Error('Invalid or nonconsecutive cache ticks');
        digits[i] = tick.digit;
        if (prices) {
            if (!validPrice(tick.price, tick.digit)) throw new Error('Invalid or incomplete historical prices');
            prices[i] = tick.price;
        }
    }
    return { version: VERSION, symbol, count: ticks.length, firstEpoch, lastEpoch: ticks[ticks.length - 1].epoch, savedAt, digits, ...(prices ? { prices } : {}) };
}

export function decodeCachedHistory(value: unknown, symbol: TesterSymbol, count: number): { ticks: HistoricalTick[]; savedAt: number } {
    validateKey(symbol, count);
    const entry = value as Partial<CacheEntry> | null;
    if (!entry || entry.version !== VERSION || entry.symbol !== symbol || entry.count !== count ||
        !(entry.digits instanceof Uint8Array) || entry.digits.length !== count ||
        typeof entry.firstEpoch !== 'number' || !Number.isSafeInteger(entry.firstEpoch) || entry.firstEpoch < 1 ||
        entry.lastEpoch !== entry.firstEpoch + (count - 1) * tickInterval(symbol) || entry.lastEpoch > 9999999999 ||
        typeof entry.savedAt !== 'number' || !Number.isSafeInteger(entry.savedAt) || entry.savedAt <= 0 ||
        entry.savedAt > 8640000000000000) throw new Error('Cached history is invalid; download it again');
    if (entry.prices !== undefined && (!Array.isArray(entry.prices) || entry.prices.length !== count)) throw new Error('Cached prices are incomplete');
    const start = entry.firstEpoch;
    const ticks = new Array<HistoricalTick>(count);
    for (let i = 0; i < count; i++) {
        const digit = entry.digits[i];
        if (digit > 9) throw new Error('Cached history contains an invalid digit; download it again');
        const price = entry.prices?.[i];
        if (entry.prices && !validPrice(price, digit)) throw new Error('Cached price is invalid');
        ticks[i] = { epoch: start + i * tickInterval(symbol), digit, ...(price !== undefined ? { price } : {}) };
    }
    return { ticks, savedAt: entry.savedAt };
}

function openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('Browser history storage is unavailable')); return; }
        const request = indexedDB.open(DB_NAME, VERSION);
        let expired = false;
        const timer = setTimeout(() => { expired = true; reject(new Error('Opening local history storage timed out')); }, 10000);
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
        };
        request.onsuccess = () => {
            clearTimeout(timer);
            if (expired) { request.result.close(); return; }
            request.result.onversionchange = () => request.result.close();
            resolve(request.result);
        };
        request.onerror = () => { clearTimeout(timer); reject(request.error ?? new Error('Unable to open local history storage')); };
        request.onblocked = () => { clearTimeout(timer); expired = true; reject(new Error('Local history storage is blocked by another tab')); };
    });
}

async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await openDatabase();
    try {
        return await new Promise<T>((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const timer = setTimeout(() => {
                try { tx.abort(); } catch { /* already closed */ }
                reject(new Error('Local history storage operation timed out'));
            }, 15000);
            tx.onabort = tx.onerror = () => { clearTimeout(timer); reject(tx.error ?? new Error('Local history storage operation failed')); };
            let request: IDBRequest<T>;
            try { request = operation(tx.objectStore(STORE)); } catch (reason) { clearTimeout(timer); reject(reason); return; }
            tx.oncomplete = () => { clearTimeout(timer); resolve(request.result); };
        });
    } finally { db.close(); }
}

/** Called only after a complete direct Deriv download, never on CSV import. */
export async function saveDownloadedHistory(symbol: TesterSymbol, ticks: readonly HistoricalTick[]): Promise<void> {
    const entry = encodeHistory(symbol, ticks);
    await transaction('readwrite', store => store.put(entry, keyFor(symbol, ticks.length)));
}

export async function loadSavedHistory(symbol: TesterSymbol, count: number): Promise<ReturnType<typeof decodeCachedHistory> | null> {
    validateKey(symbol, count);
    const value = await transaction('readonly', store => store.get(keyFor(symbol, count)));
    return value === undefined ? null : decodeCachedHistory(value, symbol, count);
}

export async function clearSavedHistory(): Promise<void> {
    await transaction('readwrite', store => store.clear());
}
