import { requestBulkApi } from '@/pages/bulk-trader/bulk-api-request';
import { matchBotContract, matchClosedBotTrade } from '@/external/bot-skeleton/services/tradeEngine/trade/bot-receipt';

let nextId = 180000000 + Math.floor(Math.random() * 1000000);

// A report outlives the interpreter. Only the original running engine can
// advance its strategy. Restored or stopped runs get a report update only.
export function connectBotReports({ api, account, current, observer, transactions, selected = () => true }) {
    const tracked = new Map();
    let closed = false;
    const active = () => !closed && current();
    const key = id => String(id);
    const stillPending = id => transactions.transactions.some(row =>
        row.data?.contract_id != null && key(row.data.contract_id) === id && !row.data.is_completed);

    function remove(id) {
        clearTimeout(tracked.get(id)?.timer);
        tracked.delete(id);
    }

    // Share a single authenticated history read across pending receipts on
    // this socket. Discard it on completion and never cache another account's data.
    let historyRead;
    function readHistory(canSend) {
        if (!historyRead) {
            historyRead = requestBulkApi({
                api, payload: { profit_table: 1, description: 1, limit: 500 },
                reqId: ++nextId, timeout: 6500, canSend,
            }).then(reply => reply?.profit_table?.transactions).catch(() => undefined)
                .finally(() => { historyRead = undefined; });
        }
        return historyRead;
    }

    // Logout clears session reports. An explicit lookup may show a historical
    // result, but must never add it to the bot's totals or resume a strategy.
    const lookup = async ({ owner, reference, respond }) => {
        const authorized = () => active() && selected() && owner === account;
        if (!authorized() || !/^[1-9]\d{0,15}$/.test(reference) || !Number.isSafeInteger(Number(reference))) return;
        respond({ state: 'loading' });
        const rows = await readHistory(authorized);
        if (!authorized() || !Array.isArray(rows)) return respond({ state: 'unavailable' });
        const matches = rows.filter(row => key(row?.contract_id) === reference || key(row?.transaction_id) === reference);
        if (!matches.length) return respond({ state: 'missing' });
        if (matches.length !== 1) return respond({ state: 'unavailable' });
        const row = matches[0];
        const result = matchClosedBotTrade({
            accountID: account, contract_id: row.contract_id,
            transaction_ids: { buy: row.transaction_id }, buy_price: row.buy_price,
        }, row);
        if (!result) return respond({ state: 'unavailable' });
        respond({ state: 'settled', contractId: result.contract_id, buyId: result.transaction_ids.buy,
            stake: result.buy_price, returned: result.sell_price, profit: result.profit });
    };

    function accept(raw, fromRead = false) {
        if (!active()) return;
        const id = key(raw?.contract_id);
        const item = tracked.get(id);
        if (!item) return;
        if (!stillPending(id)) return remove(id);
        const contract = matchBotContract(item.receipt, raw);
        if (!contract) {
            if ([1, '1', true].includes(raw?.is_sold)) hint(item);
            return;
        }
        const engine = selected() ? item.engine : undefined;
        if (engine && !engine.$scope.stopped && key(engine.contractId) === id) {
            // Master receipts have an additional settlement check and their
            // own status monitor. Never release a master lock from the report.
            if (engine.masterReceipt) return;
            // The interpreter already observes open ticks. Inject only missing
            // results and direct status replies into its normal settlement path.
            if (contract.is_sold || fromRead) engine.acceptOpenContract(contract);
        }
        if (contract.is_sold) {
            remove(id);
            if (stillPending(id)) transactions.pushTransaction({ ...contract, accountID: account });
        } else {
            if (!engine || engine.$scope.stopped) transactions.pushTransaction({ ...contract, accountID: account });
            // Open ticks must never push back an already scheduled check.
            if (item.timer == null && item.attempts < 12) schedule(item, 6000);
        }
        return contract;
    }

    // A sale event accelerates verification, but never settles a trade by itself.
    function hint(item) {
        if (item.saleHint) return;
        item.saleHint = true;
        if (item.attempts >= 12) item.attempts = 11;
        schedule(item, 350);
    }

    function schedule(item, delay) {
        const { id } = item;
        if (item.reading || tracked.get(id) !== item) return;
        clearTimeout(item.timer);
        item.timer = setTimeout(async () => {
            item.timer = undefined;
            if (!active() || !stillPending(id)) return remove(id);
            if (selected() && item.engine?.masterReceipt && !item.engine.$scope.stopped) {
                schedule(item, 6000);
                return;
            }
            const canSend = () => active() && tracked.get(id) === item && stillPending(id);
            if (item.attempts >= 12) {
                transactions.markSettlementDelayed(id);
                return;
            }
            item.reading = true;
            item.attempts++;
            try {
                const response = await requestBulkApi({
                    api, payload: { proposal_open_contract: 1, contract_id: Number(id) },
                    reqId: ++nextId, timeout: 6500, canSend, immediateOnly: true,
                }).catch(() => undefined);
                if (!canSend()) return;
                const raw = response?.proposal_open_contract;
                const result = key(raw?.contract_id) === id && accept(raw, true);
                if (!canSend()) return;
                const uncertain = !result || item.saleHint || Number(result.is_expired) === 1;
                // Also check periodically when the broker keeps returning an
                // old open snapshot. Use bounded retries, even after a reload.
                if (item.manual || (item.attempts === 1 && (uncertain || !item.engine)) ||
                    [3, 6, 12].includes(item.attempts) || (item.saleHint && !item.checkedSale)) {
                    item.manual = false;
                    item.checkedSale = item.saleHint;
                    const rows = await readHistory(canSend);
                    if (!canSend()) return;
                    const row = Array.isArray(rows) && rows.find(r => key(r?.contract_id) === id);
                    const closedTrade = matchClosedBotTrade(item.receipt, row);
                    if (closedTrade) accept(closedTrade, true);
                }
                if (canSend() && ((uncertain && item.attempts >= 2) || item.attempts === 12)) transactions.markSettlementDelayed(id);
            } finally {
                item.reading = false;
                if (canSend()) schedule(item, Math.min(30000, 3000 * item.attempts));
                else if (tracked.get(id) === item) remove(id);
            }
        }, delay);
    }

    function track(receipt, engine) {
        if (!active() || receipt?.accountID !== account || receipt.is_completed ||
            !matchBotContract(receipt, receipt)) return;
        const id = key(receipt.contract_id);
        if (tracked.has(id)) return;
        if (engine) transactions.pushTransaction(receipt);
        if (!stillPending(id)) return;
        const item = { id, receipt, engine, attempts: 0, reading: false };
        tracked.set(id, item);
        schedule(item, engine ? 2500 : 250);
    }

    const onReceipt = ({ receipt, engine, owner }) => {
        if (selected() && owner === api) track(receipt, engine);
    };
    const restore = () => {
        if (!active()) return;
        for (const { data } of transactions.transactions) {
            if (data?.contract_id && !data.is_completed) track(data);
        }
    };
    const retry = id => {
        const item = tracked.get(key(id));
        if (!selected() || !item || !active() || item.reading) return;
        item.manual = true;
        item.attempts = 0;
        schedule(item, 0);
    };
    const listener = api.onMessage().subscribe(event => {
        const data = event?.data ?? event;
        if (!active() || data?.error) return;
        if (data?.msg_type === 'proposal_open_contract' && tracked.has(key(data.proposal_open_contract?.contract_id))) {
            // The normal engine stream gets first refusal, regardless of listener order.
            queueMicrotask(() => accept(data.proposal_open_contract));
        }
        if (data?.msg_type === 'transaction' && data.transaction?.action === 'sell') {
            const item = tracked.get(key(data.transaction.contract_id));
            if (item) hint(item);
        }
    });
    observer.register('bot.receipt', onReceipt);
    observer.register('bot.retry_status', retry);
    observer.register('bot.lookup_closed', lookup);
    restore();
    return () => {
        closed = true;
        listener.unsubscribe();
        observer.unregister('bot.receipt', onReceipt);
        observer.unregister('bot.retry_status', retry);
        observer.unregister('bot.lookup_closed', lookup);
        for (const id of tracked.keys()) remove(id);
    };
}
