import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBroadcastSessions } from '../../src/pages/copy-trading/broadcast-session.mjs';
import { resolveManualPurchaseRoute } from '../../src/pages/manual-trader/manual-master-transport.mjs';
import { makeDirectBuy } from '../../src/pages/bulk-trader/bulk-dispatch.js';

const active = { configured: true, managed: true, state: 'active', revision: 1 };
const payload = makeDirectBuy({ stake: 1, currency: 'USD', market: 'R_100', durationTicks: 1, contractType: 'DIGITEVEN' });

function fixture(mode = 'demo') {
    const accountId = 'MASTER_' + mode;
    const token = () => 'fixture';
    const tab = createBroadcastSessions(() => null);
    const join = () => tab.attach(accountId, mode, token(), active, ['custom', 'manual']);
    join();
    const state = {
        reads: 0, orders: [], rejectOrder: false,
        role: { success: true, enabled: true, executionEnabled: false, role: 'master', accountId, accountType: mode,
            manualRealMasterOrderEnabled: true, manualMasterOrderEnabled: true, analysisMasterQuoteEnabled: true },
    };
    const fetcher = async (url, init) => {
        if (url.endsWith('/role')) {
            state.reads++;
            await state.pending;
            return Response.json(state.role);
        }
        const body = JSON.parse(init.body);
        state.orders.push({ url, body, revision: init.headers['X-Broadcast-Revision'] });
        if (state.rejectOrder) return new Response(null, { status: 409 });
        return Response.json({ success: true, accountId, accountType: mode, operationId: body.operationId,
            currency: 'USD', buyPrice: 1, contractId: String(100 + state.orders.length), transactionId: String(200 + state.orders.length),
            purchaseResponseCorrelated: true, brokerContractVerified: true, retryAllowed: false, copyExecutionAuthorized: false });
    };
    const resolve = (overrides = {}) => resolveManualPurchaseRoute({
        accountId, mode, broadcast: tab.capture(accountId, mode, token), canSend: () => true, getSessionToken: token, fetcher, ...overrides,
    });
    const pause = () => tab.begin(accountId, mode, token(), 'pause', 1)({ ...active, state: 'paused', revision: 2 }, token());
    const resume = () => tab.begin(accountId, mode, token(), 'resume', 2, ['manual'])({ ...active, revision: 3 }, token());
    return { state, resolve, join, pause, resume };
}

for (const mode of ['demo', 'real']) {
    test(mode + ' concurrent and sequential orders share discovery only, never a purchase or receipt', async () => {
        const { state, resolve } = fixture(mode);
        const submit = async () => {
            const route = await resolve();
            assert.equal(route.kind, 'server');
            assert.equal(route.quoteEnabled, true);
            return (await route.prepare(payload, crypto.randomUUID())()).buy.contract_id;
        };
        const ids = await Promise.all(Array.from({ length: 4 }, submit));
        for (let i = 0; i < 6; i++) ids.push(await submit());
        assert.equal(state.reads, 1);
        assert.equal(state.orders.length, 10);
        assert.equal(new Set(ids).size, 10);
        assert.equal(new Set(state.orders.map(o => o.body.operationId)).size, 10);
        for (const order of state.orders) {
            assert.equal(order.url, '/api/copy-trading/' + (mode === 'real' ? 'real' : 'manual') + '-master-order');
            assert.equal(order.revision, '1');
            assert.deepEqual(order.body.payload, payload);
        }
    });
}

test('lookup has a fixed lifetime even under continuous use and rejects a revoked role', async t => {
    let now = 100;
    t.mock.method(performance, 'now', () => now);
    const { state, resolve } = fixture();
    await resolve();
    now += 29_999;
    await resolve();
    assert.equal(state.reads, 1);
    now++;
    state.role.role = 'follower';
    state.role.manualMasterOrderEnabled = false;
    await assert.rejects(resolve(), /No purchase sent/);
    await assert.rejects(resolve(), /No purchase sent/);
    assert.equal(state.reads, 3);
    assert.equal(state.orders.length, 0);
});

test('each caller rechecks its own guards after a shared lookup and before sending', async () => {
    const { state, resolve } = fixture();
    let release, running = true;
    state.pending = new Promise(r => { release = r; });
    const first = resolve({ canSend: () => running });
    const second = resolve();
    running = false;
    release();
    await assert.rejects(first, /No purchase sent/);
    const route = await second;
    assert.equal(route.isCurrent(), true);
    assert.equal(state.reads, 1);
    await assert.rejects(resolve({ getSessionToken: () => 'different' }), /No purchase sent/);
    const guarded = await resolve({ canSend: () => !running });
    running = true;
    await assert.rejects(guarded.prepare(payload, crypto.randomUUID())(), /could not be confirmed/);
    assert.equal(state.orders.length, 0);
});

