import { shortcuts, makeProposal, parsePayoutQuote, uniqueShortcuts, quoteFresh, hasDisplayBudget } from '../bulk-dispatch';

describe('Bulk Trader instant dispatch', () => {
    it('keeps four fixed shortcuts and two dynamic ones', () => {
        expect(shortcuts(4).map(x=>x.label)).toEqual(['Over 4','Under 4','Under 8','Over 3','Under 7','Over 2']);
        expect(shortcuts(6).map(x=>x.label)).toEqual(['Over 6','Under 6','Under 8','Over 3','Under 7','Over 2']);
        expect(shortcuts(9)[0].valid).toBe(false);
        expect(shortcuts(0)[1].valid).toBe(false);
        expect(uniqueShortcuts(shortcuts(3))).toHaveLength(5);
    });
    it('makes display and execution proposals with identical contract parameters', () => {
        const args={market:'R_100',stake:.5,durationTicks:1,currency:'USD',contractType:'DIGITUNDER',digit:8};
        expect(makeProposal(args)).toMatchObject({barrier:'8',amount:.5,contract_type:'DIGITUNDER'});
        expect(makeProposal(args)).not.toHaveProperty('subscribe');
        expect(makeProposal(args,true)).toMatchObject({...makeProposal(args),subscribe:1});
        expect(makeProposal({...args,contractType:'DIGITEVEN'})).not.toHaveProperty('barrier');
    });
    it('uses gross payout divided by ask price and expires stale quotes', () => {
        const quote=parsePayoutQuote({proposal:{id:'p',ask_price:.5,payout:.95}},.5,1000);
        expect(quote.multiplier).toBeCloseTo(1.9);
        expect(quoteFresh(quote,45999)).toBe(true);
        expect(quoteFresh(quote,46000)).toBe(false);
        expect(parsePayoutQuote({proposal:{id:'p',ask_price:.5}},.5)).toBeNull();
        expect(parsePayoutQuote({proposal:{id:'p',ask_price:.6,payout:1}},.5)).toBeNull();
    });
    it('leaves capacity for execution and pauses during rate-limit backoff', () => {
        const budget={minuteUsed:0,minuteLimit:240,hourUsed:0,hourLimit:12000};
        expect(hasDisplayBudget(budget)).toBe(true);
        expect(hasDisplayBudget({...budget,minuteUsed:230})).toBe(false);
        expect(hasDisplayBudget({...budget,backoffRemainingMs:1})).toBe(false);
    });
});
