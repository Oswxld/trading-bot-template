import { test } from 'node:test';
import assert from 'node:assert/strict';
import router, { normalizeManagementRequest } from '../../api/copy-trading/[action].mjs';

const base = 'https://example.test/api/copy-trading/';
test('consolidated management router preserves the public paths and HTTP method guards', async () => {
    for (const path of ['authorization', 'bulk-profile', 'dashboard', 'enroll', 'role', 'settings']) {
        const response = await router.fetch(new Request(base + path));
        assert.equal(response.status, 405, path);
        assert.equal((await response.json()).code, 'METHOD_NOT_ALLOWED', path);
        assert.equal(response.headers.get('cache-control'), 'no-store', path);
    }
});
test('management router cannot dispatch order execution or unrecognized paths', async () => {
    for (const path of ['manual-master-order', 'real-master-order', 'native', 'constructor', 'unknown', 'role/extra']) {
        const response = await router.fetch(new Request(base + path, { method: 'POST' }));
        assert.equal(response.status, 404, path);
    }
});
test('management router does not strip query strings or bypass existing origin checks', async () => {
    const response = await router.fetch(new Request(base + 'role?unexpected=true', { method: 'POST' }));
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'FORBIDDEN');
});
test('Vercel route parameters are stripped only for their matching management path', async () => {
    for (const path of ['authorization', 'bulk-profile', 'dashboard', 'enroll', 'role', 'settings']) {
        const request = new Request(base + path + '?action=' + path, {
            method: 'POST', headers: { origin: 'https://example.test', authorization: 'Bearer fixture', 'content-type': 'application/json' },
            body: '{"accountId":"CR123"}',
        });
        const normalized = normalizeManagementRequest(request);
        assert.equal(normalized.url, base + path);
        assert.equal(normalized.method, 'POST');
        assert.equal(normalized.headers.get('origin'), 'https://example.test');
        assert.equal(normalized.headers.get('authorization'), 'Bearer fixture');
        assert.deepEqual(await normalized.json(), { accountId: 'CR123' });
    }
    for (const suffix of ['role?action=settings', 'role?action=role&extra=1', 'role?action=role&action=role', 'manual-master-order?action=manual-master-order']) {
        const request = new Request(base + suffix, { method: 'POST' });
        assert.equal(normalizeManagementRequest(request), request);
    }
});
test('matching route parameter still enforces the same-origin check', async () => {
    const response = await router.fetch(new Request(base + 'role?action=role', { method: 'POST', headers: { origin: 'https://wrong.example' } }));
    assert.equal(response.status, 403);
});
