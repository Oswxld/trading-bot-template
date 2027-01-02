import { action, computed, makeObservable, observable } from 'mobx';
import { formatDate, isEnded } from '@/components/shared';
import { LogTypes } from '@/external/bot-skeleton';
import { getAdminTestContracts, isAdminTestActive, markAdminTestBotReportCleared } from '@/services/admin-test-kit';
import { ProposalOpenContract } from '@deriv/api-types';
import { TStores } from '@deriv/stores/types';
import { TContractInfo } from '../components/summary/summary-card.types';
import { transaction_elements } from '../constants/transactions';
import { getStoredItemsByKey, setStoredItemsByKey } from '../utils/session-storage';
import RootStore from './root-store';
import { localize } from '@deriv-com/translations';
import { missingReportSpots, openSpotClock, reportSpots, transactionFields } from './bot-report-spots';

type TReportContract = TContractInfo & {
    settlement_delayed?: boolean;
    floating_profit?: number;
    has_update?: boolean;
    report_duration?: number;
    report_unit?: 't' | 's' | 'm' | 'h' | 'd';
};

type Execution = { phase: 'signal' | 'request'; at: number; symbol?: string; type?: string };
type Timing = { run: string; signal?: number; request?: number; confirmed?: number; settled?: number; id?: number };
const elapsed = (start: number | undefined, end: number, label: string) =>
    start != null && end >= start ? ` · ${label} ${Math.round(end - start)} ms` : '';

type TTransaction = {
    type: string;
    data?: string | TReportContract;
};

type TElement = {
    [key: string]: TTransaction[];
};

export default class TransactionsStore {
    root_store: RootStore;
    core: TStores;
    // Run-panel unmount keeps the account-owned report subscription alive.
    disposeReactionsFn = () => undefined;

    constructor(root_store: RootStore, core: TStores) {
        this.root_store = root_store;
        this.core = core;
        this.is_transaction_details_modal_open = false;

        makeObservable(this, {
            elements: observable,
            active_transaction_id: observable,
            is_transaction_details_modal_open: observable,
            transactions: computed,
            latest_bot_contract: computed,
            bot_session_profit: computed,
            active_report_account: computed,
            onBotContractEvent: action.bound,
            pushTransaction: action.bound,
            fillSettledSpots: action.bound,
            markSettlementDelayed: action.bound,
            recoverAdminTestReports: action.bound,
            clear: action.bound,
            recoverPendingContracts: action.bound,
        });
    }
    TRANSACTION_CACHE = 'transaction_cache';

    // Hydrate the account map, not an individual row array before login.
    elements: TElement = getStoredItemsByKey(this.TRANSACTION_CACHE, {});
    active_transaction_id: null | number = null;
    is_transaction_details_modal_open = false;

    // OAuth-backed client state can be populated AFTER a local simulator
    // purchase. In Admin Test Mode the validated local active account is the
    // reporting key; do not rely on the asynchronous OAuth-style client store.
    get active_report_account(): string {
        return (isAdminTestActive()
            ? localStorage.getItem('active_loginid')
            : this.core?.client?.loginid) || '';
    }

    get transactions(): TTransaction[] {
        const account = this.active_report_account;
        return account ? this.elements[account] ?? [] : [];
    }

    // Both tabs follow the same validated receipt. An older trade can
    // settle in place without becoming the current trade again.
    get latest_bot_contract(): TReportContract | undefined {
        const row = this.transactions[0];
        const data = row?.data;
        if (row?.type !== transaction_elements.CONTRACT || !data || typeof data !== 'object' ||
            data.accountID !== this.active_report_account || !data.contract_id || !data.transaction_ids?.buy) return;
        const run = this.root_store.run_panel;
        if (run.is_running && data.run_id !== run.run_id) return;
        return data;
    }

    // Session totals follow the displayed run, even when returning after Stop.
    // Never include an open valuation or another run's historical result.
    get bot_session_profit(): number | undefined {
        const trade = this.latest_bot_contract;
        if (!trade?.run_id || !trade.currency) return;
        let total = 0;
        for (const { type, data } of this.transactions) {
            if (type !== transaction_elements.CONTRACT || !data || typeof data !== 'object' ||
                data.accountID !== trade.accountID || data.run_id !== trade.run_id ||
                data.currency !== trade.currency || !data.is_completed) continue;
            if (data.profit == null || !Number.isFinite(Number(data.profit))) return;
            total += Number(data.profit);
        }
        return total;
    }

