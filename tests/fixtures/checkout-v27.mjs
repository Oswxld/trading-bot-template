// Test-only snapshot of deployed third-party-create-checkout v27. Never import in a public endpoint.
const messages = {
BAD_REQUEST: [400, 'Invalid request'], METHOD_NOT_ALLOWED: [405, 'Method not allowed'],
UNAUTHORIZED: [401, 'Authentication required'], FORBIDDEN: [403, 'Access denied'],
CUSTOMER_NOT_FOUND: [404, 'Customer registration not found'], PAYMENT_NOT_FOUND: [404, 'Payment not found'],
ACCOUNT_CONFLICT: [409, 'Account association requires review'],
MFA_REQUIRED: [403, 'Multi-factor authentication required'],
RATE_LIMITED: [429, 'Too many requests'], UNAVAILABLE: [503, 'Service temporarily unavailable'],
METHOD_UNAVAILABLE: [409, 'Payment method unavailable'], PRICE_CHANGED: [409, 'Price or channel changed'],
CHECKOUT_CONFLICT: [409, 'Checkout requires review'], PAYMENT_PENDING: [409, 'An unresolved checkout exists'],
ALREADY_PURCHASED: [409, 'Purchase is not required'], INTERNAL: [500, 'Internal server error'],
};
class ApiError extends Error {
status;
code;
constructor(code) { super(messages[code][1]); this.status = messages[code][0]; this.code = code; }
}
function fail(code) { throw new ApiError(code); }

function jsonResponse(data, status = 200) {
return new Response(JSON.stringify(data), { status, headers: {
'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
'X-Content-Type-Options': 'nosniff', ...(status === 405 ? { Allow: 'POST' } : {}),
} });
}
function handleError(error) {
const e = error instanceof ApiError ? error : new ApiError('INTERNAL');
return jsonResponse({ success: false, code: e.code, message: e.message }, e.status);
}
function endpoint(handler) {
return async (req) => {
try {
if (req.method !== 'POST')
throw new ApiError('METHOD_NOT_ALLOWED');
return await handler(req);
}
catch (e) {
return handleError(e);
}
};
}

const runtimeEnv = (key) => globalThis.Deno?.env.get(key);
function object(v) {
if (!v || typeof v !== 'object' || Array.isArray(v))
fail('BAD_REQUEST');
return v;
}
function uuid(v) {
if (typeof v !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v))
fail('BAD_REQUEST');
return v.toLowerCase();
}
function accountId(v) {
if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v))
fail('BAD_REQUEST');
return v;
}
function bearer(req) {
const v = req.headers.get('authorization');
if (!v || !/^Bearer [A-Za-z0-9._~+\/=\-]{1,8192}$/i.test(v))
fail('UNAUTHORIZED');
return v.slice(7);
}
async function readTextLimited(response, maxBytes = 16384) {
const reader = response.body?.getReader();
if (!reader)
fail('BAD_REQUEST');
const chunks = [];
let total = 0;
try {
while (true) {
const { value, done } = await reader.read();
if (done)
break;
total += value.byteLength;
if (total > maxBytes) {
void reader.cancel().catch(() => { });
fail('BAD_REQUEST');
}
chunks.push(value);
}
}
finally {
reader.releaseLock();
}
const bytes = new Uint8Array(total);
let offset = 0;
for (const c of chunks) {
bytes.set(c, offset);
offset += c.length;
}
try {
return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
catch {
fail('BAD_REQUEST');
}
}
async function readJson(req) {
if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') ?? ''))
fail('BAD_REQUEST');
try {
return object(JSON.parse(await readTextLimited(req)));
}
catch {
fail('BAD_REQUEST');
}
}
function requiredEnv(env, key) {
const v = env(key);
if (!v)
fail('UNAVAILABLE');
return v;
}
function parseConfig(env, key) {
try {
return object(JSON.parse(requiredEnv(env, key)));
}
catch {
fail('UNAVAILABLE');
}
}
const utf8 = (s) => new TextEncoder().encode(s);
async function sha256(s) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(s))), b => b.toString(16).padStart(2, '0')).join(''); }
function hexBytes(s) {
if (!/^[a-f0-9]{64}$/.test(s))
fail('UNAUTHORIZED');
return Uint8Array.from(s.match(/../g), h => parseInt(h, 16));
}
async function equalSecret(candidate, expected) {
const key = await crypto.subtle.importKey('raw', utf8(expected), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const candidateKey = await crypto.subtle.importKey('raw', utf8(candidate), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const challenge = utf8('third-party-secret-check-v1');
return crypto.subtle.verify('HMAC', key, await crypto.subtle.sign('HMAC', candidateKey, challenge), challenge);
}
async function fetchJson(fetcher, url, init, timeout = 8000) {
try {
const response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeout) });
if (!response.ok) {
await response.body?.cancel();
return { status: response.status, data: null };
}
return { status: response.status, data: JSON.parse(await readTextLimited(response, 1024 * 1024)) };
}
catch {
fail('UNAVAILABLE');
}
}

