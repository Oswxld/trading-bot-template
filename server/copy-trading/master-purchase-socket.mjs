import { prepareMasterQuote } from './master-quote.mjs';

// Only idle, successfully used master sockets enter this process-local pool.
// Keys include the verified tenant, credential, account, currency and revision.
// A cold process or simultaneous order always opens its own connection.
const idle = new Map();
const IDLE_MS = 15_000, MAX_AGE_MS = 60_000, MAX_IDLE = 32;

function detach(entry) {
    if (idle.get(entry.key) === entry) idle.delete(entry.key);
    clearTimeout(entry.timer);
    if (entry.expire) {
        entry.socket.removeEventListener('close', entry.expire);
        entry.socket.removeEventListener('error', entry.expire);
    }
}

function discard(entry) {
    if (!entry) return;
    try { detach(entry); } catch {}
    try { entry.socket.close(); } catch {}
}

export function closeIdleMasterSockets() {
    for (const entry of idle.values()) discard(entry);
}

function take(key, factory) {
    const entry = key && idle.get(key);
    if (!entry) return null;
    detach(entry);
    const now = Date.now();
    if (entry.factory !== factory || entry.socket.readyState !== 1 ||
        now < entry.saved || now - entry.saved >= IDLE_MS || now - entry.created >= MAX_AGE_MS) {
        discard(entry);
        return null;
    }
    return entry;
}

function release(entry) {
    const now = Date.now();
    if (!entry.key || entry.socket.readyState !== 1 || now < entry.created ||
        now - entry.created >= MAX_AGE_MS || entry.offset >= 1_000_000) {
        discard(entry);
        return;
    }
    discard(idle.get(entry.key));
    if (idle.size >= MAX_IDLE) discard(idle.values().next().value);
    entry.saved = now;
    entry.offset += 4;
    const expire = () => {
        if (idle.get(entry.key) === entry && entry.expire === expire) discard(entry);
    };
    entry.expire = expire;
    idle.set(entry.key, entry);
    entry.socket.addEventListener('close', entry.expire);
    entry.socket.addEventListener('error', entry.expire);
    entry.timer = setTimeout(entry.expire, IDLE_MS);
    entry.timer.unref?.();
}

function openEntry(key, factory, url) {
    return { key, factory, socket: factory(url), created: Date.now(), offset: 0, quotes: new Set() };
}

// The operation fingerprint describes the original order. Only wire IDs change
// between uses, so a late reply cannot satisfy a later balance, quote or buy.
export async function sendMasterOrder({
    identity, operationId, request, quote, entry, clock, fingerprint, current,
    sessionKey, connect, socketFactory, timeoutMs, claimMasterOrder, correlation, pipeline,
}) {
    const { accountId, accountType, currency } = identity;
    let connection = take(sessionKey, socketFactory);
    const url = connection ? null : await connect();
    if (!current()) {
        discard(connection);
        return { state: 'session_changed' };
    }
    const offset = connection?.offset ?? 0;
    if (offset && quote) quote = prepareMasterQuote(quote.expected, request, clock, offset + 3);
    return new Promise(resolve => {
        let socket, timer, done = false, stage = 'connecting', claimAttempted = false, sendAttempted = false;
        let wireBuy = offset ? Object.freeze({ ...request, req_id: offset + 2 }) : request;
        const finish = (state, receipt = null, message = null) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (socket) {
                // Pool maintenance must never change an already correlated result.
                try {
                    for (const [event, fn] of listeners) socket.removeEventListener(event, fn);
                    if (receipt && current()) release(connection);
                    else discard(connection);
                } catch { discard(connection); }
            }
            resolve({ state, receipt, message });
        };
        const onError = () => finish(sendAttempted ? 'purchase_outcome_unknown' :
            claimAttempted ? 'claim_outcome_unknown' : 'connection_unavailable');
        const onOpen = () => {
            if (done || stage !== 'connecting') return;
            if (!current()) return finish('session_changed');
            stage = 'balance';
            try { socket.send(JSON.stringify({ balance: 1, req_id: offset + 1 })); }
            catch { onError(); }
        };
        const sendBuy = () => {
            if (!current()) return finish('claim_consumed_session_changed');
            if (quote && !quote.fresh()) return finish('quote_stale');
            if (entry && !entry.fresh()) return finish('entry_stale');
            if (!correlation.recordSent(wireBuy) || (pipeline && !pipeline.recordSent(wireBuy)))
                return finish('claim_consumed_not_sent');
            stage = 'buy';
            sendAttempted = true;
            try { socket.send(JSON.stringify(wireBuy)); } catch { onError(); }
        };
        const claimAndSend = async () => {
            stage = 'claiming';
            claimAttempted = true;
            try {
                const claim = await claimMasterOrder(Object.freeze({
                    operationId, accountId, accountType, fingerprint, stakeMinor: Math.round(request.price * 100), currency,
                }));
                if (done) return;
                if (claim?.state !== 'claimed' || claim.operationId !== operationId ||
                    claim.accountId !== accountId || claim.fingerprint !== fingerprint) return finish('claim_not_confirmed');
                if (!current()) return finish('claim_consumed_session_changed');
                if (quote) {
                    if (!quote.fresh()) return finish('quote_stale');
                    stage = 'quote';
                    socket.send(JSON.stringify(quote.request));
                } else sendBuy();
            } catch { onError(); }
        };
        const onMessage = event => {
            if (done || typeof event.data !== 'string' || event.data.length > 131072) return;
            let message;
            try { message = JSON.parse(event.data); } catch { return; }
            if (stage === 'balance' && message?.req_id === offset + 1) {
                const b = message.balance;
                if (message.error || message.msg_type !== 'balance' || b?.loginid !== accountId || b.currency !== currency ||
                    typeof b.balance !== 'number' || !Number.isFinite(b.balance) || b.balance < request.price || !current())
                    return finish('balance_identity_unverified');
                void claimAndSend();
                return;
            }
            if (stage === 'quote' && message?.req_id === quote.request.req_id) {
                if (!quote.matches(message) || connection.quotes.has(message.proposal.id) ||
                    !correlation.recordQuoted(quote.request, message)) return finish('quote_stale');
                connection.quotes.add(message.proposal.id);
                wireBuy = Object.freeze({ buy: message.proposal.id, price: request.price, req_id: offset + 4 });
                sendBuy();
                return;
            }
            if (stage !== 'buy' || message?.req_id !== wireBuy.req_id) return;
            if (!current()) return finish('purchase_outcome_unknown');
            if (message.msg_type !== 'buy' && !message.error) return;
            const receipt = correlation.acceptReceived(message);
            if (!receipt) return finish('purchase_outcome_unknown');
            finish('purchase_response_correlated', receipt, message);
        };
        const listeners = [['open', onOpen], ['message', onMessage], ['error', onError], ['close', onError]];
        try {
            connection ??= openEntry(sessionKey, socketFactory, url);
            socket = connection.socket;
            timer = setTimeout(onError, timeoutMs);
            for (const [event, fn] of listeners) socket.addEventListener(event, fn);
            if (socket.readyState === 1) onOpen();
            else if (socket.readyState >= 2) onError();
        } catch { onError(); }
    });
}
