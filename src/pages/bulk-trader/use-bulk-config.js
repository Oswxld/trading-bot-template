import { useEffect, useState } from 'react';
import { DEFAULT_BULK_CONFIG, sanitizeBulkConfig, validateStandaloneBulkConfig, singleBatchConfig, SINGLE_BATCH_LIMIT } from './bulk-config';

const storageKey = (scope) => 'bulk-trader:configuration:v1:' + encodeURIComponent(scope);
const read = (scope) => {
    if (!scope) return singleBatchConfig({...DEFAULT_BULK_CONFIG});
    try {
        const saved=sanitizeBulkConfig(JSON.parse(localStorage.getItem(storageKey(scope)) || 'null'));
        if(Number(saved.quantity)>SINGLE_BATCH_LIMIT)saved.quantity=String(SINGLE_BATCH_LIMIT);
        return singleBatchConfig(saved);
    }
    catch { return singleBatchConfig({...DEFAULT_BULK_CONFIG}); }
};

// Configuration is isolated per account and simulation/real transport. No session
// execution state, credentials or automatic starts are ever persisted.
export function useBulkConfig(scope) {
    const [state, setState] = useState(() => ({ scope, config: read(scope) }));
    let current = state;
    if (state.scope !== scope) {
        const config = read(scope);
        // The chart stays on the same market. Stake, duration and batch
        // settings are loaded from the destination account only.
        if (scope?.startsWith('authenticated:') && state.scope?.startsWith('authenticated:')) {
            config.market = state.config.market;
            config.sampleSize = state.config.sampleSize;
        }
        current = { scope, config };
        setState(current);
    }
    const config = current.config;
    useEffect(() => {
        if (!scope || !validateStandaloneBulkConfig(config).valid) return;
        try { localStorage.setItem(storageKey(scope), JSON.stringify(config)); }
        catch { /* storage unavailable: configuration still works for this page */ }
    }, [scope, config]);
    const update = (field, next) => setState(previous => {
        // Ignore delayed catalog callbacks belonging to a previous account.
        if (previous.scope !== scope) return previous;
        const old = previous.config;
        const value = typeof next === 'function' ? next(old[field]) : next;
        return Object.is(old[field], value) ? previous : { scope, config: singleBatchConfig({ ...old, [field]: value }) };
    });
    return { config, update };
}