function origin(env) {
try {
const u = new URL(requiredEnv(env, 'SUPABASE_URL'));
if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash)
fail('UNAVAILABLE');
return u.origin;
}
catch {
fail('UNAVAILABLE');
}
}
function createIdentityStore(env = runtimeEnv, fetcher = fetch) {
const base = origin(env);
const key = requiredEnv(env, 'SUPABASE_SERVICE_ROLE_KEY');
const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' };
async function rows(table, params) {
const result = await fetchJson(fetcher, `${base}/rest/v1/${table}?${new URLSearchParams(params)}`, { headers });
if (result.status !== 200 || !Array.isArray(result.data))
fail('UNAVAILABLE');
return result.data;
}
return {
async admitRequest(clientId, sessionId, nonce, endpoint, issuedAt) {
const result = await fetchJson(fetcher, `${base}/rest/v1/rpc/third_party_admit_website_request`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_client_id: clientId, p_session_id: sessionId, p_nonce: nonce, p_endpoint: endpoint, p_issued_at: issuedAt }) });
if (result.status !== 200 || !['accepted', 'replay', 'expired', 'rate_limited'].includes(String(result.data)))
fail('UNAVAILABLE');
return result.data;
},
async getClient(id) {
const r = await rows('third_party_clients', { select: 'id,deriv_app_id,is_active,paywall_enabled', id: `eq.${id}`, limit: '2' });
if (r.length > 1)
fail('UNAVAILABLE');
return r[0] ?? null;
},
findCustomers(clientId, field, account) { return rows('third_party_customers', { select: 'id,client_id,deriv_real_account_id,deriv_demo_account_id', client_id: `eq.${clientId}`, [field]: `eq.${account}`, limit: '2' }); },
};
}
function createAuthGateway(env = runtimeEnv, fetcher = fetch) {
const base = origin(env);
const key = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY');
if (!key)
fail('UNAVAILABLE');
return { issuer: `${base}/auth/v1`, async getUser(token) {
const r = await fetchJson(fetcher, `${base}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
if (r.status === 401 || r.status === 403)
fail('UNAUTHORIZED');
if (r.status === 429)
fail('RATE_LIMITED');
if (r.status !== 200 || !r.data || typeof r.data !== 'object' || typeof r.data.id !== 'string')
fail('UNAVAILABLE');
return r.data;
} };
}

async function authenticateClient(req, store, env = runtimeEnv, now = Math.floor(Date.now() / 1000)) {
let id, sessionId;
try {
id = uuid(req.headers.get('x-client-id'));
sessionId = uuid(req.headers.get('x-oauth-session-id'));
}
catch {
fail('UNAUTHORIZED');
}
const token = bearer(req);
const sig = req.headers.get('x-client-signature') ?? '';
const issued = req.headers.get('x-client-issued-at') ?? '';
if (!/^\d{10}$/.test(issued) || Math.abs(now - Number(issued)) > 60)
fail('UNAUTHORIZED');
const config = parseConfig(env, 'THIRD_PARTY_SITE_SECRETS_JSON');
const secret = Object.hasOwn(config, id) ? config[id] : undefined;
if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret))
fail('UNAUTHORIZED');
const appId = req.headers.get('x-deriv-app-id') ?? '';
if (!/^[A-Za-z0-9_-]{1,128}$/.test(appId))
fail('UNAUTHORIZED');
const key = await crypto.subtle.importKey('raw', hexBytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
const path = new URL(req.url).pathname;
const body = await readTextLimited(req.clone());
let nonce;
try {
nonce = uuid(req.headers.get('x-client-nonce'));
}
catch {
fail('UNAUTHORIZED');
}
// Historic checkout fixture: exercise the current origin-bound signer without
// changing the historical provider/checkout behavior being tested.
const version=req.headers.get('x-client-signature-version');
const origin=req.headers.get('x-client-origin');
if(version!==null&&version!=='3')fail('UNAUTHORIZED');
if(version==='3'&&origin!=='https://oswaldtest.vercel.app')fail('FORBIDDEN');
const payload = JSON.stringify(version==='3'?['tp-v3', req.method, path, id, appId, sessionId, issued, nonce, await sha256(token), await sha256(body),origin]:['tp-v2', req.method, path, id, appId, sessionId, issued, nonce, await sha256(token), await sha256(body)]);
if (!await crypto.subtle.verify('HMAC', key, hexBytes(sig), utf8(payload)))
fail('UNAUTHORIZED');
const client = await store.getClient(id);
if (!client || client.id !== id || client.deriv_app_id !== appId)
fail('FORBIDDEN');
if (!store.admitRequest)
fail('UNAVAILABLE');
const admission = await store.admitRequest(id, sessionId, nonce, path.split('/').pop() ?? '', Number(issued));
if (admission === 'rate_limited')
fail('RATE_LIMITED');
if (admission === 'replay' || admission === 'expired')
fail('UNAUTHORIZED');
if (admission !== 'accepted')
fail('UNAVAILABLE');
return { client, token, sessionId };
}

async function verifyDerivAccounts(token, active, fetcher = fetch) {
const selected = accountId(active);
const r = await fetchJson(fetcher, 'https://api.derivws.com/trading/v1/options/accounts', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
if (r.status === 401 || r.status === 403)
fail('UNAUTHORIZED');
if (r.status === 429)
fail('RATE_LIMITED');
if (r.status !== 200 || !r.data || typeof r.data !== 'object' || !Array.isArray(r.data.data))
fail('UNAVAILABLE');
const accounts = r.data.data;
const real = new Set(), demo = new Set();
for (const a of accounts) {
if (!a || typeof a !== 'object')
fail('UNAVAILABLE');
const { account_id, account_type } = a;
if (account_type !== 'real' && account_type !== 'demo')
fail('UNAVAILABLE');
let id;
try {
id = accountId(account_id);
}
catch {
fail('UNAVAILABLE');
}
(account_type === 'real' ? real : demo).add(id);
}
if (real.size > 1 || demo.size > 1 || [...real].some(x => demo.has(x)))
fail('ACCOUNT_CONFLICT');
if (!real.has(selected) && !demo.has(selected))
fail('FORBIDDEN');
return { realAccountId: [...real][0] ?? null, demoAccountId: [...demo][0] ?? null, activeAccountId: selected, activeAccountType: real.has(selected) ? 'real' : 'demo' };
}

async function resolveCustomer(store, clientId, accounts) {
const pairs = [['deriv_real_account_id', accounts.realAccountId], ['deriv_demo_account_id', accounts.demoAccountId]];
const rows = (await Promise.all(pairs.map(([field, id]) => id ? store.findCustomers(clientId, field, id) : []))).flat();
if (rows.length === 0)
fail('CUSTOMER_NOT_FOUND');
const customer = rows[0];
if (rows.some(r => r.id !== customer.id || r.client_id !== clientId || r.deriv_real_account_id !== customer.deriv_real_account_id || r.deriv_demo_account_id !== customer.deriv_demo_account_id))
fail('ACCOUNT_CONFLICT');
for (const [field, id] of pairs)
if (id && customer[field] && customer[field] !== id)
fail('ACCOUNT_CONFLICT');
const field = accounts.activeAccountType === 'real' ? 'deriv_real_account_id' : 'deriv_demo_account_id';
if (customer[field] !== accounts.activeAccountId)
fail('ACCOUNT_CONFLICT');
return customer;
}
async function authenticateCustomer(website, active, store, fetcher = fetch) {
const accounts = await verifyDerivAccounts(website.token, active, fetcher);
return { accounts, customer: await resolveCustomer(store, website.client.id, accounts) };
}

const conflicts = new Set(['Account already registered under a different account type', 'Deriv accounts belong to different customer records', 'Existing Deriv account association cannot be replaced', 'Session ID belongs to a different login', 'Account does not belong to this customer']);
function record(value) {
if (!value || typeof value !== 'object' || Array.isArray(value))
fail('UNAVAILABLE');
return value;
}
function bool(value) {
if (typeof value !== 'boolean')
fail('UNAVAILABLE');
return value;
}
function dbUuid(value) {
try {
return uuid(value);
}
catch {
fail('UNAVAILABLE');
}
}
function priceString(value) {
if (typeof value === 'string' && /^\d{1,10}(?:\.\d{1,2})?$/.test(value) && Number(value) > 0) {
const [a, b = ''] = value.split('.');
return `${a}.${b.padEnd(2, '0')}`;
}
if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 9999999999.99) {
const fixed = value.toFixed(2);
if (Number(fixed) === value)
return fixed;
}
fail('UNAVAILABLE');
}
function createCustomerRpc(env = runtimeEnv, fetcher = fetch) {
let origin;
try {
const u = new URL(requiredEnv(env, 'SUPABASE_URL'));
if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash)
fail('UNAVAILABLE');
origin = u.origin;
}
catch {
fail('UNAVAILABLE');
}
const key = requiredEnv(env, 'SUPABASE_SERVICE_ROLE_KEY');
async function call(name, args) {
let res, data;
try {
res = await fetcher(`${origin}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(args), redirect: 'error', signal: AbortSignal.timeout(8000) });
data = JSON.parse(await readTextLimited(res, 65536));
}
catch {
fail('UNAVAILABLE');
}
if (!res.ok) {
if (res.status === 429)
fail('RATE_LIMITED');
if (data && typeof data === 'object' && !Array.isArray(data)) {
const error = data;
if (error.code === 'P0001' && typeof error.message === 'string' && conflicts.has(error.message))
fail('ACCOUNT_CONFLICT');
if (error.code === 'P0001' && error.message === 'Customer does not belong to this website')
fail('CUSTOMER_NOT_FOUND');
}
fail('UNAVAILABLE');
}
return record(data);
}
return {
async registerLogin(clientId, sessionId, accounts) {
const r = await call('third_party_register_and_record_login', { p_client_id: clientId, p_deriv_real_account_id: accounts.realAccountId, p_deriv_demo_account_id: accounts.demoAccountId, p_deriv_account_id: accounts.activeAccountId, p_account_type: accounts.activeAccountType, p_session_id: sessionId });
if ((accounts.realAccountId !== null && r.deriv_real_account_id !== accounts.realAccountId) || (accounts.demoAccountId !== null && r.deriv_demo_account_id !== accounts.demoAccountId))
fail('UNAVAILABLE');
return { customer_id: dbUuid(r.customer_id), is_new_customer: bool(r.is_new_customer), is_new_login: bool(r.is_new_login) };
},
async checkAccess(clientId, customerId) {
const r = await call('third_party_check_analysis_access', { p_client_id: clientId, p_customer_id: customerId });
if (dbUuid(r.client_id) !== clientId || dbUuid(r.customer_id) !== customerId)
fail('UNAVAILABLE');
const purchased = bool(r.has_purchased), active = bool(r.website_active), paywall = bool(r.paywall_enabled), access = bool(r.has_access);
const expected = active && (purchased || !paywall), reason = !active ? 'website_inactive' : purchased ? 'active_license' : !paywall ? 'paywall_disabled' : 'purchase_required';
if (access !== expected || r.reason !== reason || (purchased && typeof r.license_id !== 'string') || (!purchased && r.license_id !== null))
fail('UNAVAILABLE');
const currency = r.currency;
if (currency !== 'USD' && currency !== 'KES' && currency !== 'USDT')
fail('UNAVAILABLE');
return { has_access: access, has_purchased: purchased, paywall_enabled: paywall, website_active: active, price: priceString(r.price), currency, reason };
}
};
}

function createCustomerDependencies() { return { store: createIdentityStore(), rpc: createCustomerRpc(), env: runtimeEnv, fetcher: fetch }; }
function createAuthenticateCustomerHandler(deps) {
return endpoint(async (req) => {
const website = await authenticateClient(req, deps.store, deps.env, deps.now?.());
const body = await readJson(req);
if (Object.keys(body).some(k => k !== 'active_account_id' && k !== 'session_id'))
fail('BAD_REQUEST');
if (body.session_id !== undefined && uuid(body.session_id) !== website.sessionId)
fail('BAD_REQUEST');
if (!website.client.is_active)
fail('FORBIDDEN');
const accounts = await verifyDerivAccounts(website.token, accountId(body.active_account_id), deps.fetcher);
const registered = await deps.rpc.registerLogin(website.client.id, website.sessionId, accounts);
const analysis = await deps.rpc.checkAccess(website.client.id, registered.customer_id);
return jsonResponse({ success: true, customer_id: registered.customer_id, session_id: website.sessionId, is_new_customer: registered.is_new_customer, is_new_login: registered.is_new_login, analysis });
});
}
function createCheckAccessHandler(deps) {
return endpoint(async (req) => {
const website = await authenticateClient(req, deps.store, deps.env, deps.now?.());
const body = await readJson(req);
if (Object.keys(body).some(k => k !== 'active_account_id'))
fail('BAD_REQUEST');
const { customer } = await authenticateCustomer(website, accountId(body.active_account_id), deps.store, deps.fetcher);
const analysis = await deps.rpc.checkAccess(website.client.id, customer.id);
return jsonResponse({ success: true, analysis });
});
}
function runtimeHandler(factory) {
return endpoint(req => factory(createCustomerDependencies())(req));
}

export {runtimeHandler,createCheckAccessHandler,createAuthenticateCustomerHandler};

const modules = Object.create(null);
modules["errors"]={fail,ApiError};
modules["validation"]={runtimeEnv,object,uuid,accountId,bearer,readTextLimited,readJson,requiredEnv,parseConfig,utf8,sha256,hexBytes,equalSecret,fetchJson};
modules["response"]={jsonResponse,endpoint,handleError};
modules["client-auth"]={authenticateClient};
modules["customer-auth"]={authenticateCustomer};
modules["customer-endpoints"]={createCustomerDependencies};
modules["customer-rpc"]={createCustomerRpc};
modules["supabase"]={createIdentityStore,createAuthGateway};
modules["deriv-auth"]={verifyDerivAccounts};

