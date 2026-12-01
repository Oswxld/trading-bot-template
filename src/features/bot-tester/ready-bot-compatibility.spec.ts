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
