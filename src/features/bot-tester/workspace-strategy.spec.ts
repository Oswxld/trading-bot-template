import { readFileSync } from 'fs';
import { resolve } from 'path';
import { compileWorkspace } from './workspace-strategy';
import { backtest } from './backtest';

const xml = (purchase = 'DIGITOVER', prediction = 2, stake = '1.25') => `
<xml xmlns="https://developers.google.com/blockly/xml">
 <block type="trade_definition">
  <statement name="TRADE_OPTIONS"><block type="trade_definition_market"><field name="SYMBOL_LIST">1HZ100V</field>
   <next><block type="trade_definition_tradetype"><field name="TRADETYPECAT_LIST">digits</field><field name="TRADETYPE_LIST">overunder</field>
    <next><block type="trade_definition_contracttype"><field name="TYPE_LIST">both</field>
     <next><block type="trade_definition_candleinterval"><next><block type="trade_definition_restartbuysell"><field name="TIME_MACHINE_ENABLED">FALSE</field><next><block type="trade_definition_restartonerror"/></next></block></next></block></next>
    </block></next>
   </block></next>
  </block></statement>
  <statement name="SUBMARKET"><block type="trade_definition_tradeoptions">
   <field name="DURATIONTYPE_LIST">t</field><field name="CURRENCY_LIST">USD</field>
   <value name="DURATION"><shadow type="math_number_positive"><field name="NUM">1</field></shadow></value>
   <value name="AMOUNT"><shadow type="math_number_positive"><field name="NUM">1</field></shadow><block type="math_number"><field name="NUM">${stake}</field></block></value>
   <value name="PREDICTION"><shadow type="math_number_positive"><field name="NUM">${prediction}</field></shadow></value>
  </block></statement>
 </block>
 <block type="before_purchase"><statement name="BEFOREPURCHASE_STACK"><block type="purchase"><field name="PURCHASE_LIST">${purchase}</field></block></statement></block>
 <block type="after_purchase"><statement name="AFTERPURCHASE_STACK"><block type="trade_again"/></statement></block>
 <block type="during_purchase"><statement name="DURING_PURCHASE_STACK"><block type="controls_if"><value name="IF0"><block type="check_sell"/></value></block></statement></block>
</xml>`;
const compile = (source: string) => compileWorkspace(new DOMParser().parseFromString(source, 'application/xml').documentElement);

describe('workspace strategy adapter', () => {
    it('uses the actual connected stake rather than the default shadow and reads Over 2', () => {
        const bot = compile(xml());
        expect(bot.stakeCents).toBe(125);
        expect(bot.contract).toEqual({ type: 'over', barrier: 2 });
    });
    it('preserves AUD denomination and stake cents without converting to USD', () => {
        const bot = compile(xml('DIGITOVER', 2, '1.25').replace('name="CURRENCY_LIST">USD', 'name="CURRENCY_LIST">AUD'));
        expect(bot.currency).toBe('AUD');
        expect(bot.stakeCents).toBe(125);
        const result = backtest([9, 3, 2].map((digit, i) => ({ digit, epoch: i + 1 })), {
            startingBalanceCents: 10000, stakeCents: bot.stakeCents!, maxTrades: 2, maxLossCents: 1000,
            payoutCents: () => 200,
        }, bot.strategy);
        expect(result).toMatchObject({ completed: 2, wins: 1, losses: 1, closingBalanceCents: 9950, profitCents: -50 });
        expect(compile(xml()).currency).toBe('USD');
    });
    it('rejects unsupported currencies rather than silently relabeling them', () => {
        expect(() => compile(xml().replace('name="CURRENCY_LIST">USD', 'name="CURRENCY_LIST">JPY'))).toThrow('only USD and AUD');
    });
    it('uses a loaded Under 5 strategy in historical replay without substituting Over 2', () => {
        const bot = compile(xml('DIGITUNDER', 5));
        const result = backtest([9, 2, 5, 0, 8].map((digit, i) => ({ digit, epoch: i + 1 })), {
            startingBalanceCents: 10000, stakeCents: bot.stakeCents!, maxTrades: 4, maxLossCents: 1000,
            payoutCents: () => 200,
        }, bot.strategy);
        expect(result).toMatchObject({ completed: 4, wins: 2, losses: 2, closingBalanceCents: 9900 });
    });
    it('rejects unsupported markets, durations, dynamic stake and extra instructions', () => {
        for (const source of [
            xml().replace('1HZ100V', 'frxEURUSD'),
            xml().replace('name="DURATIONTYPE_LIST">t', 'name="DURATIONTYPE_LIST">m'),
            xml().replace('type="math_number"><field name="NUM">1.25', 'type="variables_get"><field name="NUM">1.25'),
            xml().replace('<block type="trade_again"/>', '<block type="variables_set"><next><block type="trade_again"/></next></block>'),
            xml().replace('</xml>', '<block type="notify"/></xml>'),
            xml().replace('type="purchase"', 'type="purchase" disabled="true"'),
        ]) expect(() => compile(source)).toThrow('Unsupported workspace bot');
    });
});

