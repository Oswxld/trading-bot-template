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
import { shortcuts, makeProposal, makeDirectBuy } from './bulk-dispatch';
import { useBulkPayoutQuotes } from './use-bulk-payout-quotes';
import BulkApiStatus from './bulk-api-status';
import BulkSessionStatus from './bulk-session-status';
import { getSessionMetrics, createRiskLatch } from './bulk-session-risk';
import './bulk-trader.scss';

/**
 * Single-account bulk trader for the selected practice or real account.
 * Never silently switch accounts or infer account type from login ID.
 * Unlike Deriv's REST multi-account bulk endpoint, each purchase is a separate
 * stake-bounded direct buy on the existing authenticated WebSocket connection.
 * The isolated simulator retains its existing quote-based transport.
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
    const accountLabel = isSimulated
        ? (isReal ? 'SIMULATED REAL ACCOUNT' : accountMode === 'demo' ? 'SIMULATED DEMO ACCOUNT' : 'Select an account')
        : (isReal ? 'REAL ACCOUNT' : accountMode === 'demo' ? 'Practice account' : 'Select an account');
    const [walletUpdate,setWalletUpdate]=useState(null);
    const walletBalance=walletUpdate?.accountId===activeAccountId&&walletUpdate.socket===api_base.api?.connection&&walletUpdate.simulated===isSimulated?walletUpdate.balance:client?.balance;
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
    const reconciliationRef = useRef(null);
    const preflightIntentRef = useRef(0);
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

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            stopRef.current = true;
            preflightIntentRef.current++;
            earlySettlementsRef.current.clear();
        };
    }, []);

    useEffect(() => {
        // Never let a timer or buffered event from account A update account B.
        preflightIntentRef.current++;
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

        // One shared reconciliation worker for this account/socket. A manual
        // dispatch and the idle watchdog reuse the same in-flight sweep.
        let sweepPromise = null;
        const lastChecked = new Map();
        const soldEvents = new Map();
        let fastTimer=null;
        const clearEvents=()=>{soldEvents.clear();clearTimeout(fastTimer);fastTimer=null;};
        const recoverUnsettled = (force = false) => {
            if (sweepPromise) return sweepPromise;
            const api = observedApi, socket = observedSocket, generation = socketGeneration;
            const canObserve = () => validSocket(api) && observedApi === api &&
                observedSocket === socket && api?.connection === socket &&
                socketGeneration === generation && localStorage.getItem('active_loginid') === activeAccountId &&
                isAdminTestActive() === isSimulated && (!isSimulated || isAdminTestTransportReady(api_base));
            if (!api || !canObserve()) return Promise.resolve();
            const budget = tradingBudgetSnapshot();
            const slots = Math.min(4, budget.minuteLimit - budget.minuteUsed, budget.hourLimit - budget.hourUsed);
            if ((budget.settlementWaitMs ?? budget.backoffRemainingMs) > 0 || slots < 1) return Promise.resolve();
            const now = Date.now();
            const open = recordsRef.current.filter(item => item.contractId && item.status === 'open');
            const ids = new Set(open.map(item => String(item.contractId)));
            for (const id of lastChecked.keys()) if (!ids.has(id)) lastChecked.delete(id);
            for (const [id,at] of soldEvents) if(now-at>60000||(!ids.has(id)&&!runRef.current))soldEvents.delete(id);
            const pending = open.filter(item => {
                const id = String(item.contractId);
                const soldAt=soldEvents.get(id);
                const fast=soldAt!==undefined&&now-soldAt>=1500&&(!lastChecked.has(id)||lastChecked.get(id)<soldAt);
                return fast || ((force || now >= (item.settlementCheckAfter ?? (Number(item.timestamp || 0) + 5000))) &&
                    (force || !lastChecked.has(id) || now - lastChecked.get(id) >= 10000));
            }).sort((a, b) => Number(soldEvents.has(String(b.contractId)))-Number(soldEvents.has(String(a.contractId))) ||
                (lastChecked.get(String(a.contractId)) ?? 0) - (lastChecked.get(String(b.contractId)) ?? 0))
                .slice(0, slots);
            if (!pending.length) return Promise.resolve();
            const task = Promise.allSettled(pending.map(async item => {
                const contractId = String(item.contractId);
                lastChecked.set(contractId, now);
                const stillOpen = () => recordsRef.current.some(row => String(row.contractId) === contractId && row.status === 'open');
                const sendDeadline = Date.now() + 10000;
                try {
                    const data = await request(api, { proposal_open_contract: 1, contract_id: Number(contractId) },
                        8000, () => canObserve() && stillOpen() && Date.now() < sendDeadline);
                    if (canObserve() && String(data?.proposal_open_contract?.contract_id) === contractId) {
                        applyContractUpdate(data.proposal_open_contract);
                    }
                } catch {
                    // Retain unresolved rows. A later sweep or broker stream
                    // can settle them; never infer an outcome or retry a buy.
                }
            })).finally(() => { if (sweepPromise === task) sweepPromise = null; });
            sweepPromise = task;
            return task;
        };
        reconciliationRef.current = recoverUnsettled;

        const watchSocket = () => {
            const api = api_base.api;
            if (!validSocket(api)) {
                if (observedApi) {
                    listener?.unsubscribe?.();
                    listener = null;
                    observedApi = null;
                    observedSocket = null;
                    socketGeneration++;
                    sweepPromise = null;
                    lastChecked.clear();clearEvents();
                }
                return;
            }
            if (observedApi === api && observedSocket === api.connection) return;
            listener?.unsubscribe?.();
            listener = null;
            observedApi = api;
            observedSocket = api.connection;
            const generation = ++socketGeneration;
            sweepPromise = null;
            lastChecked.clear();clearEvents();
            try {
                listener = api.onMessage().subscribe(event => {
                    if (!validSocket(api) || observedApi !== api || observedSocket !== api.connection ||
                        socketGeneration !== generation) return;
                    const data = event?.data || event;
                    if(localStorage.getItem('active_loginid')!==activeAccountId||isAdminTestActive()!==isSimulated)return;
                    if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract) {
                        applyContractUpdate(data.proposal_open_contract);
                        if(isVerifiedSettlement(data.proposal_open_contract))soldEvents.delete(String(data.proposal_open_contract.contract_id));
                    }else if(data.msg_type==='transaction'&&data.transaction?.action==='sell'){
                        const id=String(data.transaction.contract_id||'');
                        if(!/^\d+$/.test(id)||(!runRef.current&&!recordsRef.current.some(row=>row.contractId===id&&row.status==='open')))return;
                        if(!soldEvents.has(id)){
                            soldEvents.set(id,Date.now());
                            if(soldEvents.size>2000)soldEvents.delete(soldEvents.keys().next().value);
                        }
                        if(!fastTimer)fastTimer=setTimeout(()=>{fastTimer=null;void recoverUnsettled();},1500);
                    }else if(data.msg_type==='balance'&&data.balance){
                        const value=data.balance,reportedId=value.loginid||value.account_id;
                        const amount=Number(value.balance);
                        if((!reportedId||String(reportedId)===activeAccountId)&&value.currency===currency&&
                            value.balance!==null&&value.balance!==undefined&&value.balance!==''&&Number.isFinite(amount)&&amount>=0){
                            setWalletUpdate({accountId:activeAccountId,socket:observedSocket,simulated:isSimulated,balance:amount});
                        }
                    }
                });
                void recoverUnsettled();
            } catch {
                observedApi = null;
                observedSocket = null;
                listener?.unsubscribe?.();
                listener = null;
            }
        };

        watchSocket();
        const reconnectWatch = setInterval(() => {
            watchSocket();
            void recoverUnsettled();
        }, 1500);
        return () => {
            stopped = true;
            socketGeneration++;
            clearInterval(reconnectWatch);clearEvents();
            if (reconciliationRef.current === recoverUnsettled) reconciliationRef.current = null;
            listener?.unsubscribe?.();
        };
    }, [activeAccountId, accountMode, isSimulated, currency]);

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
        if (preflightRef.current && !runRef.current) {
            preflightIntentRef.current++;
            setMessage('Queued trade cancelled. Previous contracts will continue to reconcile; no new orders submitted.');
            return;
        }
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
        // Recheck after asynchronous simulation initialization; a second tap must not start another session.
        if (runRef.current || preflightRef.current) return;
        // The exact account, transport and mode must stay unchanged throughout a run.
        const identitySafe = () => mountedRef.current && activeAccountRef.current === activeAccountId &&
            localStorage.getItem('active_loginid') === activeAccountId &&
            api_base.account_id === activeAccountId && api_base.api === api &&
            api.connection === executionSocket && executionSocket?.readyState === 1 &&
            api_base.is_authorized && !api_base.is_running && isAdminTestActive() === isSimulated &&
            (!isSimulated || (isAdminTestTransportReady(api_base) && isAdminTestSessionReady(api_base)));
        const verifyFunds = async quantityToVerify => {
            if (!identitySafe()) return { allowed: false, message: 'Account or connection changed.' };
            try {
                const response = await request(api, { balance: 1 }, 12000, identitySafe);
                const balanceData = response?.balance;
                if (!identitySafe()) return { allowed: false, message: 'Account or connection changed.' };
                const check = checkRealExposure({
                    stake: sessionConfig.stake, quantity: quantityToVerify,
                    balance: balanceData?.balance, receivedCurrency: balanceData?.currency,
                    receivedAccount: balanceData?.loginid || balanceData?.account_id,
                    accountId: activeAccountId, currency: sessionConfig.currency,
                });
                if (!check.allowed) return check;
                return validateBatchBalance(sessionConfig.stake, quantityToVerify, check.available)
                    ? check : { allowed: false, message: 'Requested stake exceeds the verified available balance. No further orders sent.' };
            } catch (error) { return { allowed: false, message: 'Could not verify the account balance: ' + messageFor(error) }; }
        };
        preflightRef.current = true;
        const intent = ++preflightIntentRef.current;
        const intentSafe = () => preflightIntentRef.current === intent && identitySafe();
        const outstanding = () => recordsRef.current.filter(row => ['open','buying','quoting'].includes(row.status));
        const initialOutstanding = outstanding();
        // Bound the delayed purchase intent. Reconciliation continues even
        // after it expires; a later trade requires a fresh explicit tap.
        const deadline = initialOutstanding.length ? Date.now() + 30000 : Infinity;
        setIsPreflighting(true);
        try {
            if (initialOutstanding.length) {
                setReportsOpen(true);
                const total = initialOutstanding.length;
                let first = true;
                while (intentSafe() && outstanding().length && Date.now() < deadline) {
                    const remaining = outstanding().length;
                    setMessage(`Reconciling previous session · ${Math.max(0, total - remaining)}/${total} contracts verified. New batch queued; press Cancel queued trade to cancel.`);
                    const sweep = reconciliationRef.current?.(first);
                    first = false;
                    // Never wait indefinitely on an API response or queued permit.
                    await Promise.race([sweep || delay(250), delay(500)]);
                    if (intentSafe() && outstanding().length) await delay(250);
                }
                if (!intentSafe()) {
                    if (mountedRef.current && activeAccountRef.current === activeAccountId && preflightIntentRef.current === intent)
                        setMessage('Account or connection changed during reconciliation. No new batch started.');
                    return;
                }
                if (outstanding().length || Date.now() >= deadline) {
                    setMessage('Queued trade expired. Outstanding contracts continue to reconcile automatically; tap a trade button again when ready.');
                    return;
                }
                log('Previous outstanding contracts verified against Deriv. Continuing the requested batch.');
            }
            if (!intentSafe()) return;
            setMessage('Verifying selected account balance and batch exposure…');
            const funds = await verifyFunds(sessionConfig.batchSize);
            if (!intentSafe()) return;
            if (Date.now() >= deadline) {
                setMessage('Queued trade expired before balance verification. Tap again to start a new batch.');
                return;
            }
            if (!funds.allowed) { setMessage(funds.message); return; }
        } finally {
            preflightRef.current = false;
            if (mountedRef.current) setIsPreflighting(false);
        }
        if (!intentSafe()) {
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
        // Do not open it when preflight or configuration validation fails.
        setReportsOpen(true);
        setStatus('running');
        setProgress(0);
        setInFlight(0);
        const total = sessionTarget(sessionConfig);
        const runId = Date.now() + '-' + (++nextRequestId);
        riskRef.current = { id: runId, accountId: activeAccountId, latch: createRiskLatch(sessionConfig) };
        setSessionId(runId);
        setSessionDetails({ ...sessionConfig, total });
        setSessionReason('');
        setNotDispatched(0);
        setSessionProgress({ total, batches: 0 });
        setCapacityWait('');
        setMessage('Dispatching eligible purchases within account, open-contract and API capacity limits…');
        log('Started ' + total + ' ' + buttonLabel + ' operations on ' + accountLabel + ' for ' +
            (chosenMarket?.label || market) + '; batch size ' + sessionConfig.batchSize + ', maximum open ' + sessionConfig.maxOpen + '.');

        let successes = 0;
        let failures = 0;
        let skipped = 0;
        let unconfirmed = 0;
        let firstFailureReason = '';
        const isSafe = () => identitySafe() && !stopRef.current && !checkActiveRisk();
        const usedProposalIds = new Set();
        const confirmedContractIds = new Set(recordsRef.current.filter(row => row.contractId).map(row => String(row.contractId)));

        const onThrottle = () => {
            if (!mountedRef.current || activeAccountRef.current !== activeAccountId ||
                localStorage.getItem('active_loginid') !== activeAccountId || stopRef.current) return;
            setCapacityWait('capacity');
            setMessage('Waiting for API request capacity. Eligible work resumes automatically; you can press Stop.');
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
        const upsertRunRecord = (item, required=false) => {
            const sameAccount = mountedRef.current && activeAccountRef.current === activeAccountId &&
                localStorage.getItem('active_loginid') === activeAccountId;
            const previous = sameAccount ? recordsRef.current : fromStorage(activeAccountId, 'records');
            const next = upsertBulkRecord(previous, item);
            if (sameAccount) {
                recordsRef.current = next;
                setRecords(next);
                checkActiveRisk();
            }
            // Persist immediately so late confirmations survive navigation,
            // account switching, and component unmounting.
            try {
                sessionStorage.setItem(`bulk-trader:records:${activeAccountId}`, JSON.stringify(next));
            } catch { if(required)throw Object.assign(Error('Cannot persist purchase safety record; no buy sent.'),{bulkRequest:{kind:'dispatch_error',dispatched:false}}); }
        };
        const executePurchase = async (i, batchNumber) => {
                if (!isSafe()) return false;
                const pendingRecord = {
                    ...makePendingBulkRecord({
                        localId: runId + ':' + i,
                        number: i + 1,
                        symbol: sessionConfig.market,
                        symbolName: chosenMarket?.label || sessionConfig.market,
                        contractType: buttonLabel,
                        prediction: NEEDS_DIGIT.has(contractType) ? String(sessionConfig.digit) : null,
                    }),
                    sessionId: runId, batchNumber,
                };
                upsertRunRecord(pendingRecord);
                let subscriptionId = null;
                let phase = 'proposal';
                try {
                    let price=sessionConfig.stake;
                    let payload;
                    if(isSimulated){
                        const quote=await request(api,makeProposal(sessionConfig,true),15000,isSafe,onThrottle);
                        const proposal=quote?.proposal;
                        subscriptionId=quote?.subscription?.id||null;
                        price=Number(proposal?.ask_price);
                        if(!proposal?.id||!Number.isFinite(price)||price<=0||price>sessionConfig.stake+1e-9)throw Error('Invalid simulator purchase quote.');
                        if(usedProposalIds.has(String(proposal.id)))throw Error('Duplicate proposal identifier; purchase not sent.');
                        usedProposalIds.add(String(proposal.id));
                        payload={buy:proposal.id,price};
                    }else{
                        payload=makeDirectBuy(sessionConfig);
                    }
                    if(!isSafe()){
                        skipped++;upsertRunRecord({...pendingRecord,status:'skipped',reason:'Stopped before purchase.'});return false;
                    }
                    phase='buy';
                    // Direct buys are not idempotent: persist intent BEFORE send;
                    // never fall back to a second buy if acknowledgement is lost.
                    upsertRunRecord({...pendingRecord,status:'buying',price},true);
                    const result=await request(api,payload,15000,isSafe,onThrottle);
                    if (!/^\d+$/.test(String(result?.buy?.contract_id??'')) || !Number.isSafeInteger(Number(result?.buy?.contract_id))) {
                        throw new Error('The purchase was not confirmed. Check the Deriv account statement before trying again.');
                    }
                    const contractId = String(result.buy.contract_id);
                    if (confirmedContractIds.has(contractId)) throw new Error('Duplicate contract confirmation; reconcile account statement.');
                    const actualPrice=Number(result.buy.buy_price);
                    if(!Number.isFinite(actualPrice)||actualPrice<=0||actualPrice>price+1e-9)throw Error('Purchase price could not be verified for contract '+contractId+'. Check Deriv statement.');
                    confirmedContractIds.add(contractId);
                    successes++;
                    const boughtRecord = {
                        ...pendingRecord,
                        contractId,
                        price: actualPrice,
                        status: 'open',
                        settlementCheckAfter: Date.now() + Math.max(5000, durationTicks * 2500 + 2000),
                    };
                    // With 1-tick contracts the final result can arrive
                    // before buy's req_id acknowledgement. Apply the genuine
                    // Deriv close event to this same stable transaction row.
                    const early = earlySettlementsRef.current.take(contractId);
                    const finalRecord = early && activeAccountRef.current === activeAccountId
                        ? mergeContractSettlement(boughtRecord, early)
                        : boughtRecord;
                    upsertRunRecord(finalRecord);
                    logRun(`Purchased ${buttonLabel} #${i + 1}, contract ${contractId}, stake ${actualPrice.toFixed(2)} ${currency}.`);
                    // The shared stream is primary; the reconciliation worker
                    // repeatedly verifies unresolved contract IDs after their grace period.
                    return true;
                } catch (error) {
                    const reason = messageFor(error);
                    if (!firstFailureReason) firstFailureReason = `Trade #${i + 1} (${phase}): ${reason}`;
                    const outcome = classifyBulkFailure(error, phase);
                    if (outcome.status === 'skipped') {
                        skipped++;
                        upsertRunRecord({ ...pendingRecord, status: 'skipped', reason });
                        logRun(`Trade #${i + 1} was skipped before its request was sent.`);
                        return;
                    }
                    failures++;
                    if (outcome.status === 'unconfirmed') unconfirmed++;
                    upsertRunRecord({
                        ...pendingRecord,
                        status: outcome.status,
                        reason: `Trade #${i + 1} (${phase}): ${reason}`,
                    });
                    logRun(`Trade #${i + 1} ${outcome.status.toUpperCase()} during ${phase}: ${reason}`);
                    // A buy with a missing acknowledgement might have
                    // executed. Stop further purchases, drain outstanding
                    // operations, never retry this buy automatically.
                    // Ordinary live broker rejections fail only that operation.
                    // Always halt on an ambiguous buy or lost connection. Keep
                    // the local Admin Test Kit's existing two-error behavior.
                    if (outcome.stop || (isSimulated && failures >= 2)) {
                        stopRef.current = true;
                        const halt = riskRef.current?.id === runId ? riskRef.current.latch.stop(
                            outcome.status === 'unconfirmed' ? 'Purchase reconciliation required' : 'Execution safety stop') : 'Execution safety stop';
                        if (mountedRef.current && activeAccountRef.current === activeAccountId) setSessionReason(halt);
                    }
                } finally {
                    if (subscriptionId && api.connection === executionSocket && api.connection?.readyState === 1) {
                        try { api.send({ forget: subscriptionId }); } catch { /* websocket closed */ }
                    }
                }
        };

        try {
            let lastWait = '';
            const stats = await runCapacityBatches({
                config: sessionConfig,
                requestsPerOperation:isSimulated?2:1,
                shouldContinue: isSafe,
                getOpenCount: () => countOutstanding(recordsRef.current),
                getBudget: tradingBudgetSnapshot,
                verifyFunds,
                execute: executePurchase,
                onWait: reason => {
                    if (reason === lastWait) return;
                    lastWait = reason;
                    if (mountedRef.current && activeAccountRef.current === activeAccountId) {
                        setCapacityWait(reason);
                        setMessage(reason === 'open' ? 'Waiting for open contracts to settle…' : 'Waiting for API request capacity…');
                    }
                },
                onProgress: ({ total, completed, active, batches }) => {
                    if (mountedRef.current && activeAccountRef.current === activeAccountId) {
                        if (active > 0 && lastWait) { lastWait = ''; setCapacityWait(''); setMessage('Dispatching eligible purchases…'); }
                        setProgress(completed);
                        setInFlight(active);
                        setSessionProgress({ total, batches });
                    }
                },
            });
            const stopped = stopRef.current || !isSafe() || !!stats.reason || stats.completed < stats.total;
            const finalReason = (riskRef.current?.id === runId && riskRef.current.latch.reason()) || stats.reason ||
                (stopped ? 'Execution stopped or account connection changed' : sessionConfig.batchMode === 'single' ? 'Single batch dispatched' : 'Maximum operations reached');
            const elapsedSeconds = (stats.elapsedMs / 1000).toFixed(1);
            const rejected = failures - unconfirmed;
            const reconcileWarning = unconfirmed
                ? ' URGENT: Some buys might have executed; reconcile against the Deriv account statement before another batch.' : '';
            const completion = (stopped ? 'Stopped' : 'Completed') + '. ' + stats.completed + '/' + stats.total +
                ' operations processed in ' + elapsedSeconds + 's; ' + successes + ' confirmed, ' + rejected +
                ' failed, ' + unconfirmed + ' UNCONFIRMED, ' + (skipped + stats.notDispatched) + ' skipped. Completed batches: ' +
                stats.batches + '. Peak concurrent operations: ' + stats.peakInFlight + '.' +
                (finalReason ? ' ' + finalReason + '.' : '') + (firstFailureReason ? ' First failure: ' + firstFailureReason + '.' : '') + reconcileWarning;
            if (mountedRef.current && activeAccountRef.current === activeAccountId) {
                setSessionReason(finalReason);
                setNotDispatched(stats.notDispatched);
                setStatus(stopped ? 'stopped' : 'finished');
                setMessage(completion + (getSessionMetrics(recordsRef.current, runId).open > 0 ? ' Dispatch complete; awaiting final settlements.' : ''));
            }
            logRun(completion);
        } catch (error) {
            stopRef.current = true;
            if (mountedRef.current && activeAccountRef.current === activeAccountId) {
                setSessionReason(riskRef.current?.id === runId ? riskRef.current.latch.stop('Execution error') : 'Execution error');
                setStatus('stopped');
                setMessage(`Bulk execution stopped unexpectedly: ${messageFor(error)}. Check the Deriv account statement for outstanding purchases.`);
            }
            logRun(`Bulk execution stopped unexpectedly: ${messageFor(error)}.`);
        } finally {
            runRef.current = false;
            releaseBulkRun(activeAccountId);
            if (mountedRef.current && activeAccountRef.current === activeAccountId) {
                setInFlight(0);
                setCapacityWait('');
                // A finished batch must never strand its buttons in the disabled
                // "running" state, even after an unexpected async exception.
                setStatus(current => current === 'running' ? 'stopped' : current);
            }
        }
    };

    const resetReport = () => {
        if (runRef.current) return;
        if (recordsRef.current.some(row => ['open','buying','quoting'].includes(row.status))) {
            setMessage('Wait for outstanding contracts to settle before clearing the report.'); return;
        }
        recordsRef.current = [];
        setRecords([]);
        setJournal([]);
        setProgress(0);
        setInFlight(0);
        riskRef.current = null;
        setSessionId(null);
        setSessionDetails(null);
        setSessionReason('');
        setNotDispatched(0);
        setSessionProgress({ total: 0, batches: 0 });
        setCapacityWait('');
        setMessage('');
        setStatus('idle');
    };

    const sessionPanel = (
        <BulkSessionStatus metrics={sessionMetrics} session={sessionDetails}
                    progress={{ ...sessionProgress, completed: progress, notDispatched }} inFlight={inFlight}
                    status={status} waiting={capacityWait} reason={sessionReason} preflight={isPreflighting}
                    currency={sessionDetails?.currency || currency} balance={walletBalance} simulated={isSimulated} showIdle={reportsOpen} />
    );

    const marketControl = (
<div className='bulk-trader__market-control'>
                    <label>MARKET
                        <select value={market} disabled={configLocked} onChange={e => setMarket(e.target.value)}>
                            {markets.map(item => <option value={item.value} key={item.value}
                                disabled={item.isOpen === false}>{item.label}{item.isOpen === false ? ' (closed)' : ''}</option>)}
                        </select>
                    </label>


                    </div>
    );
    const executionDock = (
        <div className='bulk-trader__execution-dock' aria-label='Trading execution controls'>
            <div className='bulk-trader__dock-content'>

                <BulkApiStatus readBudget={tradingBudgetSnapshot}
                    isConnected={() => !!activeAccountId && api_base.account_id === activeAccountId &&
                        api_base.is_authorized && api_base.api?.connection?.readyState === 1 &&
                        isAdminTestActive() === isSimulated &&
                        (!isSimulated || isAdminTestTransportReady(api_base))}
                    running={isRunning} waiting={capacityWait}
                    open={records.filter(row => row.status === 'open').length}
                    reserved={records.filter(row => ['quoting','buying','unconfirmed'].includes(row.status)).length}
                    maxOpen={maxOpen} simulated={isSimulated} compact={mobileLayout} />

                <section className='bulk-trader__instant-dispatch' aria-label='1-Click Instant Dispatch'>
                    <h2>1-Click Instant Dispatch</h2>
                    <p className='bulk-trader__dispatch-exposure'>
                        {accountLabel} · {valid ? numberTrades : '—'} trades × {valid ? stakeValue.toFixed(2) : '—'} {currency}
                        {' · Per batch '}{valid ? exposure.toFixed(2) : '—'} {currency}
                        {batchMode === 'continuous' && valid && <> · Up to {maxTrades} operations / {(stakeValue * Number(maxTrades)).toFixed(2)} {currency} cumulative stake</>}
                    </p>
                    {isReal && !isSimulated && <p className='bulk-trader__real-dispatch-warning' role='note'>
                        Real money — tapping a trade button submits orders without another confirmation.
                    </p>}
                    <div className='bulk-trader__dispatch-grid'>
                        {instantShortcuts.map(item => {
                            const offered = !availableContracts || availableContracts.has(item.type);
                            const quote = payoutQuotes[item.key];
                            return <button key={item.id} type='button' aria-label={item.label}
                                className={'bulk-trader__dispatch-button ' + (item.type === 'DIGITOVER' ? 'dispatch-over' : 'dispatch-under')}
                                disabled={isPreflighting || !item.valid || !offered}
                                title={!item.valid || !offered ? 'Contract unavailable' : 'Submit this batch; execution uses a fresh broker proposal'}
                                onClick={() => begin(item.type, item.label, item.digit)}>
                                <span>{item.label}</span>
                                <small>{!item.valid || !offered ? 'Unavailable' : quote ? quote.multiplier.toFixed(2) + '×' : '—'}</small>
                            </button>;
                        })}
                    </div>
                    <p className='bulk-trader__frequency-note'>{isSimulated ? 'SIMULATED quotes · ' : ''}
                        Quoted gross payout ÷ stake, not guaranteed profit. Quotes refresh when idle; execution uses a fresh proposal.
                    </p>
                </section>

                {sessionId && <p className='bulk-trader__frequency-note'>Batches completed: {sessionProgress.batches} · Known entry ticks: {entryStats.known} · Largest same-entry-time group: {entryStats.largest}</p>}

                <div className='bulk-trader__execution-feedback'>
                {isReal && !isSimulated && <p className='bulk-trader__notice' role='alert'>
                    REAL MONEY: orders debit the selected account. Up to {REAL_LIMITS.trades} trades per batch.
                    Requested batch stake and each dispatch group are checked against the selected account balance. Deriv can reject purchases for insufficient
                    funds or market rules. Orders already submitted cannot be recalled.
                </p>}
                {accountMode === 'unavailable' && <p className='bulk-trader__notice' role='status'>
                    Account verification is unavailable. Press a trade button to see the reason;
                    reconnect your Deriv account if necessary. No purchase is sent until the
                    account and WebSocket are verified.
                </p>}
                {!valid && <p className='bulk-trader__notice' role='status'>
                    {validation.errors.join(' ')}
                </p>}
                {availableContracts && currentSelection.actions.every(([type]) => !availableContracts.has(type)) &&
                    <p className='bulk-trader__notice' role='status'>
                        Neither contract is offered on the selected market. Choose another market or trade type.
                    </p>}
                {message && <p className='bulk-trader__feedback' role='status' aria-live='polite'>{message}</p>}
                </div>

                    
            </div>
                {isPreflighting && !isRunning && <button className='bulk-trader__stop' type='button' onClick={stop}>Cancel queued trade</button>}
                {isRunning && <button className='bulk-trader__stop' type='button' onClick={stop}>
                    Stop bulk orders ({progress}/{sessionProgress.total} processed; {inFlight} in flight)
                </button>}


        </div>
    );

    return (
        <section className={`bulk-trader bulk-trader--terminal${mobileLayout ? ' bulk-trader--mobile-terminal' : ''}${reportsOpen ? ' bulk-trader--reports-open' : ''}`} aria-label='Bulk Trader'>
                <div className='bulk-trader__report-toolbar'>
                    <div className='bulk-trader__report-title'>
                        <strong>Bulk Trader</strong>
                        <span>Independent from Bot Builder · {accountLabel}</span>
                    </div>
                    <div className='bulk-trader__toolbar-wallet' aria-label='Selected account wallet balance'>
                        <span>{accountLabel}</span>
                        <strong>{walletBalance != null && walletBalance !== '' && Number.isFinite(Number(walletBalance)) ? Number(walletBalance).toFixed(2) + ' ' + currency : '—'}</strong>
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

            <div className='bulk-trader__workspace'>
                <section className='bulk-trader__configuration' aria-label='Trading configuration'>
                    <header className='bulk-trader__panel-heading'>
                        <h2>Configuration</h2><span>Auto-capacity engine</span>
                    </header>
                    {!mobileLayout && marketControl}
                {marketError && <p className='bulk-trader__market-error' role='status'>{marketError}</p>}

                <div className='bulk-trader__trade-grid bulk-trader__stake-duration'>
                    <label>Duration (Ticks)
                        <input type='number' min='1' max='10' step='1' disabled={configLocked} value={duration}
                            onChange={e => setDuration(e.target.value)} />
                    </label>
                    <label>STAKE
                        <input type='number' min='0.01' step='0.01' disabled={configLocked} value={stake}
                            onChange={e => setStake(e.target.value)} />
                    </label>
                    <label className='bulk-trader__digit-select'>Digit
                        <select value={prediction} disabled={configLocked}
                            onChange={e => setPrediction(e.target.value)}>
                            {Array.from({ length: 10 }, (_, index) => <option key={index} value={index}>{index}</option>)}
                        </select>
                    </label>

                </div>

                    <div className='bulk-trader__digit-choices' aria-label='Quick digit selection'>
                        {Array.from({ length: 10 }, (_, n) => <button key={n} type='button'
                            aria-label={'Select digit ' + n} aria-pressed={Number(prediction) === n}
                            disabled={configLocked} onClick={() => setPrediction(String(n))}>{n}</button>)}
                    </div>
                    <div className='bulk-trader__mode-control'>
                    <label>Batch Mode
                        <select value={batchMode} disabled={configLocked} onChange={e => update('batchMode', e.target.value)}>
                            <option value='single'>Single Batch</option>
                            <option value='continuous'>Continuous Batch</option>
                        </select>
                    </label>

                        <div className='bulk-trader__mode-buttons' aria-label='Quick batch mode selection'>
                            {[['single','Single Batch'],['continuous','Continuous Batch']].map(([value,label]) =>
                                <button type='button' key={value} disabled={configLocked}
                                    aria-pressed={batchMode === value} onClick={() => update('batchMode',value)}>{label}</button>)}
                        </div>
                    </div>
                    <div className='bulk-trader__trade-grid bulk-trader__batch-grid'>
                    <label>Batch Size
                        <input type='number' min='1' max={LIMIT} step='1' disabled={configLocked} value={quantity}
                            onChange={e => setQuantity(e.target.value)} />
                    </label>
                    <label>Maximum Trades
                        <input type='number' min='1' max={LIMIT} step='1' disabled={configLocked} value={maxTrades}
                            onChange={e => update('maxTrades', e.target.value)} />
                    </label>
                    <label>Maximum Open Contracts
                        <input type='number' min='1' max={LIMIT} step='1' disabled={configLocked} value={maxOpen}
                            onChange={e => update('maxOpen', e.target.value)} />
                    </label>

                    </div>
                <div className='bulk-trader__trade-grid bulk-trader__advanced-config'>
                    <div className='bulk-trader__risk-input'>
                        <label><input type='checkbox' checked={stopLossEnabled} disabled={configLocked}
                            onChange={e => update('stopLossEnabled', e.target.checked)} /> Stop Loss</label>
                        <input aria-label='Stop Loss amount' type='number' min='0.01' step='any' value={stopLoss}
                            disabled={configLocked || !stopLossEnabled} onChange={e => update('stopLoss', e.target.value)} />
                    </div>
                    <div className='bulk-trader__risk-input'>
                        <label><input type='checkbox' checked={takeProfitEnabled} disabled={configLocked}
                            onChange={e => update('takeProfitEnabled', e.target.checked)} /> Take Profit</label>
                        <input aria-label='Take Profit amount' type='number' min='0.01' step='any' value={takeProfit}
                            disabled={configLocked || !takeProfitEnabled} onChange={e => update('takeProfit', e.target.value)} />
                    </div>
                </div>

                <div className='bulk-trader__total'>
                    <span>TOTAL STAKE</span>
                    <strong>{valid ? exposure.toFixed(2) : '—'} {currency}</strong>
                    <small>Entered stake total for {valid ? numberTrades : '—'} orders; actual quotes may differ</small>
                </div>

                <details className='bulk-trader__other-contracts'>
                    <summary>Other contracts</summary>
                    <div className='bulk-trader__form-grid'>
                    <label>TRADE TYPE
                        <select value={tradeType} disabled={configLocked} onChange={e => setTradeType(e.target.value)}>
                            {TRADE_TYPES.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}
                        </select>
                    </label>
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
                </details>

                <p className='bulk-trader__notice'>Up to 2,000 operations per session. Purchases target closely timed entry,
                    but actual entry ticks depend on Deriv. Stop Loss and Take Profit stop new purchases when settled session profit/loss reaches the configured amount. Submitted orders may settle afterward and exceed the threshold.</p>

                    {!reportsOpen && !mobileLayout && sessionPanel}
                </section>
                <section className='bulk-trader__market-panel' aria-label='Live digit analysis and execution'>
                    <div className='bulk-trader__analysis-header'>
                        {mobileLayout && marketControl}
                <div className='bulk-trader__live'>
                    <span className='bulk-trader__market-name'>{chosenMarket?.label || market}</span>
                    <span>CURRENT TICK</span>
                    <strong>{currentPrice}</strong>
                    <span role='status' className='bulk-trader__analysis-status'>
                        {sampleCount}/{sampleSize} ticks · {analysis.status}
                    </span>
                    {analysis.error && <span>{analysis.error}</span>}
                </div>

                        <div className='bulk-trader__analysis-control'>
                    <label>ANALYSIS TICKS
                        <select value={customAnalysis ? 'custom' : sampleSize} onChange={e => {
                            const value = e.target.value;
                            setCustomAnalysis(value === 'custom');
                            if (value !== 'custom') setSampleSize(value);
                            else setCustomDraft(sampleSize);
                        }}>
                            {ANALYSIS_PRESETS.map(n => <option key={n} value={n}>{n.toLocaleString('en-US')}</option>)}
                            <option value='custom'>Custom</option>
                        </select>
                        {customAnalysis && <span className='bulk-trader__custom-analysis'>
                            <input aria-label='Custom analysis ticks' type='number' min='10' max='5000' step='1'
                                value={customDraft} onChange={e => setCustomDraft(e.target.value)} />
                            <button type='button' disabled={!validSampleSize(customDraft)}
                                onClick={() => setSampleSize(String(Number(customDraft)))}>Apply</button>
                        </span>}
                    </label>

                        </div>
                    </div>
                    <div className='bulk-trader__analysis-body'>
                <div className='bulk-trader__digits'>
                    {counts.map((count, digit) => (
                        <div key={digit} className='bulk-trader__digit-cell'>
                            <span className='bulk-trader__tick-indicator' aria-hidden={digit !== lastDigit}
                                aria-label={digit === lastDigit ? 'Latest digit' : undefined}>
                                {digit === lastDigit ? '▼' : ''}
                            </span>
                            <div className={['bulk-trader__digit',
                                topThree[0] === digit ? 'bulk-trader__digit--top' : '',
                                topThree[1] === digit ? 'bulk-trader__digit--second' : '',
                                topThree[2] === digit ? 'bulk-trader__digit--third' : '',
                                lowest === digit ? 'bulk-trader__digit--least' : ''
                            ].join(' ')} title={count + ' of ' + sampleCount + ' ticks'}>
                                <b>{digit}</b>
                                <small>{percentage(count)}</small>
                            </div>
                        </div>
                    ))}
                </div>
                <div className='bulk-trader__rank-legend' aria-label='Historical frequency rankings'>
                    <span className='rank-first'>● 1st</span><span className='rank-second'>● 2nd</span>
                    <span className='rank-third'>● 3rd</span><span className='rank-least'>● Least</span>
                </div>

                        <div className='bulk-trader__history-heading'>Recent market digits <span>Latest highlighted</span></div>
                <div className='bulk-trader__recent' aria-label='Recent market digits'>
                    {recent.map((digit, index) => (
                        <span key={index} className={index === recent.length - 1 ? 'bulk-trader__recent-latest' : ''}
                            aria-label={index === recent.length - 1 ? 'Latest digit ' + digit : 'Digit ' + digit}>
                            {digit}
                        </span>
                    ))}
                </div>
                <div className='bulk-trader__analysis-stats'>
                    <span>Even <b>{percentage(analysis.even)}</b></span>
                    <span>Odd <b>{percentage(analysis.odd)}</b></span>
                    <span>0–4 <b>{percentage(analysis.low)}</b></span>
                    <span>5–9 <b>{percentage(analysis.high)}</b></span>
                </div>
                <p className='bulk-trader__frequency-note'>Historical frequencies, not next-tick predictions.</p>

                    </div>
                    {!mobileLayout && executionDock}
                </section>
            </div>
            <BulkReports records={records} journal={journal} accountId={activeAccountId}
                currency={currency} balance={walletBalance} isRunning={isRunning || isPreflighting || sessionSettling}
                onReset={resetReport} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} simulated={isSimulated}
                terminalSessionPanel={sessionPanel} terminalLayout terminalMobile={mobileLayout}
                terminalSessionKey={sessionId} terminalMobileSummary={{profit:sessionMetrics.netProfit,
                    confirmed:sessionMetrics.confirmed, settled:sessionMetrics.settled, open:sessionMetrics.open,
                    total:sessionProgress.total, completed:progress, running:isRunning, reason:sessionReason}} />
            {mobileLayout && executionDock}

        </section>
    );
});

export default BulkTrader;
