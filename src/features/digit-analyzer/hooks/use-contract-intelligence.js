import { useEffect, useMemo, useState } from 'react';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { isAdminTestRequested, isAdminTestActive } from '@/services/admin-test-kit';
import { hasActiveBulkRun } from '@/pages/bulk-trader/bulk-request-safety';
import { paperAccount, paperRequest } from '../services/paper-analysis-order';
import { overUnderRequest, overUnderWaitMs, safeToPause } from '../services/over-under-rate-limit';
import { EXPLORER_FAMILIES, EXPLORER_REFERENCE_STAKE, explorerRows, makeExplorerProposal, normalizeExplorerQuote } from '../services/contract-intelligence';

function currentOwner(paperOnly) {
    if (paperOnly) {
        const a = paperAccount();
        return a ? { ...a, simulated: true } : null;
    }
    if (isAdminTestRequested() || isAdminTestActive() || api_base.api?.isAdminSimulation) return null;
    try {
        const id = localStorage.getItem('active_loginid') || '', api = api_base.api, live = api_base.account_info;
        if (!id || !api_base.is_authorized || api_base.account_id !== id || live?.loginid !== id ||
            !live?.currency || api?.connection?.readyState !== 1) return null;
        return { id, api, socket: api.connection, currency: live.currency, simulated: false };
    } catch { return null; }
}
const sameOwner = (a,b) => a === b || (!!a && !!b && a.id === b.id && a.currency === b.currency &&
    a.api === b.api && a.socket === b.socket && a.simulated === b.simulated && a.owner === b.owner);

export function useContractIntelligence({ family, symbol, ticks, enabled, paused, paperOnly, feedReady }) {
    const [owner,setOwner] = useState(() => currentOwner(paperOnly));
    const [cache,setCache] = useState(null);
    const [refresh,setRefresh] = useState(0);
    const [now,setNow] = useState(Date.now);
    const stake = EXPLORER_REFERENCE_STAKE;
    useEffect(() => {
        const update = () => {
            const next = currentOwner(paperOnly);
            setOwner(prev => sameOwner(prev,next) ? prev : next);
            setNow(Date.now());
        };
        update();
        const timer = setInterval(update,1000);
        return () => clearInterval(timer);
    },[paperOnly]);
    useEffect(() => {
        let cancelled = false, timer, index = 0;
        const list = EXPLORER_FAMILIES[family] || [];
        const data = {};
        const publish = (status) => {
            if (!cancelled) setCache({ owner, symbol, family, quotes: {...data}, status });
        };
        const canSend = () => !cancelled && enabled && !paused && feedReady &&
            !!owner && sameOwner(owner,currentOwner(paperOnly)) && !api_base.is_running &&
            !hasActiveBulkRun(owner.id);
        publish(!owner ? 'Connect an account for payouts' : paused ? 'Payout refresh paused during trading' : 'Waiting for market data');
        if (!owner || !enabled || paused || !feedReady || !symbol || !list.length) return;
        const schedule = delay => { if (!cancelled) timer = setTimeout(cycle,delay); };
        async function cycle() {
            if (cancelled) return;
            if (!canSend()) { publish('Payout refresh paused'); schedule(1500); return; }
            const wait = owner.simulated ? 0 : overUnderWaitMs('scan');
            if (wait > 0) { publish('API cooldown · ' + Math.ceil(wait/1000) + 's'); schedule(Math.min(3000,wait)); return; }
            const contract = list[index % list.length];
            index++;
            publish('Refreshing ' + contract.side + (contract.barrier === null ? '' : ' ' + contract.barrier));
            try {
                const payload = makeExplorerProposal(symbol,owner.currency,stake,contract);
                const reply = owner.simulated
                    ? await paperRequest(owner,payload,canSend)
                    : await overUnderRequest(owner.api,payload,canSend,10000,'scan');
                if (!canSend()) { schedule(1500); return; }
                const quote = normalizeExplorerQuote(reply,{symbol,currency:owner.currency,stake,contract});
                if (quote) data[contract.key] = quote; else delete data[contract.key];
                publish(quote ? 'Payouts updating' : 'Some payouts unavailable');
            } catch (error) {
                if (!canSend()) { schedule(1500); return; }
                if (!safeToPause(error)) delete data[contract.key];
                publish(safeToPause(error) ? 'API cooldown' : 'Some payouts unavailable');
            }
            // Scan the selected category only, one read-only request at a time.
            schedule(index % list.length === 0 ? 15000 : 2000);
        }
        void cycle();
        return () => { cancelled = true; clearTimeout(timer); };
    },[family,symbol,owner,enabled,paused,paperOnly,feedReady,refresh]);
    const liveOwner = currentOwner(paperOnly);
    const cacheValid = enabled && feedReady && cache?.symbol === symbol && cache?.family === family &&
        !!owner && sameOwner(owner,liveOwner) && sameOwner(owner,cache.owner);
    const rows = useMemo(() => explorerRows({family,symbol,ticks:feedReady?ticks:[],
        quotes:cacheValid?cache.quotes:{},currency:owner?.currency,stake,now:Math.max(now,Date.now())}),
        [family,symbol,ticks,feedReady,cacheValid,cache,owner,now,stake]);
    const quoted = rows.filter(row => row.quote);
    const newestQuoteAt = quoted.length ? Math.max(...quoted.map(row=>row.quote.at)) : null;
    const oldestQuoteAt = quoted.length ? Math.min(...quoted.map(row=>row.quote.at)) : null;
    return { rows, stake, currency: sameOwner(owner,liveOwner)?owner?.currency:null,
        simulated: !!owner?.simulated, newestQuoteAt, oldestQuoteAt, quotedCount:quoted.length,
        status: paused ? 'Payout refresh paused during trading' : !liveOwner ? 'Connect an account for payouts' :
            !feedReady ? 'Waiting for market data' : cacheValid ? cache.status : 'Preparing payouts',
        refresh: () => setRefresh(n=>n+1) };
}
