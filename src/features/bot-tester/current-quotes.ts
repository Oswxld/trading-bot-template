import type { PublicDigitProposalRequest, PublicMarketDataClient, PublicMarketResponse } from '../digit-analyzer/services/public-market-data-client';
import { validDigitContract, isBarrierlessContract, digitContractLabel } from './backtest';
import type { DigitContract } from './backtest';

const proposalTypes: Record<DigitContract['type'], PublicDigitProposalRequest['contract_type']> = { over: 'DIGITOVER', under: 'DIGITUNDER', match: 'DIGITMATCH', differs: 'DIGITDIFF', even: 'DIGITEVEN', odd: 'DIGITODD', rise: 'CALL', fall: 'PUT' };
import type { TesterCurrency, TesterSymbol } from './workspace-strategy';

const parseMoney = (value: unknown): number => {
    if (typeof value !== 'number' && typeof value !== 'string') throw new Error('Missing monetary amount in Deriv quote');
    if (typeof value === 'string' && !/^\d+(\.\d+)?$/.test(value)) throw new Error('Invalid monetary amount in Deriv quote');
    const amount = Number(value);
    const rounded = Math.round(amount * 100);
    if (!Number.isFinite(amount) || !Number.isSafeInteger(rounded) || rounded <= 0 || Math.abs(amount * 100 - rounded) > 1e-6) {
        throw new Error('Deriv quote is not a positive whole-cent amount');
    }
    return rounded;
};

export function decodeQuote(response: PublicMarketResponse, request: PublicDigitProposalRequest): number {
    if (response.msg_type !== 'proposal' || response.subscription || response.error) throw new Error('Expected an unsubscribed Deriv price proposal');
    const proposal = response.proposal as { ask_price?: unknown; payout?: unknown } | undefined;
    const echo = response.echo_req as Record<string, unknown> | undefined;
    if (echo) {
        for (const [key, value] of Object.entries(request)) {
            if (echo[key] !== undefined && String(echo[key]) !== String(value)) throw new Error('Deriv quote does not match requested ' + key);
        }
    }
    const stake = parseMoney(proposal?.ask_price);
    const payout = parseMoney(proposal?.payout);
    if (stake !== Math.round(request.amount * 100)) throw new Error('Deriv returned a different stake than requested');
    if (payout <= stake) throw new Error('Deriv winning payout does not exceed the stake');
    return payout;
}

/** Obtain current reference prices, never historical prices or purchase contracts.
 * All-or-nothing: do not populate a subset of prices if a required proposal fails.
 */
export async function fetchCurrentQuotes(
    client: Pick<PublicMarketDataClient, 'request'>,
    contracts: readonly DigitContract[],
    symbol: TesterSymbol,
    currency: TesterCurrency,
    stakeCents: number,
    cancelled: () => boolean = () => false,
    pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 800)),
    durationTicks = 1
): Promise<Record<string, string>> {
    if (!Number.isInteger(durationTicks) || durationTicks < 1 || durationTicks > 10) throw new Error('Contract duration must be 1 to 10 whole ticks');
    if (!Number.isSafeInteger(stakeCents) || stakeCents < 1 || stakeCents > 100000000) throw new Error('Enter a valid reference stake');
    if (!contracts.length || contracts.length > 42) throw new Error('Invalid contract list');
    const prices: Record<string, string> = {};
    for (const contract of contracts) {
        if (cancelled()) throw new Error('Quote request cancelled');
        if (!validDigitContract(contract)) throw new Error('Invalid digit contract');
        const key = contract.type + ':' + contract.barrier;
        if (key in prices) continue;
        const request: PublicDigitProposalRequest = {
            proposal: 1, amount: stakeCents / 100, basis: 'stake', currency,
            contract_type: proposalTypes[contract.type],
            ...(isBarrierlessContract(contract) ? {} : { barrier: String(contract.barrier) }), underlying_symbol: symbol, duration: durationTicks, duration_unit: 't',
        };
        try {
            const response = await client.request(request);
            if (cancelled()) throw new Error('Quote request cancelled');
            prices[key] = (decodeQuote(response, request) / 100).toFixed(2);
        } catch (reason) {
            throw new Error(digitContractLabel(contract) + ': ' + (reason instanceof Error ? reason.message : 'Deriv quote unavailable'));
        }
        if (contract !== contracts[contracts.length - 1]) await pause();
    }
    return prices;
}
