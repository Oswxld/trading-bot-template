import { scenarioQuote } from './scenario-pricing';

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
