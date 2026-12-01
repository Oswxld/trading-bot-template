import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { compileWorkspace } from './workspace-strategy';
import { backtest } from './backtest';
import { backtestSessions } from './multi-session';
import { validateChronologicalHoldout } from './holdout-validation';
import { compareTradingCosts } from './cost-comparison';
import { scenarioQuote } from './scenario-pricing';
import { isDirectionalContract } from './backtest';

const directory = resolve(process.cwd(), 'src/xml/ready-bots');
const catalog = readFileSync(resolve(process.cwd(), 'src/pages/trading-bots/trading-bots.tsx'), 'utf8');
const ids = Array.from(catalog.matchAll(/"id":\s*"([^"]+)"/g), match => match[1]);
const expected = ['bollinger-bands','digit-differs','digit-over-under','macd-momentum','moving-average','rsi-direction'];
// Test fixtures only. Deterministic varying candle closes exercise both signal
// directions, not historical performance or actual market quotes.
const ticks = Array.from({ length: 12000 }, (_, i) => {
    const price = (1000 + 15 * Math.sin(i / 360) + 4 * Math.sin(i / 37) + (i % 17) / 10).toFixed(2);
    return { epoch: 60 + i * 2, digit: Number(price.slice(-1)), price };
});
describe('Free Trading Bots catalog compatibility', () => {
    it('covers every bot offered by the actual Trading Bots page', () => {
        expect([...ids].sort()).toEqual(expected);
        expect(readdirSync(directory).filter(name => name.endsWith('.xml')).map(name => name.slice(0, -4)).sort()).toEqual(expected);
    });
    it.each(expected)('replays %s with original market, stake, duration and stops in single, multi and holdout modes', name => {
        const xml = readFileSync(resolve(directory, name + '.xml'), 'utf8');
        const bot = compileWorkspace(new DOMParser().parseFromString(xml, 'application/xml').documentElement, 'AUD');
        expect(bot).toMatchObject({ symbol: 'R_100', currency: 'AUD', stakeCents: 35, dynamicStake: false, durationTicks: name.startsWith('digit-') ? 1 : 5 });
        const grossInputs = Object.fromEntries(bot.contracts.map(contract => [contract.type + ':' + contract.barrier, contract.type === 'differs' ? 40 : 70]));
        const config = { startingBalanceCents: 10000, stakeCents: 35, maxTrades: 100, maxLossCents: 10000,
            durationTicks: bot.durationTicks, directionalEntry: bot.contracts.some(isDirectionalContract),
            payoutCents: (contract: typeof bot.contract) => scenarioQuote(35, grossInputs[contract.type + ':' + contract.barrier], 300).netPayoutCents,
            prepareHistory: bot.prepareHistory, initialize: bot.initialize, continueAfterSettlement: bot.continueAfterSettlement, captureJournal: true };
        const result = backtest(ticks, config, bot.strategy);
        expect(result.completed).toBeGreaterThan(0);
        expect(result.completed).toBeLessThanOrEqual(20);
        expect(result.journal.reduce((sum, row) => sum + row.profitCents, 0)).toBe(result.profitCents);
        expect(result.wins + result.losses).toBe(result.completed);
        const batch = backtestSessions(ticks, config, bot.strategy, 3000);
        expect(batch.sessions).toHaveLength(4);
        expect(batch.sessions.every(session => session.completed <= 20)).toBe(true);
        const comparison = compareTradingCosts(ticks, config, bot.strategy, grossInputs, 300, result);
        expect(comparison.configured.profitCents).toBe(result.profitCents);
        const holdout = validateChronologicalHoldout(ticks, config, bot.strategy, 50, 3000);
        expect(holdout.development.sessions).toBe(2);
        expect(holdout.holdout.sessions).toBe(2);
        expect(holdout.development.lastEpoch).toBeLessThan(holdout.holdout.firstEpoch);
    });
});

/** Model the importer structure observed in backward-compatibility.js.
 * This is a regression fixture for the serialized shape, not a browser import test. */
