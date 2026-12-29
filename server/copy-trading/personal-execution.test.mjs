import { test } from 'node:test';
import assert from 'node:assert/strict';
import { broadcasts, createBroadcastSessions, tradingRoute } from '../../src/pages/copy-trading/broadcast-session.mjs';
import { requiresManualMasterRoute, resolveManualPurchaseRoute, resolveVerifiedUsdMasterRoute } from '../../src/pages/manual-trader/manual-master-transport.mjs';
import { resolveSignalMasterRoute } from '../../src/pages/signals/signal-master-routing.mjs';
import { resolveAnalysisPurchaseGuard } from '../../src/features/digit-analyzer/services/analysis-master-guard.mjs';
import { makeDirectBuy } from '../../src/pages/bulk-trader/bulk-dispatch.js';
import { matchesBroadcastRevision } from './broker-master-broadcast.mjs';

const token = 'fixture-token';
const getToken = () => token;
const never = () => assert.fail('Unexpected copy-trading request or credential access');
const active = { configured: true, managed: true, state: 'active', revision: 1 };
const paused = { ...active, state: 'paused', revision: 2 };
const options = { canSend: () => true, canReceive: () => true, fetcher: never, fetchAccounts: never, getSessionToken: never };
process.env.PUBLIC_MANUAL_MASTER_ROUTING_ENABLED = 'true';
process.env.PUBLIC_MANUAL_REAL_MASTER_ROUTING_ENABLED = 'true';

for (const mode of ['demo', 'real']) {
    test(mode + ' personal execution skips role and account discovery with all routing flags on', async () => {
        const accountId = 'PERSONAL_' + mode;
        // Even viewing a master dashboard with an active broadcast elsewhere is not opt-in.
        assert.equal(broadcasts.refresh(accountId, mode, token, active), false);
        for (let i = 0; i < 10; i++) {
            const routing = tradingRoute('custom', accountId, mode, never);
            assert.equal(requiresManualMasterRoute({ ...routing, mode }), false);
            assert.equal(routing.broadcast, undefined);
            const args = { ...routing, ...options, mode, kind: mode, accountId };
            assert.equal((await resolveVerifiedUsdMasterRoute(args)).kind, 'direct');
            assert.equal((await resolveSignalMasterRoute(args)).kind, 'direct');
            assert.equal((await resolveAnalysisPurchaseGuard(args)).prepareQuote, null);
        }
    });

    test(mode + ' explicit start through pause, resume and stop preserves routing and isolates simulation', async () => {
        const id = 'MASTER_' + mode;
        const start = broadcasts.begin(id, mode, token, 'start', 0, ['custom']);
        assert.throws(() => tradingRoute('custom', id, mode, getToken), /Broadcast/);
        start(active, token);
        const route = tradingRoute('custom', id, mode, getToken);
        assert.equal(requiresManualMasterRoute({ ...route, mode }), true);
        assert.equal(tradingRoute('custom', id, mode, never, true).broadcast, undefined);
        assert.equal(tradingRoute('custom', 'OTHER', mode, never).broadcast, undefined);
        assert.throws(() => tradingRoute('custom', id, mode, () => 'different'), /Broadcast/);
        assert.throws(() => tradingRoute('custom', id, mode === 'demo' ? 'real' : 'demo', getToken), /Broadcast/);
        const pause = broadcasts.begin(id, mode, token, 'pause', 1);
        assert.equal(route.broadcast.isCurrent(), false);
        pause(paused, token);
        assert.deepEqual(tradingRoute('custom', id, mode, never), {});
        broadcasts.begin(id, mode, token, 'resume', 2, ['custom'])({ ...active, revision: 3 }, token);
        assert.equal(tradingRoute('custom', id, mode, getToken).broadcast.revision, 3);
        assert.equal(route.broadcast.isCurrent(), false);
        broadcasts.begin(id, mode, token, 'stop', 3)({ ...active, state: 'stopped', revision: 4 }, token);
        assert.deepEqual(tradingRoute('custom', id, mode, never), {});
    });

    test(mode + ' an opted-in purchase cannot downgrade to direct, repeat, or send after pause', async () => {
        const accountId = 'LIVE_' + mode;
        broadcasts.attach(accountId, mode, token, active, ['custom']);
        const routing = tradingRoute('custom', accountId, mode, getToken);
        let master = false;
        const calls = [];
        const args = { ...routing, accountId, mode, canSend: () => true, getSessionToken: getToken,
            fetcher: async (path, init) => {
                calls.push(path);
                if (path.endsWith('/role')) return Response.json({ success: true, enabled: true, executionEnabled: false,
                    accountId, accountType: mode, role: master ? 'master' : 'follower',
                    manualRealMasterOrderEnabled: master, manualMasterOrderEnabled: master });
                assert.equal(init.headers['X-Broadcast-Revision'], '1');
                throw Error('lost purchase confirmation');
            } };
        await assert.rejects(resolveManualPurchaseRoute(args), /No purchase sent/);
        master = true;
        const route = await resolveManualPurchaseRoute(args);
        assert.equal(route.kind, 'server');
        const payload = makeDirectBuy({ stake: 1, currency: 'USD', market: 'R_100', durationTicks: 1, contractType: 'DIGITEVEN' });
        const send = route.prepare(payload, crypto.randomUUID());
        await assert.rejects(send(), /could not be confirmed/);
        await assert.rejects(send(), /could not be confirmed/);
        const next = route.prepare(payload, crypto.randomUUID());
        broadcasts.begin(accountId, mode, token, 'pause', 1)(paused, token);
        await assert.rejects(next(), /could not be confirmed/);
        assert.deepEqual(calls, ['/api/copy-trading/role', '/api/copy-trading/role',
            '/api/copy-trading/' + (mode === 'real' ? 'real' : 'manual') + '-master-order']);
    });
}

