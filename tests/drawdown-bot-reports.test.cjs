// node --test tests/drawdown-bot-reports.test.cjs
// Real purchase handlers, reducer, status request correlation, report store and JSX.
// Fake account messages, timers and transport: never opens a broker connection.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const trade = 'src/external/bot-skeleton/services/tradeEngine/trade/';
const compiled = new Map();
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture({ cache = {}, account = 'R', type = 'CALL', simulated = false, paired = false } = {}) {
    let selected = account, timerId = 0, sequence = 0, elapsed = 0, journalId = 0;
    const listeners = new Set(), timers = new Map(), events = new Map(), sent = [], totals = [];
    const bus = {
        register(name, fn) { if (!events.has(name)) events.set(name, new Set()); events.get(name).add(fn); },
        unregister(name, fn) { events.get(name)?.delete(fn); },
        emit(name, data) { events.get(name)?.forEach(fn => fn(data)); },
    };
    const storage = { getItem: k => k === 'active_loginid' ? selected : null };
    const api = {
        connection: Object.assign(new EventTarget(), { readyState: 1 }), isAdminSimulation: simulated,
        onMessage: () => ({ subscribe: fn => { listeners.add(fn); return { unsubscribe: () => listeners.delete(fn) }; } }),
        emit: data => listeners.forEach(fn => fn({ data })),
        send: async payload => {
            sent.push(payload);
            if (payload.buy) {
                sequence++;
                return { buy: { contract_id: 100 + sequence, transaction_id: 200 + sequence, buy_price: 0.35 } };
            }
            if (payload.profit_table === 1) {
                return { req_id: payload.req_id, profit_table: { transactions: await api.history?.(payload) ?? [] } };
            }
            assert.equal(payload.proposal_open_contract, 1);
            return { req_id: payload.req_id, proposal_open_contract: await api.read(payload) };
        },
    };
    const base = { api, account_id: account, account_info: { loginid: account, currency: 'USD' },
        is_running: true, is_authorized: true, pushSubscription() {} };
    const passthrough = ({ children }) => children ?? null;
    const blank = () => null;
    const imports = {
        '../../../../../pages/copy-trading/broadcast-session.mjs': { tradingRoute: () => ({}) },
        uuid: { v4: () => String(++journalId) },
        '../utils/settings': { getSetting: () => undefined },
        react: { ...React, default: React }, 'react/jsx-runtime': require('react/jsx-runtime'),
        classnames: { default: () => '' }, 'mobx-react-lite': { observer: fn => fn },
        mobx: { makeObservable() {}, reaction: () => () => {}, action: {}, observable: {}, computed: {} },
        '@/services/admin-test-kit': { isAdminTestActive: () => simulated },
        '../utils/session-storage': { getStoredItemsByUser: (k, id, d) => structuredClone(cache[k]?.[id] ?? d), getStoredItemsByKey: (k, d) => structuredClone(cache[k] ?? d),
            setStoredItemsByKey: (k, v) => cache[k] = structuredClone(v) },
        '@/external/bot-skeleton': { observer: bus, LogTypes: {}, MessageTypes: { SUCCESS: 'success', ERROR: 'error', NOTIFY: 'notify' } },
        '@/components/shared': {
            isEmptyObject: value => value == null,
            formatTime: ms => new Date(ms).toISOString().slice(11, 19),
            getRoundedNumber: value => Number(value.toFixed(2)),
            formatDate: String, isEnded: c => !!c.is_sold, getIndicativePrice: c => Number(c.bid_price ?? c.sell_price),
            isAccumulatorContract: c => c === 'ACCU', isMultiplierContract: c => c === 'MULTUP',
            getCurrentTick: c => c.tick_stream.length - 1,
        },
        '@/constants/contract': { getValidationRules: () => ({}) },
        '../shared_ui/themed-scrollbars': { default: passthrough },
        '../shared_ui/contract-card': { default: Object.assign(passthrough, {
            Header: ({ contract_info }) => 'Detailed #' + contract_info.contract_id,
            Body: ({ contract_info }) => 'P/L ' + contract_info.profit, Footer: blank,
        }) },
        '../../../utils/observer': { observer: bus }, '../../api/api-base': { api_base: base },
        '../../../constants/messages': { LogTypes: {} },
        '../utils/broadcast': { contractStatus: c => bus.emit('contract.status', c), log() {}, info() {}, contract: c => bus.emit('bot.contract', c) },
        '@/services/trading-request-budget': { sendTradingRequestWithinBudget: async (_, send, allowed) => {
            if (allowed()) send();
        }, isTradingRateLimitError: () => false },
        './bulk-request-safety': { makeBulkRequestError: message => new Error(message) },
        '@/components/shared_ui/money': { default: ({ amount }) => String(amount) },
        '@deriv-com/translations': { Localize: p => p.i18n_default_text, localize: String },
        '@/constants/z-indexes': { popover_zindex: { TRANSACTION: 1 } },
        '@/external/bot-skeleton/utils/workspace': { isDbotRTL: () => false },
        '@/utils/symbol-display-name': { getSymbolDisplayNameSync: String },
        '@deriv/quill-icons': { LegacyRadioOffIcon: blank, LegacyRadioOnIcon: blank },
        '../market/market-icon': { MarketIcon: blank }, '../trade-type/trade-type-icon': { TradeTypeIcon: blank },
        '../shared_ui/popover': { default: passthrough }, './transaction-loaders': { TransactionFieldLoader: blank },
        '@/components/download': { default: blank }, '@/components/shared_ui/button': { default: passthrough },
        '@deriv-com/ui': { useDevice: () => ({ isDesktop: true }) },
    };
    function load(path) {
        if (!compiled.has(path)) compiled.set(path, ts.transpileModule(fs.readFileSync(path, 'utf8'), {
            fileName: path.replace('.mjs', '.js'),
            compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
        }).outputText);
        const exports = {};
        vm.runInNewContext(compiled.get(path), {
            WebSocket: { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 },
            exports, require: key => imports[key] ?? {}, console, localStorage: storage, queueMicrotask, performance: { now: () => elapsed },
            setTimeout: (run, delay) => { timers.set(++timerId, { run, delay }); return timerId; },
            clearTimeout: id => timers.delete(id),
        }, { filename: path });
        return exports;
    }
    imports['../constants/config'] = { config: () => ({ opposites: {
        CALLPUT: [{ CALL: 'Rise' }, { PUT: 'Fall' }],
        HIGHERLOWER: [{ CALL: 'Higher' }, { PUT: 'Lower' }],
    } }) };
    imports['@/external/bot-skeleton'].getContractTypeName =
        load('src/external/bot-skeleton/utils/contract.js').getContractTypeName;
    imports['../constants/transactions'] = imports['@/constants/transactions'] = load('src/constants/transactions.ts');
    imports['../constants'] = imports['./state/constants'] = load(trade + 'state/constants.js');
    imports['./state/actions'] = load(trade + 'state/actions/index.js');
    const reduce = load(trade + 'state/reducers/index.js').default;
    imports['@/pages/bulk-trader/bulk-api-request'] = load('src/pages/bulk-trader/bulk-api-request.js');
    imports['./bot-receipt'] = imports['@/external/bot-skeleton/services/tradeEngine/trade/bot-receipt'] =
        load(trade + 'bot-receipt.js');
    imports['./bot-master-routing.mjs'] = load(trade + 'bot-master-routing.mjs');
    imports['@/stores/bot-report-spots'] = imports['./bot-report-spots'] = load('src/stores/bot-report-spots.ts');
    const { connectBotReports } = load('src/services/bot-report-recovery.js');
    const Store = load('src/stores/transactions-store.ts').default;
    const { contract_stages: stages } = imports['@/constants/contract-stage'] = load('src/constants/contract-stage.ts');
    const panel = { run_id: 'run-a', is_running: true, contract_stage: stages.STARTING };
    bus.register('contract.status', c => {
        panel.pending_stake = c.pendingStake;
        if (c.id === 'contract.purchase_sent') panel.contract_stage = stages.PURCHASE_SENT;
        if (c.id === 'contract.purchase_received') panel.contract_stage = stages.PURCHASE_RECEIVED;
        if (c.id === 'contract.sold') panel.contract_stage = stages.CONTRACT_CLOSED;
    });
    const root = { run_panel: panel, dashboard: {}, ui: {}, common: { server_time: { unix: () => 100 } } };
    const client = { loginid: account };
    const Journal = load('src/stores/journal-store.ts').default;
    const journal = root.journal = new Journal(root, { client, common: { server_time: { get: () => elapsed } } });
    const transactions = new Store(root, { client });
    const SummaryStore = load('src/stores/summary-card-store.ts').default;
    const summary = root.summary_card = new SummaryStore(root, { client });
    bus.register('bot.contract', c => transactions.onBotContractEvent(c));
    const close = simulated ? () => {} : connectBotReports({ api, account,
        transactions: paired ? transactions.reportsFor(account) : transactions, observer: bus,
        selected: () => selected === account,
        current: () => (paired || account === selected) && api === base.api && api.connection.readyState === 1 });
    imports['../utils/helpers'] = load(trade + '../utils/helpers.js');
    const Purchase = load(trade + 'Purchase.js').default, Open = load(trade + 'OpenContract.js').default;
    class Engine extends Purchase(Open(class {})) {
        accountInfo = base.account_info;
        tradeOptions = { symbol: 'R_100', currency: 'USD', amount: .35 };
        options = { timeMachineEnabled: false };
        $scope = { stopped: false };
        data = {};
        updateAndReturnTotalRuns() { return sequence; }
        updateTotals(c) { totals.push(c); }
        state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
        store = { getState: () => this.state, dispatch: action => {
            if (typeof action === 'function') return action(this.store.dispatch, this.store.getState);
            this.state = reduce(this.state, action);
        } };
    }
    const engine = new Engine();
    // Exercise the same one-based Bot.readDetails calls as generated XML.
    const bot = load(trade + '../Interface/BotInterface.js').default(engine);
    engine.observeOpenContract();
    imports['@/hooks/useStore'] = { useStore: () => ({ transactions, ...root }) };
    imports['./transaction'] = load('src/components/transactions/transaction.tsx');
    imports['./summary-card'] = load('src/components/summary/summary-card.tsx');
    imports['./live-bot-summary'] = load('src/components/summary/live-bot-summary.tsx');
    const Summary = load('src/components/summary/summary.tsx').default;
    const List = load('src/components/transactions/transactions.tsx').default;
    const closed = { contract_id: '101', transaction_ids: { buy: '201', sell: '301' }, currency: 'USD',
        contract_type: type, underlying_symbol: 'R_100', is_sold: '1', status: 'won', buy_price: '0.35',
        sell_price: '0.67', profit: '0.32', entry_spot: 125.7, exit_spot: 127.1 };
    api.read = () => closed;
    return {
        bot, engine, api, sent, close, transactions, timers, totals, closed, bus, journal, listenerCount: () => listeners.size,
        advance: ms => { elapsed += ms; },
        entries: () => journal.filtered_messages.map(item => item.extra.execution).reverse(),
        journalView: () => {
            let csv;
            imports['@/utils/download'] = { downloadFile: (_, content) => { csv = content; } };
            const Download = load('src/components/download/download.tsx').default;
            Download({ tab: 'journal' }).props.children.props.onClick();
            const Format = load('src/components/journal/journal-components/format-message.tsx').default;
            const html = journal.filtered_messages.map(row => renderToStaticMarkup(React.createElement(Format,
                { logType: row.message, extra: row.extra }))).join('');
            return { csv, html };
        },
        label: imports['@/external/bot-skeleton'].getContractTypeName,
        receipt: imports['./bot-receipt'].botReceipt,
        panel, summary, stages,
        card: (desktop = true) => {
            imports['@deriv-com/ui'].useDevice = () => ({ isDesktop: desktop });
            return renderToStaticMarkup(React.createElement(Summary, { is_drawer_open: true }));
        },
        html: () => renderToStaticMarkup(React.createElement(List, { is_drawer_open: true })),
        details: (row = transactions.transactions[0].data) => {
            let csv;
            const rows = [{ type: 'divider', data: 'separator' }, { type: 'contract', data: row }];
            imports['react-content-loader'] = { default: () => 'LOADING' };
            imports['@/utils/download'] = { downloadFile: (_, content) => { csv = content; } };
            imports['@/hooks/useStore'] = { useStore: () => ({
                journal: {}, run_panel: { is_running: false }, transactions: { transactions: rows },
            }) };
            const Download = load('src/components/download/download.tsx').default;
            Download({ tab: 'transactions' }).props.children.props.onClick();
            const render = (file, props) => renderToStaticMarkup(React.createElement(
                load('src/components/transaction-details/' + file + '.tsx').default, props));
            const mobile = render('mobile-transaction-card', { transaction: row });
            const desktop = render('desktop-transaction-table', { transactions: rows });
            const popover = renderToStaticMarkup(imports['./transaction'].default({ contract: row }).props.message);
            return { csv, mobile, desktop, popover };
        },
        buy: () => engine.purchase(type),
        change: id => { selected = id; if (paired) client.loginid = id; },
        contract: (c = closed) => api.emit({ msg_type: 'proposal_open_contract', proposal_open_contract: c }),
        sell: () => api.emit({ msg_type: 'transaction', transaction: { action: 'sell', contract_id: '101' } }),
        fire: async () => {
            const [id, timer] = [...timers].sort((a, b) => a[1].delay - b[1].delay)[0];
            timers.delete(id);
            await timer.run();
            await tick();
        },
    };
}

