import { requiresManualMasterRoute, resolveManualPurchaseRoute } from '../../../../../pages/manual-trader/manual-master-transport.mjs';

// The shared Blockly engine may use the server's direct options-order route
// only when the original request is exactly representable there.
const barrierTypes = new Set(['DIGITMATCH', 'DIGITDIFF', 'DIGITOVER', 'DIGITUNDER']);
const contractTypes = new Set([...barrierTypes, 'DIGITEVEN', 'DIGITODD', 'CALL', 'PUT']);
const fields = ['amount', 'basis', 'contract_type', 'currency', 'duration', 'duration_unit', 'underlying_symbol'];
const brokerId = value => ['number', 'string'].includes(typeof value) &&
    /^[1-9]\d{0,15}$/.test(String(value)) && Number.isSafeInteger(Number(value));
const finite = value => ['number', 'string'].includes(typeof value) &&
    String(value).trim() !== '' && Number.isFinite(Number(value));
const unsupported = () => botMasterError('Master Bot Builder currently supports supported digit and barrier-free Rise/Fall orders (1–10 ticks) only. No purchase sent.');
export const botMasterError = message => Object.assign(new Error(message), { code: 'CopyMasterOrderBlocked' });

export function normalizeBotMasterPayload(payload) {
    const p = payload?.parameters;
    if (payload?.buy !== '1' || !p || !contractTypes.has(p.contract_type) ||
        p.basis !== 'stake' || p.duration_unit !== 't' || !Number.isInteger(p.duration) ||
        p.duration < 1 || p.duration > 10 || typeof p.amount !== 'number' || p.amount !== payload.price ||
        p.amount <= 0 || p.amount > 1000000 || Math.round(p.amount * 100) / 100 !== p.amount ||
        typeof p.currency !== 'string' || !/^[A-Z0-9]{2,12}$/.test(p.currency) ||
        typeof p.underlying_symbol !== 'string' || !/^\w{2,30}$/.test(p.underlying_symbol)) throw unsupported();
    const needsBarrier = barrierTypes.has(p.contract_type);
    const allowed = new Set([...fields, ...(needsBarrier ? ['barrier', 'selected_tick'] : [])]);
    if (Object.keys(p).some(key => p[key] !== undefined && !allowed.has(key))) throw unsupported();
    const result = Object.fromEntries(fields.map(key => [key, p[key]]));
    if (needsBarrier) {
        if (!['string', 'number'].includes(typeof p.barrier) || !/^[0-9]$/.test(String(p.barrier)) ||
            (p.selected_tick !== undefined && String(p.selected_tick) !== String(p.barrier)) ||
            (p.contract_type === 'DIGITOVER' && String(p.barrier) === '9') ||
            (p.contract_type === 'DIGITUNDER' && String(p.barrier) === '0')) throw unsupported();
        result.barrier = String(p.barrier);
    }
    return { buy: '1', price: p.amount, parameters: result };
}


const unavailableQuote = () => botMasterError('Master bot quote or dispatch tick changed. No purchase sent. Restart with a fresh quote.');
const positiveQuoteNumber = value => typeof value === 'number' ||
    (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)) ? Number(value) : NaN;

// The server recreates the original quote. A payout-based strategy preserves
// its requested payout in the quote evidence, while the effective payload
// records only its actual authorized ask/stake for confirmation and followers.
function effectiveQuoteOrder(parameters, ask, payout) {
    const basis = parameters?.basis, amount = parameters?.amount;
    if (!['stake','payout'].includes(basis) || typeof amount !== 'number' ||
        !Number.isFinite(payout) || payout <= ask ||
        (basis === 'stake' ? amount !== ask :
            amount !== payout || amount > 1000000 || Math.round(amount * 100) / 100 !== amount)) throw unavailableQuote();
    const payload = normalizeBotMasterPayload({
        buy: '1', price: ask, parameters: { ...parameters, basis: 'stake', amount: ask },
    });
    return { payload, basis, amount };
}

