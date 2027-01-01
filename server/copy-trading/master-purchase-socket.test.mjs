import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createManualMasterOrderHandler } from '../../api/copy-trading/manual-master-order.mjs';
import { createRealMasterOrderHandler } from '../../api/copy-trading/real-master-order.mjs';
import { MASTER_ORDER_CLAIM, REAL_MASTER_ORDER_CLAIM } from './master-order-claim.mjs';
import { DEMO_COPY_CANDIDATES } from './demo-copy-orders.mjs';
import { REAL_COPY_CANDIDATES } from './real-copy-orders.mjs';
import { BULK_SITE_READ } from './bulk-site-registry.mjs';
import { BULK_MASTER_READ, verifyBulkMasterContext, verifyMasterOrderAccount } from './bulk-master-context.mjs';
import { MASTER_BROKER_BROADCAST_READ } from './broker-master-broadcast.mjs';
import { closeIdleMasterSockets } from './master-purchase-socket.mjs';

afterEach(closeIdleMasterSockets);
const now = 1800000000000;
const siteId = '11111111-1111-4111-8111-111111111111';
const config = {
    COPY_TRADING_PROVIDER: 'bulk', COPY_TRADING_SITE_ID: siteId, COPY_TRADING_DATABASE_ROLE: 'ct_' + siteId.replaceAll('-', ''),
    CLIENT_ID: 'site-app', COPY_TRADING_PAT_APP_ID: 'copy-app', OAUTH_REDIRECT_URI: 'https://site.example/',
    COPY_TRADING_BULK_MANAGEMENT_ENABLED: 'true', COPY_TRADING_DASHBOARD_ENABLED: 'true',
    COPY_TRADING_MASTER_BROADCAST_CONTROLS: 'true', COPY_TRADING_ANALYSIS_MASTER_QUOTES: 'true',
    COPY_TRADING_BULK_DEMO_ENABLED: 'true', COPY_TRADING_DEMO_CONTROLS: 'true',
    COPY_TRADING_DEMO_ORDER_DISPATCH: 'true', COPY_TRADING_MANUAL_MASTER_ENDPOINT: 'true',
    COPY_TRADING_MASTER_DEMO_TRANSPORT: 'true', COPY_TRADING_BULK_REAL_ENABLED: 'true',
    COPY_TRADING_REAL_CONTROLS: 'true', COPY_TRADING_REAL_ORDER_DISPATCH: 'true',
    COPY_TRADING_REAL_MASTER_ENDPOINT: 'true', COPY_TRADING_REAL_MASTER_TRANSPORT: 'true',
};
const quote = { ask: .5, payout: .95, quotedAt: now, tickEpoch: now / 1000, spot: 120.5 };

