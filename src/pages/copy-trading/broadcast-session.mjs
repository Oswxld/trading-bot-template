// A dashboard action opts this tab into broadcasting. The marker can only
// block trading after a reload. It never authorizes a server purchase.
const unavailable = () => Error('Broadcast status changed. Check Copy Trading before sending another order.');
// These IDs describe the purchase engines, independent of translated tab labels.
// Selections live in this tab only and never grant broker or follower permissions.
export const SOURCE_LABELS = Object.freeze({
    custom: 'Custom Trader',
    bulk: 'Bulk Trader',
    manual: 'Manual Trader',
    analysis: 'Analysis Tool',
    match: 'Match Hunter',
    signal: 'Signal Trader',
    bot: 'Bot Builder',
});

function sourceSnapshot(sources) {
    if (!Array.isArray(sources) || !sources.length || sources.length > Object.keys(SOURCE_LABELS).length ||
        new Set(sources).size !== sources.length ||
        Array.from(sources).some(id => typeof id !== 'string' || !Object.hasOwn(SOURCE_LABELS, id))) {
        throw Error('Choose at least one valid trading tool before broadcasting.');
    }
    return Object.freeze([...sources]);
}

const states = { start: 'active', resume: 'active', pause: 'paused', stop: 'stopped' };
const key = id => 'copy-trading:verify-broadcast:' + id;
const valid = b => b && typeof b.configured === 'boolean' && typeof b.managed === 'boolean' &&
    Number.isSafeInteger(b.revision) && b.revision >= 0 && b.revision <= 2147483647 &&
    ['inactive', 'stopped', 'paused', 'active'].includes(b.state) &&
    (b.state !== 'active' || (b.configured && (b.managed ? b.revision > 0 : b.revision === 0)));

export function createBroadcastSessions(storage) {
    const sessions = new Map();
    function current(id) {
        if (!sessions.has(id)) {
            // Read once per account. Personal orders never poll the dashboard.
            sessions.set(id, storage()?.getItem(key(id)) ? { blocked: true } : null);
        }
        return sessions.get(id);
    }
    function block(id) {
        storage()?.setItem(key(id), '1');
        sessions.set(id, { blocked: true });
    }
    function clear(id) {
        storage()?.removeItem(key(id));
        sessions.set(id, null);
    }
    function attach(id, mode, token, b, sources) {
        if (!id || /_ADMIN_TEST$/i.test(id) || !['demo', 'real'].includes(mode) || !token ||
            !valid(b) || b.state !== 'active') throw unavailable();
        const selected = sourceSnapshot(sources);
        block(id);
        // A new join gets a distinct in-memory key even at the same revision.
        sessions.set(id, { mode, token, revision: b.revision, sources: selected, routeKey: Object.freeze({}) });
    }
    function refresh(id, mode, token, b) {
        if (!valid(b)) throw unavailable();
        const session = current(id);
        if (!session) return false; // Viewing the dashboard never opts a tab in.
        if (b.state !== 'active') { clear(id); return false; }
        if (session.mode !== mode || session.token !== token || session.revision !== b.revision) {
            block(id);
            return false;
        }
        return true;
    }
    function begin(id, mode, token, command, revision, sources) {
        if (!Object.hasOwn(states, command) || !token || !Number.isSafeInteger(revision)) throw unavailable();
        // Snapshot before the dashboard request. Pause and stop always remain available.
        const selected = states[command] === 'active' ? sourceSnapshot(sources) : null;
        block(id);
        const pending = current(id);
        // An aborted, superseded or ambiguous command leaves the route blocked.
        return (b, latestToken) => {
            if (current(id) !== pending || latestToken !== token || !valid(b) || !b.managed ||
                b.state !== states[command] || b.revision !== revision + 1) throw unavailable();
            if (b.state === 'active') attach(id, mode, token, b, selected);
            else clear(id);
        };
    }
    function capture(id, mode, getToken, simulated = false) {
        if (simulated || !id || /_ADMIN_TEST$/i.test(id)) return null;
        const session = current(id);
        if (!session) return null;
        const isCurrent = (token = session.token) => token === session.token && current(id) === session && !session.blocked &&
            (mode === undefined || mode === session.mode) && getToken() === session.token;
        if (!isCurrent()) throw unavailable();
        return Object.freeze({ accountId: id, mode: session.mode, revision: session.revision, sources: session.sources, routeKey: session.routeKey, isCurrent });
    }
    return { begin, refresh, attach, capture, clear };
}

export const broadcasts = createBroadcastSessions(() => globalThis.sessionStorage);

// Site configuration describes availability only. A personal run gets no
// master flags, no ownership fetch and no role request.
export function tradingRoute(source, accountId, mode, getToken, simulated = false) {
    if (typeof source !== 'string' || !Object.hasOwn(SOURCE_LABELS, source)) throw unavailable();
    const broadcast = broadcasts.capture(accountId, mode, getToken, simulated);
    if (!broadcast || !broadcast.sources.includes(source)) return {};
    const enabled = process.env.PUBLIC_MANUAL_MASTER_ROUTING_ENABLED;
    const realEnabled = process.env.PUBLIC_MANUAL_REAL_MASTER_ROUTING_ENABLED;
    if ((broadcast.mode === 'demo' ? enabled : realEnabled) !== 'true') throw unavailable();
    return { enabled, realEnabled, broadcast };
}