for (const [bot, type] of [['moving-average', 'CALL'], ['rsi-direction', 'PUT']]) {
    test(bot + ' receipt renders immediately and settles once across duplicate frames', async () => {
        const xml = fs.readFileSync('src/xml/ready-bots/' + bot + '.xml', 'utf8');
        assert.ok(xml.includes('name="PURCHASE_LIST">' + type));
        const f = fixture({ type });
        await f.buy();
        assert.match(f.html(), /Pending/);
        assert.match(f.html(), /0\.35/);
        assert.equal(f.transactions.statistics.number_of_runs, 0);
        f.contract({ ...f.closed, is_sold: '0', status: 'open' });
        assert.equal(f.engine.isSold, false);
        f.contract();
        f.contract();
        await tick();
        assert.doesNotMatch(f.html(), /Pending/);
        assert.match(f.html(), /0\.32/);
        assert.equal(f.transactions.transactions.length, 1);
        assert.equal(f.transactions.statistics.won_contracts, 1);
        assert.equal(f.engine.state.scope, 'STOP');
        assert.equal(f.totals.length, 1);
        assert.equal(f.timers.size, 0);
        assert.equal(f.sent.length, 1);
    });
}

test('sell hint alone recovers by receipt ID without placing a second order', async () => {
    const f = fixture();
    await f.buy();
    f.sell();
    await f.fire();
    assert.equal(f.sent.length, 2);
    assert.equal(f.sent[1].contract_id, 101);
    assert.equal(f.sent[1].proposal_open_contract, 1);
    assert.equal(f.totals.length, 1);
    assert.equal(f.transactions.statistics.total_profit, .32);
});

test('settlement before acknowledgement and no further ticks', async () => {
    const f = fixture();
    f.contract();
    assert.equal(f.transactions.transactions.length, 0);
    await f.buy();
    await f.fire();
    assert.equal(f.totals.length, 1);
    assert.equal(f.engine.state.scope, 'STOP');
});

test('invalid, foreign or inconsistent results leave the receipt pending', async () => {
    const f = fixture();
    await f.buy();
    for (const patch of [{ contract_id: 999 }, { currency: 'KES' }, { loginid: 'D' },
        { transaction_ids: { buy: 999, sell: 301 } }, { profit: '' }, { sell_price: 0 }, { is_sold: 'false' }]) {
        f.contract({ ...f.closed, ...patch });
    }
    await tick();
    assert.equal(f.totals.length, 0);
    assert.match(f.html(), /Pending/);
    f.contract({ ...f.closed, sell_price: 0, profit: -.35, status: 'lost' });
    assert.equal(f.transactions.statistics.lost_contracts, 1);
    assert.equal(f.transactions.statistics.total_profit, -.35);
});

test('stopped bot updates the report only', async () => {
    const f = fixture();
    await f.buy();
    f.engine.$scope.stopped = true;
    await f.fire();
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.equal(f.totals.length, 0);
    assert.equal(f.sent.filter(x => x.buy).length, 1);
});

test('reload resumes pending reports without restarting the strategy or mixing accounts', async () => {
    const cache = {};
    const first = fixture({ cache });
    await first.buy();
    first.close();
    assert.equal(first.timers.size, 0);
    const other = fixture({ cache, account: 'D' });
    assert.equal(other.timers.size, 0);
    assert.equal(other.transactions.transactions.length, 0);
    const f = fixture({ cache });
    await f.fire();
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.equal(f.totals.length, 0);
    assert.equal(f.sent.filter(x => x.buy).length, 0);
    const restored = fixture({ cache });
    assert.equal(restored.transactions.statistics.total_profit, .32);
    assert.equal(restored.timers.size, 0);
});

test('clear and account changes invalidate outstanding reads', async () => {
    for (const change of [f => f.change('D'), f => f.transactions.clear()]) {
        const f = fixture();
        await f.buy();
        f.api.read = () => { change(f); return f.closed; };
        await f.fire();
        assert.equal(f.totals.length, 0);
        assert.equal(f.transactions.statistics.number_of_runs, 0);
        assert.equal(f.timers.size, 0);
    }
});

test('persistent read errors stop automatically, check status remains read-only', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => { throw Error('offline'); };
    for (let i = 0; i < 13; i++) await f.fire();
    assert.equal(f.timers.size, 0);
    assert.match(f.html(), /Check status/);
    f.api.read = () => f.closed;
    f.bus.emit('bot.retry_status', 101);
    await f.fire();
    assert.equal(f.sent.filter(x => x.buy).length, 1);
    assert.equal(f.totals.length, 1);
});

test('master monitoring stays exclusive and simulation receives no live recovery reads', async () => {
    const f = fixture();
    f.engine.masterReceipt = { contractId: 101 };
    f.engine.masterIdentity = () => false;
    await f.buy();
    f.contract();
    await f.fire();
    assert.equal(f.sent.length, 1);
    assert.equal(f.totals.length, 0);
    const sim = fixture({ simulated: true });
    await sim.buy();
    assert.equal(sim.timers.size, 0);
    assert.equal(sim.sent.length, 1);
});

test('a live settlement wins the race with a delayed status reply', async () => {
    const f = fixture();
    await f.buy();
    let release;
    f.api.read = () => new Promise(done => release = done);
    const read = f.fire();
    await tick();
    f.contract();
    await tick();
    release({ ...f.closed, status: 'open', is_sold: 0 });
    await read;
    assert.equal(f.totals.length, 1);
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.equal(f.timers.size, 0);
    assert.doesNotMatch(f.html(), /Pending/);
});

test('consecutive trades keep separate receipt IDs, cumulative totals and one buy per run', async () => {
    const f = fixture();
    await f.buy();
    f.contract();
    await tick();
    f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
    await f.buy();
    f.contract(); // Duplicate from the prior trade
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.match(f.html(), /Pending/);
    f.contract({ ...f.closed, contract_id: 102, transaction_ids: { buy: 202, sell: 302 }, status: 'lost',
        sell_price: 0, profit: -.35 });
    await tick();
    assert.equal(f.transactions.transactions.length, 2);
    assert.equal(f.transactions.statistics.won_contracts, 1);
    assert.equal(f.transactions.statistics.lost_contracts, 1);
    assert.equal(f.transactions.statistics.total_stake, .7);
    assert.equal(f.totals.length, 2);
    assert.equal(f.sent.length, 2);
    assert.equal(f.timers.size, 0);
});

