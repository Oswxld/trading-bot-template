import { backtest } from './backtest';
import { comparePrices, validPrice } from './market-prices';
import { decodeHistory } from './collect-history';
import { encodeHistory, decodeCachedHistory } from './history-cache';
import { compileWorkspace } from './workspace-strategy';
import { fetchCurrentQuotes } from './current-quotes';

const config = { startingBalanceCents: 1000, stakeCents: 100, maxTrades: 10, maxLossCents: 1000, payoutCents: () => 200, directionalEntry: true, captureJournal: true };
const history = (...prices: string[]) => prices.map((price, i) => ({ epoch: i + 1, price, digit: Number(price[price.length - 1]) }));

describe('strict directional historical scenarios', () => {
    it('compares decimal quotes precisely and rejects missing or inconsistent prices', () => {
        expect(comparePrices('123.450', '123.45')).toBe(0);
        expect(comparePrices('99999999999999999999.000000000001', '99999999999999999999.000000000002')).toBe(-1);
        expect(validPrice('123.450', 0)).toBe(true);
        expect(validPrice('123.450', 5)).toBe(false);
        expect(() => backtest([{ epoch: 1, digit: 2 }, { epoch: 2, digit: 3 }], config, () => ({ type: 'rise', barrier: 0 }))).toThrow('complete historical prices');
    });
    it('uses the first tick after modeled purchase as entry and the later expiry price, with equality losing', () => {
        const ticks = history('100.0', '99.0', '99.1', '101.0', '101.0', '100.0', '99.0');
        const rise = backtest(ticks, config, () => ({ type: 'rise', barrier: 0 }));
        expect(rise.journal.map(row => [row.purchaseEpoch, row.entrySpotEpoch, row.settlementEpoch, row.entrySpotPrice, row.settlementPrice, row.won])).toEqual([
            [1, 2, 3, '99.0', '99.1', true], [3, 4, 5, '101.0', '101.0', false], [5, 6, 7, '100.0', '99.0', false],
        ]);
        expect(rise).toMatchObject({ completed: 3, wins: 1, profitCents: -100 });
        const fall = backtest(ticks, config, () => ({ type: 'fall', barrier: 0 }));
        expect(fall.journal.map(row => row.won)).toEqual([false, false, true]);
    });
    it('preserves full precision from real response shape and round-trips cache; legacy digits remain usable', () => {
        const ticks = decodeHistory({ msg_type: 'history', pip_size: 3, history: { prices: [123.45, 123.451], times: [100, 102] } }, 2, undefined, undefined, 'R_100', true);
        expect(ticks).toEqual([{ epoch: 100, digit: 0, price: '123.450' }, { epoch: 102, digit: 1, price: '123.451' }]);
        expect(decodeCachedHistory(encodeHistory('R_100', ticks, 123), 'R_100', 2).ticks).toEqual(ticks);
        const legacy = ticks.map(({ epoch, digit }) => ({ epoch, digit }));
        expect(decodeCachedHistory(encodeHistory('R_100', legacy, 123), 'R_100', 2).ticks).toEqual(legacy);
    });
    it('compiles plain CALL/PUT bot definitions without a digit prediction', () => {
        const xml = (side: string) => '<xml><block type="trade"><field name="SYMBOL_LIST">R_100</field><field name="TRADETYPECAT_LIST">callput</field><field name="TRADETYPE_LIST">callput</field><field name="TYPE_LIST">both</field><statement name="SUBMARKET"><block type="tradeOptions"><field name="DURATIONTYPE_LIST">t</field><field name="CURRENCY_LIST">USD</field><value name="DURATION"><block type="math_number"><field name="NUM">5</field></block></value><value name="AMOUNT"><block type="math_number"><field name="NUM">1</field></block></value></block></statement></block><block type="before_purchase"><statement name="BEFOREPURCHASE_STACK"><block type="purchase"><field name="PURCHASE_LIST">' + side + '</field></block></statement></block><block type="after_purchase"><statement name="AFTERPURCHASE_STACK"><block type="trade_again"/></statement></block></xml>';
        for (const [code, type] of [['CALL', 'rise'], ['PUT', 'fall']]) {
            const bot = compileWorkspace(new DOMParser().parseFromString(xml(code), 'application/xml').documentElement);
            expect(bot).toMatchObject({ durationTicks: 5, contract: { type, barrier: 0 }, dynamicPrediction: false });
        }
        expect(() => compileWorkspace(new DOMParser().parseFromString(xml('CALLE'), 'application/xml').documentElement)).toThrow('unsupported purchase contract');
    });
    it('requests barrier-free directional price proposals with the configured duration', async () => {
        const send = jest.fn().mockResolvedValue({ msg_type: 'proposal', proposal: { ask_price: 1, payout: 1.9 } });
        await fetchCurrentQuotes({ request: send }, [{ type: 'rise', barrier: 0 }, { type: 'fall', barrier: 0 }], 'R_100', 'USD', 100, undefined, async () => {}, 5);
        expect(send.mock.calls.map(([request]) => request.contract_type)).toEqual(['CALL', 'PUT']);
        expect(send.mock.calls[0][0]).not.toHaveProperty('barrier');
        expect(send.mock.calls[0][0].duration).toBe(5);
    });
});
