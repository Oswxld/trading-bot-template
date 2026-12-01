import { TESTER_MARKETS, isTesterSymbol, tickInterval, marketName } from './markets';
import type { TesterSymbol } from './markets';
import { encodeHistory, decodeCachedHistory } from './history-cache';
import { compileWorkspace } from './workspace-strategy';

describe('supported Volatility markets', () => {
    it.each(Object.keys(TESTER_MARKETS) as TesterSymbol[])('preserves market and cadence for %s', symbol => {
        expect(isTesterSymbol(symbol)).toBe(true);
        const interval = symbol.startsWith('1HZ') ? 1 : 2;
        expect(tickInterval(symbol)).toBe(interval);
        expect(marketName(symbol)).toContain('Volatility');
        const ticks = [{ epoch: 100, digit: 3 }, { epoch: 100 + interval, digit: 8 }];
        expect(decodeCachedHistory(encodeHistory(symbol, ticks, 123), symbol, 2).ticks).toEqual(ticks);
        expect(() => encodeHistory(symbol, [{ epoch: 100, digit: 3 }, { epoch: 100 + (3 - interval), digit: 8 }], 123)).toThrow('nonconsecutive');
    });
    it('rejects unsupported markets and inherited object keys', () => {
        for (const value of ['frxEURUSD', 'BOOM1000', 'constructor', '__proto__', null]) expect(isTesterSymbol(value)).toBe(false);
    });
    it.each(['R_75', '1HZ25V', '1HZ250V'])('compiles the actual workspace market %s', symbol => {
        const xml = '<xml><block type="trade"><field name="SYMBOL_LIST">' + symbol + '</field><field name="TRADETYPECAT_LIST">digits</field><field name="TRADETYPE_LIST">overunder</field><field name="TYPE_LIST">both</field><statement name="SUBMARKET"><block type="tradeOptions"><field name="DURATIONTYPE_LIST">t</field><field name="CURRENCY_LIST">USD</field><value name="DURATION"><block type="math_number"><field name="NUM">1</field></block></value><value name="AMOUNT"><block type="math_number"><field name="NUM">1</field></block></value><value name="PREDICTION"><block type="math_number"><field name="NUM">2</field></block></value></block></statement></block><block type="before_purchase"><statement name="BEFOREPURCHASE_STACK"><block type="purchase"><field name="PURCHASE_LIST">DIGITOVER</field></block></statement></block><block type="after_purchase"><statement name="AFTERPURCHASE_STACK"><block type="trade_again"/></statement></block></xml>';
        expect(compileWorkspace(new DOMParser().parseFromString(xml, 'application/xml').documentElement).symbol).toBe(symbol);
    });
});