    get statistics() {
        let total_runs = 0;
        // Filter out only contract transactions and remove dividers
        const trxs = this.transactions.filter(
            trx => trx.type === transaction_elements.CONTRACT && typeof trx.data === 'object'
        );
        const statistics = trxs.reduce(
            (stats, { data }) => {
                const contract = data as TContractInfo;
                const profit = Number(contract.profit) || 0;
                const is_completed = contract.is_completed || false;
                const buy_price = Number(contract.buy_price) || 0;
                const payout = Number(contract.sell_price ?? contract.payout ?? contract.bid_price ?? 0);

                if (is_completed) {
                    if (profit > 0) {
                        stats.won_contracts += 1;
                        stats.total_payout += payout;
                    } else {
                        stats.lost_contracts += 1;
                    }
                    stats.total_profit += profit;
                    stats.total_stake += buy_price;
                    total_runs += 1;
                }
                return stats;
            },
            {
                lost_contracts: 0,
                number_of_runs: 0,
                total_profit: 0,
                total_payout: 0,
                total_stake: 0,
                won_contracts: 0,
            }
        );
        statistics.number_of_runs = total_runs;
        return statistics;
    }

    toggleTransactionDetailsModal = (is_open: boolean) => {
        this.is_transaction_details_modal_open = is_open;
    };

    onBotContractEvent(data: TContractInfo) {
        const spots = this.pushTransaction(data);
        // Store the accepted report before notifying the detailed card. Preserve
        // the engine's raw P/L and control fields, never feed display dates back.
        if (isAdminTestActive()) this.root_store.summary_card.onBotContractEvent(data);
        else if (spots) this.root_store.summary_card.onBotContractEvent({ ...data, ...spots });
    }

    // Monotonic times are local to this page. A restored contract has no
    // measured latency until we observe another event in the same run.
    private timing = new Map<string, Timing>();

    private journal(account: string, detail: string) {
        try {
            this.root_store.journal?.recordExecution(account, detail);
        } catch { /* A journal failure must not interrupt the trade. */ }
    }

    recordExecution(event: Execution, account: string) {
        const run = this.root_store.run_panel.run_id;
        const previous = this.timing.get(account);
        const timing: Timing = previous?.run === run ? previous : { run };
        const market = [event.symbol, event.type].filter(Boolean).join(' · ');
        if (event.phase === 'signal') {
            timing.signal = event.at;
            timing.request = undefined;
            this.journal(account, `${localize('Signal detected')} · ${market}`);
        } else {
            timing.request = event.at;
            this.journal(account, `${localize('Purchase requested')} · ${market}` +
                elapsed(timing.signal, event.at, localize('From signal')) +
                elapsed(timing.settled, event.at, localize('From last settlement')));
            timing.settled = undefined;
        }
        this.timing.set(account, timing);
    }

    private journalTrade(account: string, trade: TReportContract, prior?: TReportContract) {
        const now = performance.now();
        const previous = this.timing.get(account);
        const timing = previous?.run === trade.run_id ? previous : undefined;
        const id = `#${trade.contract_id}`;
        const currency = trade.currency || '';
        const fields = transactionFields(trade);
        if (!prior) {
            this.journal(account, `${localize('Purchase confirmed')} ${id} · ${localize('Buy ID')} ${trade.transaction_ids?.buy}` +
                ` · ${trade.underlying_symbol || ''} · ${trade.contract_type || ''} · ${localize('Stake')} ${trade.buy_price} ${currency}` +
                elapsed(timing?.request, now, localize('From request')));
            if (timing) {
                timing.id = trade.contract_id;
                timing.confirmed = now;
                timing.request = undefined;
            }
        }
        const confirmed = timing?.id === trade.contract_id ? timing?.confirmed : undefined;
        if (prior?.entry_spot == null && fields.entry != null) {
            this.journal(account, `${localize('Entry confirmed')} ${id} · ${fields.entry}` +
                (fields.entryTime ? ` · ${fields.entryTime}` : '') +
                elapsed(confirmed, now, localize('From purchase confirmation')));
        }
        if (trade.is_completed && !prior?.is_completed) {
            if (timing && timing.id === trade.contract_id) timing.settled = now;
            this.journal(account, `${localize('Settlement confirmed')} ${id}` +
                (trade.transaction_ids?.sell ? ` · ${localize('Sell ID')} ${trade.transaction_ids.sell}` : '') +
                ` · ${localize('Entry')} ${fields.entry ?? '—'} · ${localize('Exit')} ${fields.exit ?? '—'}` +
                (fields.exitTime ? ` · ${fields.exitTime}` : '') +
                ` · ${localize('Payout')} ${trade.sell_price} ${currency} · ${localize('Final P/L')} ${trade.profit} ${currency}` +
                elapsed(confirmed, now, localize('From purchase confirmation')));
        }
    }

