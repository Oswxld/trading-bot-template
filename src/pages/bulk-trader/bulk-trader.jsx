import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { api_base } from '@/external/bot-skeleton';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { isAdminTestActive, isAdminTestTransportReady, isAdminTestSessionReady } from '@/services/admin-test-kit';
import { checkRealExposure, identifyBulkAccount } from './bulk-account-safety';
import { tradingCapacityWaitMs, isTradingRateLimitError } from '@/services/trading-request-budget';
import { useStore } from '@/hooks/useStore';
import {
    createEarlySettlementBuffer,
    isVerifiedSettlement,
    mergeContractSettlement,
} from './bulk-contract-monitor';
import {
    acquireBulkRun,
    classifyBulkFailure,
    releaseBulkRun,
} from './bulk-request-safety';
import { requestBulkApi } from './bulk-api-request';
import { makePendingBulkRecord, recoverInterruptedBulkRecords, upsertBulkRecord } from './bulk-trade-records';
import { MAX_BULK_TRADES, PURCHASE_REQUEST_BUDGET, QUOTE_TTL_MS, isSameTickMarket, validBulkSettings,
    eligibleWave, pairedCapacity, cooldownDelay, safeRateRejection, freshTick, waitForFreshDispatchTick } from './bulk-session-policy';
import BulkReports from './bulk-reports';
import { getRecentTickOutcome } from './recent-tick-outcomes';
import './bulk-trader.scss';

/**
 * Single-account bulk trader for the selected practice or real account.
 * Never silently switch accounts or infer account type from login ID.
 * Unlike Deriv's REST multi-account bulk endpoint, each purchase is a separate
 * proposal+buy on the existing active-account WebSocket connection.
 */
const DEFAULT_MARKETS = [
    { value: 'R_100', label: 'Volatility 100 Index', pipSize: 2 },
    { value: 'R_75', label: 'Volatility 75 Index', pipSize: 2 },
    { value: 'R_50', label: 'Volatility 50 Index', pipSize: 2 },
    { value: 'R_25', label: 'Volatility 25 Index', pipSize: 2 },
    { value: 'R_10', label: 'Volatility 10 Index', pipSize: 2 },
    { value: '1HZ100V', label: 'Volatility 100 (1s) Index', pipSize: 2 },
    { value: '1HZ75V', label: 'Volatility 75 (1s) Index', pipSize: 2 },
    { value: '1HZ50V', label: 'Volatility 50 (1s) Index', pipSize: 2 },
    { value: '1HZ25V', label: 'Volatility 25 (1s) Index', pipSize: 2 },
    { value: '1HZ10V', label: 'Volatility 10 (1s) Index', pipSize: 2 },
];
const TRADE_TYPES = [
    { value: 'MATCH_DIFF', label: 'Matches/Differs', actions: [['DIGITDIFF', 'Differs'], ['DIGITMATCH', 'Matches']] },
    { value: 'OVER_UNDER', label: 'Over/Under', actions: [['DIGITUNDER', 'Under'], ['DIGITOVER', 'Over']] },
    { value: 'EVEN_ODD', label: 'Even/Odd', actions: [['DIGITEVEN', 'Even'], ['DIGITODD', 'Odd']] },
    { value: 'RISE_FALL', label: 'Rise/Fall', actions: [['PUT', 'Fall'], ['CALL', 'Rise']] },
];
const NEEDS_DIGIT = new Set(['DIGITDIFF', 'DIGITMATCH', 'DIGITOVER', 'DIGITUNDER']);
const MAX_TRADES = MAX_BULK_TRADES;
const REPORT_LIMIT = 5000;
let nextRequestId = Math.floor(Math.random() * 10000000) + 50000000;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const messageFor = e => e?.message || e?.error?.message || 'The trading request was rejected.';
const digitsFrom = (price, pipSize = 2) => {
    const number = Number(price);
    if (!Number.isFinite(number)) return null;
    const decimals = Number.isInteger(Number(pipSize)) ? Math.max(0, Math.min(8, Number(pipSize))) : 2;
    return Number(number.toFixed(decimals).slice(-1));
};
const fromStorage = (accountId, type, recoverInterrupted = false) => {
    if (!accountId) return [];
    try {
        const result = JSON.parse(sessionStorage.getItem(`bulk-trader:${type}:${accountId}`) || '[]');
        const rows = Array.isArray(result) ? result.slice(0, type === 'records' ? REPORT_LIMIT : 300) : [];
        return recoverInterrupted && type === 'records'
            ? recoverInterruptedBulkRecords(rows)
            : rows;
    } catch { return []; }
};
const marketOrder = item => {
    if (/^Volatility 100 Index$/i.test(item.label)) return -1000;
    if (/^Volatility/i.test(item.label)) return 0;
    if (/Step/i.test(item.label)) return 1000;
    return 2000;
};

// Keep a single, monotonically increasing req_id sequence shared with other
// subscriptions in this tab. The request helper is independently testable.
const request = (api, payload, timeout = 15000, canSend = () => true, onThrottle) =>
    requestBulkApi({
        api, payload, timeout, canSend, onThrottle,
        reqId: ++nextRequestId,
    });