test('a Real receipt settles while viewing Demo without advancing the stopped strategy', async () => {
    const f = fixture({ paired: true });
    await f.buy();
    f.engine.$scope.stopped = true;
    f.change('D');
    f.contract();
    f.contract();
    await tick();
    assert.equal(f.transactions.transactions.length, 0);
    assert.equal(f.totals.length, 0);
    f.change('R');
    assert.equal(f.transactions.transactions.length, 1);
    assert.equal(f.transactions.statistics.won_contracts, 1);
    assert.match(f.html(), /0\.32/);
    f.close();
});

test('Transactions opens repeatedly before a shortcode arrives and updates the label on settlement', async () => {
    for (const [type, riseFall, higherLower] of [['CALL', 'Rise', 'Higher'], ['PUT', 'Fall', 'Lower']]) {
        const f = fixture({ type });
        await f.buy();
        const row = () => f.transactions.transactions[0].data;
        for (const shortcode of [undefined, null, '', ' ', 17, {}]) {
            assert.equal(f.label({ contract_type: type, shortcode }), type);
        }
        assert.equal(f.label(row()), type);
        for (let i = 0; i < 5; i++) assert.match(f.html(), /Pending/);
        const shortcode = type + '_R_100_0.35_1700000000_5T_S0P_0';
        f.contract({ ...f.closed, shortcode });
        await tick();
        assert.equal(f.label(row()), riseFall);
        assert.doesNotMatch(f.html(), /Pending/);
        assert.equal(f.label({ ...row(), shortcode: shortcode.replace('S0P', 'S5P') }), higherLower);
        assert.equal(f.sent.filter(request => request.buy).length, 1);
        const receipt = f.receipt({ contract_id: 101, transaction_id: 201, buy_price: .35, shortcode },
            { loginid: 'R', currency: 'USD' }, { symbol: 'R_100' }, type);
        assert.equal(f.label(receipt), riseFall);
        f.close();
    }
});