    reportsFor(account: string) {
        const store = this;
        return {
            get transactions() { return store.elements[account] ?? []; },
            recordExecution: (event: Execution) => store.recordExecution(event, account),
            pushTransaction: (data: TContractInfo) => store.pushTransaction(data, account),
            fillSettledSpots: (data: TContractInfo) => store.fillSettledSpots(data, account),
            markSettlementDelayed: (id: string) => store.markSettlementDelayed(id, account),
        };
    }

    pushTransaction(data: TContractInfo, current_account = this.active_report_account) {
        const simulated = isAdminTestActive();
        if (!current_account || (!simulated && (data.accountID !== current_account ||
            !data.contract_id || !data.transaction_ids?.buy))) return;
        const is_completed = simulated ? isEnded(data as ProposalOpenContract) : Number(data.is_sold) === 1;
        if (!this.elements[current_account]) this.elements = { ...this.elements, [current_account]: [] };
        const rows = this.elements[current_account];
        const same_contract_index = rows.findIndex(row =>
            row.type === transaction_elements.CONTRACT && typeof row.data === 'object' &&
            (String(row.data.contract_id) === String(data.contract_id) ||
             String(row.data.transaction_ids?.buy) === String(data.transaction_ids?.buy))
        );
        const previous = rows[same_contract_index]?.data;
        const prior = typeof previous === 'object' ? previous : undefined;
        if (prior && (prior.is_completed || String(prior.contract_id) !== String(data.contract_id) ||
            String(prior.transaction_ids?.buy) !== String(data.transaction_ids?.buy))) return;

        // A late status read may contain an earlier tick than the live feed.
        // Final settlement always wins, even if it has no spot timestamp.
        const clock = openSpotClock(data.current_spot_time, prior?.current_spot_time);
        if (!is_completed && clock.stale) return;

        const formatTime = (value: string | number | undefined) =>
            value ? formatDate(value, 'YYYY-M-D HH:mm:ss [GMT]') : undefined;
        // Keep floating P/L separate from the settled totals and never
        // interpret a receipt without a broker valuation as a zero return.
        const rawProfit: unknown = data.profit;
        const floating = (typeof rawProfit === 'number' ||
            (typeof rawProfit === 'string' && rawProfit.trim() !== '')) && Number.isFinite(Number(rawProfit))
            ? Number(rawProfit) : undefined;
        const spots = reportSpots(data, prior);
        const contract = {
            ...prior,
            ...data,
            ...(!is_completed && { current_spot_time: clock.time }),
            is_completed,
            // A late open frame must not hide the manual recovery action.
            settlement_delayed: !is_completed && !!prior?.settlement_delayed,
            has_update: !!prior || is_completed || data.current_spot != null || floating != null,
            floating_profit: is_completed ? undefined : floating,
            run_id: prior?.run_id ?? this.root_store.run_panel.run_id,
            date_start: formatTime(data.date_start) ?? prior?.date_start,
            ...spots,
            entry_tick_time: formatTime(spots.entry_spot_time) ?? prior?.entry_tick_time,
            exit_tick_time: formatTime(spots.exit_spot_time) ?? prior?.exit_tick_time,
            profit: is_completed ? data.profit : 0,
        };

        if (same_contract_index === -1) {
            // Render a divider if the "run_id" for this contract is different.
            if (this.elements[current_account]?.length > 0) {
                const temp_contract = this.elements[current_account]?.[0];
                const is_contract = temp_contract.type === transaction_elements.CONTRACT;
                const is_new_run =
                    is_contract &&
                    typeof temp_contract.data === 'object' &&
                    contract.run_id !== temp_contract?.data?.run_id;

                if (is_new_run) {
                    this.elements[current_account]?.unshift({
                        type: transaction_elements.DIVIDER,
                        data: contract.run_id,
                    });
                }
            }

            this.elements[current_account]?.unshift({
                type: transaction_elements.CONTRACT,
                data: contract,
            });
        } else {
            // If data belongs to existing contract in memory, update it.
            this.elements[current_account]?.splice(same_contract_index, 1, {
                type: transaction_elements.CONTRACT,
                data: contract,
            });
        }

        // Save the first confirmed entry across a refresh without writing
        // session storage for every live change in price or floating P/L.
        this.elements = { ...this.elements };
        const firstEntry = prior?.entry_spot == null && spots.entry_spot != null;
        const firstEntryTime = prior?.entry_spot_time == null && spots.entry_spot_time != null;
        if (!simulated && (!prior || is_completed || firstEntry)) this.journalTrade(current_account, contract, prior);
        if (!prior || is_completed || firstEntry || firstEntryTime) this.persist(current_account);
        return spots;
    }