// Capture only validated immutable terms from the actual account/socket's
// proposal response. Legacy proposal objects and consumers are not modified.
export function observeBotMasterQuote(message, { accountId, currency, api, socket, quotedAt = Date.now() }) {
    try {
        const q = message?.proposal, echo = message?.echo_req, pass = echo?.passthrough;
        const displayed = message?.passthrough;
        if (message?.msg_type !== 'proposal' || message.error || echo?.proposal !== 1 ||
            typeof q?.id !== 'string' || q.id === '1' || !/^[A-Za-z0-9_+/=.-]{1,256}$/.test(q.id) ||
            typeof pass?.purchase_reference !== 'string' || !pass.purchase_reference ||
            pass.contract_type !== echo.contract_type || displayed?.purchase_reference !== pass.purchase_reference ||
            displayed?.contract_type !== pass.contract_type || echo.currency !== currency ||
            (q.currency !== undefined && q.currency !== currency) || !accountId || !api || !socket ||
            !Number.isSafeInteger(quotedAt)) return null;
        const { proposal, passthrough, req_id, ...parameters } = echo;
        const ask = positiveQuoteNumber(q.ask_price), payout = positiveQuoteNumber(q.payout);
        const order = effectiveQuoteOrder(parameters, ask, payout);
        return Object.freeze({ ...order, payload: Object.freeze({...order.payload,parameters:Object.freeze(order.payload.parameters)}),
            id:q.id, reference:pass.purchase_reference, ask, payout, quotedAt, accountId, currency, api, socket });
    } catch { return null; }
}

export function prepareBotMasterQuote({ observation, tick, currentOrder, accountId, currency, api, socket, now = Date.now() }) {
    if (!observation || observation.accountId !== accountId || observation.currency !== currency ||
        observation.api !== api || observation.socket !== socket || !tick || tick.api !== api || tick.socket !== socket ||
        tick.symbol !== observation.payload.parameters.underlying_symbol ||
        !Number.isSafeInteger(tick.epoch) || tick.epoch < 1 || !Number.isFinite(tick.quote) || tick.quote <= 0 ||
        !Number.isSafeInteger(now) || now < observation.quotedAt || now-observation.quotedAt > 4000 ||
        now < tick.epoch * 1000 || now-tick.epoch*1000 >= 2000 ||
        currentOrder?.buy !== '1' || currentOrder.price !== currentOrder.parameters?.amount) throw unavailableQuote();
    const order = effectiveQuoteOrder(currentOrder.parameters, observation.ask, observation.payout);
    const original = observation.payload.parameters;
    if (order.basis !== observation.basis || order.amount !== observation.amount ||
        order.payload.price !== observation.payload.price ||
        Object.keys(original).length !== Object.keys(order.payload.parameters).length ||
        !Object.keys(original).every(k => original[k] === order.payload.parameters[k])) throw unavailableQuote();
    return {
        payload: order.payload,
        quote: { ask:observation.ask, payout:observation.payout, quotedAt:observation.quotedAt,
            tickEpoch:tick.epoch, spot:tick.quote, ...(order.basis==='payout'?{requestedPayout:order.amount}:{}) },
    };
}

const keyFor = accountId => 'copy-trading:bot-pending:' + encodeURIComponent(accountId);
const unresolved = () => botMasterError('Previous master bot order is unresolved. Check the Deriv account statement before trading again.');
const operationIdValid = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);

export function readBotMasterPending(storage, accountId) {
    try {
        const raw = storage.getItem(keyFor(accountId));
        if (raw === null) return null;
        const record = JSON.parse(raw);
        if (!record || record.accountId !== accountId || !operationIdValid(record.operationId) ||
            !['buying', 'open'].includes(record.status) ||
            (record.status === 'open' && (!brokerId(record.contractId) || !brokerId(record.transactionId)))) throw unresolved();
        normalizeBotMasterPayload(record.payload);
        return record;
    } catch { throw unresolved(); }
}

function writeRecord(storage, record) {
    try {
        storage.setItem(keyFor(record.accountId), JSON.stringify(record));
        if (storage.getItem(keyFor(record.accountId)) !== JSON.stringify(record)) throw unresolved();
    } catch { throw unresolved(); }
}