test('reload, uncertain command and changed revision require an explicit recovery', () => {
    const items = new Map();
    const storage = () => ({ setItem: (k, v) => items.set(k, v), getItem: k => items.get(k), removeItem: k => items.delete(k) });
    const tab = createBroadcastSessions(storage);
    const confirm = tab.begin('A', 'real', token, 'start', 0, ['custom']);
    assert.throws(() => confirm(active, 'different'), /Broadcast/);
    assert.throws(() => tab.capture('A', 'real', getToken), /Broadcast/);
    tab.attach('A', 'real', token, active, ['custom']);
    assert.deepEqual([...items.values()], ['1']);
    const reload = createBroadcastSessions(storage);
    assert.throws(() => reload.capture('A', 'real', getToken), /Broadcast/);
    assert.equal(reload.refresh('A', 'real', token, active), false);
    reload.attach('A', 'real', token, active, ['custom']);
    const session = reload.capture('A', 'real', getToken);
    assert.equal(reload.refresh('A', 'real', token, { ...active, revision: 3 }), false);
    assert.equal(session.isCurrent(), false);
    reload.refresh('A', 'real', token, paused);
    assert.equal(reload.capture('A', 'real', never), null);
});

test('server rejects a paused broadcast even if the submitted revision matches', async () => {
    const env = { COPY_TRADING_MASTER_BROADCAST_CONTROLS: 'true', COPY_TRADING_MASTER_DEMO_ACCOUNT: 'DEMO',
        COPY_TRADING_MASTER_REAL_ACCOUNT: 'REAL', COPY_TRADING_DEMO_CONTROLS: 'true', COPY_TRADING_DEMO_ORDER_DISPATCH: 'true',
        COPY_TRADING_MASTER_DEMO_TRANSPORT: 'true', COPY_TRADING_MANUAL_MASTER_ENDPOINT: 'true' };
    const query = async () => ({ rows: [{ master_account_id: 'DEMO', account_type: 'demo', revision: 2,
        state: 'paused', action: 'pause', changed_at: new Date().toISOString() }] });
    assert.equal(await matchesBroadcastRevision({ env, query, mode: 'demo', revision: '2' }), false);
});

const tools = ['custom', 'bulk', 'manual', 'analysis', 'match', 'signal', 'bot'];
for (const mode of ['demo', 'real']) {
    test(mode + ' all 128 source combinations route only selected tools through the master session', async () => {
        const accountId = 'SELECT_' + mode;
        for (let mask = 0; mask < 2 ** tools.length; mask++) {
            const selected = tools.filter((_, index) => mask & (1 << index));
            if (mask) broadcasts.attach(accountId, mode, token, active, selected);
            for (const tool of tools) {
                const route = tradingRoute(tool, accountId, mode, getToken);
                if (selected.includes(tool)) {
                    assert.equal(route.broadcast.isCurrent(), true);
                    assert.deepEqual(route.broadcast.sources, selected);
                    assert.equal(requiresManualMasterRoute({ ...route, mode }), true);
                    assert.deepEqual(tradingRoute(tool, accountId, mode, never, true), {});
                } else {
                    assert.deepEqual(route, {});
                    const args = { ...options, ...route, mode, kind: mode, accountId };
                    assert.equal(requiresManualMasterRoute(args), false);
                    assert.equal((await resolveVerifiedUsdMasterRoute(args)).kind, 'direct');
                    assert.equal((await resolveSignalMasterRoute(args)).kind, 'direct');
                    assert.equal((await resolveAnalysisPurchaseGuard(args)).prepareQuote, null);
                }
            }
            broadcasts.clear(accountId);
        }
    });
}

test('a confirmed selection is immutable, local to its tab and replaced on resume', () => {
    const tab = createBroadcastSessions(() => null);
    const other = createBroadcastSessions(() => null);
    const selection = ['manual'];
    const start = tab.begin('A', 'demo', token, 'start', 0, selection);
    selection.push('custom');
    start(active, token);
    const original = tab.capture('A', 'demo', getToken);
    assert.deepEqual(original.sources, ['manual']);
    assert.throws(() => original.sources.push('bulk'), TypeError);
    other.attach('A', 'demo', token, active, ['match']);
    assert.deepEqual(other.capture('A', 'demo', getToken).sources, ['match']);
    assert.equal(tab.refresh('A', 'demo', token, active), true);
    assert.equal(original.isCurrent(), true);
    const pause = tab.begin('A', 'demo', token, 'pause', 1);
    assert.equal(original.isCurrent(), false);
    pause(paused, token);
    assert.equal(tab.capture('A', 'demo', never), null);
    tab.begin('A', 'demo', token, 'resume', 2, ['analysis', 'signal'])({ ...active, revision: 3 }, token);
    assert.deepEqual(tab.capture('A', 'demo', getToken).sources, ['analysis', 'signal']);
    assert.equal(original.isCurrent(), false);
});

test('invalid selections cannot start, resume or join a broadcast', () => {
    const tab = createBroadcastSessions(() => null);
    for (const invalid of [undefined, null, [], 'bulk', ['bulk', 'bulk'], ['custom', 'unknown'], ['constructor'], new Array(1)]) {
        for (const command of ['start', 'resume']) {
            assert.throws(() => tab.begin('A', 'demo', token, command, 0, invalid), /valid trading tool/);
        }
        assert.throws(() => tab.attach('A', 'demo', token, active, invalid), /valid trading tool/);
        assert.equal(tab.capture('A', 'demo', never), null);
    }
    assert.throws(() => tradingRoute('unknown', 'A', 'demo', never), /Broadcast/);
});
