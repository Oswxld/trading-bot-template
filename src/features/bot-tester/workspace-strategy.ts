import { validDigitContract } from './backtest';
import type { DigitContract, HistoricalOrder, HistoricalStrategy, StrategyContext } from './backtest';

export type TesterCurrency = 'USD' | 'AUD';
import { isTesterSymbol, tickInterval } from './markets';
import { CANDLE_INTERVALS, prepareIndicators } from './indicators';
import type { IndicatorSpec, CandleField, IndicatorReader } from './indicators';
import type { HistoricalTick } from './backtest';
import type { TesterSymbol } from './markets';
export type { TesterSymbol } from './markets';

export type WorkspaceStrategy = Readonly<{
    currency: TesterCurrency;
    symbol: TesterSymbol;
    stakeCents: number | null;
    durationTicks: number;
    indicatorSpecs?: readonly IndicatorSpec[];
    prepareHistory?: (ticks: readonly HistoricalTick[]) => IndicatorReader;
    dynamicStake: boolean;
    contract: DigitContract;
    contracts: readonly DigitContract[];
    dynamicPrediction: boolean;
    initialize: (context: StrategyContext) => void;
    continueAfterSettlement: (context: StrategyContext) => boolean;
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
export function compileWorkspace(root: Element, accountCurrency?: string): WorkspaceStrategy {
    if (root.localName !== 'xml' || root.getAttribute('collection') === 'true') fail('load one bot, not a collection');
    if (root.getElementsByTagName('*').length > 2000) fail('workspace exceeds interpreter size limit');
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
    // Bundled ready-made bots use the legacy combined trade block. The
    // workspace exporter uses modern split blocks after import.
    const legacy = top.some(node => type(node) === 'trade');
    const trade = pick(legacy ? 'trade' : 'trade_definition');
    const market = legacy ? trade : take(statement(trade, 'TRADE_OPTIONS'), 'trade_definition_market');
    const marketCode = field(market, 'SYMBOL_LIST');
    const symbol: TesterSymbol = isTesterSymbol(marketCode)
        ? marketCode : fail('unsupported market ' + (marketCode || '(missing)') + '; use a supported fixed-cadence Volatility index');
    const tradeType = legacy ? trade : take(next(market), 'trade_definition_tradetype');
    const family = field(tradeType, 'TRADETYPE_LIST');
    const familyContracts: Record<string, Record<string, DigitContract['type']>> = {
        overunder: { DIGITOVER: 'over', DIGITUNDER: 'under' },
        matchesdiffers: { DIGITMATCH: 'match', DIGITDIFF: 'differs' },
        evenodd: { DIGITEVEN: 'even', DIGITODD: 'odd' },
        callput: { CALL: 'rise', PUT: 'fall' },
    };
    if (field(tradeType, 'TRADETYPECAT_LIST') !== (family === 'callput' ? 'callput' : 'digits') || !Object.prototype.hasOwnProperty.call(familyContracts, family)) fail('only digit contracts and strict Rise/Fall are supported');
    const parity = family === 'evenodd' || family === 'callput';
    const contractType = legacy ? trade : take(next(tradeType), 'trade_definition_contracttype');
    if (legacy && field(trade, 'TIME_MACHINE_ENABLED') === 'TRUE') fail('restart buy/sell is unsupported');
    let candleInterval = legacy ? Number(field(trade, 'CANDLEINTERVAL_LIST') || '60') : 60;
    let metadata = legacy ? undefined : next(contractType);
    for (const expected of ['trade_definition_candleinterval', 'trade_definition_restartbuysell', 'trade_definition_restartonerror']) {
        if (metadata && type(metadata) === expected) {
            const item = take(metadata, expected);
            if (expected === 'trade_definition_candleinterval') candleInterval = Number(field(item, 'CANDLEINTERVAL_LIST') || '60');
            if (expected === 'trade_definition_restartbuysell' && field(item, 'TIME_MACHINE_ENABLED') === 'TRUE') fail('restart buy/sell is unsupported');
            metadata = next(item);
        }
    }
    if (metadata) fail('unsupported trade definition options');
    const options = take(statement(trade, 'SUBMARKET'), legacy ? 'tradeOptions' : 'trade_definition_tradeoptions');
    if (field(options, 'DURATIONTYPE_LIST') !== 't') fail('only tick-based durations are supported');
    const durationTicks = number(options, 'DURATION');
    if (!Number.isInteger(durationTicks) || durationTicks < 1 || durationTicks > 10) fail('duration must be 1 to 10 whole ticks');
    // Modern Blockly uses a non-serializable currency label; its actual
    // generator takes currency from the current account, not the XML label.
    const currencyField = (accountCurrency?.trim() || field(options, 'CURRENCY_LIST')).toUpperCase();
    const currency: TesterCurrency = currencyField === 'USD' || currencyField === 'AUD'
        ? currencyField : fail('only USD and AUD stake currencies are supported (received ' + (currencyField || 'no currency; select an account first') + ')');
    type Phase = 'initial' | 'before' | 'after' | 'options';
    type Num = (context: StrategyContext) => number;
    type Bool = (context: StrategyContext) => boolean;
    type Decision<T> = (context: StrategyContext) => T | null;
    const value = (node: Element, name: string): Element => {
        const input = named(node, 'value', name);
        if (!input) return fail('missing ' + name);
        const actual = onlyBlock(input);
        const shadows = children(input, 'shadow');
        if (shadows.length > 1) fail('multiple shadow values');
        if (actual && shadows[0]) {
            if (!['math_number', 'math_number_positive', 'logic_boolean'].includes(type(shadows[0]))) fail('unsupported shadow');
            take(shadows[0], type(shadows[0]));
        }
        const result = actual ?? shadows[0];
        if (!result) return fail('missing value ' + name);
        return result;
    };
    const finite = (n: number) => {
        if (!Number.isFinite(n)) fail('non-finite arithmetic result');
        return n;
    };
    const variableContainers = children(root, 'variables');
    if (variableContainers.length > 1) fail('multiple variable declarations');
    const declared = new Map<string, string>();
    const names = new Map<string, string>();
    for (const variable of variableContainers[0] ? children(variableContainers[0], 'variable') : []) {
        const id = variable.getAttribute('id') || '';
        const name = variable.textContent?.trim() || '';
        if (!id || !name || declared.has(id) || names.has(name) || variable.getAttribute('type')) {
            fail('invalid or unsupported variable declaration');
        }
        declared.set(id, name);
        names.set(name, id);
    }
    const variableId = (node: Element, assignment = false, fieldName = 'VAR'): string => {
        const variable = named(node, 'field', fieldName);
        if (!variable) return fail('missing variable reference');
        const name = variable.textContent?.trim() || '';
        // Legacy bundled XML can declare a named variable implicitly on first assignment.
        if (legacy && assignment && name && !variable.getAttribute('id') && !names.has(name)) {
            const generated = 'legacy:' + name;
            if (declared.has(generated)) return fail('conflicting variable declaration');
            names.set(name, generated); declared.set(generated, name);
        }
        const id = variable.getAttribute('id') || names.get(name);
        if (!id || !declared.has(id) || declared.get(id) !== name) return fail('undeclared or mismatched variable ' + name);
        return id;
    };
    // MACD array statements may be consumed only via GET LAST. Store the last
    // value rather than materializing an unbounded historical array each tick.
    const macdArrayVariables = new Set(Array.from(root.getElementsByTagName('*')).filter(node => node.localName === 'block' && type(node) === 'macda_statement').map(node => variableId(node, true, 'VARIABLE')));
    const indicatorSpecs: IndicatorSpec[] = [];
    const candleInput = (node: Element) => {
        const raw = field(node, 'CANDLEINTERVAL_LIST');
        const interval = raw && raw !== 'default' ? Number(raw) : candleInterval;
        const selected = field(node, 'OHLCFIELD_LIST');
        if (!CANDLE_INTERVALS.includes(interval) || !['open', 'high', 'low', 'close', 'epoch'].includes(selected)) return fail('unsupported candle field or interval');
        return { interval, field: selected as CandleField };
    };
    const registerIndicator = (spec: IndicatorSpec, phase: Phase): Num => {
        if (phase !== 'before') return fail('candle indicators are supported only before purchase');
        if (!Number.isInteger(spec.period) || spec.period < 1 || spec.period > 500) return fail('indicator period must be 1 to 500');
        let index = indicatorSpecs.findIndex(item => JSON.stringify(item) === JSON.stringify(spec));
        if (index < 0) {
            if (indicatorSpecs.length >= 20) return fail('too many indicator expressions');
            index = indicatorSpecs.length; indicatorSpecs.push(spec);
        }
        return ctx => {
            const value = ctx.indicatorValues?.[index];
            if (value === undefined) return fail('indicator history was not prepared or warmed up');
            return finite(value);
        };
    };
    const scalarIndicator = (node: Element, kind: 'sma' | 'ema' | 'rsi' | 'bb' | 'macd', phase: Phase, parts?: Map<string, Element>): Num => {
        const param = (name: string, part: string) => number(parts ? (parts.get(part) ?? fail('missing indicator part ' + part)) : node, name);
        const input = take(parts ? value(parts.get('input_list') ?? fail('missing input list'), 'INPUT_LIST') : value(node, 'INPUT'), 'ohlc_values');
        const base = candleInput(input);
        if (kind === 'macd') {
            const period = param('FAST_EMA_PERIOD', 'fast_ema_period');
            const slow = param('SLOW_EMA_PERIOD', 'slow_ema_period');
            const signal = param(parts ? 'SIGNAL_EMA_PERIOD' : (named(node, 'value', 'SIGNAL_EMA_PERIOD') ? 'SIGNAL_EMA_PERIOD' : 'SMA_PERIOD'), 'signal_ema_period');
            const result = field(node, 'MACDFIELDS_LIST');
            if (![slow, signal].every(n => Number.isInteger(n) && n >= 1 && n <= 500) || slow <= period || !['0','1','2'].includes(result)) return fail('invalid MACD parameters');
            return registerIndicator({ ...base, kind, period, slow, signal, result: Number(result) }, phase);
        }
        const period = param('PERIOD', 'period');
        if (kind === 'bb') {
            const result = field(node, 'BBRESULT_LIST');
            const up = param('UPMULTIPLIER', 'std_dev_multiplier_up'), down = param('DOWNMULTIPLIER', 'std_dev_multiplier_down');
            if (!['0','1','2'].includes(result) || up > 100 || down > 100) return fail('invalid Bollinger parameters');
            return registerIndicator({ ...base, kind, period, up, down, result: Number(result) }, phase);
        }
        return registerIndicator({ ...base, kind, period }, phase);
    };
    const numeric = (node: Element, depth: number, phase: Phase): Num => {
        if (depth > 32) return fail('expression nesting exceeds limit');
        take(node, type(node));
        switch (type(node)) {
            case 'math_number':
            case 'math_number_positive': {
                const raw = field(node, 'NUM');
                if (!/^-?\d+(\.\d+)?$/.test(raw)) return fail('invalid numeric literal');
                const n = finite(Number(raw));
                return () => n;
            }
            case 'variables_get': {
                const id = variableId(node);
                if (macdArrayVariables.has(id)) return fail('MACD array variable must be read using GET LAST');
                return ctx => {
                    const n = ctx.variables.get(id);
                    if (n === undefined) return fail('variable is read before assignment: ' + declared.get(id));
                    return n;
                };
            }
            case 'last_digit':
                if (phase === 'initial' || phase === 'options') return fail('tick data is unavailable during initialization or cycle options');
                return ctx => ctx.previousTick.digit;
            case 'total_runs':
                if (phase === 'initial' || phase === 'options') return fail('run count is unavailable during initialization or cycle options');
                return ctx => ctx.completed;
            case 'total_profit':
                if (phase === 'initial' || phase === 'options') return fail('profit is unavailable during initialization or cycle options');
                return ctx => ctx.profitCents / 100;
            case 'read_ohlc': {
                const period = named(node, 'value', 'CANDLEINDEX') ? number(node, 'CANDLEINDEX') : 1;
                return registerIndicator({ ...candleInput(node), kind: 'read', period }, phase);
            }
            case 'sma': case 'ema': case 'rsi': case 'bb':
                return scalarIndicator(node, type(node) as 'sma' | 'ema' | 'rsi' | 'bb', phase);
            case 'lists_getIndex': {
                if (field(node, 'MODE') !== 'GET' || field(node, 'WHERE') !== 'LAST') return fail('only read-only last MACD array value is supported');
                const input = value(node, 'VALUE');
                if (type(input) === 'variables_get') {
                    take(input, 'variables_get');
                    const id = variableId(input);
                    if (!macdArrayVariables.has(id) || phase !== 'before') return fail('only before-purchase last MACD array values are supported');
                    return ctx => ctx.variables.get(id) ?? fail('MACD array read before assignment');
                }
                return scalarIndicator(take(input, 'macda'), 'macd', phase);
            }
            case 'math_arithmetic': {
                const a = numeric(value(node, 'A'), depth + 1, phase);
                const b = numeric(value(node, 'B'), depth + 1, phase);
                switch (field(node, 'OP')) {
                    case 'ADD': return ctx => finite(a(ctx) + b(ctx));
                    case 'MINUS': return ctx => finite(a(ctx) - b(ctx));
                    case 'MULTIPLY': return ctx => finite(a(ctx) * b(ctx));
                    case 'DIVIDE': return ctx => finite(a(ctx) / b(ctx));
                    default: return fail('unsupported arithmetic operator');
                }
            }
            default: return fail('numeric expression ' + type(node));
        }
    };
    const boolean = (node: Element, depth: number, phase: Phase): Bool => {
        if (depth > 32) return fail('expression nesting exceeds limit');
        take(node, type(node));
        switch (type(node)) {
            case 'logic_boolean': {
                const raw = field(node, 'BOOL');
                if (raw !== 'TRUE' && raw !== 'FALSE') return fail('invalid boolean literal');
                return () => raw === 'TRUE';
            }
            case 'logic_compare': {
                const a = numeric(value(node, 'A'), depth + 1, phase);
                const b = numeric(value(node, 'B'), depth + 1, phase);
                switch (field(node, 'OP')) {
                    case 'EQ': return ctx => a(ctx) === b(ctx);
                    case 'NEQ': return ctx => a(ctx) !== b(ctx);
                    case 'LT': return ctx => a(ctx) < b(ctx);
                    case 'LTE': return ctx => a(ctx) <= b(ctx);
                    case 'GT': return ctx => a(ctx) > b(ctx);
                    case 'GTE': return ctx => a(ctx) >= b(ctx);
                    default: return fail('unsupported comparison operator');
                }
            }
            case 'logic_operation': {
                const a = boolean(value(node, 'A'), depth + 1, phase);
                const b = boolean(value(node, 'B'), depth + 1, phase);
                const op = field(node, 'OP');
                if (op === 'AND') return ctx => a(ctx) && b(ctx);
                if (op === 'OR') return ctx => a(ctx) || b(ctx);
                return fail('unsupported logical operator');
            }
            case 'logic_negate': {
                const inner = boolean(value(node, 'BOOL'), depth + 1, phase);
                return ctx => !inner(ctx);
            }
            case 'contract_check_result': {
                if (phase !== 'after') return fail('last result is only supported after purchase');
                const raw = field(node, 'CHECK_RESULT').toLowerCase();
                if (raw !== 'win' && raw !== 'loss') return fail('invalid last result');
                return ctx => ctx.lastWon !== null && ctx.lastWon === (raw === 'win');
            }
            default: return fail('boolean expression ' + type(node));
        }
    };
    const stakeExpression = value(options, 'AMOUNT');
    const dynamicStake = !['math_number', 'math_number_positive'].includes(type(stakeExpression));
    const toStakeCents = (amount: number): number => {
        // Match the existing Blockly USD/AUD stake rounding to two decimal places.
        const rounded = Math.round(Number(amount.toFixed(2)) * 100);
        if (!Number.isSafeInteger(rounded) || rounded < 1) return fail('stake must round to positive ' + currency + ' cents');
        return rounded;
    };
    const stakeCents = dynamicStake ? null : toStakeCents(number(options, 'AMOUNT'));
    const evaluateStake = numeric(stakeExpression, 0, 'options');
    if (parity && named(options, 'value', 'PREDICTION')) fail('Even/Odd or Rise/Fall must not contain a prediction');
    const prediction = parity ? null : value(options, 'PREDICTION');
    const dynamicPrediction = prediction !== null && !['math_number', 'math_number_positive'].includes(type(prediction));
    const literalBarrier = parity ? 0 : dynamicPrediction ? null : number(options, 'PREDICTION');
    if (literalBarrier !== null && (!Number.isInteger(literalBarrier) || literalBarrier < 0 || literalBarrier > 9)) fail('invalid digit prediction');
    const evaluatePrediction = prediction === null ? () => 0 : numeric(prediction, 0, 'options');
    const contracts = new Map<string, DigitContract>();
    const purchaseDecision = (node: Element): Decision<HistoricalOrder> => {
        const purchaseType = field(node, 'PURCHASE_LIST');
        if (!Object.prototype.hasOwnProperty.call(familyContracts[family], purchaseType)) fail('unsupported purchase contract for ' + family);
        const selected = field(contractType, 'TYPE_LIST');
        if (selected !== 'both' && selected !== purchaseType) fail('purchase and contract selection do not agree');
        const side = familyContracts[family][purchaseType];
        const allowed = (barrier: number) => validDigitContract({ type: side, barrier });
        const candidates = literalBarrier === null ? Array.from({ length: 10 }, (_, i) => i).filter(allowed) : [literalBarrier];
        for (const barrier of candidates) {
            if (!allowed(barrier)) fail('impossible contract');
            contracts.set(side + ':' + barrier, { type: side, barrier });
        }
        return ctx => {
            const barrier = ctx.cycleValues.get('prediction');
            if (barrier === undefined || !allowed(barrier)) return fail('invalid prediction for ' + side + ' contract: ' + barrier);
            const proposedStake = ctx.cycleValues.get('stake');
            if (proposedStake === undefined) return fail('missing cycle stake');
            return { type: side, barrier, ...(dynamicStake ? { stakeCents: proposedStake } : {}) };
        };
    };
    const decision = <T>(node: Element | undefined, phase: Phase, terminal: string,
        terminalDecision: (node: Element) => Decision<T>, depth = 0): Decision<T> => {
        if (!node) return () => null;
        if (depth > 32) return fail('statement nesting exceeds limit');
        take(node, type(node));
        if (type(node) === terminal) {
            if (next(node)) fail('instructions after terminal action');
            return terminalDecision(node);
        }
        if (['sma_statement','ema_statement','rsi_statement','bb_statement','macda_statement'].includes(type(node))) {
            const id = variableId(node, true, 'VARIABLE');
            const parts = new Map<string, Element>();
            for (let child = statement(node, 'STATEMENT'); child; child = next(child)) {
                if (parts.has(type(child)) || parts.size >= 8) return fail('invalid indicator parts');
                parts.set(type(child), take(child, type(child)));
            }
            const kind = type(node) === 'macda_statement' ? 'macd' : type(node).replace('_statement', '') as 'sma' | 'ema' | 'rsi' | 'bb';
            if (kind !== 'macd' && macdArrayVariables.has(id)) return fail('MACD array variable cannot hold scalar indicator');
            const required = kind === 'bb' ? ['input_list','period','std_dev_multiplier_up','std_dev_multiplier_down'] : kind === 'macd' ? ['input_list','fast_ema_period','slow_ema_period','signal_ema_period'] : ['input_list','period'];
            if (parts.size !== required.length || !required.every(part => parts.has(part))) return fail('unsupported indicator statement parts');
            const evaluate = scalarIndicator(node, kind, phase, parts);
            const following = decision(next(node), phase, terminal, terminalDecision, depth + 1);
            return ctx => { ctx.variables.set(id, evaluate(ctx)); return following(ctx); };
        }
        if (type(node) === 'variables_set' || type(node) === 'math_change') {
            const id = variableId(node, type(node) === 'variables_set');
            if (macdArrayVariables.has(id)) return fail('MACD array variable cannot be assigned a scalar');
            const change = type(node) === 'math_change';
            const evaluate = numeric(value(node, change ? 'DELTA' : 'VALUE'), depth + 1, phase);
            const following = decision(next(node), phase, terminal, terminalDecision, depth + 1);
            return ctx => {
                const n = evaluate(ctx);
                ctx.variables.set(id, finite(change ? (ctx.variables.get(id) ?? 0) + n : n));
                return following(ctx);
            };
        }
        if (type(node) !== 'controls_if') return fail('unsupported statement ' + type(node));
        const mutation = children(node, 'mutation')[0];
        const elseIf = Number(mutation?.getAttribute('elseif') ?? '0');
        const hasElse = mutation?.getAttribute('else') === '1';
        if (!Number.isInteger(elseIf) || elseIf < 0 || elseIf > 20) return fail('invalid conditional branches');
        const branches = Array.from({ length: elseIf + 1 }, (_, index) => ({
            condition: boolean(value(node, 'IF' + index), depth + 1, phase),
            action: decision(statement(node, 'DO' + index), phase, terminal, terminalDecision, depth + 1),
        }));
        const otherwise = hasElse ? decision(statement(node, 'ELSE'), phase, terminal, terminalDecision, depth + 1) : () => null;
        const following = decision(next(node), phase, terminal, terminalDecision, depth + 1);
        return ctx => {
            const branch = branches.find(item => item.condition(ctx));
            const result = branch ? branch.action(ctx) : otherwise(ctx);
            return result === null ? following(ctx) : result;
        };
    };
    const initialization = decision<never>(statement(trade, 'INITIALIZATION'), 'initial', '__no_terminal__',
        () => fail('unexpected initialization terminal'));
    const before = pick('before_purchase');
    const purchase = decision(statement(before, 'BEFOREPURCHASE_STACK'), 'before', 'purchase', purchaseDecision);
    const strategy: HistoricalStrategy = context => {
        if (indicatorSpecs.length) {
            if (!context.indicatorValues || context.indicatorValues.length !== indicatorSpecs.length) return fail('indicator history must be prepared before replay');
            if (context.indicatorValues.some(value => value === undefined)) return null;
        }
        // Trade options are evaluated once at the start of a cycle, before purchase conditions.
        // A skipped tick does not refresh the prediction until a new trade cycle begins.
        if (context.cycleValues.get('completed') !== context.completed) {
            context.cycleValues.set('stake', toStakeCents(evaluateStake(context)));
            const predictionValue = evaluatePrediction(context);
            if (!Number.isInteger(predictionValue) || predictionValue < 0 || predictionValue > 9) fail('digit prediction must be an integer from 0 to 9');
            context.cycleValues.set('prediction', predictionValue);
            context.cycleValues.set('completed', context.completed);
        }
        return purchase(context);
    };
    if (!contracts.size) fail('no supported purchase action');
    const after = pick('after_purchase');
    const again = decision<boolean>(statement(after, 'AFTERPURCHASE_STACK'), 'after', 'trade_again', () => () => true);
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
    const supportedContracts = Array.from(contracts.values());
    return {
        symbol, currency, stakeCents, durationTicks, dynamicStake, contract: supportedContracts[0], contracts: supportedContracts, dynamicPrediction,
        ...(indicatorSpecs.length ? { indicatorSpecs, prepareHistory: (ticks: readonly HistoricalTick[]) => prepareIndicators(ticks, indicatorSpecs, tickInterval(symbol)) } : {}),
        initialize: context => { initialization(context); },
        strategy, continueAfterSettlement: context => again(context) === true,
    };
}