for (const type of ['CALL', 'PUT']) {
    test(type + ' Summary follows acknowledgement, live valuation, zero and confirmed settlement', async () => {
        const f = fixture({ type });
        assert.match(f.card(), /Waiting for an entry signal/);
        const buy = f.buy();
        await buy;
        for (const desktop of [true, false]) {
            const html = f.card(desktop);
            assert.match(html, /Purchased/);
            assert.match(html, /#101/);
            assert.match(html, /0\.35/);
            assert.match(html, /Floating P\/L<\/dt><dd>—/);
            assert.match(f.html(), /Pending/);
        }
        const open = { contract_id: 101, status: 'open', is_sold: '0', current_spot: 872.5, tick_count: 5,
            tick_passed: 2, entry_spot: 870, bid_price: .23, profit: '-0.12' };
        f.contract(open);
        assert.match(f.card(), /872.5/);
        assert.match(f.card(), /-0.12/);
        assert.match(f.card(), /2 \/ 5 ticks/);
        assert.equal(f.transactions.statistics.total_profit, 0);
        assert.equal(f.summary.is_contract_completed, false);
        f.contract({ ...open, profit: 0, current_spot: 870 });
        assert.match(f.card(false), /Floating P\/L<\/dt><dd>0</);
        f.contract(f.closed);
        await tick();
        assert.match(f.card(), /Settled/);
        assert.match(f.card(), /0.32/);
        assert.match(f.card(), /0.67/);
        assert.equal(f.transactions.statistics.total_profit, .32);
        assert.equal(f.sent.length, 1);
        assert.equal(f.timers.size, 0);
    });
}

test('returning to Summary never reveals a prior run or a different account', async () => {
    const f = fixture({ paired: true });
    await f.buy();
    f.contract();
    await tick();
    f.panel.contract_stage = f.stages.PURCHASE_SENT;
    assert.match(f.card(), /Waiting for purchase confirmation/);
    assert.match(f.card(), /Settled · Last trade.*#101/);
    f.panel.run_id = 'run-b';
    f.panel.contract_stage = f.stages.STARTING;
    assert.doesNotMatch(f.card(), /#101/);
    f.panel.is_running = false;
    f.change('D');
    assert.doesNotMatch(f.card(), /#101/);
    f.change('R');
    assert.match(f.card(), /Settled/);
    f.transactions.clear();
    assert.doesNotMatch(f.card(), /#101/);
    f.close();
});

test('delayed Summary recovery is read-only across repeated renders and a stopped bot', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => { throw Error('offline'); };
    for (let i = 0; i < 13; i++) await f.fire();
    const requests = f.sent.length;
    for (let i = 0; i < 5; i++) assert.match(f.card(), /Settlement delayed.*Check status/);
    assert.equal(f.sent.length, requests);
    f.panel.is_running = false;
    f.engine.$scope.stopped = true;
    f.api.read = () => ({ ...f.closed, profit: -.35, sell_price: 0, status: 'lost' });
    f.bus.emit('bot.retry_status', 101);
    await f.fire();
    assert.match(f.card(), /Settled.*-0.35/);
    assert.equal(f.sent.filter(x => x.buy).length, 1);
    assert.equal(f.totals.length, 0);
});

test('the detailed card and tick progress follow a full update and reset on the next receipt', async () => {
    const f = fixture();
    await f.buy();
    const full = { contract_id: 101, id: 'shared-stream', transaction_ids: { buy: 201 }, is_sold: 0,
        status: 'open', profit: .05, bid_price: .4, payout: .67, shortcode: 'CALL_R_100_5T_S0P_0',
        purchase_time: 100, tick_count: 5, tick_stream: [{ epoch: 100 }, { epoch: 102 }] };
    f.contract(full);
    assert.match(f.card(), /1 \/ 5 ticks.*Detailed #101.*P\/L 0.05/);
    f.contract({ ...full, ...f.closed });
    await tick();
    f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
    await f.buy();
    assert.match(f.card(), /Purchased.*#102/);
    assert.doesNotMatch(f.card(), /Detailed #101/);
    f.contract({ ...full, contract_id: 102, transaction_ids: { buy: 202 }, profit: -.11 });
    assert.equal(f.summary.contract_id, '102');
    assert.match(f.card(false), /Detailed #102.*P\/L -0.11/);
    assert.equal(f.sent.length, 2);
    f.close();
});

test('a restored receipt settles in Summary without replaying the bot or recording a second purchase', async () => {
    const cache = {};
    const first = fixture({ cache });
    await first.buy();
    first.close();
    const f = fixture({ cache });
    f.panel.is_running = false;
    assert.match(f.card(), /Purchased.*#101/);
    await f.fire();
    assert.match(f.card(), /Settled.*0.32/);
    assert.equal(f.sent.filter(x => x.buy).length, 0);
    assert.equal(f.totals.length, 0);
});

test('an older spot cannot roll back a live update and expiry never implies a loss', async () => {
    const f = fixture();
    await f.buy();
    const frame = { contract_id: 101, is_sold: 0, status: 'open', profit: -.05, current_spot_time: 99,
        current_spot: 105.32, date_expiry: 110 };
    f.contract(frame);
    assert.match(f.card(), /10 seconds left/);
    f.contract({ ...frame, current_spot_time: 95, current_spot: 105.26, profit: -.20 });
    assert.match(f.card(), /105.32.*-0.05/);
    assert.equal(f.summary.profit, -.05);
    f.contract({ ...frame, current_spot_time: 100, date_expiry: 100 });
    assert.match(f.card(), /Awaiting settlement/);
    assert.equal(f.transactions.statistics.number_of_runs, 0);
    f.contract();
    await tick();
    assert.match(f.card(), /Settled.*0.32/);
    assert.equal(f.totals.length, 1);
});

test('no purchase, price or outcome is invented for a sparse broker event', async () => {
    const f = fixture();
    f.panel.is_running = false;
    assert.match(f.card(), /Run your bot/);
    f.panel.is_running = true;
    await f.buy();
    f.contract({ contract_id: 101, currency: 'EUR', current_spot: 900, is_sold: 0 });
    assert.doesNotMatch(f.card(), /900/);
    f.contract({ contract_id: 101, is_sold: 0, tick_stream: [{ epoch: 109, tick: 55.25 }] });
    assert.match(f.card(), /Open.*55.25/);
    assert.match(f.card(), /Floating P\/L<\/dt><dd>—/);
    assert.equal(f.sent.length, 1);
    f.close();
});

const historical = { contract_id: 101, transaction_id: '201', contract_type: 'CALL', underlying_symbol: 'R_100',
    buy_price: '0.35', sell_price: '0', payout: .67, sell_time: 1760000010, purchase_time: 1760000000 };

test('a final price and verified buy settle once even when the sale ID is absent', async () => {
    const f = fixture();
    await f.buy();
    f.contract({ ...f.closed, transaction_ids: { buy: 201 } });
    await tick();
    assert.equal(f.totals.length, 1);
    assert.equal(f.totals[0].transaction_ids.sell, undefined);
    f.contract();
    assert.equal(f.totals.length, 1);
    assert.match(f.card(), /Settled.*0.32/);
    assert.equal(f.sent.length, 1);
});

test('Moving Average recovers an expired trade with a null sell price from closed history only', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => ({ ...f.closed, transaction_ids: { buy: 201 }, status: 'lost', profit: '-0.35', sell_price: null });
    f.contract(f.api.read());
    await tick();
    assert.match(f.html(), /Pending|Check status/);
    assert.equal(f.totals.length, 0);
    f.api.history = () => [{ ...historical, contract_id: 100 }, historical];
    await f.fire();
    assert.equal(f.transactions.statistics.total_profit, -.35);
    assert.equal(f.transactions.statistics.total_payout, 0);
    assert.match(f.card(), /Settled.*-0.35/);
    assert.doesNotMatch(f.html(), /Pending/);
    f.contract({ ...f.closed, status: 'lost', profit: '-0.35', sell_price: 0 });
    await tick();
    assert.equal(f.totals.length, 1);
    assert.equal(f.timers.size, 0);
    assert.deepEqual(f.sent.map(p => p.buy ? 'buy' : p.profit_table ? 'history' : 'status'), ['buy', 'status', 'history']);
});

test('reopening a pending report recovers a win without starting the bot', async () => {
    const cache = {};
    const old = fixture({ cache });
    await old.buy();
    old.close();
    const f = fixture({ cache });
    f.api.read = () => { throw Error('Contract unavailable'); };
    f.api.history = () => [{ ...historical, sell_price: '0.67' }];
    await f.fire();
    assert.equal(f.transactions.statistics.total_profit, .32);
    assert.equal(f.totals.length, 0);
    assert.ok(f.sent.every(p => p.proposal_open_contract || p.profit_table));
    f.close();
    const resumed = fixture({ cache });
    await resumed.fire();
    assert.match(resumed.html(), /125\.7.*127\.1/);
    assert.equal(resumed.sent.length, 1);
    assert.equal(resumed.sent[0].proposal_open_contract, 1);
    assert.equal(resumed.totals.length, 0);
    assert.equal(fixture({ cache }).timers.size, 0);
});

test('history rejects conflicting, incomplete and open records, with an early retry option', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => null;
    f.api.history = () => [{ transaction_id: 999 }, { contract_id: 102 }, { account_id: 'D' }, { currency: 'KES' },
        { buy_price: .36 }, { sell_price: null }, { sell_price: -1 }, { sell_price: '' }, { status: 'open' },
        { sell_time: 0 }, { sell_time: 1759000000 }, { underlying_symbol: 'R_10' }, { contract_type: 'PUT' },
        { is_sold: 0 }, { profit: .32 }].map(p => ({ ...historical, ...p }));
    await f.fire();
    await f.fire();
    assert.ok(f.sent.some(p => p.profit_table));
    assert.equal(f.totals.length, 0);
    assert.match(f.card(), /Settlement delayed.*Check status/);
    assert.equal(f.transactions.statistics.number_of_runs, 0);
});

test('late history cannot settle a cleared, disconnected or already resolved receipt', async () => {
    for (const change of [f => f.change('D'), f => f.transactions.clear(), f => f.close(), f => f.contract()]) {
        const f = fixture();
        await f.buy();
        f.api.read = () => null;
        f.api.history = () => { change(f); return [historical]; };
        await f.fire();
        assert.ok(f.sent.some(p => p.profit_table));
        assert.equal(f.timers.size, 0);
        assert.ok(f.totals.every(c => c.profit === .32));
        assert.equal(f.transactions.statistics.lost_contracts, 0);
    }
});

test('open ticks cannot postpone the check triggered by a sale', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => ({ contract_id: 101, is_sold: 0, status: 'open' });
    f.api.history = () => [historical];
    f.sell();
    f.contract(f.api.read());
    await tick();
    assert.equal([...f.timers.values()][0].delay, 350);
    await f.fire();
    assert.equal(f.totals.length, 1);
    assert.equal(f.transactions.statistics.lost_contracts, 1);
});

test('after logout and login, look up a closed trade by either reference without a purchase or report mutation', async () => {
    for (const reference of ['101', '201']) {
        const f = fixture({ paired: true });
        assert.doesNotMatch(f.card(), /Find a closed trade/);
        f.panel.is_running = false;
        for (const desktop of [true, false]) assert.match(f.card(desktop), /Find a closed trade.*Check history/);
        assert.equal(f.sent.length, 0);
        f.api.history = () => [historical];
        const results = [];
        f.bus.emit('bot.lookup_closed', { owner: 'R', reference, respond: r => results.push(r) });
        await tick();
        assert.deepEqual(results.map(r => r.state), ['loading', 'settled']);
        assert.equal(results[1].contractId, 101);
        assert.equal(results[1].buyId, 201);
        assert.equal(results[1].profit, -.35);
        assert.equal(results[1].returned, 0);
        assert.equal(f.sent.length, 1);
        assert.equal(f.sent[0].profit_table, 1);
        assert.equal(f.sent[0].limit, 500);
        assert.equal(f.totals.length, 0);
        assert.equal(f.transactions.transactions.length, 0);
        assert.equal(f.timers.size, 0);
    }
});

test('lookup ignores invalid requests and withholds ambiguous, stale and unavailable results', async () => {
    const f = fixture({ paired: true });
    const results = [];
    const search = async (reference = '201', owner = 'R') => {
        f.bus.emit('bot.lookup_closed', { owner, reference, respond: row => results.push(row.state) });
        await tick();
    };
    await search('201', 'D');
    await search('-2');
    await search('9007199254740992');
    assert.equal(f.sent.length, 0);
    await search();
    assert.equal(results.at(-1), 'missing');
    for (const history of [
        () => [historical, { ...historical, contract_id: 201, transaction_id: 999 }],
        () => [{ ...historical, accountID: 'D' }],
        () => [{ ...historical, sell_price: null }],
        () => { throw Error('Unavailable'); },
        () => { f.change('D'); return [historical]; },
    ]) {
        f.api.history = history;
        await search();
        assert.equal(results.at(-1), 'unavailable');
    }
    assert.ok(!results.includes('settled'));
    assert.equal(f.transactions.transactions.length, 0);
    assert.ok(f.sent.every(row => row.profit_table));
});

test('a stale open reply is reconciled on the third check even with no sale message', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => ({ contract_id: '101', is_sold: '0', status: 'open' });
    f.api.history = () => [{ ...historical, sell_price: '0.67' }];
    for (let i = 0; i < 3; i++) await f.fire();
    assert.equal(f.totals.length, 1);
    assert.equal(f.transactions.statistics.total_profit, .32);
    assert.equal(f.sent.filter(p => p.profit_table).length, 1);
    const count = f.sent.length;
    await f.fire();
    await f.fire();
    assert.equal(f.sent.length, count + 2);
    assert.ok(f.sent.slice(count).every(p => p.proposal_open_contract === 1 && p.contract_id === 101 && !p.buy && !p.sell));
    assert.equal(f.totals.length, 1);
    assert.equal(f.timers.size, 0);
});

test('a late open tick keeps the manual check available until a verified result arrives', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => null;
    await f.fire();
    await f.fire();
    f.contract({ contract_id: 101, is_sold: 0, status: 'open', profit: 0 });
    await tick();
    assert.match(f.html(), /Check status/);
    assert.match(f.card(), /Settlement delayed/);
    f.api.history = () => [historical];
    f.bus.emit('bot.retry_status', 101);
    await f.fire();
    assert.doesNotMatch(f.html(), /Check status/);
    assert.match(f.card(), /Settled.*-0.35/);
    assert.equal(f.sent.filter(p => p.buy).length, 1);
});

test('legacy prices and epoch times agree across the report, Summary, Transactions and session reload', async () => {
    const cache = {};
    const f = fixture({ cache, type: 'DIGITMATCH' });
    await f.buy();
    const frame = { ...f.closed, entry_spot: undefined, exit_spot: null, entry_tick: '900.10', exit_tick: '900.20',
        entry_tick_time: '1700000000', exit_tick_time: 1700000002 };
    f.contract(frame);
    await tick();
    const report = f.transactions.latest_bot_contract;
    assert.equal(report.entry_spot, '900.10');
    assert.equal(report.exit_spot, '900.20');
    assert.equal(report.entry_spot_time, 1700000000);
    assert.equal(report.exit_spot_time, 1700000002);
    assert.equal(f.summary.contract_info.entry_spot, report.entry_spot);
    assert.equal(f.summary.contract_info.exit_spot, report.exit_spot);
    assert.equal(f.summary.contract_info.entry_tick_time, 1700000000);
    assert.equal(frame.entry_spot, undefined);
    const restored = fixture({ cache });
    for (const html of [f.html(), f.card(), f.card(false), restored.card(), restored.html()]) {
        assert.match(html, /900\.10.*900\.20/);
    }
    assert.equal(f.totals.length, 1);
    assert.equal(restored.sent.length, 0);
});

test('a sparse close retains the verified open entry and the detailed card shows both prices', async () => {
    const f = fixture();
    await f.buy();
    const details = { contract_id: 101, purchase_time: 1700000000, tick_count: 5,
        shortcode: 'CALL_R_100_5T_S0P_0', payout: .67, bid_price: .4, profit: .05 };
    f.contract({ ...details, is_sold: 0, entry_spot: '17.00', entry_tick: 15,
        entry_spot_time: '1700000001', entry_tick_time: 1700000000, current_spot: '19.50' });
    assert.match(f.card(), /17\.00.*19\.50.*Detailed #101/);
    assert.equal(f.summary.contract_info.profit, .05);
    assert.equal(f.transactions.latest_bot_contract.profit, 0);
    f.contract({ ...details, ...f.closed, entry_spot: null, entry_tick: ' ', entry_spot_time: null,
        exit_spot: '20.90', exit_tick: 2, exit_spot_time: '1700000011' });
    await tick();
    const row = f.transactions.latest_bot_contract;
    assert.equal(row.entry_tick_time, '1700000001');
    assert.equal(row.exit_tick_time, '1700000011');
    assert.equal(row.entry_tick, '17.00');
    assert.equal(row.exit_tick, '20.90');
    assert.equal(f.summary.contract_info.entry_spot, '17.00');
    assert.match(f.card(false), /17\.00.*20\.90.*Detailed #101/);
    assert.match(f.html(), /17\.00.*20\.90/);
    assert.equal(f.transactions.statistics.total_profit, .32);
});

test('invalid prices cannot become zero, a current quote, a payout or another account’s price', async () => {
    const f = fixture({ paired: true });
    await f.buy();
    f.transactions.onBotContractEvent({ ...f.closed, accountID: 'D', entry_spot: 999 });
    f.transactions.onBotContractEvent({ ...f.closed, accountID: 'R', transaction_ids: { buy: 555 }, entry_spot: 888 });
    assert.equal(f.summary.contract_info, null);
    f.contract({ ...f.closed, entry_spot: 'NaN', entry_tick: false, exit_spot: '', exit_tick: Infinity,
        entry_spot_time: -1, exit_tick_time: 'invalid', current_spot: 345, tick_stream: [{ tick: 345 }] });
    await tick();
    const row = f.transactions.latest_bot_contract;
    for (const field of ['entry_spot', 'exit_spot', 'entry_spot_time', 'exit_spot_time']) {
        assert.equal(row[field], undefined);
    }
    assert.doesNotMatch(f.card(), /345|999|888|Infinity|NaN/);
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.equal(f.sent.length, 1);
});

test('a delayed open frame cannot roll back a settled report or its summary', async () => {
    const f = fixture();
    await f.buy();
    f.contract();
    await tick();
    f.transactions.onBotContractEvent({ ...f.closed, accountID: 'R', is_sold: 0, status: 'open', entry_spot: '197.99' });
    assert.equal(f.summary.contract_info.entry_spot, 125.7);
    assert.equal(f.transactions.latest_bot_contract.entry_spot, 125.7);
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.equal(f.totals.length, 1);
});

test('refresh after entry preserves the entry for a sparse settlement without replaying the strategy', async () => {
    const cache = {};
    const first = fixture({ cache });
    await first.buy();
    first.contract({ contract_id: 101, is_sold: 0, entry_tick: '543.00', entry_tick_time: 1700000010 });
    await tick();
    const entryCache = cache.transaction_cache;
    first.contract({ contract_id: 101, is_sold: 0, current_spot: '540.12', profit: -.07 });
    await tick();
    assert.equal(cache.transaction_cache, entryCache);
    first.close();
    const restored = fixture({ cache });
    restored.api.read = () => ({ ...restored.closed, entry_spot: null, exit_tick: '543.30', exit_spot: '' });
    await restored.fire();
    assert.match(restored.card(), /543\.00.*543\.30/);
    assert.match(restored.html(), /543\.00.*543\.30/);
    assert.equal(restored.transactions.latest_bot_contract.entry_spot_time, 1700000010);
    assert.equal(restored.totals.length, 0);
    assert.equal(restored.sent.filter(p => p.buy).length, 0);
});

test('a background close preserves prices only on its original account', async () => {
    const f = fixture({ paired: true });
    await f.buy();
    f.contract({ contract_id: 101, is_sold: 0, entry_spot: '12.40' });
    await tick();
    f.change('D');
    f.contract({ ...f.closed, entry_spot: undefined, exit_tick: '12.60', exit_spot: null });
    await tick();
    assert.equal(f.transactions.transactions.length, 0);
    assert.doesNotMatch(f.card(), /12\.40|12\.60/);
    f.change('R');
    assert.match(f.card(), /12\.40.*12\.60/);
    assert.match(f.html(), /12\.40.*12\.60/);
    assert.equal(f.totals.length, 0);
    assert.equal(f.transactions.statistics.number_of_runs, 1);
});

async function sparseSettlement(f) {
    await f.buy();
    f.contract({ ...f.closed, entry_spot: null, exit_spot: undefined });
    await tick();
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.equal(f.totals.length, 1);
    assert.equal(f.timers.size, 1);
}

test('late details fill blanks in two steps with no repeat settlement or control changes', async () => {
    const cache = {};
    const f = fixture({ cache, type: 'DIGITMATCH' });
    await sparseSettlement(f);
    const stage = f.panel.contract_stage;
    const partial = { contract_id: 101, transaction_ids: { buy: 201 }, is_sold: 1 };
    f.contract({ ...partial, entry_tick: '542.10', entry_tick_time: 1700000000 });
    await tick();
    assert.match(f.card(), /542\.10/);
    f.contract({ ...partial, exit_spot: '542.90', exit_spot_time: 1700000002, is_valid_to_sell: 1 });
    await tick();
    f.contract({ ...partial, entry_spot: 888, exit_spot: 999 });
    await tick();
    const row = f.transactions.latest_bot_contract;
    assert.equal(row.entry_spot_time, 1700000000);
    assert.equal(row.exit_tick_time, '1700000002');
    assert.equal(row.is_valid_to_sell, undefined);
    assert.equal(row.transaction_ids.sell, '301');
    assert.equal(f.panel.contract_stage, stage);
    assert.equal(f.transactions.statistics.total_profit, .32);
    assert.equal(f.transactions.statistics.number_of_runs, 1);
    assert.equal(f.totals.length, 1);
    assert.equal(f.sent.length, 1);
    assert.equal(f.timers.size, 0);
    for (const html of [f.html(), f.card(false), fixture({ cache }).html()]) assert.match(html, /542\.10.*542\.90/);
});

test('a sold frame missing payout can supply prices only after matching confirmed history', async () => {
    for (const profit of [.32, -.35]) {
        const f = fixture();
        await f.buy();
        f.api.read = () => ({ ...f.closed, sell_price: null, profit });
        f.api.history = () => [{ ...historical, sell_price: '0.67' }];
        await f.fire();
        assert.equal(f.totals.length, 1);
        assert.equal(f.totals[0].entry_spot, undefined);
        if (profit === .32) {
            assert.match(f.html(), /125\.7.*127\.1/);
            assert.equal(f.timers.size, 0);
        } else {
            assert.doesNotMatch(f.html(), /125\.7|127\.1/);
        }
    }
});

test('verified history spots reach Blockly without changing the settlement payload', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => null;
    f.api.history = () => [{ ...historical, entry_spot: '101.20', exit_tick: '101.30' }];
    await f.fire();
    assert.match(f.card(), /101\.20.*101\.30/);
    assert.equal(f.totals[0].entry_spot, undefined);
    assert.equal(f.transactions.statistics.total_profit, -.35);
    assert.equal(f.timers.size, 0);
});

test('wrong identities, inconsistent finances and open frames cannot fill a closed row', async () => {
    const f = fixture();
    await sparseSettlement(f);
    for (const patch of [{ loginid: 'D' }, { contract_id: 102 }, { transaction_ids: { buy: 202 } },
        { transaction_ids: { buy: 201, sell: 302 } }, { transaction_ids: {} }, { underlying_symbol: 'R_10' },
        { status: 'lost' }, { profit: .56 }, { sell_price: 0 }, { buy_price: .33 }, { currency: 'EUR' },
        { contract_type: 'PUT' }, { is_sold: 0 }, { entry_spot_time: 200, exit_spot_time: 100 }]) {
        f.contract({ ...f.closed, ...patch });
    }
    await tick();
    assert.equal(f.transactions.latest_bot_contract.entry_spot, undefined);
    assert.equal(f.transactions.latest_bot_contract.exit_spot, undefined);
    f.api.read = () => ({ ...f.closed, entry_spot: '432.00', exit_spot: undefined });
    await f.fire();
    f.contract({ ...f.closed, entry_spot: 555 });
    await tick();
    assert.equal(f.transactions.latest_bot_contract.exit_spot, undefined);
    f.api.read = () => ({ ...f.closed, entry_spot: 432, exit_spot: '433.00' });
    await f.fire();
    assert.match(f.html(), /432\.00.*433\.00/);
    assert.equal(f.totals.length, 1);
    assert.equal(f.timers.size, 0);
});

test('price checks stop after two failures but later authenticated stream data can still fill the row', async () => {
    const f = fixture();
    await sparseSettlement(f);
    f.api.read = () => { throw Error('Unavailable'); };
    await f.fire();
    await f.fire();
    assert.equal(f.timers.size, 0);
    assert.equal(f.sent.length, 3);
    assert.equal(f.transactions.latest_bot_contract.exit_spot, undefined);
    f.contract();
    await tick();
    assert.match(f.card(), /125\.7.*127\.1/);
    assert.equal(f.sent.length, 3);
    assert.equal(f.totals.length, 1);
});

test('clear, disconnect or switching away invalidates an outstanding price read', async () => {
    for (const cancel of [f => f.transactions.clear(), f => f.close(), f => f.change('D')]) {
        const f = fixture();
        await sparseSettlement(f);
        f.api.read = () => { cancel(f); return f.closed; };
        await f.fire();
        assert.equal(f.transactions.latest_bot_contract?.entry_spot, undefined);
        assert.equal(f.totals.length, 1);
        assert.equal(f.timers.size, 0);
    }
});

test('background price recovery remains on the owning account and never advances a stopped bot', async () => {
    const f = fixture({ paired: true });
    await sparseSettlement(f);
    f.engine.$scope.stopped = true;
    f.change('D');
    await f.fire();
    assert.equal(f.transactions.transactions.length, 0);
    f.change('R');
    assert.match(f.html(), /125\.7.*127\.1/);
    assert.equal(f.totals.length, 1);
    assert.equal(f.sent.filter(p => p.buy).length, 1);
});

test('filling an earlier trade leaves the new purchase and its Summary untouched', async () => {
    const f = fixture();
    await sparseSettlement(f);
    f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
    await f.buy();
    f.contract();
    await tick();
    assert.match(f.html(), /125\.7.*127\.1/);
    assert.match(f.card(), /#102/);
    assert.doesNotMatch(f.card(), /125\.7|127\.1/);
    assert.equal(f.engine.contractId, 102);
    assert.equal(f.totals.length, 1);
    assert.equal(f.sent.length, 2);
});

function deferredPurchase(f) {
    const send = f.api.send;
    let resolve;
    const response = new Promise(done => { resolve = done; });
    f.api.send = payload => {
        if (!payload.buy) return send(payload);
        f.sent.push(payload);
        return response;
    };
    return () => resolve({ buy: { contract_id: 101, transaction_id: 201, buy_price: .35 } });
}

for (const quoted of [false, true]) {
    test('one direct buy for concurrent and reentrant signals, quote mode ' + quoted, async () => {
        const f = fixture();
        const confirm = deferredPurchase(f);
        f.engine.options.timeMachineEnabled = true;
        f.engine.is_proposal_subscription_required = quoted;
        f.engine.selectProposal = () => ({ id: 'selected', askPrice: .35 });
        f.engine.renewProposalsOnPurchase = () => {};
        let reentrant;
        f.bus.register('contract.status', c => {
            if (c.id === 'contract.purchase_sent') reentrant = f.buy();
        });
        const first = f.buy();
        assert.equal(first, f.buy());
        await tick();
        assert.equal(first, reentrant);
        assert.equal(f.sent.length, 1);
        assert.equal(f.sent[0].buy, quoted ? 'selected' : '1');
        confirm();
        await first;
        await f.buy();
        assert.equal(f.sent.length, 1);
        assert.equal(f.transactions.transactions.length, 1);
    });
}

test('slow acknowledgement remains in flight without a deadline and advances the same run once', async () => {
    const f = fixture();
    const confirm = deferredPurchase(f);
    const pending = f.buy();
    await tick();
    assert.equal(f.timers.size, 0);
    assert.equal(f.buy(), pending);
    assert.equal(f.sent.length, 1);
    confirm();
    await pending;
    assert.equal(f.engine.contractId, 101);
    f.contract();
    await tick();
    assert.equal(f.transactions.statistics.won_contracts, 1);
    assert.equal(f.totals.length, 1);
    assert.equal(f.sent.filter(p => p.buy).length, 1);
});

test('ambiguous failures, malformed receipts and explicit declines never repeat a buy', async () => {
    for (const send of [
        () => { throw new Error('Disconnected'); },
        () => Promise.reject({ error: { code: 'DisconnectError' } }),
        () => ({ buy: { contract_id: 101 } }),
        () => ({ error: { code: 'PriceMoved', message: 'Price moved' } }),
    ]) {
        const f = fixture();
        let sends = 0;
        f.api.send = () => { sends++; return send(); };
        await assert.rejects(f.buy(), { code: 'BotPurchaseBlocked' });
        await assert.rejects(f.buy(), { code: 'BotPurchaseBlocked' });
        assert.equal(sends, 1);
        assert.equal(f.transactions.transactions.length, 0);
        assert.equal(f.timers.size, 0);
    }
});

test('session changes before dispatch or missing proposals cannot send a fallback order', async () => {
    for (const change of [f => f.change('D'), f => { f.engine.$scope.stopped = true; },
        f => { f.api.connection = { readyState: 1 }; }, f => {
            f.engine.is_proposal_subscription_required = true;
            f.engine.selectProposal = () => null;
        }]) {
        const f = fixture();
        const buy = f.buy();
        change(f);
        await assert.rejects(buy, /not sent/);
        assert.equal(f.sent.length, 0);
    }
});

test('switching while confirmation is pending leaves the receipt on its original account', async () => {
    const f = fixture({ paired: true });
    const confirm = deferredPurchase(f);
    const buy = f.buy();
    await tick();
    f.change('D');
    confirm();
    await assert.rejects(buy, /Purchase confirmed/);
    assert.equal(f.transactions.transactions.length, 0);
    await f.fire();
    f.change('R');
    assert.equal(f.transactions.statistics.won_contracts, 1);
    assert.equal(f.engine.contractId, undefined);
    assert.equal(f.totals.length, 0);
});

test('a confirmed buy followed by a UI exception cannot trigger another buy', async () => {
    const f = fixture();
    f.bus.register('contract.status', c => {
        if (c.id === 'contract.purchase_received') throw new Error('render');
    });
    await assert.rejects(f.buy(), /Purchase confirmed/);
    await assert.rejects(f.buy(), /Purchase confirmed/);
    assert.equal(f.sent.length, 1);
    assert.equal(f.transactions.transactions.length, 1);
});

test('the interpreter rejects automatic restarts during dispatch, uncertainty and an open receipt', async () => {
    const path = trade + '../utils/interpreter.js';
    const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    for (const flag of ['directPurchaseInFlight', 'directPurchaseBlocked', 'botReceipt']) {
        const exports = {};
        const listeners = {};
        const observer = { register: (key, fn) => { listeners[key] = fn; } };
        const tradeEngine = { options: { shouldRestartOnError: true }, tradeOptions: {}, [flag]: {} };
        const modules = {
            '@deriv/js-interpreter': { default: class { run() { return true; } } },
            '../../../constants/messages': { unrecoverable_errors: [] },
            './cliTools': { createScope: () => ({ observer }) },
            '../Interface': { default: () => ({ tradeEngine }) },
        };
        vm.runInNewContext(code, { exports, require: key => modules[key] ?? {} });
        const running = exports.default().run('');
        listeners.Error({ code: 'DisconnectError' });
        await assert.rejects(running, { code: 'DisconnectError' });
    }
});

test('mobile, desktop, popover and CSV preserve legacy decimals, zero, GMT times and quoted names', () => {
    const f = fixture();
    const details = f.details({ ...f.closed, display_name: 'Market, "A"', entry_spot: null, entry_tick: '543.00',
        exit_spot: 0, entry_tick_time: '2026-1-2 03:04:05 GMT', exit_spot_time: 1700000002,
        barrier: 0, profit: 0, is_completed: true });
    for (const view of [details.mobile, details.desktop, details.popover]) {
        assert.match(view, /543\.00.*>0</);
        assert.doesNotMatch(view, /LOADING/);
    }
    for (const view of [details.mobile, details.popover, details.csv]) {
        assert.match(view, /2026-01-02 03:04:05 GMT/);
        assert.match(view, /2023-11-14 22:13:22 GMT/);
    }
    assert.equal(details.csv.split('\n').length, 2);
    assert.equal(details.csv.split('\n')[1], '"Market, ""A""",201,301,0,,543.00,2026-01-02 03:04:05 GMT,0,2023-11-14 22:13:22 GMT,0.35,0');
});

test('missing spots stop loading on settlement and recovered quotes update all detail views', async () => {
    const f = fixture();
    await sparseSettlement(f);
    const before = f.details();
    for (const view of [before.mobile, before.desktop]) {
        assert.match(view, /—.*—/);
        assert.doesNotMatch(view, /LOADING/);
    }
    f.contract();
    await tick();
    const after = f.details();
    for (const view of [after.mobile, after.desktop, after.popover, after.csv, f.html()])
        assert.match(view, /125\.7.*127\.1/);
    assert.match(after.popover, /Exit spot/);
    assert.doesNotMatch(after.popover, /Exit time/);
});

test('pending details load missing spots while CSV leaves unconfirmed profit blank', async () => {
    const f = fixture();
    await f.buy();
    const { mobile, desktop, csv } = f.details();
    for (const view of [mobile, desktop]) assert.match(view, /LOADING/);
    assert.match(csv, /,0\.35,$/);
});

test('Summary retains the last result through a slow purchase then switches on confirmation', async () => {
    const f = fixture({ paired: true });
    await f.buy();
    f.contract();
    await tick();
    f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
    f.engine.tradeOptions = { ...f.engine.tradeOptions, basis: 'stake', duration: 5, duration_unit: 't' };
    const send = f.api.send;
    let confirm;
    f.api.send = payload => new Promise(resolve => { confirm = () => resolve(send(payload)); });
    const second = f.buy();
    await tick();
    for (const desktop of [true, false]) {
        const html = f.card(desktop);
        assert.match(html, /Waiting for purchase confirmation.*Next stake.*0\.35/);
        assert.match(html, /Last trade.*#101.*125\.7.*127\.1.*Final P\/L.*0\.32/);
        assert.match(html, /Session P\/L<\/dt><dd>0\.32/);
    }
    f.change('D');
    assert.doesNotMatch(f.card(), /#101|Next stake|0\.32/);
    f.change('R');
    confirm();
    await second;
    assert.match(f.card(), /Purchased.*#102.*Duration.*5 ticks/);
    assert.doesNotMatch(f.card(), /#101|Next stake|Final P\/L/);
    f.contract({ contract_id: 102, transaction_ids: { buy: 202 }, is_sold: 0, profit: -.11,
        bid_price: .24, payout: .68, tick_passed: 2, current_spot: '123.00', entry_spot: '125.00' });
    assert.match(f.card(false), /125\.00.*123\.00.*2 \/ 5 ticks.*Floating P\/L.*-0\.11.*Potential payout.*0\.68.*Session P\/L.*0\.32.*Contract value.*0\.24/);
    const closed = { ...f.closed, contract_id: 102, transaction_ids: { buy: 202, sell: 302 } };
    f.contract(closed);
    f.contract(closed);
    await tick();
    assert.match(f.card(), /Final P\/L.*0\.32.*Payout.*0\.67.*Session P\/L.*0\.64/);
    assert.equal(f.sent.length, 2);
    assert.equal(f.totals.length, 2);
});

test('session profit excludes earlier runs and remains visible after Stop', async () => {
    const f = fixture();
    await f.buy();
    f.contract();
    await tick();
    f.panel.run_id = 'run-b';
    f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
    await f.buy();
    assert.match(f.card(), /Session P\/L<\/dt><dd>0</);
    f.contract({ ...f.closed, contract_id: 102, transaction_ids: { buy: 202, sell: 302 },
        status: 'lost', profit: -.35, sell_price: 0 });
    await tick();
    f.panel.is_running = false;
    assert.match(f.card(), /Payout<\/dt><dd>0<.*Session P\/L<\/dt><dd>-0\.35/);
    f.transactions.clear();
    assert.doesNotMatch(f.card(), /Session P\/L|#102/);
});

test('payout basis does not present a maximum purchase price as the next stake', async () => {
    const f = fixture();
    f.engine.tradeOptions.basis = 'payout';
    const confirm = deferredPurchase(f);
    const pending = f.buy();
    await tick();
    assert.match(f.card(), /Waiting for purchase confirmation/);
    assert.doesNotMatch(f.card(), /Next stake/);
    confirm();
    await pending;
});

test('a full contract card keeps the permanent market, valuation and timed progress visible', async () => {
    const f = fixture();
    Object.assign(f.engine.tradeOptions, { duration: 1, duration_unit: 'm' });
    await f.buy();
    f.contract({ contract_id: 101, transaction_ids: { buy: 201 }, purchase_time: 60, date_expiry: 120,
        is_sold: 0, shortcode: 'CALL_R_100_60S_S0P_0', payout: .67, bid_price: .4, profit: .05 });
    for (const desktop of [true, false]) {
        assert.match(f.card(desktop), /20 seconds left.*R_100.*Stake.*0\.35.*Floating P\/L.*0\.05.*Potential payout.*0\.67.*Duration.*1 m.*Detailed #101/);
    }
});

test('Journal measures the decision, request, confirmation, entry, close and next request once', async () => {
    const f = fixture();
    const confirm = deferredPurchase(f);
    const pending = f.buy();
    assert.equal(f.buy(), pending);
    f.advance(9);
    await tick();
    f.advance(126);
    confirm();
    await pending;
    f.advance(420);
    const entry = { contract_id: 101, is_sold: 0, entry_tick: '125.70', entry_tick_time: 1700000000 };
    f.contract(entry);
    f.contract(entry);
    await tick();
    f.advance(1000);
    f.contract({ ...f.closed, entry_spot: '125.70', exit_spot: '127.10', exit_spot_time: 1700000001 });
    f.contract();
    await tick();
    const entries = f.entries();
    assert.equal(entries.length, 5);
    assert.match(entries[0], /Signal detected.*R_100.*CALL/);
    assert.match(entries[1], /Purchase requested.*From signal 9 ms/);
    assert.match(entries[2], /Purchase confirmed #101.*Buy ID 201.*Stake 0.35 USD.*From request 126 ms/);
    assert.match(entries[3], /Entry confirmed #101.*125\.70.*22:13:20 GMT.*420 ms/);
    assert.match(entries[4], /Settlement confirmed #101.*301.*125\.70.*127\.10.*22:13:21 GMT.*0\.67 USD.*0\.32 USD.*1420 ms/);
    const { csv, html } = f.journalView();
    for (const detail of entries) {
        assert.ok(csv.includes(detail));
        assert.ok(html.includes(detail));
    }
    f.panel.is_running = true;
    f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
    f.advance(32);
    f.api.send = async () => ({ buy: { contract_id: 102, transaction_id: 202, buy_price: .35 } });
    await f.buy();
    assert.match(f.entries()[6], /From last settlement 32 ms/);
    assert.equal(f.totals.length, 1);
});

test('Journal logs delayed settlement and recovered prices without a second result', async () => {
    const f = fixture();
    await f.buy();
    f.transactions.markSettlementDelayed('101');
    f.transactions.markSettlementDelayed('101');
    f.api.read = () => null;
    f.api.history = () => [historical];
    await f.fire();
    const late = { ...f.closed, status: 'lost', sell_price: 0, profit: -.35 };
    f.contract(late);
    f.contract(late);
    await tick();
    for (const phase of ['Settlement delayed', 'Settlement confirmed', 'Trade details recovered'])
        assert.equal(f.entries().filter(x => x.startsWith(phase)).length, 1);
    assert.match(f.entries().at(-1), /125\.7.*127\.1/);
    assert.equal(f.totals.length, 1);
});

test('a stopped background settlement writes only to its own account Journal', async () => {
    const cache = {};
    const f = fixture({ paired: true, cache });
    await f.buy();
    f.engine.$scope.stopped = true;
    f.change('D');
    f.journal.restoreStoredJournals();
    f.contract();
    await tick();
    assert.equal(f.entries().length, 0);
    assert.equal(cache.journal_cache.D, undefined);
    f.change('R');
    f.journal.restoreStoredJournals();
    assert.match(f.entries().at(-1), /Settlement confirmed #101/);
    assert.equal(f.totals.length, 0);
});

test('a rejected order cannot produce a false Journal confirmation or settlement', async () => {
    const f = fixture();
    f.api.send = () => Promise.reject(new Error('network'));
    await assert.rejects(f.buy());
    assert.equal(f.entries().length, 2);
    assert.match(f.entries()[1], /Purchase requested/);
    assert.equal(f.totals.length, 0);
});

test('Journal failure cannot block a buy or replay the strategy', async () => {
    const f = fixture();
    f.journal.recordExecution = () => { throw new Error('unavailable'); };
    await f.buy();
    f.contract();
    await tick();
    assert.equal(f.sent.length, 1);
    assert.equal(f.totals.length, 1);
});

test('restored orders settle without inventing a new buy or elapsed time', async () => {
    const cache = {};
    const original = fixture({ cache });
    await original.buy();
    original.close();
    const restored = fixture({ cache });
    restored.advance(4500);
    await restored.fire();
    assert.equal(restored.entries().filter(x => x.startsWith('Settlement confirmed')).length, 1);
    assert.doesNotMatch(restored.entries().join(' '), /Purchase confirmed|From purchase confirmation|From request/);
    assert.equal(restored.sent.filter(p => p.buy).length, 0);
});

test('Journal System filter and clear controls apply to execution events', async () => {
    const f = fixture();
    await f.buy();
    f.journal.journal_filters = ['error'];
    assert.equal(f.entries().length, 0);
    f.journal.journal_filters = ['success'];
    assert.equal(f.entries().length, 3);
    f.journal.clear();
    assert.equal(f.entries().length, 0);
});

test('Blockly keeps all eleven saved detail positions for both broker field formats', async () => {
    for (const legacy of [true, false]) {
        const f = fixture();
        await f.buy();
        const prices = legacy
            ? { entry_tick: '123.40', exit_tick: '125.00', entry_tick_time: '1700000000', exit_tick_time: 1700000002 }
            : { entry_spot: '123.40', exit_spot: '125.00', entry_spot_time: '1700000000', exit_spot_time: 1700000002,
                entry_tick: 55, exit_tick: 60, entry_tick_time: 12, exit_tick_time: 14 };
        const close = { ...f.closed, entry_spot: undefined, exit_spot: undefined, ...prices, barrier: '4' };
        f.contract(Object.freeze(close));
        await tick();
        const details = Array.from({ length: 11 }, (_, i) => f.bot.readDetails(i + 1));
        assert.deepEqual(details, [201, .35, .67, .32, 'CALL', '22:13:20', 123.4, '22:13:22', 125, 4, 'win']);
        assert.equal(f.bot.isResult('win'), true);
        assert.equal(f.bot.isResult('loss'), false);
        assert.equal(f.engine.data.contract.entry_tick, '123.40');
        assert.equal(f.totals.length, 1);
    }
});

test('Blockly keeps a zero entry through sparse updates, then starts fresh for the next buy', async () => {
    const f = fixture();
    await f.buy();
    f.contract({ contract_id: 101, is_sold: 0, entry_spot: 0, entry_spot_time: 1700000000 });
    assert.equal(f.engine.hasEntryTick, true);
    f.contract({ contract_id: 101, is_sold: 0, current_spot: 26 });
    f.contract({ ...f.closed, entry_spot: null, exit_spot: ' ', exit_tick: '0.00', exit_tick_time: 1700000001 });
    await tick();
    assert.deepEqual([6, 7, 8, 9].map(f.bot.readDetails), ['22:13:20', 0, '22:13:21', 0]);
    f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
    await f.buy();
    f.contract({ ...f.closed, contract_id: 102, transaction_ids: { buy: 202, sell: 302 },
        entry_spot: null, exit_spot: '', entry_tick: false, exit_tick: Infinity,
        entry_tick_time: 1700000000000, exit_tick_time: -1, current_spot: 111, payout: .67,
        sell_price: 0, profit: -.35, status: 'lost' });
    await tick();
    assert.deepEqual([6, 7, 8, 9].map(f.bot.readDetails), Array(4).fill(undefined));
    assert.equal(f.engine.hasEntryTick, false);
    assert.equal(f.bot.readDetails(4), -.35);
    assert.equal(f.bot.isResult('loss'), true);
});

test('Blockly uses verified history prices at settlement without importing unrelated history fields', async () => {
    const f = fixture();
    await f.buy();
    f.api.read = () => null;
    f.api.history = () => [{ ...historical, entry_tick: '18.50', exit_spot: '19.10',
        entry_tick_time: 1700000000, exit_spot_time: 1700000003, barrier: 777, is_valid_to_sell: 1 }];
    await f.fire();
    assert.deepEqual([6, 7, 8, 9].map(f.bot.readDetails), ['22:13:20', 18.5, '22:13:23', 19.1]);
    assert.equal(f.bot.readDetails(10), 0);
    assert.equal(f.engine.isSellAvailable, false);
    assert.equal(f.totals[0].entry_tick, undefined);
    assert.equal(f.totals.length, 1);
});

test('Blockly rejects conflicting partial confirmations and stays unchanged after report-only recovery', async () => {
    for (const profit of [.32, -.35]) {
        const f = fixture();
        await f.buy();
        f.api.read = () => ({ ...f.closed, sell_price: null, profit });
        f.api.history = () => [{ ...historical, sell_price: .67 }];
        await f.fire();
        const expected = profit === .32 ? [125.7, 127.1] : [undefined, undefined];
        assert.deepEqual([7, 9].map(f.bot.readDetails), expected);
        f.contract();
        await tick();
        assert.match(f.html(), /125\.7.*127\.1/);
        assert.deepEqual([7, 9].map(f.bot.readDetails), expected);
        assert.equal(f.totals.length, 1);
        assert.equal(f.sent.filter(p => p.buy).length, 1);
    }
});

test('an out-of-order open reply cannot split Blockly entry details from the reports at settlement', async () => {
    const f = fixture();
    await f.buy();
    f.contract({ contract_id: 101, is_sold: 0, current_spot_time: 1700000002,
        entry_spot: '123.40', entry_spot_time: 1700000000, current_spot: '123.80' });
    f.contract({ contract_id: 101, is_sold: 0, current_spot_time: null, tick_passed: 2 });
    f.contract({ contract_id: 101, is_sold: 0, current_spot_time: 1699999999,
        entry_tick: '999.00', entry_tick_time: 1699999998, current_spot: '999.50' });
    f.contract({ ...f.closed, current_spot_time: 1700000001, entry_spot: null, exit_tick_time: 1700000003 });
    await tick();
    assert.equal(f.transactions.latest_bot_contract.entry_spot, '123.40');
    assert.equal(f.bot.readDetails(7), 123.4);
    assert.equal(f.bot.readDetails(6), '22:13:20');
    assert.equal(f.totals.length, 1);
});

for (const type of ['CALL', 'PUT', 'DIGITMATCH', 'DIGITEVEN']) {
    test(type + ' delayed confirmation through settlement agrees across Blockly, Summary, Journal and CSV', async () => {
        const f = fixture({ type, paired: true });
        Object.assign(f.engine.tradeOptions, { basis: 'stake', duration_unit: 't', duration: 3 });
        if (type.startsWith('DIGIT')) f.engine.tradeOptions.prediction = 4;
        const confirm = deferredPurchase(f);
        const pending = f.buy();
        await tick();
        f.advance(45000);
        assert.equal(f.timers.size, 0);
        assert.match(f.card(false), /Waiting for purchase confirmation/);
        assert.equal(f.buy(), pending);
        assert.equal(f.sent.length, 1);
        const params = f.sent[0].parameters;
        assert.equal(params.contract_type, type);
        assert.equal(params.amount, .35);
        assert.equal(params.duration, 3);
        if (type === 'DIGITEVEN') assert.equal(params.barrier, undefined);
        if (type === 'DIGITMATCH') assert.equal(params.barrier, 4);
        confirm();
        await pending;
        f.contract({ contract_id: 101, is_sold: 0, current_spot_time: 1700000003,
            entry_spot: '500.10', entry_spot_time: 1700000001, current_spot: '500.20', profit: -.02 });
        f.contract({ contract_id: 101, is_sold: 0, current_spot_time: 1700000002,
            entry_tick: '600.00', entry_tick_time: 1700000000, current_spot: '600.50' });
        const final = { ...f.closed, entry_spot: undefined, exit_spot: undefined,
            exit_tick: '500.40', exit_tick_time: 1700000004 };
        f.contract(final);
        f.contract(final);
        await tick();
        const journal = f.journalView();
        const details = f.details();
        for (const view of [f.card(), f.card(false), f.html(), journal.html, journal.csv, ...Object.values(details)]) {
            assert.match(view, /500\.10.*500\.40/);
            assert.doesNotMatch(view, /600\.00/);
        }
        assert.match(journal.html, /From request 45000 ms/);
        assert.deepEqual([6, 7, 8, 9].map(f.bot.readDetails), ['22:13:21', 500.1, '22:13:24', 500.4]);
        assert.equal(f.transactions.bot_session_profit, .32);
        assert.equal(f.totals.length, 1);
        assert.equal(f.sent.length, 1);
        assert.equal(f.timers.size, 0);
        f.close();
    });
}

test('100 consecutive buys keep one result per receipt across duplicate, delayed and missing feed updates', async () => {
    const f = fixture({ paired: true });
    let last;
    for (let i = 1; i <= 100; i++) {
        f.engine.state = { scope: 'BEFORE_PURCHASE', proposalsReady: true };
        const pending = f.buy();
        assert.equal(f.buy(), pending);
        await pending;
        if (last) f.contract(last);
        const contract_id = 100 + i;
        const settled = { ...f.closed, contract_id, transaction_ids: { buy: 200 + i, sell: 400 + i },
            entry_spot: String(i) + '.10', exit_spot: String(i) + '.20',
            ...(i % 2 === 0 && { status: 'lost', profit: -.35, sell_price: 0 }) };
        if (i % 4 === 0) {
            f.api.read = () => settled;
            await f.fire();
        } else f.contract(settled);
        f.contract(settled);
        await tick();
        assert.equal(f.timers.size, 0);
        assert.equal(f.totals.length, i);
        assert.equal(f.transactions.latest_bot_contract.contract_id, contract_id);
        assert.equal(f.bot.readDetails(7), i + .1);
        assert.equal(f.bot.readDetails(9), i + .2);
        last = settled;
    }
    assert.equal(f.sent.filter(order => order.buy).length, 100);
    assert.equal(f.sent.filter(order => order.proposal_open_contract).length, 25);
    assert.equal(f.transactions.statistics.won_contracts, 50);
    assert.equal(f.transactions.statistics.lost_contracts, 50);
    assert.equal(f.transactions.bot_session_profit.toFixed(2), '-1.50');
    assert.equal(f.entries().filter(line => line.startsWith('Settlement confirmed')).length, 100);
    assert.equal(f.entries().filter(line => line.startsWith('Purchase confirmed')).length, 100);
    assert.equal(f.transactions.transactions.length, 100);
    f.close();
});

test('early PUT loss retains both prices when no later status or history has quotes', async () => {
    const f = fixture({ type: 'PUT', paired: true });
    const before = f.listenerCount();
    const confirm = deferredPurchase(f);
    const order = f.buy();
    await tick();
    const sold = { ...f.closed, status: 'lost', profit: -.35, sell_price: 0,
        entry_spot: '125.70', exit_spot: '127.10', entry_spot_time: 1700000000, exit_spot_time: 1700000001 };
    f.api.read = () => null;
    f.api.history = () => [{ ...historical, contract_type: 'PUT' }];
    f.contract(sold);
    f.contract(sold);
    await tick();
    assert.equal(f.transactions.transactions.length, 0);
    assert.equal(f.totals.length, 0);
    f.advance(45000);
    confirm();
    await order;
    await tick();
    assert.match(f.html(), /125\.70.*127\.10/);
    assert.equal(f.totals.length, 1);
    assert.equal(f.timers.size, 0);
    assert.equal(f.listenerCount(), before);
    assert.equal(f.transactions.statistics.total_profit, -.35);
    assert.equal(f.transactions.statistics.lost_contracts, 1);
    assert.equal(f.totals.length, 1);
    assert.equal(f.engine.state.scope, 'STOP');
    assert.equal(f.timers.size, 0);
    assert.equal(f.sent.length, 1);
    assert.equal(f.entries().filter(x => x.startsWith('Settlement confirmed')).length, 1);
    assert.deepEqual([7, 9].map(f.bot.readDetails), [125.7, 127.1]);
    for (const view of [f.html(), f.card(), f.card(false), ...Object.values(f.journalView()), ...Object.values(f.details())])
        assert.match(view, /125\.70.*127\.10/);
});

test('early entry and incomplete close survive a price-free history settlement', async () => {
    const f = fixture({ type: 'PUT' });
    const confirm = deferredPurchase(f);
    const order = f.buy();
    await tick();
    f.contract({ contract_id: 101, transaction_ids: { buy: 201 }, is_sold: 0, entry_tick: '125.70' });
    f.contract({ ...f.closed, entry_spot: undefined, exit_spot: '127.10', status: 'lost', profit: -.35, sell_price: null });
    await tick();
    confirm();
    await order;
    assert.equal(f.totals.length, 0);
    f.api.read = () => null;
    f.api.history = () => [{ ...historical, contract_type: 'PUT' }];
    await f.fire();
    assert.match(f.html(), /125\.70.*127\.10/);
    assert.deepEqual([7, 9].map(f.bot.readDetails), [125.7, 127.1]);
    assert.equal(f.totals.length, 1);
    assert.equal(f.sent.filter(r => r.buy).length, 1);
});

test('early updates must match this receipt, account, symbol and stake', async () => {
    const f = fixture();
    const confirm = deferredPurchase(f);
    const order = f.buy();
    await tick();
    for (const fields of [{ accountID: 'D' }, { contract_id: 104 }, { transaction_ids: { buy: 202 } },
        { transaction_ids: {} }, { underlying_symbol: 'R_10' }, { currency: 'EUR' }, { buy_price: 1 }])
        f.contract({ ...f.closed, ...fields, entry_spot: 999 });
    await tick();
    confirm();
    await order;
    assert.equal(f.totals.length, 0);
    assert.equal(f.transactions.latest_bot_contract.entry_spot, undefined);
    f.contract();
    await tick();
    assert.equal(f.totals.length, 1);
    assert.doesNotMatch(f.html(), /999/);
});

test('an early close followed by an account switch is report-only on its original account', async () => {
    const f = fixture({ paired: true });
    const confirm = deferredPurchase(f);
    const order = f.buy();
    await tick();
    f.contract();
    await tick();
    f.change('D');
    confirm();
    await assert.rejects(order, /Purchase confirmed/);
    await tick();
    assert.equal(f.transactions.transactions.length, 0);
    f.change('R');
    assert.match(f.html(), /125\.7.*127\.1/);
    assert.equal(f.totals.length, 0);
    assert.equal(f.sent.length, 1);
});

test('a failed dispatch drops the early update listener and never creates a trade', async () => {
    const f = fixture();
    const count = f.listenerCount();
    f.api.send = async () => { f.contract(); throw new Error('connection lost'); };
    await assert.rejects(f.buy(), /unconfirmed/);
    await tick();
    assert.equal(f.listenerCount(), count);
    assert.equal(f.transactions.transactions.length, 0);
    assert.equal(f.totals.length, 0);
});
