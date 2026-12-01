import { encodeHistory, decodeCachedHistory } from './history-cache';

describe('persistent historical digit cache', () => {
    it('losslessly round-trips 2-second market history in a compact byte array', () => {
        const ticks = [{ epoch: 100, digit: 0 }, { epoch: 102, digit: 9 }, { epoch: 104, digit: 5 }];
        const entry = encodeHistory('R_100', ticks, 1234);
        expect(entry.digits.byteLength).toBe(3);
        expect(decodeCachedHistory(entry, 'R_100', 3)).toEqual({ ticks, savedAt: 1234 });
    });
    it('preserves one-second market cadence and rejects cross-market or wrong-count cache entries', () => {
        const ticks = [{ epoch: 100, digit: 9 }, { epoch: 101, digit: 0 }];
        const entry = encodeHistory('1HZ100V', ticks, 1234);
        expect(decodeCachedHistory(entry, '1HZ100V', 2).ticks).toEqual(ticks);
        expect(() => decodeCachedHistory(entry, 'R_100', 2)).toThrow('invalid');
        expect(() => decodeCachedHistory(entry, '1HZ100V', 3)).toThrow('invalid');
    });
    it('rejects gaps, invalid digits and malformed or stale-schema storage', () => {
        expect(() => encodeHistory('R_100', [{ epoch: 100, digit: 2 }, { epoch: 104, digit: 1 }])).toThrow('nonconsecutive');
        expect(() => encodeHistory('R_100', [{ epoch: 100, digit: 2 }, { epoch: 102, digit: 10 }])).toThrow('nonconsecutive');
        const entry = encodeHistory('R_100', [{ epoch: 100, digit: 2 }, { epoch: 102, digit: 1 }], 1234);
        expect(() => decodeCachedHistory({ ...entry, version: 2 }, 'R_100', 2)).toThrow('invalid');
        expect(() => decodeCachedHistory({ ...entry, lastEpoch: 103 }, 'R_100', 2)).toThrow('invalid');
        expect(() => decodeCachedHistory({ ...entry, digits: new Uint8Array([2, 255]) }, 'R_100', 2)).toThrow('invalid digit');
        expect(() => decodeCachedHistory(null, 'R_100', 2)).toThrow('invalid');
    });
});