function modernShape(xml: string): Element {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    const el = (tag: string, attrs: Record<string, string> = {}) => {
        const node = doc.createElementNS(root.namespaceURI, tag);
        for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
        return node;
    };
    const children = (node: Element, tag: string) => Array.from(node.children).filter(child => child.localName === tag);
    const block = (type: string) => el('block', { type });
    const wrap = (tag: string, name: string, child: Element) => { const node = el(tag, { name }); node.appendChild(child); return node; };
    const chain = (nodes: Element[]) => {
        for (let i = 0; i < nodes.length - 1; i++) {
            const next = el('next'); next.appendChild(nodes[i + 1]); nodes[i].appendChild(next);
        }
        return nodes[0];
    };
    const trade = children(root, 'block').find(node => node.getAttribute('type') === 'trade')!;
    const modern = block('trade_definition');
    const fields = [
        ['trade_definition_market', 'MARKET_LIST', 'SUBMARKET_LIST', 'SYMBOL_LIST'],
        ['trade_definition_tradetype', 'TRADETYPECAT_LIST', 'TRADETYPE_LIST'],
        ['trade_definition_contracttype', 'TYPE_LIST'],
        ['trade_definition_candleinterval', 'CANDLEINTERVAL_LIST'],
        ['trade_definition_restartbuysell', 'TIME_MACHINE_ENABLED'],
        ['trade_definition_restartonerror', 'RESTARTONERROR'],
    ];
    const metadata = fields.map(([type, ...names]) => {
        const node = block(type);
        for (const name of names) {
            const input = children(trade, 'field').find(child => child.getAttribute('name') === name);
            if (input) node.appendChild(input.cloneNode(true));
        }
        return node;
    });
    modern.appendChild(wrap('statement', 'TRADE_OPTIONS', chain(metadata)));
    for (const item of children(trade, 'statement')) modern.appendChild(item);
    const options = Array.from(modern.getElementsByTagName('block')).find(node => node.getAttribute('type') === 'tradeOptions')!;
    options.setAttribute('type', 'trade_definition_tradeoptions');
    root.replaceChild(modern, trade);

    const vars = children(root, 'variables')[0];
    const byName = new Map(children(vars, 'variable').map(node => [node.textContent!, node.getAttribute('id')!]));
    const variableField = (name: string, fieldName = 'VAR') => {
        let id = byName.get(name);
        if (!id) {
            id = 'audit-var-' + byName.size;
            byName.set(name, id);
            const declaration = el('variable', { id }); declaration.textContent = name; vars.appendChild(declaration);
        }
        const field = el('field', { name: fieldName, id }); field.textContent = name; return field;
    };
    // The converter inserts an indicator statement before the statement
    // which consumed the legacy expression, then replaces it with a variable.
    const indicators = Array.from(root.getElementsByTagName('block')).filter(node => ['sma','rsi','bb','macda'].includes(node.getAttribute('type')!));
    for (const old of indicators) {
        const type = old.getAttribute('type')!;
        const statement = block(type + '_statement');
        const variable = 'audit-indicator-' + byName.size;
        statement.appendChild(variableField(variable, 'VARIABLE'));
        for (const field of children(old, 'field')) statement.appendChild(field.cloneNode(true));
        const mapping: Record<string, [string, string]> = { INPUT: ['input_list','INPUT_LIST'], PERIOD: ['period','PERIOD'], FAST_EMA_PERIOD: ['fast_ema_period','FAST_EMA_PERIOD'], SLOW_EMA_PERIOD: ['slow_ema_period','SLOW_EMA_PERIOD'], SMA_PERIOD: ['signal_ema_period','SIGNAL_EMA_PERIOD'], UPMULTIPLIER: ['std_dev_multiplier_up','UPMULTIPLIER'], DOWNMULTIPLIER: ['std_dev_multiplier_down','DOWNMULTIPLIER'] };
        const parts = children(old, 'value').map(input => {
            const [kind, name] = mapping[input.getAttribute('name')!];
            const part = block(kind); const value = input.cloneNode(true) as Element;
            value.setAttribute('name', name); part.appendChild(value); return part;
        });
        statement.appendChild(wrap('statement','STATEMENT',chain(parts)));
        let consumer = old.parentElement!;
        while (!(consumer.localName === 'block' && consumer.getAttribute('type') === 'variables_set')) consumer = consumer.parentElement!;
        const reference = block('variables_get'); reference.appendChild(variableField(variable));
        old.parentNode!.replaceChild(reference, old);
        consumer.parentNode!.replaceChild(statement, consumer);
        chain([statement, consumer]);
    }
    for (const field of Array.from(root.getElementsByTagName('field')).filter(node => node.getAttribute('name') === 'VAR' && !node.hasAttribute('id'))) {
        field.parentNode!.replaceChild(variableField(field.textContent!), field);
    }
    return root;
}

it.each(expected)('accepts the modern serialized shape of %s and preserves replay outcomes', name => {
    const xml = readFileSync(resolve(directory, name + '.xml'), 'utf8');
    const original = compileWorkspace(new DOMParser().parseFromString(xml, 'application/xml').documentElement, 'AUD');
    const converted = compileWorkspace(modernShape(xml), 'AUD');
    expect(converted.contracts).toEqual(original.contracts);
    expect(converted.indicatorSpecs).toEqual(original.indicatorSpecs);
    const evaluate = (bot: typeof original) => backtest(ticks, {
        startingBalanceCents: 10000, stakeCents: 35, maxTrades: 100, maxLossCents: 10000,
        durationTicks: bot.durationTicks, directionalEntry: bot.contracts.some(isDirectionalContract),
        payoutCents: () => 70, prepareHistory: bot.prepareHistory, initialize: bot.initialize,
        continueAfterSettlement: bot.continueAfterSettlement, captureJournal: true,
    }, bot.strategy);
    expect(evaluate(converted)).toEqual(evaluate(original));
});
