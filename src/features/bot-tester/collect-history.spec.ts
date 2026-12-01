import { collectHistory, decodeHistory } from './collect-history';
import type { PublicMarketDataClient, PublicMarketResponse } from '../digit-analyzer/services/public-market-data-client';

const response = (first: number, count: number): PublicMarketResponse => ({
    msg_type: 'history', pip_size: 3,
    history: { times: Array.from({ length: count }, (_, i) => first + i), prices: Array(count).fill(123.45) },
});
const immediate = async () => undefined;

describe('Bot Tester historical collector', () => {
    it('preserves trailing zero digits', () => {
        expect(decodeHistory(response(100, 2), 2)).toEqual([{ epoch: 100, digit: 0 }, { epoch: 101, digit: 0 }]);
    });
    it('requests non-overlapping windows and returns oldest first', async () => {
        const request = jest.fn().mockResolvedValueOnce(response(1000, 5000)).mockResolvedValueOnce(response(998, 2));
        const progress = jest.fn();
        const result = await collectHistory({ request } as Pick<PublicMarketDataClient, 'request'>, 5002, progress, () => false, immediate);
        expect(request).toHaveBeenNthCalledWith(1, { ticks_history: '1HZ100V', count: 5000, end: 'latest', style: 'ticks' });
        expect(request).toHaveBeenNthCalledWith(2, { ticks_history: '1HZ100V', count: 2, end: '999', start: 998, style: 'ticks' });
        expect(result).toHaveLength(5002);
        expect(result[0].epoch).toBe(998);
        expect(result[result.length - 1].epoch).toBe(5999);
        expect(progress.mock.calls).toEqual([[5000], [5002]]);
    });
    it('rejects incomplete page boundaries', async () => {
        const request = jest.fn().mockResolvedValueOnce(response(1000, 5000)).mockResolvedValueOnce(response(998, 1));
        await expect(collectHistory({ request }, 5002, undefined, () => false, immediate)).rejects.toThrow('History incomplete');
    });
    it('rejects gaps and duplicate epochs rather than inventing missing ticks', () => {
        for (const times of [[100, 102], [100, 100]]) {
            expect(() => decodeHistory({ msg_type: 'history', pip_size: 2, history: { times, prices: [1.2, 1.3] } }, 2)).toThrow();
        }
    });
    it('rejects subscription responses and invalid precision', () => {
        expect(() => decodeHistory({ ...response(100, 2), subscription: { id: 'unexpected' } }, 2)).toThrow();
        expect(() => decodeHistory({ ...response(100, 2), pip_size: undefined }, 2)).toThrow();
    });
    it('does not issue another request once cancelled', async () => {
        const request = jest.fn().mockResolvedValue(response(1000, 5000));
        let cancelled = false;
        await expect(collectHistory({ request }, 5002, () => { cancelled = true; }, () => cancelled, immediate)).rejects.toThrow('cancelled');
        expect(request).toHaveBeenCalledTimes(1);
    });
});

describe('regular Volatility 100 history', () => {
    const twoSecondPage = (first: number, count: number): PublicMarketResponse => ({
        msg_type: 'history', pip_size: 3,
        history: { times: Array.from({ length: count }, (_, i) => first + i * 2), prices: Array(count).fill(123.45) },
    });
    it('loads consecutive R_100 ticks with two-second windows and no overlapping pages', async () => {
        const request = jest.fn().mockResolvedValueOnce(twoSecondPage(2000, 5000)).mockResolvedValueOnce(twoSecondPage(1996, 2));
        const result = await collectHistory({ request }, 5002, undefined, () => false, immediate, 'R_100');
        expect(request).toHaveBeenNthCalledWith(1, { ticks_history: 'R_100', count: 5000, end: 'latest', style: 'ticks' });
        expect(request).toHaveBeenNthCalledWith(2, { ticks_history: 'R_100', count: 2, end: '1998', start: 1996, style: 'ticks' });
        expect(result).toHaveLength(5002);
        expect(result[0].epoch).toBe(1996);
        expect(result[result.length - 1].epoch).toBe(11998);
        expect(() => decodeHistory(twoSecondPage(100, 2), 2)).toThrow();
    });
});
