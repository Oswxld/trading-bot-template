import { useEffect, useRef, useState } from 'react';
import { makeProposal, parsePayoutQuote, uniqueShortcuts, quoteFresh, hasDisplayBudget } from './bulk-dispatch';

// Sequential low-priority one-shot display quotes. Never reuse these proposal
// IDs for buys. Stop polling when trading/preflight starts or capacity is low.
export function useBulkPayoutQuotes({ key, api, enabled, items, market, stake, durationTicks,
    currency, request, budgetSnapshot, canQuote }) {
    const latest = useRef(null);
    latest.current = { key, api, enabled, items, market, stake, durationTicks, currency, request, budgetSnapshot, canQuote };
    const [state, setState] = useState({ key: null, api: null, quotes: {} });
    const [clock, setClock] = useState(Date.now);
    useEffect(() => {
        const timer = setInterval(() => setClock(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);
    useEffect(() => {
        if (!enabled || !api) return;
        let cancelled = false, timer;
        const valid = () => {
            const view = latest.current;
            return !cancelled && view.key === key && view.api === api && view.enabled &&
                view.canQuote() && hasDisplayBudget(view.budgetSnapshot());
        };
        const poll = async () => {
            try {
                if (!valid()) return;
                const context = latest.current;
                for (const item of uniqueShortcuts(context.items)) {
                    if (!valid()) break;
                    let parsed = null;
                    try {
                        const response = await context.request(api, makeProposal({
                            market: context.market, stake: context.stake, durationTicks: context.durationTicks,
                            currency: context.currency, contractType: item.type, digit: item.digit,
                        }), 8000, valid);
                        if (valid()) parsed = parsePayoutQuote(response, context.stake);
                    } catch { /* no quote is better than inventing a payout */ }
                    if (!valid()) break;
                    setState(previous => ({
                        key, api, quotes: {
                            ...(previous.key === key && previous.api === api ? previous.quotes : {}),
                            [item.key]: parsed,
                        },
                    }));
                }
            } finally {
                if (!cancelled) timer = setTimeout(poll, 20000);
            }
        };
        // Debounce edits and give user-triggered requests first access to capacity.
        timer = setTimeout(poll, 600);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [key, api, enabled]);
    if (state.key !== key || state.api !== api) return {};
    return Object.fromEntries(Object.entries(state.quotes).filter(([, quote]) => quoteFresh(quote, clock < quote?.quotedAt ? Date.now() : clock)));
}
