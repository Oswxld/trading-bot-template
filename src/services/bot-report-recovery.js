import { missingReportSpots, reportSpots } from '@/stores/bot-report-spots';
import { requestBulkApi } from '@/pages/bulk-trader/bulk-api-request';
import { matchBotContract, matchClosedBotTrade, matchesSettledReport } from '@/external/bot-skeleton/services/tradeEngine/trade/bot-receipt';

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

    // Price reads never own an interpreter. Drain one queue per connection
    // so a burst of settlements or a reload cannot flood the request budget.
    const prices = new Map();
    let priceTimer, readingPrice = false;
    const completed = id => transactions.transactions.find(({ data }) =>
        data?.accountID === account && data.is_completed && key(data.contract_id) === id)?.data;
    const missing = row => row && (row.entry_spot == null || row.exit_spot == null);

    function dropPrice(id) {
        prices.delete(id);
        if (!prices.size) {
            clearTimeout(priceTimer);
            priceTimer = undefined;
        }
    }

    function fillPrices(frame) {
        if (!active()) return;
        const id = key(frame?.contract_id);
        const row = completed(id);
        if (!matchesSettledReport(row, frame)) return;
        transactions.fillSettledSpots({ ...frame, accountID: account });
        if (!missing(completed(id))) dropPrice(id);
    }

    function schedulePrice(delay) {
        if (!active() || readingPrice || priceTimer != null || !prices.size) return;
        priceTimer = setTimeout(async () => {
            priceTimer = undefined;
            if (!active() || !prices.size) return;
            const [id, job] = prices.entries().next().value;
            const canSend = () => {
                if (!active() || prices.get(id) !== job) return false;
                const row = completed(id);
                return !!missing(row) && key(row.transaction_ids?.buy) === job.buy;
            };
            readingPrice = true;
            try {
                if (!canSend()) return;
                const reply = await requestBulkApi({
                    api, payload: { proposal_open_contract: 1, contract_id: Number(id) },
                    reqId: ++nextId, timeout: 6500, canSend, immediateOnly: true,
                }).catch(() => undefined);
                const frame = reply?.proposal_open_contract;
                if (canSend() && key(frame?.contract_id) === id) fillPrices(frame);
            } finally {
                readingPrice = false;
                const retryPrice = canSend() && ++job.attempts < 2;
                prices.delete(id);
                if (retryPrice) prices.set(id, job);
                schedulePrice(prices.size === 1 && retryPrice ? 5000 : 1500);
            }
        }, delay);
    }

    function queuePrice(row) {
        if (!active() || row?.accountID !== account || !row.is_completed || !missing(row) ||
            !row.contract_id || !row.transaction_ids?.buy || !Number.isSafeInteger(Number(row.contract_id)) ||
            Number(row.contract_id) <= 0 || prices.size >= 8) return;
        const id = key(row.contract_id);
        if (!prices.has(id)) prices.set(id, { buy: key(row.transaction_ids.buy), attempts: 0 });
        schedulePrice(1500);
    }

    function remove(id) {
        const item = tracked.get(id);
        clearTimeout(item?.timer);
        if (!tracked.delete(id) || !active() || !completed(id)) return;
        if (item.historyPrices) fillPrices(item.historyPrices);
        if (item.priceCandidate) fillPrices(item.priceCandidate);
        queuePrice(completed(id));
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
            if ([1, '1', true].includes(raw?.is_sold)) {
                // Recheck against the confirmed result before using any prices.
                if (key(raw.transaction_ids?.buy) === key(item.receipt.transaction_ids.buy)) item.priceCandidate = raw;
                hint(item);
            }
            return;
        }
        const engine = selected() ? item.engine : undefined;
        if (engine && !engine.$scope.stopped && key(engine.contractId) === id) {
            // Master receipts have an additional settlement check and their
            // own status monitor. Never release a master lock from the report.
            if (engine.masterReceipt) return;
            // The interpreter already observes open ticks. Inject only missing
            // results and direct status replies into its normal settlement path.
            if (contract.is_sold && (item.historyPrices || item.priceCandidate)) {
                // Only include prices available at settlement. Never rerun
                // Blockly when a later report-only lookup finds a price.
                const settled = { ...contract, accountID: account, is_completed: true };
                let spots = reportSpots(contract);
                for (const source of [item.historyPrices, item.priceCandidate]) {
                    if (matchesSettledReport(settled, source)) spots = missingReportSpots(spots, source) ?? spots;
                }
                engine.acceptOpenContract(contract, spots);
            } else if (contract.is_sold || fromRead) engine.acceptOpenContract(contract);
        }
        if (contract.is_sold) {
            if (stillPending(id)) transactions.pushTransaction({ ...contract, accountID: account });
            remove(id);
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
                    if (closedTrade) {
                        // Keep the original history row separate from the settlement.
                        item.historyPrices = { ...row, ...closedTrade };
                        accept(closedTrade, true);
                    }
                }
                if (canSend() && ((uncertain && item.attempts >= 2) || item.attempts === 12)) transactions.markSettlementDelayed(id);
            } finally {
                item.reading = false;
                if (canSend()) schedule(item, Math.min(30000, 3000 * item.attempts));
                else if (tracked.get(id) === item) remove(id);
            }
        }, delay);
    }

    function track(receipt, engine, reportOnly = false) {
        if (!active() || receipt?.accountID !== account || receipt.is_completed ||
            !matchBotContract(receipt, receipt)) return;
        const id = key(receipt.contract_id);
        if (tracked.has(id)) return;
        if (engine || reportOnly) transactions.pushTransaction(receipt);
        if (!stillPending(id)) return;
        const item = { id, receipt, engine, attempts: 0, reading: false };
        tracked.set(id, item);
        schedule(item, engine ? 2500 : 250);
    }

    const onReceipt = ({ receipt, engine, owner, reportOnly, early }) => {
        if (owner !== api || (!selected() && !reportOnly)) return;
        track(receipt, engine, reportOnly);
        if (!early?.length) return;
        const id = key(receipt?.contract_id);
        const item = tracked.get(id);
        if (!item || item.receipt !== receipt) return;
        // Purchase emits the receipt before assigning engine.contractId and
        // dispatching purchaseSuccessful. Replay only after both have run.
        queueMicrotask(() => {
            if (!active() || tracked.get(id) !== item) return;
            for (const frame of early) {
                if (key(frame.contract_id) !== id ||
                    key(frame.transaction_ids?.buy) !== key(receipt.transaction_ids.buy)) continue;
                if (completed(id)) {
                    fillPrices(frame);
                } else if (tracked.get(id) === item && stillPending(id)) {
                    if (engine?.masterReceipt && !engine.$scope.stopped && selected()) {
                        // Only the master engine can validate and release its own lock.
                        if (key(engine.contractId) === id) engine.acceptOpenContract(frame);
                    } else {
                        accept(frame, true);
                    }
                }
            }
            if (tracked.get(id) === item && !stillPending(id)) remove(id);
        });
    };
    const restore = () => {
        if (!active()) return;
        for (const { data } of transactions.transactions) {
            if (data?.contract_id && !data.is_completed) track(data);
            else if (prices.size < 3) queuePrice(data);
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
        if (data?.msg_type === 'proposal_open_contract') {
            const frame = data.proposal_open_contract;
            const id = key(frame?.contract_id);
            if (!tracked.has(id) && ![true, 1, '1'].includes(frame?.is_sold)) return;
            // The normal engine stream gets first refusal, regardless of listener order.
            queueMicrotask(() => {
                if (!active()) return;
                if (tracked.has(id)) accept(frame);
                else fillPrices(frame);
            });
        }
        if (data?.msg_type === 'transaction' && data.transaction?.action === 'sell') {
            const item = tracked.get(key(data.transaction.contract_id));
            if (item) hint(item);
        }
    });
    const onExecution = event => {
        if (active() && event.owner === api && event.account === account)
            transactions.recordExecution?.(event, account);
    };
    observer.register('bot.execution', onExecution);
    observer.register('bot.receipt', onReceipt);
    observer.register('bot.retry_status', retry);
    observer.register('bot.lookup_closed', lookup);
    restore();
    return () => {
        closed = true;
        clearTimeout(priceTimer);
        prices.clear();
        listener.unsubscribe();
        observer.unregister('bot.execution', onExecution);
        observer.unregister('bot.receipt', onReceipt);
        observer.unregister('bot.retry_status', retry);
        observer.unregister('bot.lookup_closed', lookup);
        for (const id of tracked.keys()) remove(id);
    };
}
