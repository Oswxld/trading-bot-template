import { ANALYSIS_PRESETS, validSampleSize, normalizeObservation, normalizeBulkHistory,
    reconcileBulkHistory, createBulkDigitWindow } from '../bulk-digit-window';

describe('Bulk Trader rolling market analytics', () => {
    it('preserves trailing zeros and rejects invalid prices or precision', () => {
        expect(normalizeObservation(123.45, 1, 3).digit).toBe(0);
        expect(normalizeObservation(123.45, 1, 2).digit).toBe(5);
        expect(normalizeObservation(null, 1, 2)).toBeNull();
        expect(normalizeObservation(1, 1, 0.01)).toBeNull();
    });
    it.each(ANALYSIS_PRESETS)('maintains a bounded %i tick window', size => {
        const window = createBulkDigitWindow(size);
        for (let i = 0; i < size + 10; i++) window.append(normalizeObservation(i % 10, i + 1, 0));
        const s = window.snapshot();
        expect(s.sampleCount).toBe(size);
        expect(s.counts.reduce((a,b) => a+b,0)).toBe(size);
        expect(s.even + s.odd).toBe(size);
        expect(s.low + s.high).toBe(size);
        expect(s.recent.length).toBe(Math.min(30,size));
        expect(s.lastDigit).toBe(9);
    });
    it('uses deterministic ties, no phantom rank before data, and rejects stale ticks', () => {
        const window = createBulkDigitWindow(50);
        expect(window.snapshot().topThree).toEqual([]);
        expect(window.snapshot().lowest).toBeNull();
        for (let i = 0; i < 50; i++) window.append(normalizeObservation(i%10,i+1,0));
        expect(window.snapshot().topThree).toEqual([0,1,2]);
        expect(window.snapshot().lowest).toBe(9);
        expect(window.append(normalizeObservation(9,1,0))).toBe(false);
        expect(validSampleSize(50.5)).toBe(false);
        expect(validSampleSize(5001)).toBe(false);
    });
    it('validates history and reconciles buffered observations without double counting', () => {
        const history = normalizeBulkHistory({ pip_size: 2, history: {
            prices: [100.01,100.02,100.03], times: [1,2,3] } }, 50);
        const newTick = normalizeObservation(100.04,4,2);
        expect(reconcileBulkHistory(history,[history[1],history[2],newTick])).toEqual([...history,newTick]);
        expect(() => normalizeBulkHistory({pip_size:2,history:{prices:[1],times:[]}},50)).toThrow();
    });
});
