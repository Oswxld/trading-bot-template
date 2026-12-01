import type { DigitContract, HistoricalStrategy } from './backtest';

export type WorkspaceStrategy = Readonly<{
    symbol: '1HZ100V';
    stakeCents: number;
    contract: DigitContract;
    strategy: HistoricalStrategy;
}>;

const fail = (message: string): never => { throw new Error('Unsupported workspace bot: ' + message); };
const children = (node: Element, tag: string) => Array.from(node.children).filter(child => child.localName === tag);
const named = (node: Element, tag: string, name: string): Element | undefined => {
    const matches = children(node, tag).filter(child => child.getAttribute('name') === name);
    if (matches.length > 1) fail('duplicate ' + name);
    return matches[0];
};
const field = (node: Element, name: string) => named(node, 'field', name)?.textContent?.trim() ?? '';
const type = (node: Element) => node.getAttribute('type') ?? '';
const onlyBlock = (node: Element | undefined): Element | undefined => {
    if (!node) return undefined;
    const blocks = children(node, 'block');
    if (blocks.length > 1) fail('multiple blocks in one connection');
    return blocks[0];
};

/** Compile a deliberately narrow, auditable subset. Never execute Blockly-generated
 * JavaScript, call live Bot APIs, or silently substitute the baseline.
 */
export function compileWorkspace(root: Element): WorkspaceStrategy {
    if (root.localName !== 'xml' || root.getAttribute('collection') === 'true') fail('load one bot, not a collection');
    const visited = new Set<Element>();
    const take = (node: Element | undefined, expected: string): Element => {
        if (!node || type(node) !== expected) return fail('expected ' + expected);
        if (node.getAttribute('disabled') === 'true' || node.getAttribute('enabled') === 'false') fail('disabled blocks are not supported');
        visited.add(node);
        return node;
    };
    const top = children(root, 'block');
    const pick = (expected: string) => {
        const matches = top.filter(node => type(node) === expected);
        if (matches.length !== 1) return fail('expected one ' + expected);
        return take(matches[0], expected);
    };
    const statement = (node: Element, name: string) => onlyBlock(named(node, 'statement', name));
    const next = (node: Element) => onlyBlock(children(node, 'next')[0]);
    const number = (node: Element, name: string): number => {
        const input = named(node, 'value', name);
        if (!input) return fail('missing ' + name);
        const actual = onlyBlock(input);
        const shadows = children(input, 'shadow');
        if (shadows.length > 1) fail('multiple shadow values');
        const literal = actual ?? shadows[0];
        if (!literal || !['math_number', 'math_number_positive'].includes(type(literal))) return fail(name + ' must be a literal number');
        take(literal, type(literal));
        // A numeric shadow may coexist with the actual literal, but cannot hide logic.
        if (actual && shadows[0]) {
            if (!['math_number', 'math_number_positive'].includes(type(shadows[0]))) fail('non-numeric shadow');
            take(shadows[0], type(shadows[0]));
        }
        const raw = field(literal, 'NUM');
        if (!/^\d+(\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) return fail('invalid ' + name);
        return Number(raw);
    };
    const trade = pick('trade_definition');
    let market = take(statement(trade, 'TRADE_OPTIONS'), 'trade_definition_market');
    if (field(market, 'SYMBOL_LIST') !== '1HZ100V') fail('only Volatility 100 (1s) is supported');
    const tradeType = take(next(market), 'trade_definition_tradetype');
    if (field(tradeType, 'TRADETYPECAT_LIST') !== 'digits' || field(tradeType, 'TRADETYPE_LIST') !== 'overunder') fail('only Digit Over/Under is supported');
    const contractType = take(next(tradeType), 'trade_definition_contracttype');
    let metadata = next(contractType);
    for (const expected of ['trade_definition_candleinterval', 'trade_definition_restartbuysell', 'trade_definition_restartonerror']) {
        if (metadata && type(metadata) === expected) {
            const item = take(metadata, expected);
            if (expected === 'trade_definition_restartbuysell' && field(item, 'TIME_MACHINE_ENABLED') === 'TRUE') fail('restart buy/sell is unsupported');
            metadata = next(item);
        }
    }
    if (metadata) fail('unsupported trade definition options');
    const options = take(statement(trade, 'SUBMARKET'), 'trade_definition_tradeoptions');
    if (field(options, 'DURATIONTYPE_LIST') !== 't' || number(options, 'DURATION') !== 1 || field(options, 'CURRENCY_LIST') !== 'USD') {
        fail('only one-tick USD stake contracts are supported');
    }
    const stake = number(options, 'AMOUNT');
    const stakeCents = Math.round(stake * 100);
    if (!Number.isSafeInteger(stakeCents) || stakeCents < 1 || Math.abs(stake * 100 - stakeCents) > 1e-7) fail('stake must be positive USD cents');
    const barrier = number(options, 'PREDICTION');
    if (!Number.isInteger(barrier) || barrier < 0 || barrier > 9) fail('invalid digit prediction');
    const before = pick('before_purchase');
    const purchase = take(statement(before, 'BEFOREPURCHASE_STACK'), 'purchase');
    const purchaseType = field(purchase, 'PURCHASE_LIST');
    if (!['DIGITOVER', 'DIGITUNDER'].includes(purchaseType)) fail('unsupported purchase contract');
    const selected = field(contractType, 'TYPE_LIST');
    if (selected !== 'both' && selected !== purchaseType) fail('purchase and contract selection do not agree');
    if ((purchaseType === 'DIGITOVER' && barrier === 9) || (purchaseType === 'DIGITUNDER' && barrier === 0)) fail('impossible contract');
    const after = pick('after_purchase');
    take(statement(after, 'AFTERPURCHASE_STACK'), 'trade_again');
    const during = top.filter(node => type(node) === 'during_purchase');
    if (during.length > 1) fail('multiple during-purchase blocks');
    if (during.length) {
        const block = take(during[0], 'during_purchase');
        const conditional = statement(block, 'DURING_PURCHASE_STACK');
        // The default builder has an empty if check_sell placeholder. No selling is supported.
        if (conditional) {
            take(conditional, 'controls_if');
            if (children(conditional, 'statement').length || children(conditional, 'mutation').length) fail('during-purchase actions are unsupported');
            take(onlyBlock(named(conditional, 'value', 'IF0')), 'check_sell');
        }
    }
    for (const block of Array.from(root.getElementsByTagName('*'))) {
        if (['block', 'shadow'].includes(block.localName) && !visited.has(block)) fail('unhandled block ' + type(block));
    }
    const contract: DigitContract = { type: purchaseType === 'DIGITOVER' ? 'over' : 'under', barrier };
    return { symbol: '1HZ100V', stakeCents, contract, strategy: () => ({ ...contract }) };
}