export function beginBotMasterPurchase(storage, accountId, operationId, payload) {
    if (!operationIdValid(operationId) || readBotMasterPending(storage, accountId)) throw unresolved();
    const record = { accountId, operationId, status: 'buying', payload: normalizeBotMasterPayload(payload) };
    writeRecord(storage, record);
    return record;
}

// Only call when no dispatch occurred locally or the authenticated server
// explicitly confirmed a stale quote and no purchase sent for this operation.
export function clearBotMasterUnsent(storage, record) {
    const pending = readBotMasterPending(storage, record.accountId);
    if (record.status !== 'buying' || pending?.status !== 'buying' || pending.operationId !== record.operationId) return false;
    try {
        storage.removeItem(keyFor(record.accountId));
        return storage.getItem(keyFor(record.accountId)) === null;
    } catch { return false; }
}

export function recordBotMasterReceipt(storage, record, buy) {
    if (readBotMasterPending(storage, record.accountId)?.operationId !== record.operationId ||
        !brokerId(buy?.contract_id) || !brokerId(buy?.transaction_id) || buy.buy_price !== record.payload.price) throw unresolved();
    const confirmed = { ...record, status: 'open', contractId: Number(buy.contract_id), transactionId: Number(buy.transaction_id) };
    writeRecord(storage, confirmed);
    return confirmed;
}

export function matchesBotMasterContract(record, contract) {
    const p = record?.payload?.parameters;
    return record?.status === 'open' && !!p && brokerId(contract?.contract_id) &&
        Number(contract.contract_id) === record.contractId && brokerId(contract.transaction_ids?.buy) &&
        Number(contract.transaction_ids.buy) === record.transactionId && contract.currency === p.currency &&
        finite(contract.buy_price) && Number(contract.buy_price) === p.amount &&
        contract.contract_type === p.contract_type && contract.underlying_symbol === p.underlying_symbol &&
        (!barrierTypes.has(p.contract_type) || String(contract.barrier) === p.barrier);
}

export function isBotMasterSettlement(record, contract) {
    return matchesBotMasterContract(record, contract) && [true, 1, '1'].includes(contract.is_sold) &&
        finite(contract.profit) && finite(contract.sell_price) && brokerId(contract.transaction_ids?.sell) &&
        Math.abs(Number(contract.sell_price) - record.payload.price - Number(contract.profit)) < 0.000001;
}

export function clearBotMasterSettlement(storage, record, contract) {
    if (!isBotMasterSettlement(record, contract) ||
        readBotMasterPending(storage, record.accountId)?.operationId !== record.operationId) return false;
    try {
        storage.removeItem(keyFor(record.accountId));
        return storage.getItem(keyFor(record.accountId)) === null;
    } catch { return false; }
}

// When either mode is enabled, establish the actual account type from Deriv,
// never the login ID prefix/localStorage selection. The ordinary route is
// unchanged for the non-enabled mode or a verified non-master account.
export async function resolveBotMasterRoute({
    broadcast, enabled, realEnabled, accountId, currency, getSessionToken, fetchAccounts, canSend, canReceive,
    resolveRoute = resolveManualPurchaseRoute,
}) {
    const token = getSessionToken();
    if (typeof token !== 'string' || !token || !canSend()) throw botMasterError('Master bot account could not be verified. No purchase sent.');
    let accounts;
    try { accounts = await fetchAccounts(token); } catch { throw botMasterError('Master bot account could not be verified. No purchase sent.'); }
    const matches = Array.isArray(accounts) ? accounts.filter(item => item?.account_id === accountId) : [];
    const account = matches.length === 1 ? matches[0] : null;
    if (!account || (broadcast && broadcast.mode !== account.account_type) || !['demo', 'real'].includes(account.account_type) || account.currency !== currency ||
        !canSend() || getSessionToken() !== token) throw botMasterError('Master bot account could not be verified. No purchase sent.');
    if (!requiresManualMasterRoute({ enabled, realEnabled, simulated: false, mode: account.account_type }))
        return { kind: 'direct', isCurrent: () => canSend() && getSessionToken() === token };
    return resolveRoute({ broadcast, accountId, mode: account.account_type, getSessionToken, canSend, canReceive });
}