modules["pricing"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.currency = currency;
exports.paymentMethod = paymentMethod;
exports.exactPaymentAmount = exactPaymentAmount;
exports.normalizeRate = normalizeRate;
exports.calculatePaymentQuote = calculatePaymentQuote;
const errors_ts_1 = modules["errors"];
function currency(v) { if (v !== 'USD' && v !== 'KES' && v !== 'USDT')
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
function paymentMethod(v) { if (v !== 'mpesa' && v !== 'binance' && v !== 'card')
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
const pow = (n) => 10n ** BigInt(n);
function parse(v, whole, scale) {
    if (typeof v !== 'string' || !new RegExp(`^\\d{1,${whole}}(?:\\.\\d{1,${scale}})?$`).test(v))
        (0, errors_ts_1.fail)('UNAVAILABLE');
    const [a, b = ''] = v.split('.');
    return { n: BigInt(a + b), s: b.length };
}
function round(n, from, to) { if (from <= to)
    return n * pow(to - from); const divisor = pow(from - to); return (n + divisor / 2n) / divisor; }
function format(n, s) { const v = n.toString().padStart(s + 1, '0'); return s ? `${v.slice(0, -s)}.${v.slice(-s)}` : v; }
function exactPaymentAmount(v) { const p = parse(v, 16, 8); if (p.n <= 0n)
    (0, errors_ts_1.fail)('UNAVAILABLE'); return format(p.n, p.s); }
function normalizeRate(rate) { const p = parse(rate, 16, 18), n = round(p.n, p.s, 8); if (n <= 0n || n >= pow(24))
    (0, errors_ts_1.fail)('UNAVAILABLE'); return format(n, 8); }
function calculatePaymentQuote(input) {
    const { productPrice, productCurrency, paymentCurrency, paymentMethod } = input;
    const p = parse(productPrice, 10, 2);
    if (p.n <= 0n)
        (0, errors_ts_1.fail)('UNAVAILABLE');
    const normalized = normalizeRate(input.rate), r = parse(normalized, 16, 8);
    if (productCurrency === paymentCurrency && r.n !== pow(8))
        (0, errors_ts_1.fail)('UNAVAILABLE');
    if (paymentMethod === 'mpesa' && paymentCurrency !== 'KES')
        (0, errors_ts_1.fail)('UNAVAILABLE');
    if (paymentMethod === 'binance' && paymentCurrency !== 'USDT')
        (0, errors_ts_1.fail)('UNAVAILABLE');
    const precision = paymentMethod === 'mpesa' ? 0 : paymentCurrency === 'USDT' ? 8 : 2;
    const n = round(p.n * r.n, p.s + r.s, precision);
    if (n <= 0n || n >= pow(16 + precision))
        (0, errors_ts_1.fail)('UNAVAILABLE');
    return { estimated_amount: format(n, precision), exchange_rate: normalized };
}

return exports;})();

modules["exchange-rates"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRateSource = createRateSource;
const errors_ts_1 = modules["errors"];
const pricing_ts_1 = modules["pricing"];
const validation_ts_1 = modules["validation"];
const TTL = 300_000;
function createRateSource(env = validation_ts_1.runtimeEnv, fetcher = fetch, now = Date.now) {
    const cache = new Map(), inflight = new Map();
    async function load(base, target) {
        let url;
        try {
            url = new URL(env('THIRD_PARTY_FX_URL') ?? '');
            if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search)
                (0, errors_ts_1.fail)('UNAVAILABLE');
        }
        catch {
            (0, errors_ts_1.fail)('UNAVAILABLE');
        }
        url.searchParams.set('base', base);
        url.searchParams.set('quote', target);
        const key = env('THIRD_PARTY_FX_API_TOKEN');
        const result = await (0, validation_ts_1.fetchJson)(fetcher, url.toString(), { headers: { Accept: 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) } }, 4000);
        if (result.status !== 200 || !result.data || typeof result.data !== 'object' || Array.isArray(result.data))
            (0, errors_ts_1.fail)('UNAVAILABLE');
        const x = result.data;
        if (x.base !== base || x.quote !== target || typeof x.observed_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(x.observed_at))
            (0, errors_ts_1.fail)('UNAVAILABLE');
        const t = Date.parse(x.observed_at), n = now();
        if (!Number.isFinite(t) || t > n + 5000 || t + TTL <= n)
            (0, errors_ts_1.fail)('UNAVAILABLE');
        return { rate: (0, pricing_ts_1.normalizeRate)(x.rate), validUntil: new Date(Math.min(n, t) + TTL).toISOString() };
    }
    return { async quote(base, target) {
            if (base === target)
                return { rate: '1.00000000', validUntil: new Date(now() + TTL).toISOString() };
            const k = `${base}:${target}`, hit = cache.get(k);
            if (hit && Date.parse(hit.validUntil) > now())
                return { ...hit };
            let task = inflight.get(k);
            if (!task) {
                task = load(base, target);
                inflight.set(k, task);
            }
            try {
                const q = await task;
                if (Date.parse(q.validUntil) <= now())
                    (0, errors_ts_1.fail)('UNAVAILABLE');
                cache.set(k, q);
                return { ...q };
            }
            finally {
                if (inflight.get(k) === task)
                    inflight.delete(k);
            }
        } };
}

return exports;})();