    // Late details never replay the settlement or advance the strategy.
    fillSettledSpots(data: TContractInfo, account = this.active_report_account) {
        if (!account || isAdminTestActive() || data.accountID !== account || !data.contract_id ||
            !data.transaction_ids?.buy || Number(data.is_sold) !== 1) return;
        const row = this.elements[account]?.find(item => typeof item.data === 'object' &&
            String(item.data.contract_id) === String(data.contract_id));
        const prior = row?.data;
        if (!row || !prior || typeof prior !== 'object' || !prior.is_completed || prior.accountID !== account ||
            String(prior.transaction_ids?.buy) !== String(data.transaction_ids.buy)) return;
        const spots = missingReportSpots(prior, data);
        if (!spots) return;
        const displayTime = (seconds?: number) => seconds ? formatDate(seconds, 'YYYY-M-D HH:mm:ss [GMT]') : undefined;
        row.data = {
            ...prior,
            ...spots,
            entry_tick_time: prior.entry_tick_time ?? displayTime(spots.entry_spot_time),
            exit_tick_time: prior.exit_tick_time ?? displayTime(spots.exit_spot_time),
        };
        this.elements = { ...this.elements };
        this.persist(account);
        const fields = transactionFields(row.data);
        this.journal(account, `${localize('Trade details recovered')} #${prior.contract_id} · ` +
            `${localize('Entry')} ${fields.entry ?? '—'} ${fields.entryTime} · ${localize('Exit')} ${fields.exit ?? '—'} ${fields.exitTime}`);
    }

    private persist(account: string) {
        const cached = getStoredItemsByKey(this.TRANSACTION_CACHE, {});
        cached[account] = (this.elements[account] ?? []).slice(0, 5000);
        setStoredItemsByKey(this.TRANSACTION_CACHE, cached);
    }

    markSettlementDelayed(id: string, account = this.active_report_account) {
        const row = this.elements[account]?.find(item => typeof item.data === 'object' &&
            String(item.data.contract_id) === id);
        if (row && typeof row.data === 'object' && !row.data.is_completed && !row.data.settlement_delayed) {
            this.journal(account, `${localize('Settlement delayed')} #${id}`);
            row.data = { ...row.data, settlement_delayed: true };
            this.elements = { ...this.elements };
        }
    }

    clear() {
        const account = this.active_report_account;
        if (account) {
            this.timing.delete(account);
            if (isAdminTestActive()) markAdminTestBotReportCleared(account);
            this.elements = { ...this.elements, [account]: [] };
            this.persist(account);
        }
        this.is_transaction_details_modal_open = false;
    }

    recoverAdminTestReports() {
        if (!isAdminTestActive()) return;
        const account = this.active_report_account;
        if (!account || localStorage.getItem('active_loginid') !== account) return;
        const paperContracts = getAdminTestContracts(account, {
            source: 'bot_builder', sinceReportReset: true,
        });

        for (const contract of paperContracts) {
            const previous = (this.elements[account] || []).find(row =>
                row.type === transaction_elements.CONTRACT &&
                typeof row.data === 'object' &&
                row.data?.transaction_ids?.buy === contract.transaction_ids?.buy
            );
            const wasCompleted = previous && typeof previous.data === 'object'
                ? Boolean(previous.data.is_completed) : false;

            if (!previous || (contract.is_sold && !wasCompleted)) {
                this.pushTransaction(contract as TContractInfo);
                // A settlement missed while Bot Builder was unmounted needs
                // a corresponding journal result. Avoid duplicates if the
                // normal engine already processed the completed contract.
                if (contract.is_sold && !wasCompleted) {
                    if (!previous) {
                        this.root_store.journal?.onLogSuccess({
                            log_type: LogTypes.PURCHASE,
                            extra: {
                                currency: contract.currency,
                                transaction_id: contract.transaction_ids.buy,
                            } as any,
                        });
                    }
                    this.root_store.journal?.onLogSuccess({
                        log_type: Number(contract.profit) > 0 ? LogTypes.PROFIT : LogTypes.LOST,
                        extra: { currency: contract.currency, profit: contract.profit },
                    });
                }
            }
        }
    }

    recoverPendingContracts() {
        // Live recovery is owned by the account connection, even with the drawer closed.
        if (isAdminTestActive()) this.recoverAdminTestReports();
    }
}
