import { requestBulkApi } from '@/pages/bulk-trader/bulk-api-request';
import { matchBotContract } from '@/external/bot-skeleton/services/tradeEngine/trade/bot-receipt';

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

    function accept(raw, fromRead = false) {
        if (!active()) return;
        const id = key(raw?.contract_id);
        const item = tracked.get(id);
        if (!item) return;
        if (!stillPending(id)) return remove(id);
        const contract = matchBotContract(item.receipt, raw);
        if (!contract) return;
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
            schedule(item, 6000);
        }
    }

    function schedule(item, delay) {
        const { id } = item;
        if (item.reading || tracked.get(id) !== item) return;
        clearTimeout(item.timer);
        item.timer = setTimeout(async () => {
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
                    reqId: ++nextId, timeout: 6500, canSend,
                });
                if (canSend()) accept(response?.proposal_open_contract, true);
            } catch {
                // A missing status reply never implies a loss or permits another buy.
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
            if (item) schedule(item, 350);
        }
    });
    observer.register('bot.receipt', onReceipt);
    observer.register('bot.retry_status', retry);
    restore();
    return () => {
        closed = true;
        listener.unsubscribe();
        observer.unregister('bot.receipt', onReceipt);
        observer.unregister('bot.retry_status', retry);
        for (const id of tracked.keys()) remove(id);
    };
}
