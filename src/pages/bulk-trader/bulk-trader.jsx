import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { api_base } from '@/external/bot-skeleton';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { isAdminTestActive, isAdminTestTransportReady, isAdminTestSessionReady } from '@/services/admin-test-kit';
import { checkRealExposure, identifyBulkAccount, REAL_LIMITS } from './bulk-account-safety';
import { tradingBudgetSnapshot } from '@/services/trading-request-budget';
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
import { makePendingBulkRecord, recoverInterruptedBulkRecords, upsertBulkRecord, retainBulkRecords } from './bulk-trade-records';
import { runCapacityBatches, sessionTarget, countOutstanding, entryTickStats } from './bulk-capacity-execution';
import BulkReports from './bulk-reports';
import { ANALYSIS_PRESETS, validSampleSize } from './bulk-digit-window';
import { useBulkMarketAnalysis } from './use-bulk-market-analysis';
import { LIMIT, validateBulkConfig, validateBatchBalance, makeBulkSessionConfig } from './bulk-config';
import { useBulkConfig } from './use-bulk-config';
import { shortcuts, makeProposal } from './bulk-dispatch';
import { useBulkPayoutQuotes } from './use-bulk-payout-quotes';
import BulkApiStatus from './bulk-api-status';
import BulkSessionStatus from './bulk-session-status';
import { getSessionMetrics, createRiskLatch } from './bulk-session-risk';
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
let nextRequestId = Math.floor(Math.random() * 10000000) + 50000000;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const messageFor = e => e?.message || e?.error?.message || 'The trading request was rejected.';
const getBulkApi = () => api_base.api;
const nextBulkAnalysisId = () => ++nextRequestId;
const fromStorage = (accountId, type, recoverInterrupted = false) => {
    if (!accountId) return [];
    try {
        const result = JSON.parse(sessionStorage.getItem(`bulk-trader:${type}:${accountId}`) || '[]');
        const rows = Array.isArray(result) ? (type === 'records' ? retainBulkRecords(result) : result.slice(0, 300)) : [];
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
    const activeAccountId = client?.loginid || localStorage.getItem('active_loginid') || '';
    const configScope = activeAccountId ? (isAdminTestActive() ? 'simulated:' : 'authenticated:') + activeAccountId : '';
    const { config, update } = useBulkConfig(configScope);
    const { market, tradeType, prediction, sampleSize, duration, stake, quantity,
        maxTrades, maxOpen, batchMode, stopLossEnabled, stopLoss, takeProfitEnabled, takeProfit } = config;
    const setMarket = value => update('market', value);
    const setTradeType = value => update('tradeType', value);
    const setPrediction = value => update('prediction', value);
    const setSampleSize = value => update('sampleSize', value);
    const setDuration = value => update('duration', value);
    const setStake = value => update('stake', value);
    const setQuantity = value => update('quantity', value);
    const [markets, setMarkets] = useState(DEFAULT_MARKETS);
    const [availableContracts, setAvailableContracts] = useState(null);
    const [customAnalysis, setCustomAnalysis] = useState(!ANALYSIS_PRESETS.includes(Number(sampleSize)));
    const [customDraft, setCustomDraft] = useState(sampleSize);
    useEffect(() => {
        setCustomAnalysis(!ANALYSIS_PRESETS.includes(Number(sampleSize)));
        setCustomDraft(sampleSize);
    }, [configScope, sampleSize]);
    const [marketError, setMarketError] = useState('');
    const [status, setStatus] = useState('idle');
    // Show reports by default on larger screens; keep the entire trade form
    // visible initially on phones. The visible button toggles either way.
    const [reportsOpen, setReportsOpen] = useState(() => window.innerWidth >= 1024);
    const [mobileLayout, setMobileLayout] = useState(() => window.innerWidth < 1024);
    useEffect(() => {
        const resize = () => setMobileLayout(window.innerWidth < 1024);
        window.addEventListener('resize', resize);
        return () => window.removeEventListener('resize', resize);
    }, []);
    const [message, setMessage] = useState('');
    const [isPreflighting, setIsPreflighting] = useState(false);
    const [refreshedAccounts, setRefreshedAccounts] = useState(null);
    const [progress, setProgress] = useState(0);
    const [inFlight, setInFlight] = useState(0);
    const [sessionProgress, setSessionProgress] = useState({ total: 0, batches: 0 });
    const [sessionId, setSessionId] = useState(null);
    const [sessionDetails, setSessionDetails] = useState(null);
    const [sessionReason, setSessionReason] = useState('');
    const [notDispatched, setNotDispatched] = useState(0);
    const [capacityWait, setCapacityWait] = useState('');

    // The session contains bulk records per account, independent of configuration.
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
    const accountLabel = isReal
        ? 'REAL ACCOUNT'
        : accountMode === 'demo'
          ? 'Practice account'
          : 'Select an account';
    const [reportAccount, setReportAccount] = useState(activeAccountId);
    const [records, setRecords] = useState(() => fromStorage(activeAccountId, 'records', true));
    const [journal, setJournal] = useState(() => fromStorage(activeAccountId, 'journal'));
    const recordsRef = useRef(records);
    // Use the rendered account, not just localStorage, before updating visible
    // reports: switching accounts can leave an older batch in flight.
    const activeAccountRef = useRef(activeAccountId);
    activeAccountRef.current = activeAccountId;
    const runRef = useRef(false);
    const preflightRef = useRef(false);
    const stopRef = useRef(false);
    const riskRef = useRef(null);
    const mountedRef = useRef(true);
    const settlementTimersRef = useRef(new Set());
    const earlySettlementsRef = useRef(null);
    if (!earlySettlementsRef.current) earlySettlementsRef.current = createEarlySettlementBuffer();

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
        recordsRef.current = fromStorage(activeAccountId, 'records', true);
        setRecords(recordsRef.current);
        setJournal(fromStorage(activeAccountId, 'journal'));
        setReportAccount(activeAccountId);
        riskRef.current = null;
        setSessionDetails(null);
        setSessionReason('');
        setNotDispatched(0);
        setSessionId(null);
        setSessionProgress({ total: 0, batches: 0 });
        setCapacityWait('');
        setProgress(0);
    }, [activeAccountId]);

    useEffect(() => {
        if (reportAccount !== activeAccountId || !activeAccountId) return;
        try { sessionStorage.setItem(`bulk-trader:records:${reportAccount}`, JSON.stringify(retainBulkRecords(records))); }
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
    // Evaluate a verified settlement synchronously, before any queued permit
    // can send another purchase. A threshold is latched for this run, even
    // when later settlements reverse the running profit/loss.
    const checkActiveRisk = () => {
        const risk = riskRef.current;
        if (!risk || !runRef.current || stopRef.current || !mountedRef.current ||
            risk.accountId !== activeAccountRef.current || risk.accountId !== localStorage.getItem('active_loginid')) return '';
        const reason = risk.latch.check(getSessionMetrics(recordsRef.current, risk.id));
        if (reason) {
            stopRef.current = true;
            setSessionReason(reason);
            setCapacityWait('');
            setMessage(reason + '. No further purchases will be submitted; existing contracts may still settle.');
            log(reason + ' — further dispatch stopped.');
        }
        return reason;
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
        checkActiveRisk();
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
        let observedSocket = null;
        let listener = null;
        let socketGeneration = 0;

        const validSocket = api => !stopped && mountedRef.current &&
            activeAccountRef.current === activeAccountId &&
            api_base.api === api && api_base.account_id === activeAccountId &&
            api_base.is_authorized && api?.connection?.readyState === 1;

        // When returning to this tab or reconnecting, reconcile saved records
        // that still appear open. Skip anything settled by the live stream
        // before its recovery request starts; never guess an outcome.
        const recoverUnsettled = async (api, generation) => {
            const canObserve = () => validSocket(api) && observedApi === api &&
                observedSocket === api.connection && socketGeneration === generation;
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
                    observedSocket = null;
                    socketGeneration++;
                }
                return;
            }
            if (observedApi === api && observedSocket === api.connection) return;
            listener?.unsubscribe?.();
            listener = null;
            observedApi = api;
            observedSocket = api.connection;
            const generation = ++socketGeneration;
            try {
                listener = api.onMessage().subscribe(event => {
                    if (!validSocket(api) || observedApi !== api || observedSocket !== api.connection ||
                        socketGeneration !== generation) return;
                    const data = event?.data || event;
                    if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract) {
                        applyContractUpdate(data.proposal_open_contract);
                    }
                });
                void recoverUnsettled(api, generation);
            } catch {
                observedApi = null;
                observedSocket = null;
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
    }, [configScope]);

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

    const analysis = useBulkMarketAnalysis({ getApi: getBulkApi, nextId: nextBulkAnalysisId,
        market, size: sampleSize, accountId: activeAccountId });
    const { counts, sampleCount, topThree, lowest, lastDigit, currentPrice, recent } = analysis;
    const percentage = count => sampleCount ? (100 * count / sampleCount).toFixed(1) + '%' : '—';

    const stakeValue = Number(stake);
    const numberTrades = Number(quantity);
    const durationTicks = Number(duration);
    const validation = validateBulkConfig(config);
    const valid = validation.valid;
    const exposure = validation.exposure ?? 0;
    const currentSelection = TRADE_TYPES.find(item => item.value === tradeType) || TRADE_TYPES[0];
    const chosenMarket = markets.find(item => item.value === market);
    const isRunning = status === 'running';
    const configLocked = isRunning || isPreflighting;
    const sessionMetrics = getSessionMetrics(records, sessionId);
    const sessionSettling = !!sessionId && !isRunning && (sessionMetrics.open > 0 || sessionMetrics.pending > 0);
    const entryStats = entryTickStats(records, sessionId);
    const instantShortcuts = shortcuts(prediction);
    const quoteApi = api_base.api;
    const quoteSocket = quoteApi?.connection;
    const quoteKey = JSON.stringify([configScope, market, stakeValue, durationTicks, prediction, currency,
        availableContracts ? [...availableContracts].sort() : null]);
    const quoteItems = instantShortcuts.filter(item => !availableContracts || availableContracts.has(item.type));
    const payoutQuotes = useBulkPayoutQuotes({
        key: quoteKey, api: quoteApi, socket: quoteSocket,
        enabled: !!socketMatches && accountMode !== 'unavailable' && !configLocked &&
            !api_base.is_running && chosenMarket?.isOpen !== false && Number.isFinite(stakeValue) &&
            stakeValue > 0 && Number.isInteger(durationTicks) && durationTicks >= 1 && durationTicks <= 10 &&
            (!isSimulated || (isAdminTestTransportReady(api_base) && isAdminTestSessionReady(api_base))),
        items: quoteItems, market, stake: stakeValue, durationTicks, currency, request,
        budgetSnapshot: tradingBudgetSnapshot,
        canQuote: () => mountedRef.current && !runRef.current && !preflightRef.current &&
            activeAccountRef.current === activeAccountId && localStorage.getItem('active_loginid') === activeAccountId &&
            api_base.api === quoteApi && api_base.api?.connection === quoteSocket &&
            api_base.account_id === activeAccountId && api_base.is_authorized && quoteSocket?.readyState === 1 &&
            !api_base.is_running && isAdminTestActive() === isSimulated &&
            (!isSimulated || (isAdminTestTransportReady(api_base) && isAdminTestSessionReady(api_base))),
    });

    const stop = () => {
        stopRef.current = true;
        const reason = riskRef.current?.latch.stop('User stopped') || 'User stopped';
        setSessionReason(reason);
        setCapacityWait('');
        setMessage('Stopping new operations. Already submitted buys may still confirm; check the Deriv statement if any confirmation is missing.');
    };

    const begin = async (contractType, buttonLabel, dispatchDigit = Number(prediction)) => {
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
            setMessage(validation.errors.join(' '));
            return;
        }
        if (sessionId && recordsRef.current.some(row => row.sessionId === sessionId && ['open','buying','quoting'].includes(row.status))) {
            setMessage('The previous session is still settling. Wait for its outstanding contracts before starting a new session.');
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
        if (NEEDS_DIGIT.has(contractType) && (!Number.isInteger(dispatchDigit) ||
            dispatchDigit < 0 || dispatchDigit > 9 ||
            (contractType === 'DIGITOVER' && dispatchDigit === 9) ||
            (contractType === 'DIGITUNDER' && dispatchDigit === 0))) {
            setMessage('This contract is not available for the selected digit.');
            return;
        }
        const sessionConfig = makeBulkSessionConfig({ ...config, prediction: String(dispatchDigit) }, {
            accountId: activeAccountId, currency, contractType, buttonLabel,
        });
        const api = api_base.api;
        const executionSocket = api?.connection;
        if (!api || !api_base.is_authorized || executionSocket?.readyState !== 1 || api_base.account_id !== sessionConfig.accountId) {
            setMessage('Wait for the selected account WebSocket to connect.');
            return;
        }
        if (api_base.is_running) {
            setMessage('Stop your running Deriv bot before bulk trading on the same account.');
            return;
        }
        const previousUnconfirmed = recordsRef.current.some(item => item.status === 'unconfirmed');
        // Unconfirmed records are never retried. A live demo trader can submit
        // an entirely NEW batch once the old operations have finished, without
        // having to erase their journal. Real-money accounts must reconcile
        // ambiguous buys first; keep simulation mode's existing safeguards.
        if (previousUnconfirmed && (isReal || isSimulated)) {
            setMessage('An earlier purchase has no confirmation. Check the Deriv account statement before starting another batch. Only reset this local report after reconciling those purchases.');
            return;
        }
        if (previousUnconfirmed) {
            log('A previous demo purchase is still unconfirmed. Beginning a separate new batch; previous purchases will NOT be retried automatically.');
        }
        //