test('late lookup, same-revision rejoin, pause and resume never reuse an old session', async () => {
    const { state, resolve, join, pause, resume } = fixture();
    let release;
    state.pending = new Promise(r => { release = r; });
    const pending = resolve();
    join();
    release();
    await assert.rejects(pending, /No purchase sent/);
    const first = await resolve();
    join();
    const second = await resolve();
    assert.equal(first.isCurrent(), false);
    pause();
    resume();
    assert.equal(second.isCurrent(), false);
    const next = await resolve();
    await next.prepare(payload, crypto.randomUUID())();
    assert.equal(state.reads, 4);
    assert.equal(state.orders.length, 1);
    assert.equal(state.orders[0].revision, '3');
});

test('failed discovery and rejected orders force fresh discovery without retrying the order', async () => {
    const { state, resolve } = fixture();
    state.role.enabled = false;
    await assert.rejects(resolve(), /No purchase sent/);
    state.role.enabled = true;
    const route = await resolve();
    state.rejectOrder = true;
    const send = route.prepare(payload, crypto.randomUUID());
    await assert.rejects(send(), /could not be confirmed/);
    await assert.rejects(send(), /could not be confirmed/);
    await resolve();
    assert.equal(state.reads, 3);
    assert.equal(state.orders.length, 1);
});

test('unattached callers never inherit a cached master role', async () => {
    const { state, resolve } = fixture();
    await resolve();
    state.role.role = 'follower';
    state.role.manualMasterOrderEnabled = false;
    for (let i = 0; i < 2; i++) assert.equal((await resolve({ broadcast: undefined })).kind, 'direct');
    assert.equal(state.reads, 3);
});

function streamRoute(chunks) {
    const { resolve, state } = fixture();
    let attempts = 0;
    const fetcher = async (path, init) => {
        if (path.endsWith('/role')) return Response.json(state.role);
        attempts++;
        const first = JSON.stringify({
            type: 'master_receipt', success: true, accountId: state.role.accountId, accountType: 'demo',
            operationId: JSON.parse(init.body).operationId, currency: 'USD', buyPrice: 1, contractId: '123', transactionId: '456',
            purchaseResponseCorrelated: true, brokerContractVerified: false, copyExecutionAuthorized: false, retryAllowed: false,
        });
        return new Response(new ReadableStream({
            start(controller) {
                for (const part of chunks(first)) controller.enqueue(new TextEncoder().encode(part));
                controller.close();
            },
        }), { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
    };
    return { route: resolve({ fetcher }), attempts: () => attempts };
}

test('browser handles split and combined frames and ignores missing or malformed copy summaries', async () => {
    for (const chunks of [
        first => [first.slice(0, 11), first.slice(11), '\n', 'partial'],
        first => [first + '\n{"type":"copy_result"}\n'],
        first => [first + '\n'],
    ]) {
        const { route, attempts } = streamRoute(chunks);
        const send = (await route).prepare(payload, crypto.randomUUID());
        assert.deepEqual(await send(), { buy: { contract_id: '123', buy_price: 1 } });
        await assert.rejects(send(), /could not be confirmed/);
        assert.equal(attempts(), 1);
    }
});

test('truncated, oversized, uncorrelated or misordered first frames cannot confirm a buy or trigger a retry', async () => {
    for (const chunks of [
        () => [], first => [first], first => [' '.repeat(16385), first + '\n'],
        first => ['invalid\n', first + '\n'], first => ['{"type":"copy_result"}\n', first + '\n'],
        first => [first.replace('MASTER_demo', 'other') + '\n'],
        first => [first.replace('"purchaseResponseCorrelated":true', '"purchaseResponseCorrelated":false') + '\n'],
        first => [first.replace('master_receipt', 'copy_result') + '\n'],
    ]) {
        const { route, attempts } = streamRoute(chunks);
        const send = (await route).prepare(payload, crypto.randomUUID());
        await assert.rejects(send(), /could not be confirmed/);
        await assert.rejects(send(), /could not be confirmed/);
        assert.equal(attempts(), 1);
    }
});
