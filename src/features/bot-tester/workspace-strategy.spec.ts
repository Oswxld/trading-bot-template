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
    it('uses a loaded Under 5 strategy in historical replay without substituting Over 2', () => {
        const bot = compile(xml('DIGITUNDER', 5));
        const result = backtest([9, 2, 5, 0, 8].map((digit, i) => ({ digit, epoch: i + 1 })), {
            startingBalanceCents: 10000, stakeCents: bot.stakeCents, maxTrades: 4, maxLossCents: 1000,
            payoutCents: () => 200,
        }, bot.strategy);
        expect(result).toMatchObject({ completed: 4, wins: 2, losses: 2, closingBalanceCents: 9900 });
    });
    it('rejects unsupported markets, durations, dynamic stake and extra instructions', () => {
        for (const source of [
            xml().replace('1HZ100V', 'R_100'),
            xml().replace('name="DURATIONTYPE_LIST">t', 'name="DURATIONTYPE_LIST">m'),
            xml().replace('type="math_number"><field name="NUM">1.25', 'type="variables_get"><field name="NUM">1.25'),
            xml().replace('<block type="trade_again"/>', '<block type="variables_set"><next><block type="trade_again"/></next></block>'),
            xml().replace('</xml>', '<block type="notify"/></xml>'),
            xml().replace('type="purchase"', 'type="purchase" disabled="true"'),
        ]) expect(() => compile(source)).toThrow('Unsupported workspace bot');
    });
});