const BulkTrader = observer(() => {
    const { client } = useStore();
    const [market, setMarket] = useState('R_100');
    const [markets, setMarkets] = useState(DEFAULT_MARKETS);
    const [availableContracts, setAvailableContracts] = useState(null);
    const [tradeType, setTradeType] = useState('MATCH_DIFF');
    const [prediction, setPrediction] = useState('5');
    const [sampleSize, setSampleSize] = useState('1000');
    const [duration, setDuration] = useState('1');
    const [stake, setStake] = useState('0.50');
    const [quantity, setQuantity] = useState('1');
    const [batchSize, setBatchSize] = useState('1');
    const [maxOpen, setMaxOpen] = useState('10');
    const [execution, setExecution] = useState('concurrent');
    const [batchExecution, setBatchExecution] = useState('continuous');
    const [repetition, setRepetition] = useState('single');
    const [stopLoss, setStopLoss] = useState('10');
    const [takeProfit, setTakeProfit] = useState('');
    const [cooldownSeconds, setCooldownSeconds] = useState(0);
    const [batchNumber, setBatchNumber] = useState(0);
    const [runProfit, setRunProfit] = useState(0);
    const [ticks, setTicks] = useState([]);
    const [currentPrice, setCurrentPrice] = useState('—');
    const [marketError, setMarketError] = useState('');
    const [status, setStatus] = useState('idle');
    // Show reports by default on larger screens; keep the entire trade form
    // visible initially on phones. The visible button toggles either way.
    const [reportsOpen, setReportsOpen] = useState(() => window.innerWidth >= 1024);
    const [message, setMessage] = useState('');
    const [isPreflighting, setIsPreflighting] = useState(false);
    const [refreshedAccounts, setRefreshedAccounts] = useState(null);
    const [progress, setProgress] = useState(0);
    const [inFlight, setInFlight] = useState(0);

    // The session contains bulk records per *account* so tab navigation never
    // mixes contract history between users and does not wipe completed results.
    const activeAccountId = client?.loginid || localStorage.getItem('active_loginid') || '';
    // Prefer the OAuth account list, but recover from incomplete sessionStorage.
    // The authenticated WebSocket is the source of truth for demo fallback;
    // a login-ID prefix alone must never authorize a purchase.
    const accounts = refreshedAccounts || DerivWSAccountsService.getStoredAccounts() || [];
    const account = accounts.find(item => item.account_id === activeAccountId);
    const liveAccount = api_base.account_info;
    const socketMatches = Boolean(
        api_base.is_authorized &&
        api_base.account_id === activeAccountId &&
        liveAccount?.loginid === activeAccountId &&
        api_base.api?.connection?.readyState === 1
    );
    const currency = account?.currency ||
        (socketMatches ? liveAccount?.currency : null) || client?.currency || 'USD';
    const accountMode = identifyBulkAccount(account, activeAccountId, {
        liveAccount, socketAuthorized: socketMatches,
        clientAccount: client?.accounts?.[activeAccountId],
    });
    const isSimulated = isAdminTestActive();
    const isReal = accountMode === 'real';
    const accountLabel = isSimulated
        ? (isReal ? 'SIMULATED REAL ACCOUNT' : accountMode === 'demo' ? 'SIMULATED DEMO ACCOUNT' : 'Select an account')
        : (isReal ? 'REAL ACCOUNT' : accountMode === 'demo' ? 'Practice account' : 'Select an account');
    const [reportAccount, setReportAccount] = useState(activeAccountId);
    const [records, setRecords] = useState(() => fromStorage(activeAccountId, 'records', true));
    const [journal, setJournal] = useState(() => fromStorage(activeAccountId, 'journal'));
    const recordsRef = useRef(records);
    // Use the rendered account, not just localStorage, before updating visible
    // reports: switching accounts can leave an older batch in flight.
    const activeAccountRef = useRef(activeAccountId);
    activeAccountRef.current = activeAccountId;
    const runRef = useRef(false);
    const latestTickRef = useRef(null);
    const marketRef = useRef(market);
    marketRef.current = market;
    const sessionPrefixRef = useRef('');
    const activeCooldownUntil = useRef(0);
    const preflightRef = useRef(false);
    const stopRef = useRef(false);
    const mountedRef = useRef(true);
    const settlementTimersRef = useRef(new Set());
    const earlySettlementsRef = useRef(null);
    if (!earlySettlementsRef.current) earlySettlementsRef.current = createEarlySettlementBuffer({ maxEntries: MAX_TRADES });

    // If OAuth completed but the stored list was lost/stale, re-fetch it.
    // This is especially important for real accounts: never guess real-money
    // permissions from an account ID or a locally cached display balance.
    useEffect(() => {
        if (isAdminTestActive() || !activeAccountId || accountMode !== 'unavailable' || !client?.is_logged_in) return;
        const accessToken = OAuthTokenExchangeService.getAccessToken();
        if (!accessToken) return;
        let cancelled = false;
        DerivWSAccountsService.fetchAccountsList(accessToken)
            .then(rows => { if (!cancelled && Array.isArray(rows)) setRefreshedAccounts(rows); })
            .catch(() => { /* The button will explain that verification is unavailable. */ });
        return () => { cancelled = true; };
    }, [activeAccountId, accountMode, client?.is_logged_in]);

    const clearSettlementTimers = () => {
        settlementTimersRef.current.forEach(timer => clearTimeout(timer));
        settlementTimersRef.current.clear();
    };

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            stopRef.current = true;
            clearSettlementTimers();
            earlySettlementsRef.current.clear();
        };
    }, []);

    useEffect(() => {
        // Never let a timer or buffered event from account A update account B.
        clearSettlementTimers();
        earlySettlementsRef.current.clear();
        stopRef.current = true;
        if (runRef.current) {
            setStatus('stopped');
            setMessage('Account changed. No new bulk orders will be submitted; earlier requests may still confirm on the previous account.');
            setInFlight(0);
        }
        sessionPrefixRef.current = '';
        setRunProfit(0);
        setBatchNumber(0);
        setCooldownSeconds(0);
        recordsRef.current = fromStorage(activeAccountId, 'records', true);
        setRecords(recordsRef.current);
        setJournal(fromStorage(activeAccountId, 'journal'));
        setReportAccount(activeAccountId);
    }, [activeAccountId]);

    useEffect(() => {
        if (reportAccount !== activeAccountId || !activeAccountId) return;
        try { sessionStorage.setItem(`bulk-trader:records:${reportAccount}`, JSON.stringify(records.slice(0, REPORT_LIMIT))); }
        catch { /* storage disabled or full */ }
    }, [records, reportAccount, activeAccountId]);

    useEffect(() => {
        if (reportAccount !== activeAccountId || !activeAccountId) return;
        try { sessionStorage.setItem(`bulk-trader:journal:${reportAccount}`, JSON.stringify(journal.slice(0, 300))); }
        catch { /* storage disabled or full */ }
    }, [journal, reportAccount, activeAccountId]);

    const log = text => {
        if (!mountedRef.current) return;
        setJournal(previous => [{ id: ++nextRequestId, timestamp: Date.now(), message: text }, ...previous].slice(0, 300));
    };
    const applyContractUpdate = contract => {
        if (!contract?.contract_id || !mountedRef.current) return;
        const contractId = String(contract.contract_id);
        const old = recordsRef.current.find(item => item.contractId === contractId);
        if (!old) {
            // One-tick contracts can settle on the shared stream before the
            // buy response yields its contract_id. Cache only actual closed
            // results while a bulk run is active; never infer a win or loss.
            if (runRef.current && isVerifiedSettlement(contract)) {
                earlySettlementsRef.current.remember(contract);
            }
            return;
        }

        const update = mergeContractSettlement(old, contract);
        if (JSON.stringify(update) === JSON.stringify(old)) return;
        recordsRef.current = recordsRef.current.map(item =>
            item.contractId === contractId ? update : item
        );
        setRecords(recordsRef.current);
        if (sessionPrefixRef.current && old.localId?.startsWith(sessionPrefixRef.current)) {
            setRunProfit(recordsRef.current.filter(r => r.localId?.startsWith(sessionPrefixRef.current) && ['won','lost'].includes(r.status))
                .reduce((sum,r) => sum + Number(r.profit || 0), 0));
        }
        if (update.status !== old.status && ['won', 'lost'].includes(update.status)) {
            log(`Contract ${contractId} settled ${update.status.toUpperCase()}: ${update.profit >= 0 ? '+' : ''}${update.profit.toFixed(2)} ${currency}.`);
        }
    };

    // APIBase owns the authenticated proposal_open_contract stream with
    // subscribe: 1 (without contract_id: this streams all open contracts).
    // Reuse it; do not open another stream for each bulk purchase.
    //
    // Rebind our listener on WebSocket replacement. The trading socket can
    // reconnect without activeAccountId changing; the previous listener would
    // otherwise remain attached to the dead connection.
    useEffect(() => {
        if (!activeAccountId || accountMode === 'unavailable') return undefined;
        let stopped = false;
        let observedApi = null;
        let listener = null;
        let socketGeneration = 0;

        const validSocket = api => !stopped && mountedRef.current &&
            activeAccountRef.current === activeAccountId &&
            api_base.api === api && api_base.account_id === activeAccountId &&
            api?.connection?.readyState === 1;

        // When returning to this tab or reconnecting, reconcile saved records
        // that still appear open. Skip anything settled by the live stream
        // before its recovery request starts; never guess an outcome.
        const recoverUnsettled = async (api, generation) => {
            const canObserve = () => validSocket(api) && observedApi === api &&
                socketGeneration === generation;
            const pendingIds = recordsRef.current
                .filter(item => item.contractId && item.status === 'open')
                .map(item => String(item.contractId));

            for (const contractId of pendingIds) {
                if (!canObserve()) return;
                if (!recordsRef.current.some(item =>
                    item.contractId === contractId && item.status === 'open'
                )) continue;
                try {
                    const data = await request(
                        api,
                        { proposal_open_contract: 1, contract_id: Number(contractId) },
                        12000,
                        canObserve
                    );
                    if (canObserve()) applyContractUpdate(data.proposal_open_contract);
                } catch {
                    // Keep it open, not fabricated as lost. The live stream
                    // or a later session may still deliver a final status.
                }
                if (canObserve()) await delay(120);
            }
        };

        const watchSocket = () => {
            const api = api_base.api;
            if (!validSocket(api)) {
                if (observedApi) {
                    listener?.unsubscribe?.();
                    listener = null;
                    observedApi = null;
                    socketGeneration++;
                }
                return;
            }
            if (observedApi === api) return;
            listener?.unsubscribe?.();
            listener = null;
            observedApi = api;
            const generation = ++socketGeneration;
            try {
                listener = api.onMessage().subscribe(event => {
                    if (!validSocket(api) || observedApi !== api ||
                        socketGeneration !== generation) return;
                    const data = event?.data || event;
                    if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract) {
                        applyContractUpdate(data.proposal_open_contract);
                    }
                });
                void recoverUnsettled(api, generation);
            } catch {
                observedApi = null;
                listener?.unsubscribe?.();
                listener = null;
            }
        };

        watchSocket();
        const reconnectWatch = setInterval(watchSocket, 1500);
        return () => {
            stopped = true;
            socketGeneration++;
            clearInterval(reconnectWatch);
            listener?.unsubscribe?.();
        };
    }, [activeAccountId, accountMode]);

    // A one-tick contract can settle before its first streamed update reaches
    // this tab. Only query Deriv if the shared stream has NOT closed the
    // contract after a grace period. A second delayed check is a safety net.
    // This avoids the previous unconditional status request after each buy.
    const scheduleSettlementCheck = (api, contractId, initialDelayMs, remainingChecks = 1) => {
        const timer = setTimeout(async () => {
            settlementTimersRef.current.delete(timer);
            const canObserve = () => mountedRef.current && activeAccountRef.current === activeAccountId &&
                api_base.api === api && api_base.account_id === activeAccountId &&
                api.connection?.readyState === 1;
            const isStillOpen = () => recordsRef.current.some(record =>
                record.contractId === contractId && record.status === 'open'
            );

            if (!canObserve() || !isStillOpen()) return;
            try {
                const data = await request(
                    api, { proposal_open_contract: 1, contract_id: Number(contractId) },
                    12000, canObserve
                );
                if (canObserve()) applyContractUpdate(data.proposal_open_contract);
            } catch {
                // No automatic buy retry and no invented settlement result.
            }

            if (remainingChecks > 0 && canObserve() && isStillOpen()) {
                scheduleSettlementCheck(api, contractId, 8000, remainingChecks - 1);
            }
        }, initialDelayMs);
        settlementTimersRef.current.add(timer);
    };

    // Fetch all currently available synthetic Volatility and Step indices from
    // Deriv. The built-in list is a short fallback, not a fabricated Step symbol.
    useEffect(() => {
        let cancelled = false;
        const run = async () => {
            for (let attempt = 0; attempt < 12 && !cancelled; attempt++) {
                const api = api_base.api;
                if (api?.connection?.readyState === 1) {
                    try {
                        const cached = Array.isArray(api_base.active_symbols) ? api_base.active_symbols : [];
                        const response = cached.length ? { active_symbols: cached } : await request(api, { active_symbols: 'brief' });
                        const available = (response?.active_symbols || [])
                            .filter(item => /volatility|step.*index/i.test(item.underlying_symbol_name || item.display_name || ''))
                            .filter(item => item.underlying_symbol || item.symbol)
                            .map(item => ({
                                value: item.underlying_symbol || item.symbol,
                                label: item.underlying_symbol_name || item.display_name,
                                pipSize: Number(item.pip_size ?? 2),
                                isOpen: ![0, false, '0'].includes(item.exchange_is_open) && ![1, true, '1'].includes(item.is_trading_suspended),
                            }))
                            .sort((a, b) => marketOrder(a) - marketOrder(b) || a.label.localeCompare(b.label, undefined, { numeric: true }));
                        if (!cancelled && available.length) {
                            setMarkets(available);
                            setMarketError('');
                            setMarket(current => available.some(item => item.value === current) ? current : available[0].value);
                        }
                    } catch (error) {
                        if (!cancelled) setMarketError('Could not load all markets. Displaying the default Volatility indices.');
                    }
                    return;
                }
                await delay(700);
            }
        };
        run();
        return () => { cancelled = true; };
    }, []);

    // Contract availability varies by market: e.g. Step indices may not offer
    // Digit Matches/Differs. Disable unsupported actions instead of pretending
    // every trade type is available on every index.
    useEffect(() => {
        let cancelled = false;
        setAvailableContracts(null);
        const check = async () => {
            for (let attempt = 0; attempt < 12 && !cancelled; attempt++) {
                const api = api_base.api;
                if (api?.connection?.readyState === 1) {
                    try {
                        const response = await request(api, { contracts_for: market });
                        const offered = response?.contracts_for?.available;
                        if (!cancelled && Array.isArray(offered)) {
                            setAvailableContracts(new Set(offered.map(item => item.contract_type)));
                        }
                    } catch { /* the proposal endpoint still validates contract offers */ }
                    return;
                }
                await delay(700);
            }
        };
        check();
        return () => { cancelled = true; };
    }, [market, activeAccountId]);

    // Live 1,000-tick (configurable) last-digit distribution plus recent outcomes.
    // The WebSocket subscription is forgotten when the market/window changes.
    useEffect(() => {
        let cancelled = false;
        let apiInUse;
        let subId = null;
        let listener;
        const id = ++nextRequestId;
        const count = Math.min(5000, Math.max(10, Number(sampleSize) || 1000));
        latestTickRef.current = null;
        setTicks([]);
        setCurrentPrice('—');
        const subscribe = async () => {
            for (let attempt = 0; attempt < 12 && !cancelled; attempt++) {
                const api = api_base.api;
                if (api?.connection?.readyState === 1) {
                    apiInUse = api;
                    listener = api.onMessage().subscribe(event => {
                        const data = event?.data || event;
                        if (cancelled) return;
                        const belongs = Number(data?.req_id) === id || (subId && data?.subscription?.id === subId);
                        if (!belongs) return;
                        if (data?.subscription?.id) subId = data.subscription.id;
                        if (data.error) {
                            setMarketError(messageFor(data.error));
                            return;
                        }
                        if (data.msg_type === 'history' && Array.isArray(data.history?.prices)) {
                            const pip = Number(data.pip_size ?? markets.find(item => item.value === market)?.pipSize ?? 2);
                            const digits = data.history.prices.map(price => digitsFrom(price, pip)).filter(digit => digit !== null);
                            setTicks(digits.slice(-count));
                            const last = data.history.prices[data.history.prices.length - 1];
                            if (last !== undefined) setCurrentPrice(Number(last).toFixed(Math.max(0, Math.min(8, pip))));
                        }
                        if (data.msg_type === 'tick' && data.tick && (!data.tick.symbol || data.tick.symbol === market)) {
                            const epoch = Number(data.tick.epoch);
                            if (Number.isFinite(epoch) && epoch > 0 && (!latestTickRef.current ||
                                latestTickRef.current.symbol !== market || epoch > latestTickRef.current.epoch)) {
                                latestTickRef.current = { symbol: market, epoch, key: market + ':' + epoch, receivedAt: Date.now() };
                            }
                            const pip = Number(data.tick.pip_size ?? markets.find(item => item.value === market)?.pipSize ?? 2);
                            const digit = digitsFrom(data.tick.quote, pip);
                            if (digit === null) return;
                            setTicks(previous => [...previous, digit].slice(-count));
                            setCurrentPrice(Number(data.tick.quote).toFixed(Math.max(0, Math.min(8, pip))));
                        }
                    });
                    try { api.send({ ticks_history: market, end: 'latest', style: 'ticks', count, subscribe: 1, req_id: id }); }
                    catch (error) { if (!cancelled) setMarketError(messageFor(error)); }
                    return;
                }
                await delay(700);
            }
        };
        subscribe();
        return () => {
            cancelled = true;
            listener?.unsubscribe?.();
            if (apiInUse?.connection?.readyState === 1 && subId) {
                try { apiInUse.send({ forget: subId }); } catch { /* socket closed */ }
            }
        };
    }, [market, sampleSize, markets, activeAccountId]);

    const stakeValue = Number(stake);
    const numberTrades = Number(quantity);
    const durationTicks = Number(duration);
    const sample = Number(sampleSize);
    const settings = { stake: stakeValue, limit: numberTrades, batchSize: Number(batchSize), cap: Number(maxOpen),
        stopLoss: Number(stopLoss), takeProfit: takeProfit.trim() ? Number(takeProfit) : null,
        execution, mode: batchExecution, repetition };
    const valid = validBulkSettings(settings) && Number.isFinite(stakeValue) && stakeValue > 0 &&
        Number.isInteger(numberTrades) && numberTrades >= 1 && numberTrades <= MAX_TRADES &&
        Number.isInteger(durationTicks) && durationTicks >= 1 && durationTicks <= 10 &&
        Number.isInteger(sample) && sample >= 10 && sample <= 5000 &&
        /^[0-9]$/.test(prediction);
    const exposure = valid ? stakeValue * numberTrades : 0;
    const counts = Array.from({ length: 10 }, (_, n) => ticks.filter(d => d === n).length);
    const sampleCount = ticks.length;
    const lastDigit = sampleCount ? ticks[sampleCount - 1] : null;
    const topThree = counts.map((count, index) => [count, index]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(i => i[1]);
    const currentSelection = TRADE_TYPES.find(item => item.value === tradeType) || TRADE_TYPES[0];
    const chosenMarket = markets.find(item => item.value === market);
    const isRunning = status === 'running';
    const maxOrders = MAX_TRADES;
    const locked = isRunning || isPreflighting;
    const openContracts = records.filter(r => r.status === 'open').length;
    // No locally imposed monetary ceiling. Deriv enforces available funds.

    const stop = () => {
        stopRef.current = true;
        setMessage('Stopping new operations. Already submitted buys may still confirm; check the Deriv statement if any confirmation is missing.');
    };

    const begin = async (contractType, buttonLabel) => {
        if (runRef.current) {
            // Keep the action interactive so a second tap explains why the
            // previous batch has not finished, instead of silently doing nothing.
            setReportsOpen(true);
            setMessage('The previous batch is still processing its outstanding requests. Wait for its completion summary before starting another batch, or press Stop.');
            return;
        }
        if (preflightRef.current) {
            setMessage('The previous batch is still checking the selected account. No new orders have been sent.');
            return;
        }
        if (!valid) {
            setMessage('Enter a positive stake, 1–2,000 trades, batch size and open-contract cap, a valid stop loss/take profit, duration (1–10 ticks) and history ticks (10–5,000).');
            return;
        }
        if (batchExecution === 'same-tick' && (!isSameTickMarket(market) || durationTicks !== 1)) {
            setMessage('Same-tick targeting requires a standard two-second Volatility 10/25/50/75/100 market and a one-tick contract. Use Continuous batch for other markets or durations.');
            return;
        }
        if ((contractType === 'DIGITOVER' && Number(prediction) >= 9) || (contractType === 'DIGITUNDER' && Number(prediction) <= 0)) {
            setMessage('Select a valid barrier for this Over/Under contract.');
            return;
        }
        if (recordsRef.current.some(item => item.status === 'unconfirmed')) {
            setMessage('An earlier purchase has no confirmation. Reconcile the Deriv account statement before starting another run. Do not replay an unconfirmed buy.');
            return;
        }
        if (recordsRef.current.some(item => ['open','buying'].includes(item.status))) {
            setMessage('Previous contracts are still open or unconfirmed. Wait for settlement or reconcile the account statement before starting a new run.');
            return;
        }
        // A simulated account is never allowed to borrow a real Deriv socket.
        if (isSimulated && !isAdminTestTransportReady(api_base)) {
            setMessage('Simulated account is not connected. Re-enter Admin Test Mode.');
            return;
        }
        if (isSimulated && !isAdminTestSessionReady(api_base)) {
            await api_base.authorizeAndSubscribe();
            if (!isAdminTestSessionReady(api_base)) {
                setMessage('Simulated account could not initialize. Retry the trade.');
                return;
            }
        }
        if (accountMode === 'unavailable') {
            setMessage(isSimulated ? 'Simulated account not ready. Re-enter Admin Test Mode.' :
                'Select a verified authenticated Deriv account before trading.');
            return;
        }
        if (availableContracts && !availableContracts.has(contractType)) {
            setMessage('Deriv does not offer this contract type on the selected market. Choose another trade type or market.');
            return;
        }
        if (chosenMarket?.isOpen === false) {
            setMessage('The chosen market is closed or suspended.');
            return;
        }
        const api = api_base.api;
        if (!api || api.connection?.readyState !== 1 || api_base.account_id !== activeAccountId) {
            setMessage('Wait for the selected account WebSocket to connect.');
            return;
        }
        if (api_base.is_running) {
            setMessage('Stop your running Deriv bot before bulk trading on the same account.');
            return;
        }
        // Verify balance with Deriv's authenticated socket, not a cached UI number.
        preflightRef.current = true;
        setIsPreflighting(true);
        try {
            if (isReal) {
                setMessage(isSimulated ? 'Verifying simulated Real-account balance and exposure…' :
                    'Verifying real-account balance and exposure…');
                let balanceData;
                try {
                    const response = await request(api, { balance: 1 }, 12000);
                    balanceData = response?.balance;
                } catch (error) {
                    setMessage(`Could not verify the account balance: ${messageFor(error)}`);
                    return;
                }
                const check = checkRealExposure({
                    stake: stakeValue, quantity: numberTrades,
                    balance: balanceData?.balance,
                    receivedCurrency: balanceData?.currency,
                    receivedAccount: balanceData?.loginid || balanceData?.account_id,
                    accountId: activeAccountId, currency,
                });
                if (!check.allowed) {
                    setMessage(check.message);
                    return;
                }
            }
            if (!mountedRef.current || activeAccountRef.current !== activeAccountId ||
                api_base.account_id !== activeAccountId || api_base.api !== api ||
                api.connection?.readyState !== 1 || api_base.is_running ||
                localStorage.getItem('active_loginid') !== activeAccountId) {
                setMessage('Account or connection changed during verification. No batch started.');
                return;
            }
            if (!window.confirm(
                `Authorize up to ${numberTrades} ${buttonLabel} order attempts using your ${accountLabel.toLowerCase()}?\n` +
                `Market: ${chosenMarket?.label || market}\n` +
                `Stake each: ${stakeValue.toFixed(2)} ${currency}\n` +
                `Entered total stake: ${exposure.toFixed(2)} ${currency} (broker quotes may differ)\n\n` +
                `Batch: ${Math.min(settings.batchSize, numberTrades)} · ${batchExecution} · ${repetition} · ${execution}\n` +
                `Open + pending cap: ${settings.cap} · stop loss: ${settings.stopLoss} ${currency} · take profit: ${settings.takeProfit ?? 'Off'}\n` +
                'Live broker balance and API capacity control dispatch. Concurrent orders already submitted cannot be cancelled.\n' +
                (isSimulated ? 'No real purchases are made. Proceed?' : 'Submitted orders cannot be undone. Proceed?')
            )) return;
        } finally {
            preflightRef.current = false;
            if (mountedRef.current) setIsPreflighting(false);
        }
        if (!mountedRef.current || activeAccountRef.current !== activeAccountId ||
            api_base.account_id !== activeAccountId || api_base.api !== api ||
            api.connection?.readyState !== 1 || api_base.is_running ||
            localStorage.getItem('active_loginid') !== activeAccountId) {
            setMessage('Account or connection changed before submission. No batch started.');
            return;
        }
        // Prevent overlapping batches across Bulk Trader component remounts
        // within THIS browser page (other tabs/devices remain independent).
        if (!acquireBulkRun(activeAccountId)) {
            setMessage('Another Bulk Trader batch is still processing on this account. Wait for its outstanding confirmations or check the Deriv statement.');
            return;
        }

        runRef.current = true;
        stopRef.current = false;
        // Reveal the existing Summary / Transactions / Journal panel as soon
        // as a confirmed, validated batch starts (including on mobile).
        // Do not open it when preflight fails or the user cancels.
        setReportsOpen(true);
        setStatus('running');
        setProgress(0);
        setInFlight(0);
        setCooldownSeconds(0);
        setBatchNumber(0);
        setRunProfit(0);
        setMessage('Checking live balance and request capacity…');
        log(`Started ${buttonLabel} on ${accountLabel}; session limit ${numberTrades}, batch ${settings.batchSize}, open + pending cap ${settings.cap}.`);
        let successes = 0;
        let failures = 0;
        let skipped = 0;
        let unconfirmed = 0;
        let completed = 0;
        let attemptSerial = 0;
        let batchIndex = 0;
        let rateAttempts = 0;
        let brokerCooldownUntil = activeCooldownUntil.current;
        let emptyWaves = 0;
        let settlementWaitStarted = 0;
        let reason = '';
        const usedQuoteIds = new Set();
        const isSafe = () => mountedRef.current && activeAccountRef.current === activeAccountId &&
            marketRef.current === market && !stopRef.current &&
            localStorage.getItem('active_loginid') === activeAccountId &&
            api_base.account_id === activeAccountId && api_base.api === api &&
            api.connection?.readyState === 1 && !api_base.is_running &&
            (isSimulated ? isAdminTestSessionReady(api_base) && isAdminTestTransportReady(api_base) : api_base.is_authorized);
        const visible = () => mountedRef.current && activeAccountRef.current === activeAccountId;
        const statusMessage = text => { if (visible()) setMessage(text); };
        const waitBudget = (slots = 1) => Math.max(0, brokerCooldownUntil - Date.now(),
            tradingCapacityWaitMs(PURCHASE_REQUEST_BUDGET, slots));
        const onThrottle = waitMs => {
            brokerCooldownUntil = Math.max(brokerCooldownUntil, Date.now() + waitMs);
            activeCooldownUntil.current = brokerCooldownUntil;
            if (visible()) setCooldownSeconds(Math.ceil(waitMs / 1000));
        };
        const markCooldown = () => {
            brokerCooldownUntil = Math.max(brokerCooldownUntil, Date.now() + cooldownDelay(++rateAttempts));
            activeCooldownUntil.current = brokerCooldownUntil;
        };
        const waitForBudget = async () => {
            while (isSafe()) {
                const ms = waitBudget(2);
                if (ms <= 0) {
                    if (visible()) setCooldownSeconds(0);
                    return true;
                }
                const seconds = Math.ceil(ms / 1000);
                if (visible()) setCooldownSeconds(seconds);
                statusMessage(`Trading temporarily paused — API cooldown · ${seconds}s until next eligible request window.`);
                await delay(Math.min(250, ms));
            }
            return false;
        };

        // An outstanding buy can confirm AFTER a user switches accounts or
        // navigates away. Preserve its record under the account that submitted
        // it, never insert it into the newly selected account's report.
        const saveForRun = (type, entry) => {
            try {
                const previous = fromStorage(activeAccountId, type);
                sessionStorage.setItem(
                    `bulk-trader:${type}:${activeAccountId}`,
                    JSON.stringify([entry, ...previous].slice(0, 300))
                );
            } catch { /* storage may be unavailable */ }
        };
        const logRun = text => {
            if (mountedRef.current && activeAccountRef.current === activeAccountId &&
                localStorage.getItem('active_loginid') === activeAccountId) {
                log(text);
            } else {
                saveForRun('journal', { id: ++nextRequestId, timestamp: Date.now(), message: text });
            }
        };
        // Each operation has ONE stable local row, including while Deriv
        // hasn't responded yet. Update it in place rather than inserting
        // another transaction when the buy confirms or settles.
        const upsertRunRecord = item => {
            const sameAccount = mountedRef.current && activeAccountRef.current === activeAccountId &&
                localStorage.getItem('active_loginid') === activeAccountId;
            const previous = sameAccount ? recordsRef.current : fromStorage(activeAccountId, 'records');
            const next = upsertBulkRecord(previous, item, REPORT_LIMIT);
            if (sameAccount) {
                recordsRef.current = next;
                setRecords(next);
            }
            // Persist immediately so late confirmations survive navigation,
            // account switching, and component unmounting.
            try {
                sessionStorage.setItem(`bulk-trader:records:${activeAccountId}`, JSON.stringify(next));
            } catch { /* session storage unavailable */ }
        };
        const batchLocalId = `${Date.now()}-${++nextRequestId}:`;
        sessionPrefixRef.current = batchLocalId;

        const risk = () => {
            const all = recordsRef.current;
            const rows = all.filter(r => r.localId?.startsWith(batchLocalId));
            const open = all.filter(r => r.status === 'open');
            return { open: open.length,
                openExposure: open.reduce((sum,r) => sum + Number(r.price || stakeValue), 0),
                profit: rows.filter(r => ['won','lost'].includes(r.status)).reduce((sum,r) => sum + Number(r.profit || 0), 0) };
        };
        const publish = () => {
            if (visible()) {
                setProgress(completed);
                setRunProfit(risk().profit);
            }
        };
        const riskReason = () => {
            const {profit} = risk();
            if (profit <= -settings.stopLoss + 1e-8) return 'Stop-loss trigger reached';
            if (settings.takeProfit !== null && profit >= settings.takeProfit - 1e-8) return 'Take-profit trigger reached';
            return '';
        };
        const guard = () => isSafe() && !riskReason() && waitBudget(1) <= 0;
        const getBalance = async () => {
            if (!isSafe()) throw Error('Account or connection changed before balance verification.');
            const response = await request(api, { balance: 1 }, 12000, isSafe);
            if (!isSafe()) throw Error('Account changed during broker balance verification.');
            const data = response?.balance;
            const check = checkRealExposure({stake: stakeValue, quantity: 1, balance: data?.balance,
                receivedCurrency: data?.currency, receivedAccount: data?.loginid || data?.account_id,
                accountId: activeAccountId, currency});
            if (!check.allowed) {
                const verifiedZero = data?.balance !== null && data?.balance !== undefined && data?.balance !== '' &&
                    Number(data.balance) === 0 && data.currency === currency &&
                    (!(data.loginid || data.account_id) || String(data.loginid || data.account_id) === String(activeAccountId));
                if (verifiedZero && risk().open > 0) return 0;
                throw Error(check.message);
            }
            return check.available;
        };
        const quote = async () => {
            const payload = { proposal: 1, amount: stakeValue, basis: 'stake', contract_type: contractType,
                currency, duration: durationTicks, duration_unit: 't', underlying_symbol: market };
            if (NEEDS_DIGIT.has(contractType)) payload.barrier = prediction;
            const result = await request(api, payload, 15000, guard, onThrottle);
            const proposal = result?.proposal;
            const price = Number(proposal?.ask_price);
            if (!proposal?.id || !Number.isFinite(price) || price <= 0 || price > stakeValue + 1e-8)
                throw Error('Invalid proposal or quoted cost exceeds the reserved stake.');
            if (usedQuoteIds.has(proposal.id)) return null;
            usedQuoteIds.add(proposal.id);
            return {id:proposal.id,price,quotedAt:Date.now()};
        };
        const handleFailure = (error,phase,row) => {
            const detail = messageFor(error);
            if (safeRateRejection(error,phase,isTradingRateLimitError)) {
                // A proposal has no purchase effect. A buy may only resume
                // following an explicit rejection or a proven unsent request.
                markCooldown();
                if (row) upsertRunRecord({...row,status:'skipped',reason:'Rate limit — fresh proposal required after cooldown.'});
                return 'retry';
            }
            const outcome = classifyBulkFailure(error,phase);
            if (outcome.status === 'skipped') {
                if (row) upsertRunRecord({...row,status:'skipped',reason:detail});
                skipped++;
                return 'retry';
            }
            if (row) upsertRunRecord({...row,status:outcome.status,reason:detail});
            logRun(`${phase.toUpperCase()} ${outcome.status}: ${detail}`);
            failures++;
            if (outcome.status === 'unconfirmed') unconfirmed++;
            if (outcome.stop || (isSimulated && failures >= 2)) {
                reason = outcome.status === 'unconfirmed' ? 'Unconfirmed buy — reconcile the Deriv statement before any further trading' : detail;
                stopRef.current = true;
            }
            return 'failed';
        };
        const executePurchase = async (prepared = null, target = null) => {
            const row = makePendingBulkRecord({localId:batchLocalId + (++attemptSerial),number:attemptSerial,
                symbol:market,symbolName:chosenMarket?.label || market,contractType:buttonLabel,
                prediction:NEEDS_DIGIT.has(contractType) ? prediction : null});
            upsertRunRecord({...row,batchId:batchIndex,dispatchTickId:target?.key || null});
            let phase = 'proposal';
            try {
                const selected = prepared || await quote();
                if (!selected || !guard()) {
                    upsertRunRecord({...row,status:'skipped',reason:'Duplicate proposal, request capacity exhausted, or run stopped.'});
                    skipped++;
                    return 'retry';
                }
                const canBuy = () => guard() && Date.now() - selected.quotedAt < QUOTE_TTL_MS &&
                    (!target || (latestTickRef.current?.key === target.key && freshTick(latestTickRef.current,market)));
                if (!canBuy()) {
                    upsertRunRecord({...row,status:'skipped',reason:'Prepared quote or dispatch tick expired before purchase.'});
                    skipped++;
                    return 'retry';
                }
                phase = 'buy';
                upsertRunRecord({...row,status:'buying',price:selected.price});
                const response = await request(api,{buy:selected.id,price:selected.price},15000,canBuy,onThrottle);
                if (!response?.buy?.contract_id) throw Error('Purchase acknowledgement missing. Reconcile the Deriv statement.');
                successes++;
                const contractId = String(response.buy.contract_id);
                const boughtRecord = {...row,contractId,price:Number(response.buy.buy_price ?? selected.price),status:'open'};
                const early = earlySettlementsRef.current.take(contractId);
                const finalRecord = early && activeAccountRef.current === activeAccountId
                    ? mergeContractSettlement(boughtRecord,early) : boughtRecord;
                upsertRunRecord(finalRecord);
                if (visible()) scheduleSettlementCheck(api,contractId,Math.max(5000,durationTicks*2500+2000));
                logRun(`Purchased ${buttonLabel} #${attemptSerial} · ${contractId} · ${boughtRecord.price} ${currency}.`);
                return 'confirmed';
            } catch (error) {
                return handleFailure(error,phase,row);
            } finally {
                if (visible()) setInFlight(previous=>Math.max(0,previous-1));
            }
        };
        try {
            while (isSafe() && completed < numberTrades) {
                reason = riskReason();
                if (reason) break;
                if (batchIndex > 0 && repetition === 'single') break;
                // Sequential means a new batch cannot open while its previous
                // batch has unresolved contracts. Concurrent permits overlap.
                if (execution === 'sequential' && risk().open > 0) {
                    if (!settlementWaitStarted) settlementWaitStarted = Date.now();
                    if (Date.now()-settlementWaitStarted > 90000) { reason='Settlement not verified — reconcile the Deriv statement'; break; }
                    statusMessage('Waiting for the previous batch to settle…');
                    await delay(250);
                    continue;
                }
                settlementWaitStarted = 0;
                const requested = Math.min(settings.batchSize,numberTrades-completed);
                let batchCompleted = 0;
                let batchConfirmed = 0;
                let batchStarted = false;
                while (isSafe() && batchCompleted < requested) {
                    reason = riskReason();
                    if (reason || !await waitForBudget()) break;
                    const current = risk();
                    if (current.open >= settings.cap) {
                        if (!settlementWaitStarted) settlementWaitStarted = Date.now();
                        if (Date.now()-settlementWaitStarted > 90000) { reason='Settlement not verified — reconcile the Deriv statement'; break; }
                        statusMessage(`Waiting for open-contract capacity · ${current.open}/${settings.cap}`);
                        await delay(250);
                        continue;
                    }
                    const balance = await getBalance();
                    const state = risk();
                    const eligible = eligibleWave({remaining:requested-batchCompleted,cap:settings.cap,open:state.open,
                        balance,stake:stakeValue,profit:state.profit,stopLoss:settings.stopLoss,openExposure:state.openExposure});
                    if (eligible < 1) {
                        if (state.open > 0) {
                            if (!settlementWaitStarted) settlementWaitStarted = Date.now();
                            if (Date.now()-settlementWaitStarted > 90000) { reason='Settlement not verified — reconcile the Deriv statement'; break; }
                            statusMessage('Waiting for open contracts to release balance or loss-budget capacity…');
                            await delay(1000);
                            continue;
                        }
                        reason = balance + 1e-8 < stakeValue ? 'Insufficient available broker balance' : 'Next stake would exceed configured loss budget';
                        break;
                    }
                    settlementWaitStarted = 0;
                    const size = pairedCapacity(eligible,waitBudget);
                    if (size < 1) continue;
                    if (!batchStarted) {
                        batchStarted = true;
                        batchIndex++;
                        if (visible()) setBatchNumber(batchIndex);
                        logRun(`Batch ${batchIndex}: ${requested} requested · ${batchExecution} · ${execution}.`);
                    }
                    statusMessage(`Batch ${batchIndex}: preparing ${size} eligible proposal/buy pairs · open cap ${settings.cap}.`);
                    if (visible()) setInFlight(size);
                    let outcomes = [];
                    if (batchExecution === 'same-tick') {
                        // Prepare distinct one-shot quotes first; then arm one
                        // genuinely new observed broker tick. Never extend
                        // expiry or silently fall back to continuous mode.
                        const prepared = await Promise.allSettled(Array.from({length:size},()=>quote()));
                        const quotes = [];
                        for (const result of prepared) {
                            if (result.status === 'fulfilled') {
                                if (result.value) quotes.push(result.value);
                            } else outcomes.push(handleFailure(result.reason,'proposal',null));
                        }
                        if (quotes.length && guard()) {
                            statusMessage(`${quotes.length} distinct quotes ready · waiting for fresh dispatch tick…`);
                            const target = await waitForFreshDispatchTick({readTick:()=>latestTickRef.current,canWait:guard,symbol:market,quotes});
                            if (target && guard()) {
                                statusMessage(`Dispatching ${quotes.length} prepared purchases on one observed tick…`);
                                if (visible()) setInFlight(quotes.length);
                                const sent = await Promise.all(quotes.map(q=>executePurchase(q,target)));
                                outcomes.push(...sent);
                            }
                        }
                    } else {
                        outcomes = await Promise.all(Array.from({length:size},()=>executePurchase()));
                    }
                    if (visible()) setInFlight(0);
                    const waveCompleted = outcomes.filter(o=>o==='confirmed'||o==='failed').length;
                    const waveConfirmed = outcomes.filter(o=>o==='confirmed').length;
                    completed += waveCompleted;
                    batchCompleted += waveCompleted;
                    batchConfirmed += waveConfirmed;
                    publish();
                    if (waveConfirmed && Date.now() >= brokerCooldownUntil) rateAttempts = 0;
                    if (waveCompleted === 0) {
                        if (waitBudget(2) > 0) { emptyWaves=0; continue; }
                        if (++emptyWaves >= 5) { reason='No fresh distinct proposals could be dispatched after five opportunities'; break; }
                        await delay(200);
                        continue;
                    }
                    emptyWaves=0;
                    if (waveConfirmed===0 && outcomes.includes('failed')) {
                        reason=reason || 'Broker rejected the attempted orders. Check the journal before continuing.';
                        break;
                    }
                    // Same-tick batches close after one dispatch opportunity,
                    // not after sending the remainder on a different tick.
                    if (batchExecution==='same-tick') break;
                }
                logRun(`Batch ${batchIndex}: ${batchConfirmed}/${requested} confirmed; ${batchCompleted} completed attempts.`);
                if (reason || !isSafe() || repetition==='single') break;
            }
            reason = reason || (stopRef.current ? 'Stopped by user or account safety guard' :
                !isSafe() ? 'Account, market or connection changed' :
                completed>=numberTrades ? 'Maximum session orders reached' : 'Single batch dispatch complete');
            logRun(`${reason}. ${successes} confirmed, ${failures-unconfirmed} failed, ${unconfirmed} unconfirmed, ${skipped} skipped.`);
            if (visible()) {
                setStatus(stopRef.current || unconfirmed ? 'stopped' : 'finished');
                setMessage(`${reason} · ${successes} confirmed · ${failures-unconfirmed} failed · ${unconfirmed} unconfirmed. Already submitted contracts may still settle.`);
            }
        } catch (error) {
            stopRef.current = true;
            logRun(`Bulk execution stopped: ${messageFor(error)}`);
            if (visible()) {
                setStatus('stopped');
                setMessage(`Bulk execution stopped: ${messageFor(error)}. Check the Deriv statement for outstanding purchases.`);
            }
        } finally {
            runRef.current = false;
            releaseBulkRun(activeAccountId);
            if (visible()) {
                setInFlight(0);
                setCooldownSeconds(0);
                setStatus(current=>current==='running'?'stopped':current);
            }
        }
    };

    const resetReport = () => {
        if (runRef.current || recordsRef.current.some(r=>['open','buying'].includes(r.status))) {
            setMessage('Wait for all open contracts and pending purchases to settle before resetting the report.');
            return;
        }
        sessionPrefixRef.current = '';
        setRunProfit(0);
        setBatchNumber(0);
        recordsRef.current = [];
        setRecords([]);
        setJournal([]);
        setProgress(0);
        setInFlight(0);
        setMessage('');
        setStatus('idle');
    };

    return (
        <section className={`bulk-trader${reportsOpen ? ' bulk-trader--reports-open' : ''}`} aria-label='Bulk Trader'>
            <div className='bulk-trader__top'>
                <div className='bulk-trader__report-toolbar'>
                    <div className='bulk-trader__report-title'>
                        <strong>Bulk Trader</strong>
                        <span>Independent from Bot Builder · {accountLabel}</span>
                    </div>
                    <button
                        type='button'
                        className='bulk-trader__report-toggle'
                        onClick={() => setReportsOpen(previous => !previous)}
                        aria-controls='bulk-reports-panel'
                        aria-expanded={reportsOpen}
                    >
                        <span aria-hidden='true'>▤</span>
                        {reportsOpen ? 'Hide reports' : 'View Summary / Transactions / Journal'}
                        <span aria-hidden='true'>{reportsOpen ? '›' : '‹'}</span>
                    </button>
                </div>
                <div className='bulk-trader__form-grid'>
                    <label>MARKET
                        <select value={market} disabled={locked} onChange={e => setMarket(e.target.value)}>
                            {markets.map(item => <option value={item.value} key={item.value}
                                disabled={item.isOpen === false}>{item.label}{item.isOpen === false ? ' (closed)' : ''}</option>)}
                        </select>
                    </label>
                    <label>TRADE TYPE
                        <select value={tradeType} disabled={locked} onChange={e => setTradeType(e.target.value)}>
                            {TRADE_TYPES.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}
                        </select>
                    </label>
                    <label>NUMBER OF TICKS
                        <input type='number' value={sampleSize} min='10' max='5000' step='1'
                            disabled={locked} onChange={e => setSampleSize(e.target.value)} />
                    </label>
                    <label>PREDICTION
                        <select value={prediction} disabled={locked || tradeType === 'EVEN_ODD' || tradeType === 'RISE_FALL'}
                            onChange={e => setPrediction(e.target.value)}>
                            {Array.from({ length: 10 }, (_, index) => <option key={index} value={index}>{index}</option>)}
                        </select>
                    </label>
                </div>
                {marketError && <p className='bulk-trader__market-error' role='status'>{marketError}</p>}
                <div className='bulk-trader__live'>
                    <span>CURRENT TICK</span>
                    <strong>{currentPrice}</strong>
                </div>
                <div className='bulk-trader__digits'>
                    {counts.map((count, digit) => (
                        <div key={digit} className='bulk-trader__digit-cell'>
                            <div className={['bulk-trader__digit',
                                digit === lastDigit ? 'bulk-trader__digit--active' : '',
                                topThree[0] === digit ? 'bulk-trader__digit--top' : '',
                                topThree[1] === digit ? 'bulk-trader__digit--second' : '',
                                topThree[2] === digit ? 'bulk-trader__digit--third' : ''
                            ].join(' ')} title={`${count} of ${sampleCount} ticks`}>
                                <b>{digit}</b>
                                <small>{sampleCount ? (100 * count / sampleCount).toFixed(1) : '0.0'}%</small>
                            </div>
                            {digit === lastDigit && <span className='bulk-trader__tick-indicator' aria-label='Latest digit'>▲</span>}
                        </div>
                    ))}
                </div>
                <div className='bulk-trader__recent' aria-label={`Recent tick results for ${currentSelection.label}`}>
                    {ticks.slice(-8).map((digit, index) => {
                        const outcome = getRecentTickOutcome(digit, tradeType, prediction);
                        return (
                            <span key={index} className={`bulk-trader__recent-${outcome.tone}`}
                                title={`Digit ${digit}: ${outcome.description}`}
                                aria-label={`Digit ${digit}: ${outcome.description}`}>
                                {outcome.letter}
                            </span>
                        );
                    })}
                </div>
                <div className='bulk-trader__trade-grid'>
                    <label>TICKS
                        <input type='number' min='1' max='10' step='1' disabled={locked} value={duration}
                            onChange={e => setDuration(e.target.value)} />
                    </label>
                    <label>STAKE
                        <input type='number' min='0.01' step='0.01' disabled={locked} value={stake}
                            onChange={e => setStake(e.target.value)} />
                    </label>
                    <label>MAX SESSION TRADES
                        <input type='number' min='1' max={maxOrders} step='1' disabled={locked} value={quantity}
                            onChange={e => setQuantity(e.target.value)} />
                    </label>
                </div>
                <div className='bulk-trader__trade-grid'>
                    <label>BATCH SIZE
                        <input type='number' min='1' max={MAX_TRADES} step='1' value={batchSize} disabled={locked} onChange={e=>setBatchSize(e.target.value)} />
                    </label>
                    <label>MAX OPEN + PENDING CONTRACTS
                        <input type='number' min='1' max={MAX_TRADES} step='1' value={maxOpen} disabled={locked} onChange={e=>setMaxOpen(e.target.value)} />
                    </label>
                    <label>EXECUTION MODE
                        <select value={execution} disabled={locked} onChange={e=>setExecution(e.target.value)}>
                            <option value='sequential'>Sequential (wait for previous batch)</option>
                            <option value='concurrent'>Concurrent (balance + cap limited)</option>
                        </select>
                    </label>
                    <label>BATCH EXECUTION
                        <select value={batchExecution} disabled={locked} onChange={e=>setBatchExecution(e.target.value)}>
                            <option value='same-tick'>Same-tick targeting (2s markets)</option>
                            <option value='continuous'>Continuous batch</option>
                        </select>
                    </label>
                    <label>BATCH REPETITION
                        <select value={repetition} disabled={locked} onChange={e=>setRepetition(e.target.value)}>
                            <option value='single'>Single batch</option>
                            <option value='repeat'>Repeat batches</option>
                        </select>
                    </label>
                    <label>STOP LOSS ({currency})
                        <input type='number' min={stakeValue || 0.01} step='0.01' value={stopLoss} disabled={locked} onChange={e=>setStopLoss(e.target.value)} />
                    </label>
                    <label>TAKE PROFIT ({currency})
                        <input type='number' min='0.01' step='0.01' placeholder='Off' value={takeProfit} disabled={locked} onChange={e=>setTakeProfit(e.target.value)} />
                    </label>
                </div>
                {batchExecution==='same-tick' && <p className='bulk-trader__notice'>Same-tick targeting: standard 2-second Volatility indices, one-tick contracts only. Only distinct, fresh quotes within the observed tick and API capacity are sent. Identical broker entry or exit ticks are not guaranteed.</p>}
                <div className='bulk-trader__total'>
                    <span>SESSION STATUS</span>
                    <strong>{openContracts} open · {inFlight} pending · batch {batchNumber}</strong>
                    <small>Settled session P/L: {runProfit.toFixed(2)} {currency} · {Math.max(0,numberTrades-progress)} order attempts remaining</small>
                    {cooldownSeconds>0 && <strong role='status' aria-live='polite'>API cooldown: {Math.floor(cooldownSeconds/60)}:{String(cooldownSeconds%60).padStart(2,'0')} · resumes automatically</strong>}
                </div>
                <div className='bulk-trader__total'>
                    <span>TOTAL STAKE</span>
                    <strong>{valid ? exposure.toFixed(2) : '—'} {currency}</strong>
                    <small>Maximum entered session stake for {valid ? numberTrades : '—'} orders; funds are checked before each wave.</small>
                </div>
                <p className='bulk-trader__trade-label'>Run bulk trades — these buttons only submit the selected Bulk Trader orders.</p>
                <div className='bulk-trader__buttons'>
                    {currentSelection.actions.map(([type, label], index) => (
                        <button key={type} type='button' className={index === 0 ? 'bulk-trader__buy-a' : 'bulk-trader__buy-b'}
                            disabled={isPreflighting}
                            title={availableContracts && !availableContracts.has(type) ? 'Tap to see why this contract is unavailable' : ''}
                            onClick={() => begin(type, label)}>
                            {label}
                        </button>
                    ))}
                </div>
                {isRunning && <button className='bulk-trader__stop' type='button' onClick={stop}>
                    Stop bulk orders ({progress}/{quantity} processed; {inFlight} in flight)
                </button>}
                {isReal && !isSimulated && <p className='bulk-trader__notice' role='alert'>
                    REAL MONEY: orders debit the selected account. Up to {MAX_TRADES} trades per batch.
                    Live balance, open-contract cap, API capacity and configured loss budget govern purchases.
                    Submitted orders cannot be recalled; broker outcomes and timing are not guaranteed.
                </p>}
                {accountMode === 'unavailable' && <p className='bulk-trader__notice' role='status'>
                    Account verification is unavailable. Press a trade button to see the reason;
                    reconnect your Deriv account if necessary. No purchase is sent until the
                    account and WebSocket are verified.
                </p>}
                {!valid && <p className='bulk-trader__notice' role='status'>
                    Check stake, session and batch size, open-contract cap, stop loss/take profit, duration, history ticks and prediction.
                </p>}
                {availableContracts && currentSelection.actions.every(([type]) => !availableContracts.has(type)) &&
                    <p className='bulk-trader__notice' role='status'>
                        Neither contract is offered on the selected market. Choose another market or trade type.
                    </p>}
                {message && <p className='bulk-trader__feedback' role='status' aria-live='polite'>{message}</p>}
            </div>

            <BulkReports records={records} journal={journal} accountId={activeAccountId}
                currency={currency} balance={client?.balance} isRunning={isRunning}
                onReset={resetReport} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} />
        </section>
    );
});

export default BulkTrader;
