import { decodeQuote, fetchCurrentQuotes } from './current-quotes';
import type { PublicDigitProposalRequest } from '../digit-analyzer/services/public-market-data-client';

const request: PublicDigitProposalRequest = {
    proposal: 1, amount: .35, basis: 'stake', currency: 'AUD',
    contract_type: 'DIGITUNDER', barrier: '5', underlying_symbol: 'R_100', duration: 1, duration_unit: 't',
};
const reply = { msg_type: 'proposal', proposal: { ask_price: .35, payout: '0.68' }, echo_req: request };

describe('current read-only payout references', () => {
    it('accepts numeric or string currency amounts without converting AUD', () => {
        expect(decodeQuote(reply, request)).toBe(68);
    });
    it('rejects mismatched stakes, contracts, streaming responses and malformed prices', () => {
        expect(() => decodeQuote({ ...reply, proposal: { ask_price: 1, payout: 2 } }, request)).toThrow('different stake');
        expect(() => decodeQuote({ ...reply, echo_req: { ...request, currency: 'USD' } }, request)).toThrow('currency');
        expect(() => decodeQuote({ ...reply, subscription: { id: 'stream' } }, request)).toThrow('unsubscribed');
        expect(() => decodeQuote({ ...reply, proposal: { ask_price: .35, payout: '0.681' } }, request)).toThrow('whole-cent');
        expect(() => decodeQuote({ ...reply, proposal: { ask_price: .35, payout: .35 } }, request)).toThrow('exceed');
    });
    it('loads both exact bot contracts and never requests a purchase', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce(reply)
            .mockResolvedValueOnce({ msg_type: 'proposal', proposal: { ask_price: '0.35', payout: .85 } });
        const prices = await fetchCurrentQuotes({ request: send }, [{ type: 'under', barrier: 5 }, { type: 'over', barrier: 5 }], 'R_100', 'AUD', 35, undefined, async () => {});
        expect(send).toHaveBeenNthCalledWith(1, request);
        expect(send).toHaveBeenNthCalledWith(2, { ...request, contract_type: 'DIGITOVER' });
        expect(prices).toEqual({ 'under:5': '0.68', 'over:5': '0.85' });
    });
    it('does not return partial prices on failure or cancellation', async () => {
        const send = jest.fn().mockResolvedValueOnce(reply).mockRejectedValueOnce(new Error('Currency unavailable'));
        const contracts = [{ type: 'under' as const, barrier: 5 }, { type: 'over' as const, barrier: 5 }];
        await expect(fetchCurrentQuotes({ request: send }, contracts, 'R_100', 'AUD', 35, undefined, async () => {})).rejects.toThrow('Digit over 5: Currency unavailable');
        await expect(fetchCurrentQuotes({ request: send }, contracts, 'R_100', 'AUD', 35, () => true)).rejects.toThrow('cancelled');
    });
});

it('requests correct contract codes and omits prediction for parity', async () => {
    const send = jest.fn().mockResolvedValue({ msg_type: 'proposal', proposal: { ask_price: .35, payout: .68 } });
    const prices = await fetchCurrentQuotes({ request: send }, [
        { type: 'match', barrier: 0 }, { type: 'differs', barrier: 9 },
        { type: 'even', barrier: 0 }, { type: 'odd', barrier: 0 },
    ], 'R_100', 'AUD', 35, undefined, async () => {});
    expect(send.mock.calls.map(([value]) => [value.contract_type, value.barrier])).toEqual([
        ['DIGITMATCH', '0'], ['DIGITDIFF', '9'], ['DIGITEVEN', undefined], ['DIGITODD', undefined],
    ]);
    expect(send.mock.calls[2][0]).not.toHaveProperty('barrier');
    expect(send.mock.calls[3][0]).not.toHaveProperty('barrier');
    expect(prices).toEqual({ 'match:0': '0.68', 'differs:9': '0.68', 'even:0': '0.68', 'odd:0': '0.68' });
});

it('requests the actual fixed contract duration rather than the one-tick price', async () => {
    const send = jest.fn().mockResolvedValue({ msg_type: 'proposal', proposal: { ask_price: .35, payout: .68 } });
    await fetchCurrentQuotes({ request: send }, [{ type: 'under', barrier: 5 }], 'R_100', 'AUD', 35, undefined, async () => {}, 5);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ duration: 5, duration_unit: 't', contract_type: 'DIGITUNDER' }));
});
