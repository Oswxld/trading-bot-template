import { CONTRACTS, MATCH_CONTRACTS, estimate } from './over-under-model';

export const PARITY_CONTRACTS = Object.freeze([
    { key: 'even', side: 'Even', type: 'DIGITEVEN', barrier: null, baseline: .5 },
    { key: 'odd', side: 'Odd', type: 'DIGITODD', barrier: null, baseline: .5 },
]);
export const EXPLORER_FAMILIES = Object.freeze({
    parity: PARITY_CONTRACTS,
    'over-under': CONTRACTS,
    matches: MATCH_CONTRACTS,
});
export const EXPLORER_QUOTE_TTL = 90000;
// A reference stake is purely for an indicative quote, never an order.
export const EXPLORER_REFERENCE_STAKE = 1;

export function makeExplorerProposal(symbol, currency, stake, contract) {
    if (!/^[A-Za-z0-9_]{2,30}$/.test(symbol) || !/^[A-Z0-9]{2,12}$/.test(currency) ||
        !Number.isFinite(stake) || stake <= 0 || stake > 1000 ||
        !Object.values(EXPLORER_FAMILIES).flat().some(c => c.key === contract?.key && c.type === contract.type && c.barrier === contract.barrier)) {
        throw Error('Invalid analytical quote parameters');
    }
    return { proposal: 1, amount: stake, basis: 'stake', contract_type: contract.type,
        currency, duration: 1, duration_unit: 't', underlying_symbol: symbol,
        ...(contract.barrier === null ? {} : { barrier: String(contract.barrier) }) };
}

export function normalizeExplorerQuote(response, { symbol, currency, stake, contract, now = Date.now() }) {
    const p = response?.proposal;
    const ask = Number(p?.ask_price), payout = Number(p?.payout);
    if (!p?.id || !Number.isFinite(ask) || ask <= 0 || ask > stake + 1e-9 ||
        !Number.isFinite(payout) || payout <= ask || !Number.isFinite(now)) return null;
    // Do not retain a purchase-capable proposal ID in the analytical cache.
    return { key: contract.key, symbol, currency, stake, ask, payout, at: now };
}

export function explorerRows({ family, symbol, ticks, quotes = {}, currency, stake = EXPLORER_REFERENCE_STAKE, now = Date.now() }) {
    const contracts = EXPLORER_FAMILIES[family] || [];
    const model = estimate(symbol, ticks, contracts);
    const estimates = new Map((model?.rows || []).map(c => [c.key, c]));
    return contracts.map(contract => {
        const m = estimates.get(contract.key), q = quotes[contract.key];
        const valid = !!q && q.key === contract.key && q.symbol === symbol && q.currency === currency &&
            q.stake === stake && Number.isFinite(q.at) && now >= q.at && now - q.at <= EXPLORER_QUOTE_TTL &&
            Number.isFinite(q.ask) && q.ask > 0 && q.ask <= stake + 1e-9 && Number.isFinite(q.payout) && q.payout > q.ask;
        const quote = valid ? q : null;
        const multiplier = quote ? quote.payout / quote.ask : null;
        const probability = m && Number.isFinite(m.p) ? Math.max(0, Math.min(1, m.p)) : null;
        const roi = quote && probability !== null ? probability * multiplier - 1 : null;
        const conservative = quote && m ? m.lower * multiplier - 1 : null;
        const risk = conservative === null || probability === null ? null : conservative - .025 * Math.sqrt(probability * (1 - probability) * multiplier ** 2);
        return { ...contract, probability, observed: m?.observed ?? null, uncertainty: m?.uncertainty ?? null,
            sampleSize: model?.sampleSize ?? 0, quote, multiplier, roi, conservative, risk,
            breakEven: quote ? quote.ask / quote.payout : null,
            availability: quote ? (probability === null ? 'Awaiting observations' : 'Quoted') : 'Payout unavailable' };
    });
}

export function filterExplorerRows(rows, { minProbability = null, minRoi = null, positiveOnly = false, direction = '', sort = 'roi' } = {}) {
    return rows.filter(row =>
        (!direction || row.side === direction) &&
        (minProbability === null || (row.probability !== null && row.probability >= minProbability)) &&
        (minRoi === null || (row.roi !== null && row.roi >= minRoi)) &&
        (!positiveOnly || (row.roi !== null && row.roi > 0))
    ).sort((a,b) => {
        const field = sort === 'probability' ? 'probability' : sort === 'payout' ? 'multiplier' : 'roi';
        return (b[field] ?? -Infinity) - (a[field] ?? -Infinity) || a.key.localeCompare(b.key);
    });
}