describe('conditional workspace replay', () => {
    const purchase = (side: string) => '<block type="purchase"><field name="PURCHASE_LIST">' + side + '</field></block>';
    const number = (n: number) => '<block type="math_number"><field name="NUM">' + n + '</field></block>';
    const compare = (operator: string, a: string, b: string) =>
        '<block type="logic_compare"><field name="OP">' + operator + '</field><value name="A">' + a + '</value><value name="B">' + b + '</value></block>';
    const conditional = (condition: string, action: string, otherwise = '') =>
        '<block type="controls_if">' + (otherwise ? '<mutation else="1"/>' : '') + '<value name="IF0">' + condition +
        '</value><statement name="DO0">' + action + '</statement>' +
        (otherwise ? '<statement name="ELSE">' + otherwise + '</statement>' : '') + '</block>';
    const ticks = [7, 3, 8, 0, 9].map((digit, i) => ({ digit, epoch: i + 1 }));
    const config = { startingBalanceCents: 10000, stakeCents: 125, maxTrades: 10, maxLossCents: 2000, payoutCents: () => 200 };

    it('chooses branches from the previous tick and uses the respective contract prices', () => {
        const source = xml('DIGITOVER', 5).replace(purchase('DIGITOVER'), conditional(
            compare('GTE', '<block type="last_digit"/>', number(5)), purchase('DIGITUNDER'), purchase('DIGITOVER')
        ));
        const bot = compile(source);
        const result = backtest(ticks, { ...config, payoutCents: contract => contract.type === 'under' ? 210 : 270,
            continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy);
        expect(result).toMatchObject({ completed: 4, wins: 4, closingBalanceCents: 10460,
            contractCounts: { 'under:5': 2, 'over:5': 2 } });
    });
    it('skips ticks when no purchase is selected', () => {
        const bot = compile(xml().replace(purchase('DIGITOVER'), conditional(
            compare('GTE', '<block type="last_digit"/>', number(8)), purchase('DIGITOVER')
        )));
        const result = backtest(ticks, config, bot.strategy);
        expect(result).toMatchObject({ completed: 1, wins: 0, losses: 1 });
    });
    it('honors conditional trade again limits after settlement', () => {
        const bot = compile(xml().replace('<block type="trade_again"/>', conditional(
            compare('LT', '<block type="total_runs"/>', number(2)), '<block type="trade_again"/>'
        )));
        expect(backtest(ticks, { ...config, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy))
            .toMatchObject({ completed: 2, stopReason: 'strategy_stop', closingBalanceCents: 10150 });
    });
    it('honors post-trade result and stops without evaluating another purchase', () => {
        const bot = compile(xml().replace('<block type="trade_again"/>', conditional(
            '<block type="contract_check_result"><field name="CHECK_RESULT">win</field></block>', '<block type="trade_again"/>'
        )));
        expect(backtest(ticks, { ...config, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy))
            .toMatchObject({ completed: 3, wins: 2, losses: 1, stopReason: 'strategy_stop' });
    });
    it('rejects unsupported expressions even in unreachable branches', () => {
        expect(() => compile(xml().replace(purchase('DIGITOVER'), conditional(
            '<block type="logic_boolean"><field name="BOOL">TRUE</field></block>', purchase('DIGITOVER'), '<block type="notify"/>'
        )))).toThrow('Unsupported workspace bot');
    });
});

describe('numeric workspace variables', () => {
    const declare = (source: string) => source.replace('<block type="trade_definition">', '<variables><variable id="counter-id">Counter</variable></variables><block type="trade_definition">');
    const field = '<field name="VAR" id="counter-id">Counter</field>';
    const number = (n: number) => '<block type="math_number"><field name="NUM">' + n + '</field></block>';
    const get = '<block type="variables_get">' + field + '</block>';
    const assign = (value: string) => '<block type="variables_set">' + field + '<value name="VALUE">' + value + '</value></block>';
    const init = (source: string, value: string) => source.replace('<statement name="SUBMARKET">', '<statement name="INITIALIZATION">' + assign(value) + '</statement><statement name="SUBMARKET">');
    const changeThen = (following: string) => '<block type="math_change">' + field + '<value name="DELTA">' + number(1) + '</value><next>' + following + '</next></block>';
    const repeatIf = (n: number) => '<block type="controls_if"><value name="IF0"><block type="logic_compare"><field name="OP">LT</field><value name="A">' + get + '</value><value name="B">' + number(n) + '</value></block></value><statement name="DO0"><block type="trade_again"/></statement></block>';
    const config = { startingBalanceCents: 10000, stakeCents: 125, maxTrades: 20, maxLossCents: 2000, payoutCents: () => 200 };
    const ticks = [9, 8, 7, 6, 5, 4].map((digit, i) => ({ digit, epoch: i + 1 }));

    it('initializes once, increments after settlement and stops at the configured count', () => {
        const bot = compile(init(declare(xml()), number(0)).replace('<block type="trade_again"/>', changeThen(repeatIf(3))));
        const options = { ...config, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement };
        const first = backtest(ticks, options, bot.strategy);
        expect(first).toMatchObject({ completed: 3, wins: 3, closingBalanceCents: 10225, stopReason: 'strategy_stop' });
        expect(backtest(ticks, options, bot.strategy)).toEqual(first);
    });
    it('supports ordered assignment using arithmetic and a variable reference', () => {
        const add = '<block type="math_arithmetic"><field name="OP">ADD</field><value name="A">' + get + '</value><value name="B">' + number(1) + '</value></block>';
        const assignment = assign(add).replace(/<\/block>$/, '<next>' + repeatIf(4) + '</next></block>');
        const bot = compile(init(declare(xml()), number(2)).replace('<block type="trade_again"/>', assignment));
        expect(backtest(ticks, { ...config, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy))
            .toMatchObject({ completed: 2, stopReason: 'strategy_stop' });
    });
    it('fails closed when variables are read before assignment', () => {
        const bot = compile(declare(xml()).replace('<block type="trade_again"/>', repeatIf(3)));
        expect(() => backtest(ticks, { ...config, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy))
            .toThrow('read before assignment');
    });
    it('rejects undeclared variables and access to market data at initialization', () => {
        expect(() => compile(xml().replace('<block type="trade_again"/>', repeatIf(3)))).toThrow('undeclared');
        expect(() => compile(init(declare(xml()), '<block type="last_digit"/>'))).toThrow('unavailable during initialization');
    });
});

describe('variable-driven prediction replay', () => {
    const variable = '<field name="VAR" id="prediction-id">Prediction</field>';
    const number = (n: number) => '<block type="math_number"><field name="NUM">' + n + '</field></block>';
    const set = (n: number, following = '') => '<block type="variables_set">' + variable +
        '<value name="VALUE">' + number(n) + '</value>' + (following ? '<next>' + following + '</next>' : '') + '</block>';
    const again = '<block type="trade_again"/>';
    const dynamic = (initial: number, after: string) => xml().replace('<block type="trade_definition">',
        '<variables><variable id="prediction-id">Prediction</variable></variables><block type="trade_definition">')
        .replace('<statement name="SUBMARKET">', '<statement name="INITIALIZATION">' + set(initial) + '</statement><statement name="SUBMARKET">')
        .replace('<value name="PREDICTION"><shadow type="math_number_positive"><field name="NUM">2</field></shadow></value>',
            '<value name="PREDICTION"><block type="variables_get">' + variable + '</block></value>')
        .replace(again, after);
    const config = { startingBalanceCents: 10000, stakeCents: 125, maxTrades: 10, maxLossCents: 2000, payoutCents: () => 200 };
    const ticks = [9, 3, 4, 8].map((digit, i) => ({ digit, epoch: i + 1 }));

    it('recalculates prediction at the next trade cycle and uses contract-specific prices', () => {
        const bot = compile(dynamic(2, set(5, again)));
        const seen: number[] = [];
        const result = backtest(ticks, { ...config, initialize: bot.initialize,
            continueAfterSettlement: bot.continueAfterSettlement, payoutCents: contract => {
                seen.push(contract.barrier);
                return contract.barrier === 2 ? 170 : 250;
            } }, bot.strategy);
        expect(bot.dynamicPrediction).toBe(true);
        expect(seen).toEqual([2, 5, 5]);
        expect(result).toMatchObject({ completed: 3, wins: 2, losses: 1, closingBalanceCents: 10045,
            contractCounts: { 'over:2': 1, 'over:5': 2 } });
    });

    it('rejects an impossible or non-integer runtime prediction', () => {
        for (const prediction of [9, 2.5, 10]) {
            const bot = compile(dynamic(prediction, again));
            expect(() => backtest(ticks, { ...config, initialize: bot.initialize,
                continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy)).toThrow('prediction');
        }
    });

    it('fails when a required contract price is unavailable instead of substituting another quote', () => {
        const bot = compile(dynamic(2, set(5, again)));
        expect(() => backtest(ticks, { ...config, initialize: bot.initialize,
            continueAfterSettlement: bot.continueAfterSettlement, payoutCents: contract => {
                if (contract.barrier === 5) throw new Error('Missing payout assumption');
                return 170;
            } }, bot.strategy)).toThrow('Missing payout assumption');
    });
});

describe('variable stake replay', () => {
    const variable = '<field name="VAR" id="stake-id">Stake</field>';
    const num = (value: number) => '<block type="math_number"><field name="NUM">' + value + '</field></block>';
    const set = (value: number, following = '') => '<block type="variables_set">' + variable +
        '<value name="VALUE">' + num(value) + '</value>' + (following ? '<next>' + following + '</next>' : '') + '</block>';
    const botXml = (initial: number, subsequent: number) => xml().replace('<block type="trade_definition">',
        '<variables><variable id="stake-id">Stake</variable></variables><block type="trade_definition">')
        .replace('<statement name="SUBMARKET">', '<statement name="INITIALIZATION">' + set(initial) + '</statement><statement name="SUBMARKET">')
        .replace(/<value name="AMOUNT">[\s\S]*?<\/value>/, '<value name="AMOUNT"><block type="variables_get">' + variable + '</block></value>')
        .replace('<block type="trade_again"/>', set(subsequent, '<block type="trade_again"/>'));
    const ticks = [8, 1, 9, 0].map((digit, i) => ({ digit, epoch: i + 1 }));
    const config = { startingBalanceCents: 1000, stakeCents: 100, dynamicStake: true, maxTrades: 10, maxLossCents: 500,
        payoutCents: (_contract: unknown, amount: number) => amount * 2, markupCents: (_contract: unknown, amount: number) => amount / 100 };

    it('accounts for each executed stake rather than multiplying a fixed stake by the trade count', () => {
        const bot = compile(botXml(1, 2));
        expect(bot.dynamicStake).toBe(true);
        expect(bot.stakeCents).toBeNull();
        expect(backtest(ticks, { ...config, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy))
            .toMatchObject({ completed: 3, closingBalanceCents: 900, turnoverCents: 500, largestStakeCents: 200,
                estimatedMarkupCents: 5, contractTurnoverCents: { 'over:2': 500 } });
    });
    it('does not execute a proposed stake that would exceed the remaining loss budget', () => {
        const bot = compile(botXml(1, 5));
        expect(backtest(ticks, { ...config, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy))
            .toMatchObject({ completed: 1, closingBalanceCents: 900, turnoverCents: 100, estimatedMarkupCents: 1, stopReason: 'loss_limit' });
    });
    it('does not execute a stake larger than the virtual balance', () => {
        const bot = compile(botXml(1, 10));
        expect(backtest(ticks, { ...config, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy))
            .toMatchObject({ completed: 1, stopReason: 'insufficient_balance', turnoverCents: 100 });
    });
});

describe('bundled Digit Over/Under bot', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/xml/ready-bots/digit-over-under.xml'), 'utf8');
    const loaded = (accountCurrency?: string, input = source) =>
        compileWorkspace(new DOMParser().parseFromString(input, 'application/xml').documentElement, accountCurrency);
    const config = { startingBalanceCents: 10000, stakeCents: 35, maxTrades: 100, maxLossCents: 1000, payoutCents: () => 70 };
    const history = (digits: number[]) => digits.map((digit, i) => ({ digit, epoch: 100 + i * 2 }));

    it('reads actual XML and uses account AUD instead of the stored USD label', () => {
        const bot = loaded('AUD');
        expect(bot).toMatchObject({ currency: 'AUD', symbol: 'R_100', stakeCents: 35, dynamicStake: false });
        expect(bot.contracts).toEqual([{ type: 'under', barrier: 5 }, { type: 'over', barrier: 5 }]);
        const result = backtest(history([6, 3, 9, 5, 8]), { ...config, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy);
        expect(result).toMatchObject({ completed: 4, wins: 2, losses: 2, profitCents: 0, contractCounts: { 'under:5': 3, 'over:5': 1 } });
    });
    it('reads AUD from the account when the non-serializable currency label is missing', () => {
        expect(loaded('AUD', source.replace('<field name="CURRENCY_LIST">USD</field>', '')).currency).toBe('AUD');
        expect(compileWorkspace(new DOMParser().parseFromString(xml().replace('<field name="CURRENCY_LIST">USD</field>', ''), 'application/xml').documentElement, 'AUD').currency).toBe('AUD');
    });
    it('honors the original 20-trade limit, profit target and loss cutoff', () => {
        const bot = loaded('AUD');
        const run = (digits: number[], payout: number) => backtest(history(digits), { ...config, payoutCents: () => payout, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement }, bot.strategy);
        expect(run(Array.from({ length: 30 }, (_, i) => i % 4 < 2 ? 6 : 3), 70)).toMatchObject({ completed: 20, stopReason: 'strategy_stop' });
        expect(run(Array(30).fill(8), 70)).toMatchObject({ completed: 9, profitCents: -315, stopReason: 'strategy_stop' });
        expect(run(Array.from({ length: 30 }, (_, i) => i % 2 ? 3 : 8), 135)).toMatchObject({ completed: 5, profitCents: 500, stopReason: 'strategy_stop' });
    });
});

describe('additional digit contract families', () => {
    const ticks = [9, 0, 5, 2, 7].map((digit, i) => ({ digit, epoch: i + 1 }));
    const config = { startingBalanceCents: 10000, stakeCents: 125, maxTrades: 4, maxLossCents: 10000, payoutCents: () => 250 };
    it.each([['DIGITMATCH', 'match', 1], ['DIGITDIFF', 'differs', 3]] as const)('compiles and settles %s', (purchase, type, wins) => {
        const bot = compile(xml(purchase, 5).replace('>overunder<', '>matchesdiffers<'));
        expect(bot.contract).toEqual({ type, barrier: 5 });
        expect(backtest(ticks, config, bot.strategy)).toMatchObject({ completed: 4, wins, losses: 4 - wins });
    });
    const parity = (purchase: string) => xml(purchase).replace('>overunder<', '>evenodd<')
        .replace(/<value name="PREDICTION">[\s\S]*?<\/value>/, '');
    it.each([['DIGITEVEN', 'even'], ['DIGITODD', 'odd']] as const)('compiles %s without a prediction', (purchase, type) => {
        const bot = compile(parity(purchase));
        expect(bot.contract).toEqual({ type, barrier: 0 });
        expect(bot.dynamicPrediction).toBe(false);
        expect(backtest(ticks, config, bot.strategy)).toMatchObject({ completed: 4, wins: 2, losses: 2 });
    });
    it('rejects mismatched families and parity prediction blocks', () => {
        expect(() => compile(xml('DIGITDIFF'))).toThrow('unsupported purchase contract');
        expect(() => compile(xml('DIGITEVEN').replace('>overunder<', '>evenodd<'))).toThrow('must not contain a prediction');
    });
    it('compiles the repository bundled Digit Differs bot and respects its original stop rules', () => {
        const source = readFileSync(resolve(process.cwd(), 'src/xml/ready-bots/digit-differs.xml'), 'utf8');
        const bot = compileWorkspace(new DOMParser().parseFromString(source, 'application/xml').documentElement, 'AUD');
        expect(bot).toMatchObject({ currency: 'AUD', symbol: 'R_100', stakeCents: 35, contract: { type: 'differs', barrier: 5 } });
        const result = backtest(Array.from({ length: 40 }, (_, i) => ({ epoch: i + 1, digit: 0 })), {
            ...config, maxTrades: 100, stakeCents: 35, payoutCents: () => 38,
            initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement,
        }, bot.strategy);
        expect(result).toMatchObject({ completed: 20, wins: 20, stopReason: 'strategy_stop', profitCents: 60 });
    });
});

describe('fixed multi-tick bot duration', () => {
    it('reads the literal duration from the actual bot', () => {
        const source = xml().replace('name="DURATION"><shadow type="math_number_positive"><field name="NUM">1</field>', 'name="DURATION"><shadow type="math_number_positive"><field name="NUM">5</field>');
        expect(compile(source).durationTicks).toBe(5);
        expect(() => compile(source.replace('name="DURATION"><shadow type="math_number_positive"><field name="NUM">5</field>', 'name="DURATION"><shadow type="math_number_positive"><field name="NUM">11</field>'))).toThrow('1 to 10');
    });
});
