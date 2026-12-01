import { scenarioQuote, scaledScenarioQuote } from './scenario-pricing';

describe('scenario pricing', () => {
    it('deducts markup from gross winning payout, not stake', () => {
        const quote = scenarioQuote(100, 135, 300);
        expect(quote.netPayoutCents).toBe(131);
        expect(quote.estimatedMarkupCents).toBe(4);
        expect(quote.breakEvenProbability).toBeCloseTo(100 / 131);
    });
    it('supports a zero-markup control', () => {
        expect(scenarioQuote(100, 135, 0)).toMatchObject({ netPayoutCents: 135, estimatedMarkupCents: 0 });
    });
    it('rejects invalid or non-profitable winning payouts', () => {
        expect(() => scenarioQuote(100, 135, 301)).toThrow();
        expect(() => scenarioQuote(100, 135, -1)).toThrow();
        expect(() => scenarioQuote(100, 101, 300)).toThrow();
        expect(() => scenarioQuote(100, NaN, 300)).toThrow();
    });
});

describe('scaled scenario quote', () => {
    it('scales the gross payout before calculating rounded markup', () => {
        expect(scaledScenarioQuote(250, 100, 135, 300)).toMatchObject({ netPayoutCents: 328, estimatedMarkupCents: 10 });
    });
    it('rejects invalid actual stakes and scaling overflow', () => {
        expect(() => scaledScenarioQuote(0, 100, 135, 300)).toThrow();
        expect(() => scaledScenarioQuote(Number.MAX_SAFE_INTEGER, 100, 135, 300)).toThrow();
    });
});
