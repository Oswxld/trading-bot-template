// No broker, browser credentials, live orders or network needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(path, mocks, extra = {}) {
    const source = ts.transpileModule(readFileSync('src/' + path, 'utf8'), {
        fileName: path,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const exports = {};
    vm.runInNewContext(source, { exports, require: key => mocks[key] ?? {}, ...extra });
    return exports;
}

test('chart keeps a single public feed across both account changes and closes on logout', async () => {
    const created = [];
    let simulated = false;
    const chart = load('external/bot-skeleton/services/api/chart-api.js', {
        '@/services/admin-test-kit': { isAdminTestActive: () => simulated },
        '@/components/shared/utils/config/config': { getDefaultServerURL: () => 'public' },
        './appId': { createDerivConnection(url) {
            assert.equal(url, 'public');
            const api = { connection: { readyState: 1, addEventListener() {}, close() { this.readyState = 3; } } };
            created.push(api);
            return api;
        } },
    }, { setInterval() {}, clearInterval() {}, clearTimeout() {} }).default;
    await chart.init(false, { id: 'R' });
    await chart.init(true, { id: 'D' });
    await chart.init(false, { id: 'R' });
    assert.equal(created.length, 1);
    assert.equal(chart.api, created[0]);
    assert.equal(chart.api.connection.readyState, 1);
    chart.dispose();
    assert.equal(created[0].connection.readyState, 3);
    simulated = true;
    const local = { id: 'local' };
    await chart.init(false, local);
    assert.equal(chart.api, local);
    assert.equal(created.length, 1);
});

test('Bulk Trader applies a background settlement to the original open row once', () => {
    const { settleBackgroundBulkRecord } = load('pages/bulk-trader/bulk-contract-monitor.js', {});
    const records = JSON.stringify([{ contractId: '15', status: 'open', currency: 'USD', buyPrice: 1 }]);
    const cache = { 'bulk-trader:records:R': records, 'bulk-trader:records:D': records };
    const store = { getItem: key => cache[key], setItem: (key, value) => { cache[key] = value; } };
    const complete = { contract_id: 15, currency: 'USD', profit: 0.93, is_sold: 1, status: 'won' };
    for (const bad of [{ currency: 'KES' }, { loginid: 'D' }, { contract_id: 9 }, { profit: null }]) {
        settleBackgroundBulkRecord(store, 'R', { ...complete, ...bad });
        assert.equal(cache['bulk-trader:records:R'], records);
    }
    settleBackgroundBulkRecord(store, 'R', complete);
    settleBackgroundBulkRecord(store, 'R', { ...complete, profit: 2 });
    assert.equal(JSON.parse(cache['bulk-trader:records:R'])[0].profit, 0.93);
    assert.equal(cache['bulk-trader:records:D'], records);
});

function panelFixture(changeDuringSetup) {
    const calls = [];
    const old = { connection: { readyState: 1 } }, next = { connection: { readyState: 1 } };
    const base = { api: next, account_id: 'D', is_authorized: true };
    const client = { is_logged_in: true, loginid: 'D' };
    const reactions = [];
    const RunPanel = load('stores/run-panel-store.ts', {
        mobx: { makeObservable() {}, action: {}, runInAction: run => run(), reaction: (_, cb) => reactions.push(cb) },
        '@/components/shared': { isSafari: () => false, mobileOSDetect: () => 'Android' },
        '@/constants/contract-stage': { contract_stages: {} },
        '@/services/admin-test-kit': { isAdminTestActive: () => false },
        '@/external/bot-skeleton/services/api/api-base': { api_base: base },
        '@deriv-com/translations': { localize: s => s },
    }, { window: {}, localStorage: { getItem: () => client.loginid } }).default;
    const dbot = {
        interpreter: { bot: { tradeEngine: { observedApi: old } } },
        saveRecentWorkspace() {}, unHighlightAllBlocks() {}, shouldRunBot: () => true,
        terminateBot() { calls.push('terminate'); },
        async initializeInterpreter() {
            assert.equal(base.is_starting, true);
            this.interpreter.bot.tradeEngine.observedApi = next;
            calls.push('bind');
            if (changeDuringSetup) base.api = old;
        },
        runBot() { assert.equal(base.api, next); calls.push('run'); },
    };
    const panel = new RunPanel({ dbot, summary_card: { clear() {} } },
        { client, common: { is_socket_opened: true }, ui: { setAccountSwitcherDisabledMessage() {}, setPromptHandler() {} } });
    panel.registerBotListeners = () => calls.push('listen');
    panel.toggleDrawer = panel.setShowBotStopMessage = () => {};
    panel.showErrorMessage = () => calls.push('error');
    return { panel, base, calls, reactions };
}

test('idle switch preserves Bot Builder and binds its next explicit Run to the selected socket', async () => {
    const { panel, calls, reactions } = panelFixture(false);
    reactions[0]('D');
    assert.deepEqual(calls, []);
    await panel.onRunButtonClick();
    assert.deepEqual(calls, ['bind', 'listen', 'run']);
});

test('Bot Builder never starts if the account socket changes during setup', async () => {
    const { panel, calls, base } = panelFixture(true);
    await panel.onRunButtonClick();
    assert.equal(base.is_starting, false);
    assert.deepEqual(calls, ['bind', 'error']);
});

test('the run panel clears the pending stake on receipt or a change of stage', () => {
    const { panel } = panelFixture(false);
    const pendingStake = { accountId: 'D', currency: 'USD', amount: .75 };
    panel.onContractStatusEvent({ id: 'contract.purchase_sent', pendingStake });
    assert.equal(panel.pending_stake, pendingStake);
    panel.onContractStatusEvent({ id: 'contract.purchase_received' });
    assert.equal(panel.pending_stake, undefined);
    panel.onContractStatusEvent({ id: 'contract.purchase_sent', pendingStake });
    panel.setContractStage(0);
    assert.equal(panel.pending_stake, undefined);
});
