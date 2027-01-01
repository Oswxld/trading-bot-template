// Run with node --test tests/drawdown-account-streams.test.cjs.
// Exercise the deployed TypeScript classes with broker I/O replaced by a deterministic socket.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const apiPath = 'src/external/bot-skeleton/services/api/';
const compile = path => ts.transpileModule(readFileSync(path, 'utf8'), {
    fileName: path,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const sources = {
    api: compile(apiPath + 'api-base.ts'),
    standby: compile(apiPath + 'standby-account.ts'),
    streams: compile(apiPath + 'live-account-streams.ts'),
    utils: compile('src/utils/balance-utils.ts'),
    header: compile('src/hooks/api/account/useActiveAccount.tsx'),
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const rows = (live, demo = 1000) => [
    { loginid: 'R', balance: live, currency: 'USD', is_virtual: 0 },
    { loginid: 'D', balance: demo, currency: 'USD', is_virtual: 1 },
];

function fixture({ paired = false } = {}) {
    const token = { value: paired ? 'session' : null };
    const activity = { locked: false, adopted: null, closed: 0 };
    const list = paired ? rows(10).map(row => ({ account_id: row.loginid, currency: row.currency, balance: row.balance,
        status: 'active', account_type: row.is_virtual ? 'demo' : 'real' })) : [];
    const sockets = [], timers = new Map(), authData$ = {}, account_list$ = {};
    const client = { setIsAccountRegenerating() {}, setWebSocketLoginId() {}, setBalance(value) { this.balance = value; } };
    let selected = 'R', nextTimer = 0;
    const storage = {
        getItem: key => key === 'active_loginid' ? selected : null,
        setItem: (key, value) => { if (key === 'active_loginid') selected = value; },
    };
    const imports = {
        '@/services/oauth-token-exchange.service': { OAuthTokenExchangeService: { getAccessToken: () => token.value } },
        '@/pages/bulk-trader/bulk-request-safety': { hasActiveBulkRun: () => activity.locked },
        '@/services/admin-test-kit': { isAdminTestActive: () => false },
        '@/utils/account-helpers': { getAccountId: () => selected, getAccountType: id => id === 'R' ? 'real' : 'demo',
            isDemoAccount: id => id === 'D', isVirtualAccount: id => id === 'D' },
        './observables/connection-status-stream': {
            authData$, account_list$, CONNECTION_STATUS: { CLOSED: 'closed' }, setConnectionStatus(state) { if (state === 'closed') activity.closed++; }, setIsAuthorizing() {},
            setIsAuthorized() {}, setAccountList: list => account_list$.value = list, setAuthData: a => authData$.value = a,
        },
        '../../utils/observer': { observer: { getState: () => client, emit: (name, event) => {
            if (name === 'Error') throw event;
            if (name === 'api.authorize') {
                client.loginid = event.current_account.loginid;
                client.setBalance(String(event.current_account.balance));
            }
        } } },
        './api-helpers': { default: { disposeInstance() {} } },
        './chart-api': { default: { init() {}, dispose() {} } },
        '@/services/derivws-accounts.service': { DerivWSAccountsService: { getStoredAccounts: () => list,
            fetchAccountsList: async () => list, fetchOTPWebSocketURL: async (_, id) => id } },
        '@/services/copy-trading-events.mjs': { observeWebsitePurchases() {} },
        '@/utils/auth-utils': { clearAuthData() { throw Error('unexpected logout'); } },
        '@/hooks/useApiBase': { useApiBase: () => ({ accountList: account_list$.value, activeLoginid: selected,
            isAuthorized: true, authData: authData$.value }) },
        'react': { useMemo: fn => fn() }, 'react/jsx-runtime': { jsx() {} },
        '@/components/shared': { addComma: v => v, getDecimalPlaces: () => 2 },
        './appId': { V2GetActiveAccountId: () => selected, generateDerivApiInstance: async () => imports['./appId'].createDerivConnection(selected),
            selectDerivConnection(api) { activity.adopted = api; },
            createDerivConnection: id => {
            const connection = new EventTarget(), listeners = new Set(), sent = [];
            connection.readyState = 0;
            const socket = {
                connection, sent, listeners,
                open() { connection.readyState = 1; connection.dispatchEvent(new Event('open')); },
                disconnect() { connection.readyState = 3; connection.dispatchEvent(new Event('close')); },
                balance: async () => ({ balance: { loginid: id, currency: 'USD', balance: id === 'R' ? 10 : 1000 } }),
                send(request) { sent.push(request); return socket.reply?.(request) ?? Promise.resolve({}); },
                onMessage: () => ({ subscribe: fn => { listeners.add(fn); return { unsubscribe: () => listeners.delete(fn) }; } }),
                emit: frame => listeners.forEach(fn => fn({ data: frame })),
            };
            sockets.push(socket);
            return socket;
        } },
    };
    const load = source => {
        const exports = {};
        vm.runInNewContext(source, {
            exports, AbortController, setInterval: () => 1, clearInterval() {}, require: key => imports[key] ?? {}, localStorage: storage, URLSearchParams,
            window: { location: { search: '' }, addEventListener() {}, removeEventListener() {} }, document: { querySelector: () => null },
            console: { ...console, info() {} }, setTimeout: fn => { timers.set(++nextTimer, fn); return nextTimer; },
            clearTimeout: id => timers.delete(id),
        });
        return exports;
    };
    imports['@/utils/balance-utils'] = load(sources.utils);
    imports['./live-account-streams'] = load(sources.streams);
    imports['./standby-account'] = load(sources.standby);
    const api = load(sources.api).api_base;
    const header = load(sources.header).default;
    api.has_active_symbols = true;
    return {
        api, sockets, timers, token, activity, list, select: id => { selected = id; },
        fire: async () => { for (const [key, run] of [...timers]) { timers.delete(key); await run(); } },
        start: async () => { await api.init(); sockets[0].open(); await flush(); return sockets[0]; },
        check(value) {
            assert.equal(client.balance, String(value));
            assert.equal(api.account_info.balance, value);
            assert.equal(authData$.value.balance, value);
            assert.equal(account_list$.value.find(a => a.loginid === selected).balance, value);
            assert.equal(header({ allBalanceData: null, directBalance: client.balance }).data.balance, value.toFixed(2));
        },
        accounts: () => account_list$.value,
    };
}

function verifyStreams(socket) {
    assert.deepEqual(socket.sent.map(req => Object.keys(req)[0]), ['balance', 'transaction', 'proposal_open_contract']);
    assert.ok(socket.sent.every(req => req.subscribe === 1));
    assert.equal(socket.listeners.size, 1);
}
const wallet = (balance, extra = {}) => ({ msg_type: 'balance', balance: { balance, currency: 'USD', ...extra } });

test('gate, simultaneous initialization and dashboard remount preserve even delayed streams', async () => {
    const { api, sockets } = fixture();
    await Promise.all([api.init(), api.init()]);
    await api.init();
    assert.equal(sockets.length, 1);
    const releases = [];
    sockets[0].reply = () => new Promise(resolve => releases.push(resolve));
    sockets[0].open();
    await flush();
    await api.init();
    releases.forEach((resolve, i) => resolve({ subscription: { id: String(i) } }));
    await flush();
    await api.init();
    verifyStreams(sockets[0]);
});

test('buy, burst of fills and settlement update header and menu without polling', async () => {
    const f = fixture(), s = await f.start();
    s.emit({ msg_type: 'buy', buy: { contract_id: 71 } });
    s.emit(wallet('9.65'));
    f.check(9.65);
    s.emit({ msg_type: 'transaction', transaction: { action: 'sell' } });
    s.emit(wallet(10.32, { account_id: 'R' }));
    f.check(10.32);
    assert.equal(f.timers.size, 0);
    verifyStreams(s);
});

test('malformed, foreign currency and wrong-account frames are ignored, zero is valid', async () => {
    const f = fixture(), s = await f.start();
    for (const bad of ['', null, false, 'NaN', Infinity]) s.emit(wallet(bad));
    for (const extra of [{ loginid: 'D' }, { account_id: 'D' }, { currency: 'EUR' }]) s.emit(wallet(45, extra));
    f.check(10);
    s.emit(wallet('0'));
    f.check(0);
});

test('a delayed account menu refresh cannot undo a fill', async () => {
    const f = fixture(), s = await f.start(), apply = f.api.beginAccountRefresh();
    s.emit(wallet(7));
    apply(rows(10, 500));
    f.check(7);
    assert.equal(f.accounts().find(a => a.loginid === 'D').balance, 500);
    f.api.beginAccountRefresh()(rows(9));
    f.check(9);
});

test('lost balance after multiple trades causes a single read, no duplicate purchases', async () => {
    const f = fixture(), s = await f.start();
    s.reply = async () => wallet(22);
    for (let i = 0; i < 10; i++) s.emit({ msg_type: 'proposal_open_contract', proposal_open_contract: { is_sold: 1 } });
    assert.equal(f.timers.size, 1);
    await f.fire();
    assert.equal(s.sent.length, 4);
    assert.equal(s.sent[3].balance, 1);
    assert.equal(s.sent[3].buy, undefined);
    f.check(22);
});

test('a late fallback cannot overwrite a more recent balance', async () => {
    const f = fixture(), s = await f.start();
    s.emit({ msg_type: 'transaction', transaction: { action: 'buy' } });
    s.reply = async req => {
        s.emit(wallet(3));
        const stale = { ...wallet(5), echo_req: req };
        s.emit(stale);
        return stale;
    };
    await f.fire();
    f.check(3);
});

test('disconnect, online and focus coalesce and restore exactly three streams', async () => {
    const f = fixture(), old = await f.start();
    const previous = [...old.listeners][0];
    old.disconnect();
    f.api.reconnectIfNotConnected();
    f.api.reconnectIfNotConnected();
    await flush();
    assert.equal(f.sockets.length, 2);
    assert.equal(old.listeners.size, 0);
    f.sockets[1].open();
    await flush();
    verifyStreams(f.sockets[1]);
    f.sockets[1].emit(wallet(13));
    previous({ data: wallet(99) });
    f.check(13);
});

test('switching real to demo invalidates reads, old frames and menu snapshots', async () => {
    const f = fixture(), old = await f.start(), apply = f.api.beginAccountRefresh();
    old.emit({ msg_type: 'buy', buy: { contract_id: 1 } });
    f.select('D');
    await f.api.init(true);
    f.sockets[1].open();
    await flush();
    old.emit(wallet(98));
    apply(rows(200, 900));
    await f.fire();
    assert.equal(old.sent.length, 3);
    verifyStreams(f.sockets[1]);
    f.check(1000);
});

test('rejected transaction setup retries only the affected stream', async () => {
    const f = fixture();
    await f.api.init();
    const s = f.sockets[0];
    let rejected = false;
    s.reply = async req => {
        if (req.transaction && !rejected) {
            rejected = true;
            throw { error: { code: 'RateLimit' } };
        }
        return {};
    };
    s.open();
    await flush();
    verifyStreams(s);
    assert.equal(f.timers.size, 1);
    await f.fire();
    assert.equal(s.sent.length, 4);
    assert.equal(s.sent[3].transaction, 1);
    assert.equal(s.sent[3].subscribe, 1);
    s.emit(wallet(14));
    f.check(14);
});

test('a delayed real-account handshake cannot replace the selected demo session', async () => {
    const f = fixture();
    await f.api.init();
    const old = f.sockets[0];
    let resolve;
    old.balance = () => new Promise(done => resolve = done);
    old.open();
    f.select('D');
    await f.api.init(true);
    f.sockets[1].open();
    await flush();
    resolve(wallet(20, { loginid: 'R' }));
    await flush();
    f.check(1000);
    assert.equal(old.sent.length, 0);
    verifyStreams(f.sockets[1]);
});

test('a menu request started before a buy cannot cancel its balance recovery', async () => {
    const f = fixture(), s = await f.start(), apply = f.api.beginAccountRefresh();
    s.reply = async () => wallet(9.65);
    s.emit({ msg_type: 'buy', buy: { contract_id: 11 } });
    apply(rows(10));
    await f.fire();
    f.check(9.65);
});

test('switches repeatedly without closing sockets, duplicating streams or losing balances', async () => {
    const f = fixture({ paired: true });
    const real = await f.start(), demo = f.sockets[1];
    const reports = new Set();
    const stop = f.api.observeAccountConnections(({ account }) => {
        reports.add(account);
        return () => reports.delete(account);
    });
    const pending = f.api.switchAccount('D');
    assert.equal(await f.api.switchAccount('D'), 'failed');
    real.emit(wallet(14));
    f.check(14);
    demo.open();
    assert.equal(await pending, 'ok');
    f.check(1000);
    const apply = f.api.beginAccountRefresh();
    real.emit(wallet(11.2));
    demo.emit(wallet(971));
    apply(rows(0, 0));
    f.check(971);
    assert.equal(f.accounts().find(row => row.loginid === 'R').balance, 11.2);
    for (let i = 0; i < 20; i++) {
        assert.equal(await f.api.switchAccount('R'), 'ok');
        assert.equal(f.activity.adopted, real);
        f.check(11.2);
        assert.equal(await f.api.switchAccount('D'), 'ok');
        assert.equal(f.activity.adopted, demo);
        f.check(971);
    }
    assert.deepEqual([...reports], ['R', 'D']);
    assert.equal(f.activity.closed, 0);
    assert.equal(f.sockets.length, 2);
    verifyStreams(real);
    verifyStreams(demo);
    stop();
    assert.equal(reports.size, 0);
});

test('a trade starting during a handshake blocks promotion without losing the source', async () => {
    const f = fixture({ paired: true });
    const real = await f.start();
    const pending = f.api.switchAccount('D');
    f.activity.locked = true;
    f.sockets[1].open();
    assert.equal(await pending, 'busy');
    f.activity.locked = false;
    f.api.is_running = true;
    assert.equal(await f.api.switchAccount('D'), 'busy');
    f.api.is_running = false;
    assert.equal(await f.api.switchAccount('D', () => true), 'busy');
    assert.equal(f.api.api, real);
    f.check(10);
});

test('a rejected, mismatched or timed out target cannot clear a healthy account', async () => {
    for (const response of [{ loginid: 'R' }, { currency: 'EUR' }, { balance: null }, { is_virtual: 0 }, null]) {
        const f = fixture({ paired: true });
        const real = await f.start(), demo = f.sockets[1];
        const pending = f.api.switchAccount('D');
        if (response) {
            demo.balance = async () => wallet(800, response);
            demo.open();
        } else await f.fire();
        assert.equal(await pending, 'failed');
        assert.equal(demo.connection.readyState, 3);
        assert.equal(f.api.api, real);
        assert.equal(f.activity.closed, 0);
        real.emit(wallet(12));
        f.check(12);
    }
});

test('standby reconnect and logout are isolated from the selected socket', async () => {
    const f = fixture({ paired: true });
    const real = await f.start();
    f.sockets[1].open();
    await flush();
    assert.equal(await f.api.switchAccount('D'), 'ok');
    real.disconnect();
    assert.equal(f.activity.closed, 0);
    await f.fire();
    await flush();
    const replacement = f.sockets[2];
    replacement.open();
    await flush();
    replacement.emit(wallet(22));
    f.check(1000);
    assert.equal(await f.api.switchAccount('R'), 'ok');
    f.check(22);
    f.api.endSession();
    assert.equal(f.sockets[1].connection.readyState, 3);
    assert.equal(replacement.listeners.size, 0);
    assert.equal(f.api.is_authorized, false);
});

test('logout or a token change during verification prevents a late switch', async () => {
    for (const logout of [false, true]) {
        const f = fixture({ paired: true });
        await f.start();
        const pending = f.api.switchAccount('D');
        if (logout) f.api.endSession();
        else { f.token.value = 'other'; f.sockets[1].open(); }
        assert.equal(await pending, 'failed');
        assert.equal(f.activity.adopted, null);
        assert.equal(f.sockets[1].connection.readyState, 3);
    }
});
