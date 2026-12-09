import { useEffect, useState } from 'react';
import { createBulkDigitWindow, normalizeBulkHistory, normalizeObservation, reconcileBulkHistory } from './bulk-digit-window';

// Use the existing API transport (including its authorized simulation route,
// where applicable). Analysis does not enter the trading request budget.
export function useBulkMarketAnalysis({ getApi, nextId, market, size, accountId }) {
    const key = JSON.stringify([market, size, accountId]);
    const [view, setView] = useState(null);
    useEffect(() => {
        let disposed = false, active = null, retryAt = 0;
        const count = Number(size);
        const publish = (window, status, error = '') => {
            if (!disposed) setView({ key, ...window.snapshot(), status, error });
        };
        let window = createBulkDigitWindow(count);
        publish(window, 'Connecting');
        const forget = (connection, id) => {
            if (!id || connection.api.connection?.readyState !== 1) return;
            try { Promise.resolve(connection.api.send({ forget: id })).catch(() => {}); } catch { /* closed socket */ }
        };
        const detach = () => {
            if (!active) return;
            const old = active; active = null;
            old.listener?.unsubscribe?.();
            forget(old, old.subId);
        };
        const retry = (connection, error) => {
            if (active !== connection || disposed) return;
            detach(); retryAt = Date.now() + 1500;
            publish(window, 'Reconnecting', error);
        };
        const connect = api => {
            window = createBulkDigitWindow(count);
            const connection = { api, socket: api.connection, id: nextId(), subId: null,
                lastAt: Date.now(), historyReady: false, buffer: [] };
            active = connection;
            publish(window, 'Loading');
            const handle = event => {
                if (disposed || active !== connection) return;
                const data = event?.data || event;
                if (!data || !(Number(data.req_id) === connection.id ||
                    (connection.subId && data.subscription?.id === connection.subId))) return;
                if (data.subscription?.id) connection.subId = data.subscription.id;
                if (data.error) { retry(connection, data.error.message || 'Market data rejected.'); return; }
                try {
                    if (data.msg_type === 'history' && !connection.historyReady) {
                        if (data.echo_req?.ticks_history && data.echo_req.ticks_history !== market) return;
                        const history = normalizeBulkHistory(data, count);
                        window.replace(reconcileBulkHistory(history, connection.buffer));
                        connection.historyReady = true;
                        const hadLive = connection.buffer.length > 0;
                        connection.buffer = [];
                        connection.lastAt = Date.now();
                        publish(window, hadLive ? 'Live' : 'Waiting for tick');
                    } else if (data.msg_type === 'tick' && data.tick?.symbol === market) {
                        const tick = normalizeObservation(data.tick.quote, data.tick.epoch, data.tick.pip_size);
                        if (!tick) throw Error('Invalid live tick or missing precision.');
                        if (!window.append(tick)) return;
                        connection.lastAt = Date.now();
                        if (!connection.historyReady) {
                            connection.buffer.push(tick);
                            if (connection.buffer.length > count * 2) connection.buffer.shift();
                        }
                        publish(window, connection.historyReady ? 'Live' : 'Loading');
                    }
                } catch (error) { retry(connection, error.message); }
            };
            try {
                connection.listener = api.onMessage().subscribe(handle);
                // A single history+live subscription, not a history poll on each tick.
                Promise.resolve(api.send({ ticks_history: market, end: 'latest', style: 'ticks',
                    count, subscribe: 1, req_id: connection.id })).then(reply => {
                    // Forget a subscription acknowledged after switching markets/unmounting.
                    if (active !== connection) {
                        const id = (reply?.data || reply)?.subscription?.id;
                        if (id && id !== connection.subId) forget(connection, id);
                    }
                }).catch(error => retry(connection, error?.message || 'Market subscription failed.'));
            } catch (error) { retry(connection, error?.message || 'Market subscription failed.'); }
        };
        const watch = () => {
            const api = getApi();
            if (active && (active.api !== api || active.socket !== api?.connection ||
                api?.connection?.readyState !== 1)) retry(active, 'Market connection interrupted.');
            if (active && Date.now() - active.lastAt > 20000) retry(active, 'Waiting for fresh market data.');
            if (!active && Date.now() >= retryAt && api?.connection?.readyState === 1) connect(api);
        };
        watch();
        const timer = setInterval(watch, 1000);
        return () => { disposed = true; clearInterval(timer); detach(); };
    // Transport getters are stable at the module boundary; key scopes all data.
    }, [key, getApi, nextId, market, size, accountId]);
    return view?.key === key ? view : { ...createBulkDigitWindow(Number(size)).snapshot(), status: 'Loading', error: '' };
}
