// The first record acknowledges only an authenticated, correlated master buy.
// Keep the original handler alive through follower processing and DB cleanup.
// Accepting a stream never changes permission, purchase or retry decisions.
const format = 'application/x-ndjson';
const encode = value => new TextEncoder().encode(JSON.stringify(value) + '\n');
const brokerId = id => typeof id === 'string' && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id));

function masterRecord(order, receipt, payout) {
    const { accountId, accountType, expectedCurrency, operationId, stakeMinor } = order;
    const hint = receipt?.hint;
    if (receipt?.transportCorrelated !== true || receipt.accountType !== accountType ||
        hint?.accountId !== accountId || hint.currency !== expectedCurrency || hint.buyPrice !== stakeMinor / 100 ||
        !brokerId(hint.contractId) || !brokerId(hint.transactionId)) return null;
    return {
        type: 'master_receipt', success: true, operationId, accountId, accountType,
        currency: expectedCurrency, buyPrice: hint.buyPrice, contractId: hint.contractId, transactionId: hint.transactionId,
        ...(Number.isFinite(payout) ? { buyPayout: payout } : {}),
        purchaseResponseCorrelated: true, brokerContractVerified: false,
        copyExecutionAuthorized: false, retryAllowed: false,
    };
}

async function copyRecord(response, operationId) {
    const result = await response.json();
    const copy = result.realCopy ?? result.demoCopy;
    if (!response.ok || !result.success || result.operationId !== operationId || !copy) throw Error('COPY_UNCONFIRMED');
    const counts = {};
    for (const field of ['confirmed', 'settled', 'skipped', 'reservedUnresolved', 'bulkRequests']) {
        if (Number.isSafeInteger(copy[field]) && copy[field] >= 0) counts[field] = copy[field];
    }
    return { type: 'copy_result', operationId, state: copy.state, ...counts,
        brokerContractVerified: result.brokerContractVerified === true, retryAllowed: false };
}

export function withMasterReceipt(handle) {
    return request => {
        if (request.headers.get('accept') !== format || !request.headers.has('x-broadcast-revision')) return handle(request);
        const early = Promise.withResolvers();
        let writer, operationId;
        const forOrder = order => (receipt, payout) => {
            if (writer) return;
            const record = masterRecord(order, receipt, payout);
            if (!record) return;
            // The stream remains open until the original handler settles. A
            // disconnect only detaches the writer, never restarts the order.
            const body = new ReadableStream({
                start(controller) { controller.enqueue(encode(record)); writer = controller; },
                cancel() { writer = null; },
            });
            operationId = order.operationId;
            early.resolve(new Response(body, { headers: {
                'Content-Type': format + '; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
                'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
            } }));
        };
        const finished = handle(request, forOrder);
        // Pre-purchase failures and legacy paths keep their normal JSON/status.
        async function finish(response) {
            if (!writer) return;
            let record;
            try { record = await copyRecord(response, operationId); }
            catch { record = { type: 'copy_result', operationId, state: 'outcome_unknown', retryAllowed: false }; }
            if (writer) { writer.enqueue(encode(record)); writer.close(); }
        }
        void finished.then(finish, () => finish(null)).catch(() => writer?.error());
        return Promise.race([early.promise, finished]);
    };
}