function fixture(mode = 'demo', flags = {}) {
    const env = { ...config, ...flags };
    const state = {
        revision: 1, account: 'MASTER', token: 'fixture', reads: 0, otps: 0, buys: 0, balances: 0, claims: new Set(),
        sockets: [], events: [], active: true, owner: true,
    };
    const query = async (sql, args) => {
        if (sql === BULK_SITE_READ) return { rows: [{
            client_id: env.COPY_TRADING_SITE_ID, tenant_role: env.COPY_TRADING_DATABASE_ROLE, domain: 'site.example',
            oauth_app_id: env.CLIENT_ID, pat_app_id: env.COPY_TRADING_PAT_APP_ID, enabled: true,
        }] };
        if (sql === BULK_MASTER_READ) return { rows: [{
            account_id: args[0], account_type: mode, currency: 'USD', active: state.active,
        }] };
        if (sql === MASTER_BROKER_BROADCAST_READ) return { rows: [{
            master_account_id: args[0], account_type: mode, revision: state.revision, action: 'start', state: 'active',
            changed_at: new Date(now - 10000).toISOString(),
        }] };
        if (sql === (mode === 'demo' ? MASTER_ORDER_CLAIM : REAL_MASTER_ORDER_CLAIM)) {
            const [operation_id, account_id, fingerprint, stake_minor, currency] = args;
            if (state.claims.has(operation_id)) return { rows: [] };
            state.claims.add(operation_id);
            return { rows: [{ operation_id, account_id, fingerprint, stake_minor, currency, account_type: mode }] };
        }
        if (sql === (mode === 'demo' ? DEMO_COPY_CANDIDATES : REAL_COPY_CANDIDATES)) return { rows: [] };
        throw Error('Unexpected query');
    };
    const fetcher = async url => {
        if (url.endsWith('/accounts')) {
            state.reads++;
            state.events.push('ownership');
            return Response.json({ data: state.owner ? [{ account_id: state.account, account_type: mode, currency: 'USD' }] : [] });
        }
        assert.ok(url.endsWith('/otp'));
        state.otps++;
        state.events.push('otp');
        return Response.json({ data: { url: 'wss://api.derivws.com/trading/v1/options/ws/' + mode + '?otp=fixture' } });
    };
    class Broker extends EventTarget {
        readyState = 0;
        frames = [];
        emit(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
        close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
        send(raw) {
            const r = JSON.parse(raw);
            this.frames.push(r);
            const reply = { req_id: r.req_id, echo_req: r };
            if (r.balance) {
                state.balances++;
                state.events.push('balance');
                if (state.late && r.req_id > 1) this.emit({ req_id: 1, msg_type: 'balance', balance: {} });
                this.emit({ ...reply, msg_type: 'balance', balance: {
                    loginid: state.badBalance ? 'OTHER' : state.account, currency: 'USD', balance: 100,
                } });
            } else if (r.proposal) {
                this.emit({ ...reply, msg_type: 'proposal', proposal: {
                    id: state.replayQuote ? 'proposal-3' : 'proposal-' + r.req_id, ask_price: .5, payout: .95, spot_time: now / 1000, spot: quote.spot,
                } });
            } else if (r.buy) {
                const n = ++state.buys;
                state.events.push('buy');
                if (state.late && this.last) this.emit(this.last);
                this.last = { ...reply, msg_type: 'buy', buy: { contract_id: 100 + n, transaction_id: 200 + n, buy_price: .5 } };
                if (!state.lost) this.emit(this.last);
            } else if (r.proposal_open_contract) {
                this.emit({ ...reply, msg_type: 'proposal_open_contract', proposal_open_contract: {
                    contract_id: r.contract_id, transaction_ids: { buy: r.contract_id + 100 }, currency: 'USD', buy_price: .5,
                    contract_type: 'DIGITOVER', underlying_symbol: 'R_100', barrier: '4', purchase_time: now / 1000,
                } });
            }
        }
    }
    const socketFactory = () => {
        const socket = new Broker();
        state.sockets.push(socket);
        queueMicrotask(() => { socket.readyState = 1; socket.dispatchEvent(new Event('open')); });
        return socket;
    };
    const handler = (mode === 'demo' ? createManualMasterOrderHandler : createRealMasterOrderHandler)({
        env, fetcher, socketFactory, makeDatabase: () => ({ query }), clock: () => now, timeoutMs: 100,
    });
    const send = async (extra = {}, revision = state.revision) => {
        const response = await handler(new Request('https://site.example/api/copy-trading/' +
            (mode === 'demo' ? 'manual' : 'real') + '-master-order', {
            method: 'POST', headers: { Origin: 'https://site.example', Authorization: 'Bearer ' + state.token,
                'Content-Type': 'application/json', 'X-Broadcast-Revision': String(revision) },
            body: JSON.stringify({ accountId: state.account, accountType: mode, operationId: crypto.randomUUID(),
                simulated: false, payload: { buy: '1', price: .5, parameters: { amount: .5, basis: 'stake', currency: 'USD',
                    contract_type: 'DIGITOVER', barrier: '4', underlying_symbol: 'R_100', duration: 1, duration_unit: 't' } }, ...extra }),
        }));
        return response.json();
    };
    const purchases = () => state.sockets.filter(s => s.frames.some(r => r.balance));
    return { send, state, purchases, query, env, fetcher };
}

for (const mode of ['demo', 'real']) {
    test(mode + ' ten orders verify ownership once before each buy and share only the purchase socket', async () => {
        const { send, state, purchases } = fixture(mode);
        state.late = true;
        for (let i = 0; i < 10; i++) {
            state.events = [];
            const out = await send(i % 2 ? { quote } : {});
            assert.equal(out.contractId, String(101 + i));
            assert.equal(out.brokerContractVerified, true);
            assert.deepEqual(state.events, ['ownership', ...(i ? [] : ['otp']), 'balance', 'buy', 'ownership', 'otp']);
        }
        assert.equal(purchases().length, 1);
        const ids = purchases()[0].frames.map(r => r.req_id);
        assert.deepEqual(ids, [...new Set(ids)].sort((a, b) => a - b));
        assert.equal(state.balances, 10);
        assert.equal(state.claims.size, 10);
        assert.equal(state.buys, 10);
    });

    test(mode + ' access revocation, inactive profile, stale revision and mismatched balance block a warm order', async () => {
        const { send, state, purchases } = fixture(mode);
        assert.equal((await send()).success, true);
        state.owner = false;
        assert.equal((await send()).success, false);
        state.owner = true;
        state.active = false;
        assert.equal((await send()).success, false);
        state.active = true;
        assert.equal((await send({}, 2)).code, 'BROADCAST_CHANGED');
        state.badBalance = true;
        assert.equal((await send()).success, false);
        assert.equal(purchases()[0].readyState, 3);
        assert.equal(state.claims.size, 1);
        assert.equal(state.buys, 1);
    });

    test(mode + ' concurrent operations use exclusive sockets and a lost acknowledgement cannot repeat a buy', async () => {
        const { send, state, purchases } = fixture(mode);
        await send();
        const pair = await Promise.all([send(), send()]);
        assert.ok(pair.every(r => r.success));
        assert.equal(purchases().length, 2);
        const operationId = crypto.randomUUID();
        state.lost = true;
        assert.equal((await send({ operationId })).success, false);
        assert.ok(purchases().every(s => s.readyState === 3));
        state.lost = false;
        assert.equal((await send({ operationId })).success, false);
        assert.equal(state.buys, 4);
    });
}

test('new credentials, account, broadcast revision and expired idle windows isolate master sockets', async t => {
    let time = now;
    t.mock.method(Date, 'now', () => time);
    const { send, state, purchases } = fixture();
    await send();
    state.token = 'new-fixture';
    await send();
    state.account = 'OTHER_MASTER';
    await send();
    state.revision = 3;
    await send();
    time += 15_000;
    await send();
    assert.equal(purchases().length, 5);
    for (let i = 0; i < 6; i++) {
        time += 10_000;
        await send();
    }
    assert.equal(purchases().length, 6);
    assert.equal(state.buys, 11);
});

test('disabled reuse keeps fresh sockets without duplicating the ownership lookup', async () => {
    const { send, state, purchases } = fixture('demo', { COPY_TRADING_WARM_MASTER_SESSIONS: 'false' });
    await send();
    await send();
    assert.equal(purchases().length, 2);
    assert.ok(purchases().every(s => s.readyState === 3));
    assert.equal(state.reads, 4);
});

test('ownership results are bound to one operation and token and expire during slow database checks', async t => {
    const { query, env, fetcher, state } = fixture();
    let time = now;
    t.mock.method(Date, 'now', () => time);
    const args = { accountId: 'MASTER', accessToken: 'fixture', fetcher, operationId: crypto.randomUUID() };
    const scope = () => verifyBulkMasterContext({ ...args, env, query, mode: 'demo', revision: '1' });
    const consume = (env, patch = {}) => verifyMasterOrderAccount({ ...args, env, accountType: 'demo', ...patch });
    await assert.rejects(consume(await scope(), { accessToken: 'different' }));
    await assert.rejects(consume(await scope(), { operationId: crypto.randomUUID() }));
    const one = await scope();
    assert.ok((await consume(one)).sessionKey);
    state.owner = false;
    await assert.rejects(consume(one));
    state.owner = true;
    const delayed = await scope();
    time += 2000;
    state.owner = false;
    await assert.rejects(consume(delayed));
});

test('an idle disconnect or error is discarded before the next order', async () => {
    const { state, purchases, send } = fixture();
    await send();
    purchases()[0].close();
    await send();
    purchases()[1].dispatchEvent(new Event('error'));
    assert.equal(purchases()[1].readyState, 3);
    await send();
    assert.equal(purchases().length, 3);
    assert.equal(state.buys, 3);
});

test('a reused proposal ID on a warm socket cannot cause another purchase', async () => {
    const { state, purchases, send } = fixture('real');
    assert.equal((await send({ quote })).success, true);
    state.replayQuote = true;
    const rejected = await send({ quote });
    assert.equal(rejected.code, 'MASTER_QUOTE_STALE');
    assert.equal(rejected.noPurchaseSent, true);
    assert.equal(state.buys, 1);
    assert.equal(purchases()[0].readyState, 3);
});