modules["payment-channels"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCheckoutReadStore = createCheckoutReadStore;
const errors_ts_1 = modules["errors"];
const pricing_ts_1 = modules["pricing"];
const validation_ts_1 = modules["validation"];
function row(v) { if (!v || typeof v !== 'object' || Array.isArray(v))
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
function dbUuid(v) { try {
    return (0, validation_ts_1.uuid)(v);
}
catch {
    (0, errors_ts_1.fail)('UNAVAILABLE');
} }
function nonblank(v) { return typeof v === 'string' && v.trim().length > 0; }
function registry(env) { const s = env('THIRD_PARTY_MERCHANTS_JSON'); if (!s)
    return {}; try {
    return row(JSON.parse(s));
}
catch {
    (0, errors_ts_1.fail)('UNAVAILABLE');
} }
function createCheckoutReadStore(env = validation_ts_1.runtimeEnv, fetcher = fetch) {
    let origin;
    try {
        const u = new URL((0, validation_ts_1.requiredEnv)(env, 'SUPABASE_URL'));
        if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash)
            (0, errors_ts_1.fail)('UNAVAILABLE');
        origin = u.origin;
    }
    catch {
        (0, errors_ts_1.fail)('UNAVAILABLE');
    }
    const key = (0, validation_ts_1.requiredEnv)(env, 'SUPABASE_SERVICE_ROLE_KEY');
    async function rows(table, params) {
        const res = await (0, validation_ts_1.fetchJson)(fetcher, `${origin}/rest/v1/${table}?${new URLSearchParams(params)}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' } });
        if (res.status !== 200 || !Array.isArray(res.data))
            (0, errors_ts_1.fail)('UNAVAILABLE');
        return res.data.map(row);
    }
    return {
        async channels(clientId) {
            const records = await rows('third_party_payment_channels', { select: 'id,client_id,payment_method,provider,currency,provider_channel_id,credentials_ref,configuration,is_active,recipient_type,recipient_name', client_id: `eq.${(0, validation_ts_1.uuid)(clientId)}`, is_active: 'eq.true', limit: '4', order: 'payment_method.asc' });
            if (records.length > 3)
                (0, errors_ts_1.fail)('UNAVAILABLE');
            const configured = registry(env), seen = new Set();
            return records.map(r => {
                if (r.client_id !== clientId || r.is_active !== true)
                    (0, errors_ts_1.fail)('UNAVAILABLE');
                const id = dbUuid(r.id), method = (0, pricing_ts_1.paymentMethod)(r.payment_method), c = (0, pricing_ts_1.currency)(r.currency);
                if (seen.has(method))
                    (0, errors_ts_1.fail)('UNAVAILABLE');
                seen.add(method);
                const config = row(r.configuration), scope = config.provider_scope, ref = r.credentials_ref;
                const provider = method === 'mpesa' ? 'palpluss' : method === 'binance' ? 'binance_pay' : null;
                let ready = false;
                if (provider && r.provider === provider && c === (method === 'mpesa' ? 'KES' : 'USDT') && nonblank(scope) && nonblank(ref) && nonblank(r.provider_channel_id) && Object.hasOwn(configured, ref)) {
                    const m = row(configured[ref]);
                    ready = m.enabled === true && m.environment === 'production' && m.provider === provider && m.scope === scope && m.channel_id === r.provider_channel_id && m.currency === c && (provider !== 'binance_pay' || (m.merchant_type === 'direct' && m.merchant_id === r.provider_channel_id && /^[A-Za-z0-9_.:-]{1,128}$/.test(scope)));
                }
                const sharedDestination=modules["credentials"].sharedRouteCandidate(r,configured.developer_mpesa,env);
                if(sharedDestination)ready=true;
                return { id, method, currency: c, ready, ...(sharedDestination?{sharedDestination}:{}) };
            });
        },
        async pending(clientId, customerId) {
            const records = await rows('third_party_payments', { select: 'id,client_id,customer_id,payment_method,amount::text,currency,expires_at,status', client_id: `eq.${(0, validation_ts_1.uuid)(clientId)}`, customer_id: `eq.${(0, validation_ts_1.uuid)(customerId)}`, status: 'eq.pending', limit: '2' });
            if (records.length > 1)
                (0, errors_ts_1.fail)('UNAVAILABLE');
            if (!records.length)
                return null;
            const p = records[0];
            if (p.client_id !== clientId || p.customer_id !== customerId || p.status !== 'pending' || (p.expires_at !== null && (typeof p.expires_at !== 'string' || !Number.isFinite(Date.parse(p.expires_at)))))
                (0, errors_ts_1.fail)('UNAVAILABLE');
            return { id: dbUuid(p.id), payment_method: (0, pricing_ts_1.paymentMethod)(p.payment_method), amount: (0, pricing_ts_1.exactPaymentAmount)(p.amount), currency: (0, pricing_ts_1.currency)(p.currency), expires_at: p.expires_at, status: 'pending' };
        }
    };
}

return exports;})();

modules["providers/types"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.unknown = void 0;
exports.asRecord = asRecord;
exports.decimalEqual = decimalEqual;
exports.approvedBinanceUrl = approvedBinanceUrl;
const unknown = (reason = 'PROVIDER_OUTCOME_UNKNOWN') => ({ outcome: 'unknown', reason });
exports.unknown = unknown;
function asRecord(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
function decimalEqual(a, b) { const norm = (s) => { const [w, f = ''] = s.split('.'); return w.replace(/^0+(?=\d)/, '') + '.' + f.padEnd(8, '0'); }; return /^\d{1,16}(\.\d{1,8})?$/.test(a) && /^\d{1,16}(\.\d{1,8})?$/.test(b) && norm(a) === norm(b); }
function approvedBinanceUrl(v) { if (typeof v !== 'string' || v.length > 256)
    return null; try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname === 'pay.binance.com' && !u.port && !u.username && !u.password && u.pathname.startsWith('/checkout/') ? u.toString() : null;
}
catch {
    return null;
} }

return exports;})();

modules["payment-status"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paymentStatuses = void 0;
exports.createStatusStore = createStatusStore;
const errors_ts_1 = modules["errors"];
const pricing_ts_1 = modules["pricing"];
const types_ts_1 = modules["providers/types"];
const validation_ts_1 = modules["validation"];
exports.paymentStatuses = ['pending', 'paid', 'failed', 'expired', 'cancelled', 'partially_refunded', 'refunded', 'chargeback'];
function record(v) { if (!v || typeof v !== 'object' || Array.isArray(v))
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
function time(v) { if (v === null)
    return null; if (typeof v !== 'string' || !Number.isFinite(Date.parse(v)))
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
function createStatusStore(env = validation_ts_1.runtimeEnv, fetcher = fetch) {
    let origin;
    try {
        const u = new URL((0, validation_ts_1.requiredEnv)(env, 'SUPABASE_URL'));
        if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash)
            (0, errors_ts_1.fail)('UNAVAILABLE');
        origin = u.origin;
    }
    catch {
        (0, errors_ts_1.fail)('UNAVAILABLE');
    }
    const key = (0, validation_ts_1.requiredEnv)(env, 'SUPABASE_SERVICE_ROLE_KEY');
    async function rows(table, params) { const r = await (0, validation_ts_1.fetchJson)(fetcher, origin + '/rest/v1/' + table + '?' + new URLSearchParams(params), { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' } }); if (r.status === 429)
        (0, errors_ts_1.fail)('RATE_LIMITED'); if (r.status !== 200 || !Array.isArray(r.data) || r.data.length > 1)
        (0, errors_ts_1.fail)('UNAVAILABLE'); return r.data.map(record); }
    return { async get(clientId, customerId, id) { const rs = await rows('third_party_payments', { select: 'id,client_id,customer_id,payment_method,amount::text,currency,status,paid_at,expires_at,created_at,dispatch_claimed_at,provider,recipient_snapshot', id: `eq.${(0, validation_ts_1.uuid)(id)}`, client_id: `eq.${(0, validation_ts_1.uuid)(clientId)}`, customer_id: `eq.${(0, validation_ts_1.uuid)(customerId)}`, limit: '2' }); if (!rs.length)
            return null; const r = rs[0]; if (r.id !== id || r.client_id !== clientId || r.customer_id !== customerId || !exports.paymentStatuses.includes(r.status) || typeof r.provider !== 'string' || !r.provider)
            (0, errors_ts_1.fail)('UNAVAILABLE'); const createdAt = time(r.created_at), paidAt = time(r.paid_at), status = r.status; if (!createdAt || (['paid', 'partially_refunded', 'refunded', 'chargeback'].includes(status) !== (paidAt !== null)))
            (0, errors_ts_1.fail)('UNAVAILABLE'); const snapshot = record(r.recipient_snapshot); const scope = typeof snapshot.provider_scope === 'string' && snapshot.provider_scope.trim() ? snapshot.provider_scope : null; return { id, clientId, customerId, method: (0, pricing_ts_1.paymentMethod)(r.payment_method), amount: (0, pricing_ts_1.exactPaymentAmount)(r.amount), currency: (0, pricing_ts_1.currency)(r.currency), status, paidAt, expiresAt: time(r.expires_at), createdAt, claimedAt: time(r.dispatch_claimed_at), provider: r.provider, scope }; },
        async instructions(p) { if (p.status !== 'pending')
            (0, errors_ts_1.fail)('UNAVAILABLE'); if (!p.claimedAt)
            return { type: 'not_dispatched', outcome: 'not_dispatched' }; if (!p.scope)
            return { type: 'verification', outcome: 'unknown' }; const rs = await rows('third_party_payment_events', { select: 'payment_id,provider,provider_scope,payload', payment_id: `eq.${(0, validation_ts_1.uuid)(p.id)}`, event_type: 'eq.checkout_dispatch_result', event_source: 'eq.provider_response', limit: '2' }); if (!rs.length)
            return { type: 'verification', outcome: 'unknown' }; const r = rs[0]; if (r.payment_id !== p.id || r.provider !== p.provider || r.provider_scope !== p.scope)
            (0, errors_ts_1.fail)('UNAVAILABLE'); const d = record(r.payload); if (d.outcome === 'accepted' && typeof d.provider_reference === 'string' && d.provider_reference.trim()) {
            if (p.method === 'mpesa' && p.provider === 'palpluss' && p.currency === 'KES')
                return { type: 'stk_push', outcome: 'accepted' };
            if (p.method === 'binance' && p.provider === 'binance_pay' && p.currency === 'USDT') {
                const url = (0, types_ts_1.approvedBinanceUrl)(d.checkout_url);
                if (url)
                    return { type: 'redirect', outcome: 'accepted', checkout_url: url };
            }
        } return { type: 'verification', outcome: 'unknown' }; } };
}

return exports;})();

modules["payment-methods-endpoint"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paymentMethodsRuntime = void 0;
exports.createPaymentMethodsHandler = createPaymentMethodsHandler;
const client_auth_ts_1 = modules["client-auth"];
const customer_auth_ts_1 = modules["customer-auth"];
const customer_endpoints_ts_1 = modules["customer-endpoints"];
const exchange_rates_ts_1 = modules["exchange-rates"];
const payment_channels_ts_1 = modules["payment-channels"];
const pricing_ts_1 = modules["pricing"];
const validation_ts_1 = modules["validation"];
const errors_ts_1 = modules["errors"];
const response_ts_1 = modules["response"];
function createPaymentMethodsHandler(deps) {
    return (0, response_ts_1.endpoint)(async (req) => {
        const website = await (0, client_auth_ts_1.authenticateClient)(req, deps.store, deps.env, deps.now?.());
        const body = await (0, validation_ts_1.readJson)(req);
        if (Object.keys(body).some(k => k !== 'active_account_id'))
            (0, errors_ts_1.fail)('BAD_REQUEST');
        const { customer } = await (0, customer_auth_ts_1.authenticateCustomer)(website, (0, validation_ts_1.accountId)(body.active_account_id), deps.store, deps.fetcher);
        const access = await deps.rpc.checkAccess(website.client.id, customer.id);
        if (!access.website_active)
            (0, errors_ts_1.fail)('FORBIDDEN');
        const product = { name: 'Analysis Tool', price: access.price, currency: access.currency, billing_type: 'one_time', access_type: 'lifetime' };
        if (access.has_access)
            return (0, response_ts_1.jsonResponse)({ success: true, product, purchase_required: false, reason: access.reason, pending_payment: null, payment_methods: [], pricing: null });
        const pending = await deps.checkout.pending(website.client.id, customer.id);
        if (pending)
            return (0, response_ts_1.jsonResponse)({ success: true, product, purchase_required: true, pending_payment: pending, payment_methods: [], pricing: null });
        const channels = await deps.checkout.channels(website.client.id);
        const quotes = await Promise.all(channels.filter(ch => ch.method !== 'card').map(async (ch) => {
            const base = { channel_id: ch.id, method: ch.method, display_name: ch.method === 'mpesa' ? 'M-Pesa' : 'Binance Pay', currency: ch.currency, required_fields: ch.method === 'mpesa' ? ['phone_number'] : [] };
            if (!ch.ready)
                return { ...base, available: false, reason: 'METHOD_UNAVAILABLE', estimated_amount: null, exchange_rate: null, quote_valid_until: null };
            try {
                const q = await deps.rates.quote(access.currency, ch.currency);
                const price = (0, pricing_ts_1.calculatePaymentQuote)({ productPrice: access.price, productCurrency: access.currency, paymentCurrency: ch.currency, paymentMethod: ch.method, rate: q.rate });
                return { ...base, ...price, available: true, quote_valid_until: q.validUntil };
            }
            catch (e) {
                if (!(e instanceof errors_ts_1.ApiError))
                    throw e;
                return { ...base, available: false, reason: 'PRICING_UNAVAILABLE', estimated_amount: null, exchange_rate: null, quote_valid_until: null };
            }
        }));
        const expiries = quotes.flatMap(q => q.available && q.quote_valid_until ? [q.quote_valid_until] : []).sort();
        return (0, response_ts_1.jsonResponse)({ success: true, product, purchase_required: true, pending_payment: null, payment_methods: quotes, pricing: { estimated: true, quote_valid_until: expiries[0] ?? null }, checkout_available: expiries.length > 0 });
    });
}
let rates;
exports.paymentMethodsRuntime = (0, response_ts_1.endpoint)(req => { const deps = (0, customer_endpoints_ts_1.createCustomerDependencies)(); rates ??= (0, exchange_rates_ts_1.createRateSource)(); return createPaymentMethodsHandler({ ...deps, checkout: (0, payment_channels_ts_1.createCheckoutReadStore)(), rates })(req); });

return exports;})();

modules["payment-status-endpoint"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paymentStatusRuntime = void 0;
exports.nextAction = nextAction;
exports.pollingDelay = pollingDelay;
exports.createPaymentStatusHandler = createPaymentStatusHandler;
const client_auth_ts_1 = modules["client-auth"];
const customer_auth_ts_1 = modules["customer-auth"];
const customer_endpoints_ts_1 = modules["customer-endpoints"];
const payment_status_ts_1 = modules["payment-status"];
const validation_ts_1 = modules["validation"];
const response_ts_1 = modules["response"];
const errors_ts_1 = modules["errors"];
function nextAction(p, a) { if (!a.website_active)
    return 'service_unavailable'; if (a.has_access)
    return 'unlock_analysis'; if (p.status === 'pending')
    return 'continue_polling'; if (['failed', 'expired', 'cancelled'].includes(p.status))
    return 'return_to_payment_methods'; return 'contact_support'; }
function pollingDelay(createdAt, now) { const age = Math.max(0, now - Date.parse(createdAt)); if (age >= 300000)
    return null; return age < 60000 ? 3000 : age < 180000 ? 5000 : 10000; }
function createPaymentStatusHandler(deps) {
    return (0, response_ts_1.endpoint)(async (req) => {
        const website = await (0, client_auth_ts_1.authenticateClient)(req, deps.store, deps.env, deps.now?.());
        const b = await (0, validation_ts_1.readJson)(req);
        if (Object.keys(b).some(k => k !== 'active_account_id' && k !== 'payment_id'))
            (0, errors_ts_1.fail)('BAD_REQUEST');
        const paymentId = (0, validation_ts_1.uuid)(b.payment_id);
        const { customer } = await (0, customer_auth_ts_1.authenticateCustomer)(website, (0, validation_ts_1.accountId)(b.active_account_id), deps.store, deps.fetcher);
        const clientId = website.client.id;
        const p = await deps.payments.get(clientId, customer.id, paymentId);
        if (!p)
            (0, errors_ts_1.fail)('PAYMENT_NOT_FOUND');
        if (p.id !== paymentId || p.clientId !== clientId || p.customerId !== customer.id)
            (0, errors_ts_1.fail)('UNAVAILABLE');
        const analysis = await deps.rpc.checkAccess(clientId, customer.id);
        const next_action = nextAction(p, analysis);
        const now = (deps.clock ?? Date.now)();
        const elapsed = p.expiresAt !== null && Date.parse(p.expiresAt) <= now;
        let checkout = null;
        if (next_action === 'continue_polling') {
            checkout = await deps.payments.instructions(p);
            if (elapsed && checkout.type === 'redirect')
                checkout = { type: 'verification', outcome: 'unknown' };
        }
        const poll_after_ms = next_action === 'continue_polling' ? pollingDelay(p.createdAt, now) : null;
        return (0, response_ts_1.jsonResponse)({ success: true, payment: { id: p.id, payment_method: p.method, amount: p.amount, currency: p.currency, status: p.status, paid_at: p.paidAt, expires_at: p.expiresAt, checkout_window_elapsed: elapsed }, analysis, checkout, next_action, poll_after_ms, manual_check_available: next_action === 'continue_polling' });
    });
}
exports.paymentStatusRuntime = (0, response_ts_1.endpoint)(req => createPaymentStatusHandler({ ...(0, customer_endpoints_ts_1.createCustomerDependencies)(), payments: (0, payment_status_ts_1.createStatusStore)() })(req));

return exports;})();

export const {paymentMethodsRuntime}=modules['payment-methods-endpoint'];
export const {paymentStatusRuntime}=modules['payment-status-endpoint'];

modules["credentials"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.routeFromSnapshot = routeFromSnapshot;
exports.resolveMerchant = resolveMerchant;
exports.sharedRouteCandidate = sharedRouteCandidate;
exports.matchSharedInventory = matchSharedInventory;
exports.verifySharedDestination = verifySharedDestination;
exports.isSharedClientRoute = isSharedClientRoute;
const errors_ts_1 = modules["errors"];
const validation_ts_1 = modules["validation"];
function text(v) { if (typeof v !== 'string' || !v.trim() || v.length > 256)
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
// Shared account credentials identify the tenant, not the recipient. Client
// routes require a separate activation/review step and independent verification.
const SHARED_REF='developer_mpesa';
const DEVELOPER_CHANNEL='b3785f0e-5560-4fd6-b33b-7cc7364fba4e';
const DEVELOPER_TILL='1979737';
const SHARED_TENANT='3cfb30fa-d19b-4a96-a4f3-9a9fdf60c260';
function sharedEnabled(env){
 return env('THIRD_PARTY_SHARED_CLIENT_ROUTING_ENABLED')==='true' &&
 env('THIRD_PARTY_SHARED_CLIENT_VERIFICATION_READY')==='true';
}
function isSharedClientRoute(route){
 return route.provider==='palpluss' && route.ref===SHARED_REF && route.channelId!==DEVELOPER_CHANNEL;
}
function sharedRegistryMatches(m){
 return !!m && m.provider==='palpluss' && m.scope===SHARED_REF && m.channel_id===DEVELOPER_CHANNEL &&
 m.tenant_id===SHARED_TENANT && m.currency==='KES' && m.environment==='production' &&
 m.enabled===true && m.verification_enabled===true &&
 m.api_key_env==='THIRD_PARTY_MERCHANT_PALPLUSS_DEVELOPER_API_KEY';
}
function sharedRouteCandidate(r,m,env){
 const cfg=r?.configuration;
 if(!sharedEnabled(env)||!sharedRegistryMatches(m)||!r||r.is_active!==true||
 r.payment_method!=='mpesa'||r.provider!=='palpluss'||r.currency!=='KES'||r.recipient_type!=='client'||
 r.credentials_ref!==SHARED_REF||!cfg||cfg.provider_scope!==SHARED_REF||
 cfg.shared_account_ref!==SHARED_REF||cfg.draft!==false||cfg.routing_ready!==true||
 cfg.authorization_status!=='independently_verified'||typeof cfg.authorization_reference!=='string'||
 !cfg.authorization_reference.trim()||cfg.channel_type!=='TILL'||
 typeof cfg.shortcode!=='string'||!/^\d{1,20}$/.test(cfg.shortcode)||cfg.shortcode===DEVELOPER_TILL||
 typeof r.recipient_name!=='string'||!r.recipient_name.trim()||r.recipient_name.length>160||
 r.provider_channel_id===DEVELOPER_CHANNEL)return null;
 try{
  if((0,validation_ts_1.uuid)(r.provider_channel_id)!==r.provider_channel_id)return null;
  return {id:(0,validation_ts_1.uuid)(r.id),clientId:(0,validation_ts_1.uuid)(r.client_id),
   provider:'palpluss',ref:SHARED_REF,scope:SHARED_REF,channelId:r.provider_channel_id,currency:'KES',
   name:r.recipient_name,shortcode:cfg.shortcode,tenantId:SHARED_TENANT};
 }catch{return null;}
}
function matchSharedInventory(data,route){
 if(data?.success!==true||!Array.isArray(data?.data?.items))return false;
 const items=data.data.items;
 const same=(c,id,name,shortcode)=>c&&c.id===id&&c.tenantId===SHARED_TENANT&&
  ['TILL','TILL_NUMBER'].includes(c.type)&&['MERCHANT','PAYMENT_WALLET'].includes(c.category)&&
  c.name===name&&c.shortcode===shortcode;
 const developer=items.filter(c=>c?.id===DEVELOPER_CHANNEL);
 const target=items.filter(c=>c?.id===route.channelId);
 return developer.length===1&&target.length===1&&
  same(developer[0],DEVELOPER_CHANNEL,'Meridian Analysis',DEVELOPER_TILL)&&
  same(target[0],route.channelId,route.name,route.shortcode)&&
  items.filter(c=>c?.tenantId===SHARED_TENANT&&c?.shortcode===route.shortcode&&['TILL','TILL_NUMBER'].includes(c.type)).length===1;
}
async function verifySharedDestination(route,env,fetcher=fetch){
 if(!sharedEnabled(env)||!isSharedClientRoute(route)) (0,errors_ts_1.fail)('METHOD_UNAVAILABLE');
 const registry=(0,validation_ts_1.parseConfig)(env,'THIRD_PARTY_MERCHANTS_JSON');
 const m=Object.hasOwn(registry,SHARED_REF)?registry[SHARED_REF]:null;
 if(!sharedRegistryMatches(m)) (0,errors_ts_1.fail)('METHOD_UNAVAILABLE');
 const apiKey=envSecret(env,m.api_key_env);
 if(!/^[\x21-\x7e]+$/.test(apiKey)||apiKey.includes(':'))(0,errors_ts_1.fail)('UNAVAILABLE');
 const response=await (0,validation_ts_1.fetchJson)(fetcher,'https://api.palpluss.com/v1/payment-wallet/channels',{
  method:'GET',headers:{Authorization:'Basic '+btoa(apiKey+':'),Accept:'application/json'}
 });
 if(response.status!==200||!matchSharedInventory(response.data,route))(0,errors_ts_1.fail)('METHOD_UNAVAILABLE');
 return route;
}
function routeFromSnapshot(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        (0, errors_ts_1.fail)('UNAVAILABLE');
    const s = v;
    if (s.provider === 'palpluss' && s.currency === 'KES' || s.provider === 'binance_pay' && s.currency === 'USDT')
        return { provider: s.provider, scope: text(s.provider_scope), channelId: text(s.provider_channel_id), ref: text(s.credentials_ref), currency: s.currency, recipientType: s.recipient_type, recipientName: s.recipient_name };
    (0, errors_ts_1.fail)('UNAVAILABLE');
}
function envSecret(env, name) { if (typeof name !== 'string' || !/^THIRD_PARTY_MERCHANT_[A-Z0-9_]{1,100}$/.test(name))
    (0, errors_ts_1.fail)('UNAVAILABLE'); return (0, validation_ts_1.requiredEnv)(env, name); }
function resolveMerchant(route, env, purpose = "checkout", verifiedShared = null) {
    if (purpose === 'checkout' && env('THIRD_PARTY_LIVE_CHECKOUT_ENABLED') !== 'true')
        (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
    const registry = (0, validation_ts_1.parseConfig)(env, 'THIRD_PARTY_MERCHANTS_JSON');
    const r = Object.hasOwn(registry, route.ref) ? registry[route.ref] : null;
    if (!r || typeof r !== 'object' || Array.isArray(r))
        (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
    const m = r;
    const shared=isSharedClientRoute(route);
    const sharedMatch=shared&&purpose==='checkout'&&sharedEnabled(env)&&sharedRegistryMatches(m)&&
        verifiedShared&&verifiedShared.channelId===route.channelId&&verifiedShared.ref===route.ref&&
        verifiedShared.scope===route.scope&&verifiedShared.provider===route.provider&&verifiedShared.currency===route.currency&&
        route.recipientType==='client'&&verifiedShared.name===route.recipientName;
    if ((purpose === 'checkout' ? m.enabled !== true : m.verification_enabled !== true) || m.environment !== 'production' || m.provider !== route.provider || m.scope !== route.scope || (shared ? !sharedMatch : m.channel_id !== route.channelId) || m.currency !== route.currency)
        (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
    const apiKey = envSecret(env, m.api_key_env);
    if (route.provider === 'palpluss') {
        let tenantId;
        try {
            tenantId = (0, validation_ts_1.uuid)(m.tenant_id);
            (0, validation_ts_1.uuid)(route.channelId);
        }
        catch {
            (0, errors_ts_1.fail)('UNAVAILABLE');
        }
        if (!/^[\x21-\x7e]+$/.test(apiKey) || apiKey.includes(':'))
            (0, errors_ts_1.fail)('UNAVAILABLE');
        return { ...route, provider: 'palpluss', apiKey, tenantId };
    }
    const apiSecret = envSecret(env, m.api_secret_env);
    if (m.merchant_type === 'partner')
        (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
    if (m.merchant_type === 'direct' && m.merchant_id === route.channelId)
        return { ...route, provider: 'binance_pay', apiKey, apiSecret };
    (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
}

return exports;})();

modules["checkout"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizePhone = normalizePhone;
exports.fingerprint = fingerprint;
exports.amountCanonical = amountCanonical;
exports.createCheckoutStore = createCheckoutStore;
exports.assertCheckout = assertCheckout;
const errors_ts_1 = modules["errors"];
const validation_ts_1 = modules["validation"];
const pricing_ts_1 = modules["pricing"];
const credentials_ts_1 = modules["credentials"];
const types_ts_1 = modules["providers/types"];
function normalizePhone(v) { if (typeof v !== 'string' || v.length > 24)
    (0, errors_ts_1.fail)('BAD_REQUEST'); const s = v.replace(/[ -]/g, '').replace(/^\+/, '').replace(/^0/, '254'); if (!/^254[17]\d{8}$/.test(s))
    (0, errors_ts_1.fail)('BAD_REQUEST'); return s; }
async function fingerprint(env, parts) { const s = (0, validation_ts_1.requiredEnv)(env, 'THIRD_PARTY_CHECKOUT_FINGERPRINT_KEY'); if (!/^[a-f0-9]{64}$/.test(s))
    (0, errors_ts_1.fail)('UNAVAILABLE'); const k = await crypto.subtle.importKey('raw', (0, validation_ts_1.hexBytes)(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', k, (0, validation_ts_1.utf8)(JSON.stringify(parts)))), b => b.toString(16).padStart(2, '0')).join(''); }
function amountCanonical(v) { try {
    const a = (0, pricing_ts_1.exactPaymentAmount)(v);
    const [w, f = ''] = a.split('.');
    return w + '.' + f.padEnd(8, '0');
}
catch {
    (0, errors_ts_1.fail)('BAD_REQUEST');
} }
const statuses = ['pending', 'paid', 'failed', 'expired', 'cancelled', 'partially_refunded', 'refunded', 'chargeback'];
function obj(v) { if (!v || typeof v !== 'object' || Array.isArray(v))
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
function readId(v) { try {
    return (0, validation_ts_1.uuid)(v);
}
catch {
    (0, errors_ts_1.fail)('UNAVAILABLE');
} }
function time(v) { if (v === null)
    return null; if (typeof v !== 'string' || !Number.isFinite(Date.parse(v)))
    (0, errors_ts_1.fail)('UNAVAILABLE'); return v; }
function createCheckoutStore(env = validation_ts_1.runtimeEnv, fetcher = fetch) {
    let origin;
    try {
        const u = new URL((0, validation_ts_1.requiredEnv)(env, 'SUPABASE_URL'));
        if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash)
            (0, errors_ts_1.fail)('UNAVAILABLE');
        origin = u.origin;
    }
    catch {
        (0, errors_ts_1.fail)('UNAVAILABLE');
    }
    const key = (0, validation_ts_1.requiredEnv)(env, 'SUPABASE_SERVICE_ROLE_KEY'), headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' };
    async function call(path, body) {
        let res, data;
        try {
            res = await fetcher(origin + '/rest/v1/' + path, { headers, method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(8000) });
            data = JSON.parse(await (0, validation_ts_1.readTextLimited)(res, 262144));
        }
        catch {
            (0, errors_ts_1.fail)('UNAVAILABLE');
        }
        if (!res.ok) {
            if (res.status === 429)
                (0, errors_ts_1.fail)('RATE_LIMITED');
            const e = obj(data);
            if (e.message === 'PRICE_OR_CHANNEL_CHANGED')
                (0, errors_ts_1.fail)('PRICE_CHANGED');
            if (e.message === 'CHECKOUT_REQUEST_MISMATCH' || e.message === 'Payment ID belongs to another checkout')
                (0, errors_ts_1.fail)('CHECKOUT_CONFLICT');
            if (e.message === 'Customer already has a pending payment')
                (0, errors_ts_1.fail)('PAYMENT_PENDING');
            if (e.message === 'Customer already owns the Analysis Tool or has a license requiring review' || e.message === 'Analysis Tool currently free')
                (0, errors_ts_1.fail)('ALREADY_PURCHASED');
            if (e.message === 'Payment method unavailable')
                (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
            (0, errors_ts_1.fail)('UNAVAILABLE');
        }
        return data;
    }
    async function get(clientId, customerId, id) { const q = new URLSearchParams({ select: 'id,client_id,customer_id,payment_method,payment_channel_id,amount::text,currency,status,expires_at,payment_reference,checkout_request_fingerprint,dispatch_claimed_at,recipient_snapshot,provider', id: `eq.${(0, validation_ts_1.uuid)(id)}`, client_id: `eq.${(0, validation_ts_1.uuid)(clientId)}`, customer_id: `eq.${(0, validation_ts_1.uuid)(customerId)}`, limit: '2' }); const rows = await call('third_party_payments?' + q); if (!Array.isArray(rows) || rows.length > 1)
        (0, errors_ts_1.fail)('UNAVAILABLE'); if (!rows.length)
        return null; const r = obj(rows[0]); if (r.id !== id || r.client_id !== clientId || r.customer_id !== customerId || typeof r.status !== 'string' || !statuses.includes(r.status) || r.payment_reference !== 'TP-' + id.replaceAll('-', '') || (r.checkout_request_fingerprint !== null && (typeof r.checkout_request_fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(r.checkout_request_fingerprint))))
        (0, errors_ts_1.fail)('UNAVAILABLE'); const route = (0, credentials_ts_1.routeFromSnapshot)(r.recipient_snapshot), c = (0, pricing_ts_1.currency)(r.currency), method = (0, pricing_ts_1.paymentMethod)(r.payment_method); if (route.currency !== c || route.provider !== r.provider || (method === 'mpesa' ? route.provider !== 'palpluss' : method === 'binance' ? route.provider !== 'binance_pay' : true))
        (0, errors_ts_1.fail)('UNAVAILABLE'); return { id, clientId, customerId, method, channelId: readId(r.payment_channel_id), amount: (0, pricing_ts_1.exactPaymentAmount)(r.amount), currency: c, status: r.status, expiresAt: time(r.expires_at), reference: r.payment_reference, fingerprint: r.checkout_request_fingerprint, claimedAt: time(r.dispatch_claimed_at), route }; }
    return { get, async prepare(i) { await call('rpc/third_party_prepare_checkout', { p_client_id: i.clientId, p_customer_id: i.customerId, p_payment_id: i.paymentId, p_payment_method: i.method, p_exchange_rate: i.rate, p_expires_at: i.expiresAt, p_expected_amount: i.amount, p_expected_currency: i.currency, p_expected_channel_id: i.channelId, p_request_fingerprint: i.fingerprint }); const p = await get(i.clientId, i.customerId, i.paymentId); if (!p)
            (0, errors_ts_1.fail)('UNAVAILABLE'); return p; }, async claim(p, f) { const r = obj(await call('rpc/third_party_claim_checkout_dispatch', { p_client_id: p.clientId, p_customer_id: p.customerId, p_payment_id: p.id, p_request_fingerprint: f })); if (r.payment_id !== p.id || typeof r.claimed !== 'boolean')
            (0, errors_ts_1.fail)('UNAVAILABLE'); return r.claimed; }, async record(p, result) { const payload = result.outcome === 'accepted' ? { outcome: 'accepted', provider_reference: result.providerReference, ...(result.checkoutUrl ? { checkout_url: result.checkoutUrl } : {}) } : { outcome: result.outcome, reason: result.reason }; await call('rpc/third_party_record_payment_event', { p_provider: p.route.provider, p_event_type: 'checkout_dispatch_result', p_event_source: 'provider_response', p_event_key: p.reference + ':dispatch-result', p_payment_id: p.id, p_provider_scope: p.route.scope, p_provider_reference: result.outcome === 'accepted' ? result.providerReference : null, p_payload: payload, p_verification_status: 'not_required' }); }, async outcome(p) { const q = new URLSearchParams({ select: 'payment_id,provider,provider_scope,payload', payment_id: `eq.${p.id}`, event_type: 'eq.checkout_dispatch_result', limit: '2' }); const rows = await call('third_party_payment_events?' + q); if (!Array.isArray(rows) || rows.length > 1)
            (0, errors_ts_1.fail)('UNAVAILABLE'); if (!rows.length)
            return null; const r = obj(rows[0]); if (r.payment_id !== p.id || r.provider !== p.route.provider || r.provider_scope !== p.route.scope)
            (0, errors_ts_1.fail)('UNAVAILABLE'); const d = obj(r.payload); if (d.outcome === 'accepted' && typeof d.provider_reference === 'string') {
            const url = p.method === 'binance' ? (0, types_ts_1.approvedBinanceUrl)(d.checkout_url) : null;
            if (p.method === 'binance' && !url)
                return { outcome: 'unknown', reason: 'PROVIDER_OUTCOME_UNKNOWN' };
            return { outcome: 'accepted', providerReference: d.provider_reference, ...(url ? { checkoutUrl: url } : {}) };
        } return { outcome: 'unknown', reason: 'PROVIDER_OUTCOME_UNKNOWN' }; } };
}
function assertCheckout(p, i) { if (p.id !== i.paymentId || p.clientId !== i.clientId || p.customerId !== i.customerId || p.method !== i.method || p.channelId !== i.channelId || p.currency !== i.currency || !(0, types_ts_1.decimalEqual)(p.amount, i.amount) || p.fingerprint !== i.fingerprint)
    (0, errors_ts_1.fail)('CHECKOUT_CONFLICT'); }

return exports;})();

modules["providers/palpluss"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPalplussProvider = createPalplussProvider;
const validation_ts_1 = modules["validation"];
const types_ts_1 = modules["providers/types"];
function createPalplussProvider(fetcher = fetch) {
    return { async createCheckout(i) {
            const m = i.merchant;
            if (m.provider !== 'palpluss' || i.currency !== 'KES' || !i.phone || !/^254[17]\d{8}$/.test(i.phone) || !/^\d+(\.0{1,8})?$/.test(i.amount) || !Number.isSafeInteger(Number(i.amount)))
                return (0, types_ts_1.unknown)('INVALID_PROVIDER_INPUT');
            try {
                const res = await fetcher('https://api.palpluss.com/v1/payments/stk', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Authorization: 'Basic ' + btoa(m.apiKey + ':'), 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ amount: Number(i.amount), phone: i.phone, accountReference: i.paymentReference, transactionDesc: 'Analysis Tool lifetime access', channelId: m.channelId, callbackUrl: i.callbackUrl }) });
                const r = (0, types_ts_1.asRecord)(JSON.parse(await (0, validation_ts_1.readTextLimited)(res, 65536)));
                if (!r)
                    return (0, types_ts_1.unknown)();
                if (!res.ok)
                    return (0, types_ts_1.unknown)();
                const d = (0, types_ts_1.asRecord)(r.data);
                if (!d || d.status !== 'PENDING' || d.type !== 'STK' || d.tenantId !== m.tenantId || d.channelId !== m.channelId || d.accountReference !== i.paymentReference || d.currency !== 'KES' || !(typeof d.amount === 'number' && Number.isSafeInteger(d.amount) && (0, types_ts_1.decimalEqual)(String(d.amount), i.amount)))
                    return (0, types_ts_1.unknown)('PROVIDER_RESPONSE_MISMATCH');
                const id = (0, validation_ts_1.uuid)(d.transactionId);
                return { outcome: 'accepted', providerReference: id };
            }
            catch {
                return (0, types_ts_1.unknown)();
            }
        } };
}

return exports;})();

modules["providers/binance-pay"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.binanceSignature = binanceSignature;
exports.createBinanceProvider = createBinanceProvider;
const validation_ts_1 = modules["validation"];
const types_ts_1 = modules["providers/types"];
async function binanceSignature(secret, timestamp, nonce, body) { const key = await crypto.subtle.importKey('raw', (0, validation_ts_1.utf8)(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']); return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, (0, validation_ts_1.utf8)(`${timestamp}\n${nonce}\n${body}\n`))), b => b.toString(16).padStart(2, '0')).join('').toUpperCase(); }
function createBinanceProvider(fetcher = fetch, now = Date.now) {
    return { async createCheckout(i) {
            const m = i.merchant, order = i.paymentId.replaceAll('-', '');
            if (m.provider !== 'binance_pay' || i.currency !== 'USDT' || !/^\d{1,16}(\.\d{1,8})?$/.test(i.amount) || !/^\d*[1-9]/.test(i.amount.replace('.', '')) || !/^\w{32}$/.test(order) || !Number.isFinite(Date.parse(i.expiresAt)))
                return (0, types_ts_1.unknown)('INVALID_PROVIDER_INPUT');
            if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(m.scope) || m.subMerchantId)
                return (0, types_ts_1.unknown)('INVALID_PROVIDER_INPUT');
            const amount = i.amount.replace(/^0+(?=\d)/, '');
            const rest = { env: { terminalType: 'WEB' }, merchantTradeNo: order, passThroughInfo: 'tp1:' + m.scope, currency: 'USDT', supportPayCurrency: 'USDT', description: 'Lifetime trading Analysis Tool software access', goodsDetails: [{ goodsType: '02', goodsCategory: 'Z000', referenceGoodsId: 'analysis-tool', goodsName: 'Analysis Tool', goodsDetail: 'Lifetime trading analysis software access' }], orderExpireTime: Date.parse(i.expiresAt), webhookUrl: i.callbackUrl, ...(m.subMerchantId ? { merchant: { subMerchantId: m.subMerchantId } } : {}) };
            const body = `{"orderAmount":${amount},${JSON.stringify(rest).slice(1)}`;
            try {
                const timestamp = String(now()), nonce = crypto.randomUUID().replaceAll('-', '');
                const signature = await binanceSignature(m.apiSecret, timestamp, nonce, body);
                const res = await fetcher('https://bpay.binanceapi.com/binancepay/openapi/v3/order', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'BinancePay-Timestamp': timestamp, 'BinancePay-Nonce': nonce, 'BinancePay-Certificate-SN': m.apiKey, 'BinancePay-Signature': signature }, body });
                const r = (0, types_ts_1.asRecord)(JSON.parse(await (0, validation_ts_1.readTextLimited)(res, 65536)));
                if (!res.ok || !r || r.status !== 'SUCCESS' || r.code !== '000000')
                    return (0, types_ts_1.unknown)();
                const d = (0, types_ts_1.asRecord)(r.data);
                if (!d || typeof d.prepayId !== 'string' || !/^[A-Za-z0-9]{1,32}$/.test(d.prepayId) || d.currency !== 'USDT' || typeof d.totalFee !== 'string' || !(0, types_ts_1.decimalEqual)(d.totalFee, i.amount))
                    return (0, types_ts_1.unknown)('PROVIDER_RESPONSE_MISMATCH');
                const url = (0, types_ts_1.approvedBinanceUrl)(d.checkoutUrl);
                if (!url)
                    return (0, types_ts_1.unknown)('PROVIDER_RESPONSE_MISMATCH');
                return { outcome: 'accepted', providerReference: d.prepayId, checkoutUrl: url };
            }
            catch {
                return (0, types_ts_1.unknown)();
            }
        } };
}

return exports;})();

modules["providers/registry"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createProviders = createProviders;
const palpluss_ts_1 = modules["providers/palpluss"];
const binance_pay_ts_1 = modules["providers/binance-pay"];
function createProviders(fetcher = fetch) { return { palpluss: (0, palpluss_ts_1.createPalplussProvider)(fetcher), binance_pay: (0, binance_pay_ts_1.createBinanceProvider)(fetcher) }; }

return exports;})();

modules["checkout-endpoint"]=(()=>{const exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkoutRuntime = void 0;
exports.createCheckoutHandler = createCheckoutHandler;
const client_auth_ts_1 = modules["client-auth"];
const customer_auth_ts_1 = modules["customer-auth"];
const customer_endpoints_ts_1 = modules["customer-endpoints"];
const payment_channels_ts_1 = modules["payment-channels"];
const exchange_rates_ts_1 = modules["exchange-rates"];
const pricing_ts_1 = modules["pricing"];
const checkout_ts_1 = modules["checkout"];
const credentials_ts_1 = modules["credentials"];
const registry_ts_1 = modules["providers/registry"];
const types_ts_1 = modules["providers/types"];
const validation_ts_1 = modules["validation"];
const response_ts_1 = modules["response"];
const errors_ts_1 = modules["errors"];
function reply(p, result) { const payment = { id: p.id, method: p.method, amount: p.amount, currency: p.currency, status: p.status, expires_at: p.expiresAt }; if (p.status !== 'pending')
    return (0, response_ts_1.jsonResponse)({ success: true, payment, checkout: null, next_action: 'check_payment_status' }); const accepted = result?.outcome === 'accepted'; return (0, response_ts_1.jsonResponse)({ success: true, payment, checkout: accepted ? { outcome: 'accepted', type: p.method === 'mpesa' ? 'stk_push' : 'redirect', ...(result.checkoutUrl ? { checkout_url: result.checkoutUrl } : {}) } : { outcome: 'unknown', type: 'verification', message: 'Check the existing payment. Do not initiate another payment.' }, next_action: 'check_payment_status' }, accepted ? 200 : 202); }
function createCheckoutHandler(deps) {
    return (0, response_ts_1.endpoint)(async (req) => {
        const website = await (0, client_auth_ts_1.authenticateClient)(req, deps.store, deps.env, deps.now?.());
        const b = await (0, validation_ts_1.readJson)(req);
        if (Object.keys(b).some(k => !['active_account_id', 'payment_id', 'payment_method', 'channel_id', 'expected_amount', 'expected_currency', 'phone_number'].includes(k)))
            (0, errors_ts_1.fail)('BAD_REQUEST');
        const method = b.payment_method;
        if (method !== 'mpesa' && method !== 'binance')
            (0, errors_ts_1.fail)('BAD_REQUEST');
        const c = method === 'mpesa' ? 'KES' : 'USDT';
        if (b.expected_currency !== c)
            (0, errors_ts_1.fail)('BAD_REQUEST');
        const amount = (0, checkout_ts_1.amountCanonical)(b.expected_amount);
        if (method === 'mpesa' && !amount.endsWith('.00000000'))
            (0, errors_ts_1.fail)('BAD_REQUEST');
        const phone = method === 'mpesa' ? (0, checkout_ts_1.normalizePhone)(b.phone_number) : undefined;
        if (method === 'binance' && b.phone_number !== undefined)
            (0, errors_ts_1.fail)('BAD_REQUEST');
        const paymentId = (0, validation_ts_1.uuid)(b.payment_id), channelId = (0, validation_ts_1.uuid)(b.channel_id), clientId = website.client.id;
        const { customer } = await (0, customer_auth_ts_1.authenticateCustomer)(website, (0, validation_ts_1.accountId)(b.active_account_id), deps.store, deps.fetcher), customerId = customer.id;
        const fp = await (0, checkout_ts_1.fingerprint)(deps.env, ['checkout-v1', clientId, customerId, paymentId, method, channelId, amount, c, phone ?? null]);
        const binding = { clientId, customerId, paymentId, method, channelId, amount, currency: c, fingerprint: fp };
        let p = await deps.checkout.get(clientId, customerId, paymentId);
        if (p) {
            (0, checkout_ts_1.assertCheckout)(p, binding);
            if (p.status !== 'pending' || p.claimedAt)
                return reply(p, p.status === 'pending' ? await deps.checkout.outcome(p) : null);
        }
        const access = await deps.rpc.checkAccess(clientId, customerId);
        if (!access.website_active)
            (0, errors_ts_1.fail)('FORBIDDEN');
        if (access.has_access)
            (0, errors_ts_1.fail)('ALREADY_PURCHASED');
        if (deps.env('THIRD_PARTY_LIVE_CHECKOUT_ENABLED') !== 'true')
            (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
        const now = deps.clock ?? Date.now;
        if (!p) {
            const pending = await deps.read.pending(clientId, customerId);
            if (pending) {
                if (pending.id !== paymentId)
                    (0, errors_ts_1.fail)('PAYMENT_PENDING');
                p = await deps.checkout.get(clientId, customerId, paymentId);
                if (!p)
                    (0, errors_ts_1.fail)('UNAVAILABLE');
                (0, checkout_ts_1.assertCheckout)(p, binding);
                if (p.status !== 'pending' || p.claimedAt)
                    return reply(p, p.status === 'pending' ? await deps.checkout.outcome(p) : null);
            }
        }
        if (!p) {
            const ch = (await deps.read.channels(clientId)).find(x => x.id === channelId && x.method === method && x.currency === c && x.ready);
            if (!ch)
                (0, errors_ts_1.fail)('METHOD_UNAVAILABLE');
            if(ch.sharedDestination)await (0,credentials_ts_1.verifySharedDestination)(ch.sharedDestination,deps.env,deps.fetcher);
            const q = await deps.rates.quote(access.currency, c);
            const price = (0, pricing_ts_1.calculatePaymentQuote)({ productPrice: access.price, productCurrency: access.currency, paymentCurrency: c, paymentMethod: method, rate: q.rate });
            if (Date.parse(q.validUntil) <= now())
                (0, errors_ts_1.fail)('UNAVAILABLE');
            if (!(0, types_ts_1.decimalEqual)(price.estimated_amount, amount))
                return (0, response_ts_1.jsonResponse)({ success: false, code: 'PRICE_CHANGED', updated_amount: price.estimated_amount, currency: c, requires_confirmation: true }, 409);
            p = await deps.checkout.prepare({ ...binding, rate: price.exchange_rate, expiresAt: new Date(now() + 15 * 60000).toISOString() });
            (0, checkout_ts_1.assertCheckout)(p, binding);
        }
        if (p.status !== 'pending' || p.claimedAt)
            return reply(p, p.status === 'pending' ? await deps.checkout.outcome(p) : null);
        if (!p.expiresAt || Date.parse(p.expiresAt) <= now())
            return reply(p, null);
        let verifiedShared=null;
        if((0,credentials_ts_1.isSharedClientRoute)(p.route)){
            const selected=(await deps.read.channels(clientId)).find(x=>x.id===p.channelId&&x.ready&&x.sharedDestination);
            const target=selected?.sharedDestination;
            if(!target||target.clientId!==clientId||target.id!==p.channelId||
              target.channelId!==p.route.channelId||target.name!==p.route.recipientName||p.route.recipientType!=='client')
              (0,errors_ts_1.fail)('METHOD_UNAVAILABLE');
            verifiedShared=await (0,credentials_ts_1.verifySharedDestination)(target,deps.env,deps.fetcher);
        }
        const merchant = (0, credentials_ts_1.resolveMerchant)(p.route, deps.env,"checkout",verifiedShared);
        let callbackUrl;
        try {
            const base = new URL((0, validation_ts_1.requiredEnv)(deps.env, 'SUPABASE_URL'));
            if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash)
                (0, errors_ts_1.fail)('UNAVAILABLE');
            callbackUrl = base.origin + '/functions/v1/' + (method === 'mpesa' ? 'third-party-palpluss-webhook' : 'third-party-binance-webhook');
        }
        catch {
            (0, errors_ts_1.fail)('UNAVAILABLE');
        }
        if (!await deps.checkout.claim(p, fp)) {
            const latest = await deps.checkout.get(clientId, customerId, paymentId);
            if (!latest)
                (0, errors_ts_1.fail)('UNAVAILABLE');
            (0, checkout_ts_1.assertCheckout)(latest, binding);
            return reply(latest, latest.status === 'pending' ? await deps.checkout.outcome(latest) : null);
        }
        let result;
        try {
            result = await deps.providers[merchant.provider].createCheckout({ paymentId: p.id, paymentReference: p.reference, amount: p.amount, currency: c, expiresAt: p.expiresAt, phone, callbackUrl, merchant });
        }
        catch {
            result = (0, types_ts_1.unknown)();
        }
        await deps.checkout.record(p, result);
        const latest = await deps.checkout.get(clientId, customerId, paymentId);
        if (!latest)
            (0, errors_ts_1.fail)('UNAVAILABLE');
        (0, checkout_ts_1.assertCheckout)(latest, binding);
        return reply(latest, result);
    });
}
let rates;
exports.checkoutRuntime = (0, response_ts_1.endpoint)(req => { rates ??= (0, exchange_rates_ts_1.createRateSource)(); return createCheckoutHandler({ ...(0, customer_endpoints_ts_1.createCustomerDependencies)(), read: (0, payment_channels_ts_1.createCheckoutReadStore)(), checkout: (0, checkout_ts_1.createCheckoutStore)(), rates, providers: (0, registry_ts_1.createProviders)() })(req); });

return exports;})();

export const {checkoutRuntime}=modules['checkout-endpoint'];

export const testCheckoutHandler=modules['checkout-endpoint'].createCheckoutHandler;
export const testPalplussProvider=modules['providers/palpluss'].createPalplussProvider;
export const testSharedRoute=modules.credentials.sharedRouteCandidate;
