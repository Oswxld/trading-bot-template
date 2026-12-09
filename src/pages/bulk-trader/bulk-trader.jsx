import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { api_base } from '@/external/bot-skeleton';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { isAdminTestActive, isAdminTestTransportReady, isAdminTestSessionReady } from '@/services/admin-test-kit';
import { checkRealExposure, identifyBulkAccount } from './bulk-account-safety';
import { tradingBudgetSnapshot } from '@/services/trading-request-budget';
import { useStore } from '@/hooks/useStore';
import {
    createEarlySettlementBuffer,
    isVerifiedSettlement,
    mergeContractSettlement,
    planSettlementChecks, SETTLEMENT_RECOVERY, initialSettlementCheckMs,
} from './bulk-contract-monitor';
import {
    acquireBulkRun,
    classifyBulkFailure,
    releaseBulkRun,
} from './bulk-request-safety';
import { requestBulkApi } from './bulk-api-request';
import { makePendingBulkRecord, recoverInterruptedBulkRecords, upsertBulkRecord, retainBulkRecords } from './bulk-trade-records';
import { runCapacityBatches, sessionTarget, countOutstanding } from './bulk-capacity-execution';
import BulkReports from './bulk-reports';
import { ANALYSIS_PRESETS, validSampleSize } from './bulk-digit-window';
import { useBulkMarketAnalysis } from './use-bulk-market-analysis';
import { SINGLE_BATCH_LIMIT, validateStandaloneBulkConfig, validateBatchBalance, makeBulkSessionConfig, BULK_CONTRACTS, validBulkDigit } from './bulk-config';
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
const request = (api, payload, timeout = 15000, canSend = () => true, onThrottle, immediateOnly = false) =>
    requestBulkApi({
        api, payload, timeout, canSend, onThrottle, immediateOnly,
        reqId: ++nextRequestId,
    });

const BulkTrader = observer(() => {
    const { client } = useStore();
    const activeAccountId = client?.loginid || localStorage.getItem('active_loginid') || '';
    const configScope = activeAccountId ? (isAdminTestActive() ? 'simulated:' : 'authenticated:') + activeAccountId : '';
    const { config, update } = useBulkConfig(configScope);
    const { market, tradeType, prediction, sampleSize, duration, stake, quantity, maxOpen } = config;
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
    const [mobileReportSection, setMobileReportSection] = useState(0);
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

        // Multiple independent status reads can overlap. A slow response for
        // one contract never prevents a different contract being verified.
        const inFlightChecks = new Map(), started = new Map(), completed = new Map();
        const soldEvents = new Map();
        let fastTimer=null;
        const clearEvents=()=>{soldEvents.clear();clearTimeout(fastTimer);fastTimer=null;};
        const clearChecks=()=>{inFlightChecks.clear();started.clear();completed.clear();clearEvents();};
        const recoverUnsettled = (force = false) => {
            const api = observedApi, socket = observedSocket, generation = socketGeneration;
            const canObserve = () => validSocket(api) && observedApi === api &&
                observedSocket === socket && api?.connection === socket &&
                socketGeneration === generation && localStorage.getItem('active_loginid') === activeAccountId &&
                isAdminTestActive() === isSimulated && (!isSimulated || isAdminTestTransportReady(api_base));
            if (!api || !canObserve()) return Promise.resolve();
            const now=Date.now(), rows=recordsRef.current;
            const ids=new Set(rows.filter(row=>row.status==='open').map(row=>String(row.contractId)));
            for(const id of started.keys())if(!ids.has(id)&&!inFlightChecks.has(id)){started.delete(id);completed.delete(id);}
            for(const [id,at] of soldEvents)if(now-at>60000||(!ids.has(id)&&!runRef.current))soldEvents.delete(id);
            const pending=planSettlementChecks({rows,budget:tradingBudgetSnapshot(),inFlight:inFlightChecks,started,completed,soldEvents,now,force});
            const tasks=pending.map(item=>{
                const id=String(item.contractId), sendDeadline=now+3000;
                started.set(id,now);
                const stillOpen=()=>recordsRef.current.some(row=>String(row.contractId)===id&&row.status==='open');
                const task=Promise.resolve().then(async()=>{
                    try{
                        const data=await request(api,{proposal_open_contract:1,contract_id:Number(id)},5000,
                            ()=>canObserve()&&stillOpen()&&Date.now()<sendDeadline);
                        if(canObserve()&&String(data?.proposal_open_contract?.contract_id)===id)applyContractUpdate(data.proposal_open_contract);
                    }catch{/* only broker-verified outcomes settle a confirmed purchase */}
                }).finally(()=>{
                    if(inFlightChecks.get(id)!==task)return;
                    inFlightChecks.delete(id);
                    if(canObserve())completed.set(id,Date.now());
                });
                inFlightChecks.set(id,task);
                return task;
            });
            return Promise.allSettled(tasks);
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
                    clearChecks();
                }
                return;
            }
            if (observedApi === api && observedSocket === api.connection) return;
            listener?.unsubscribe?.();
            listener = null;
            observedApi = api;
            observedSocket = api.connection;
            const generation = ++socketGeneration;
            clearChecks();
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
                        if(!fastTimer)fastTimer=setTimeout(()=>{fastTimer=null;void recoverUnsettled();},0);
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
        }, SETTLEMENT_RECOVERY.watchMs);
        return () => {
            stopped = true;
            socketGeneration++;
            clearInterval(reconnectWatch);clearChecks();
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
    const validation = validateStandaloneBulkConfig(config);
    const valid = validation.valid;
    const exposure = validation.exposure ?? 0;
    const selectedLabel=BULK_CONTRACTS.find(([type])=>type===tradeType)?.[1]||'Matches';
    const requiresDigit=NEEDS_DIGIT.has(tradeType);
    const canExecute=valid&&validBulkDigit(tradeType,Number(prediction))&&(!availableContracts||availableContracts.has(tradeType));
    const chosenMarket = markets.find(item => item.value === market);
    const isRunning = status === 'running';
    const configLocked = isRunning || isPreflighting;
    const sessionMetrics = getSessionMetrics(records, sessionId);
    const sessionSettling = !!sessionId && !isRunning && (sessionMetrics.open > 0 || sessionMetrics.pending > 0);
    const instantShortcuts = shortcuts(prediction);
    const quoteApi = api_base.api;
    const quoteSocket = quoteApi?.connection;
    const quoteKey = JSON.stringify([configScope, market, stakeValue, durationTicks, prediction, currency,
        availableContracts ? [...availableContracts].sort() : null]);
    const quoteItems = instantShortcuts.filter(item => !availableContracts || availableContracts.has(item.type));
    const payoutQuotes = useBulkPayoutQuotes({
        key: quoteKey, api: quoteApi, socket: quoteSocket,
        enabled: !!socketMatches && accountMode !== 'unavailable' && !configLocked &&
            !api_base.is_running && !records.some(row=>row.status==='open') && chosenMarket?.isOpen !== false && Number.isFinite(stakeValue) &&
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
            if(!mobileLayout)setReportsOpen(true);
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
        // Confirmed open contracts are not an ambiguous purchase. They
        // continue settling independently while a fresh, explicit batch may
        // use available slots. The capacity scheduler enforces the combined
        // open/pending ceiling; unknown real-money buys remain blocked.
        setIsPreflighting(true);
        try {
            if(recordsRef.current.some(row=>row.status==='open'))void reconciliationRef.current?.();
            if (!intentSafe()) return;
            setMessage('Verifying selected account balance and batch exposure…');
            const funds = await verifyFunds(sessionConfig.batchSize);
            if (!intentSafe()) return;
            if (!funds.allowed) { setMessage(funds.message); return; }
        } finally {
            preflightRef.current = false;
            if (mountedRef.current) setIsPreflighting(false);
        }
        if (!intentSafe()) {
            setMessage('Account or connection changed before submission. No batch started.');
            return;
        }
        if((isReal||isSimulated)&&recordsRef.current.some(row=>row.status==='unconfirmed')){
            setMessage('An earlier purchase has no confirmation. Check the Deriv account statement before starting another batch.');return;
        }
        // Prevent overlapping batches across Bulk Trader component remounts
        // within THIS browser page (other tabs/devices remain independent).
        if (!acquireBulkRun(activeAccountId)) {
            setMessage('Another Bulk Trader batch is still processing on this account. Wait for its outstanding confirmations or check the Deriv statement.');
            return;
        }

        runRef.current = true;
        stopRef.current = false;
        // Desktop still opens reports on execution. Mobile keeps the live
        // workspace and persistent batch summary accessible instead of opening
        // a full-screen modal over the controls; detailed reports are on demand.
        if(!mobileLayout)setReportsOpen(true);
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

        // Manual clicks never queue a purchase for later API capacity.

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
                        const quote=await request(api,makeProposal(sessionConfig,true),15000,isSafe,undefined,true);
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
                    const result=await request(api,payload,15000,isSafe,undefined,true);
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
                        durationTicks:sessionConfig.durationTicks,
                        settlementCheckAfter: Date.now() + initialSettlementCheckMs(sessionConfig.market,sessionConfig.durationTicks),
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
                oneShot:true,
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
            const stopped = stopRef.current || !isSafe() || !!stats.reason;
            const finalReason = (riskRef.current?.id === runId && riskRef.current.latch.reason()) || stats.reason ||
                (stopped ? 'Execution stopped or account connection changed' : sessionConfig.batchMode === 'single' ? 'Single batch closed; remaining orders will not be retried' : 'Maximum operations reached');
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
                setMessage((stopped?'Stopped. ':'Completed. ')+stats.completed+'/'+stats.total+' operations · '+successes+' confirmed. Purchased / requested: '+successes+' / '+stats.total+'.'+((skipped+stats.notDispatched)>0?' '+(skipped+stats.notDispatched)+' skipped; not queued.':'')+(unconfirmed?' '+unconfirmed+' unconfirmed — check account statement.':failures?' '+failures+' failed — see Journal.':getSessionMetrics(recordsRef.current,runId).open>0?' Settling…':''));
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
        if (recordsRef.current.some(row => ['open','buying','quoting','unconfirmed'].includes(row.status))) {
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
                    currency={sessionDetails?.currency || currency} balance={walletBalance} simulated={isSimulated} showIdle={false} simple />
    );

    const marketControl = (
        <label className='bulk-trader__market-control'>Volatility index
            <select value={market} disabled={configLocked} onChange={e=>setMarket(e.target.value)}>
                {markets.map(item=><option key={item.value} value={item.value} disabled={item.isOpen===false}>{item.label}{item.isOpen===false?' (closed)':''}</option>)}
            </select>
        </label>
    );
    const dispatchDigitNow=n=>{
        if(configLocked||!requiresDigit||!validBulkDigit(tradeType,n)||!valid||availableContracts&&!availableContracts.has(tradeType))return;
        setPrediction(String(n));
        void begin(tradeType,selectedLabel,n);
    };
    const typeControl = (<label>Trade type
                        <select aria-label='Trade type' value={tradeType} disabled={configLocked} onChange={e=>setTradeType(e.target.value)}>
                            {BULK_CONTRACTS.map(([type,label])=><option key={type} value={type} disabled={availableContracts&&!availableContracts.has(type)}>{label}</option>)}
                        </select>
                    </label>);
    const digitControl = (requiresDigit&&<label>Digit
                        <select aria-label='Digit' value={prediction} disabled={configLocked} onChange={e=>setPrediction(e.target.value)}>
                            {Array.from({length:10},(_,n)=><option key={n} value={n} disabled={!validBulkDigit(tradeType,n)}>{n}</option>)}
                        </select>
                    </label>);
    const stakeControl = (<label>Stake per execution
                        <input aria-label='Stake per execution' type='number' min='0.01' step='0.01' value={stake} disabled={configLocked} onChange={e=>setStake(e.target.value)}/>
                    </label>);
    const quantityControl = (<label>Number of runs at once
                        <input aria-label='Number of runs at once' type='number' min='1' max={SINGLE_BATCH_LIMIT} step='1' value={quantity} disabled={configLocked} onChange={e=>setQuantity(e.target.value)}/>
                    </label>);
    const durationControl = (<details className='bulk-trader__duration-option'><summary>Duration · {duration} {Number(duration)===1?'tick':'ticks'}</summary>
                        <label>Duration (ticks)<input type='number' min='1' max='10' step='1' disabled={configLocked} value={duration} onChange={e=>setDuration(e.target.value)}/></label>
                    </details>);
    const totalControl = (<div className='bulk-trader__simple-total'><span>Total stake</span><strong>{valid?exposure.toFixed(2):'—'} {currency}</strong></div>);
    const realNotice = (isReal&&!isSimulated&&<p className='bulk-trader__real-dispatch-warning' role='note'>Real money — Execute and quick buttons place orders immediately.</p>);
    const simulationNotice = (isSimulated&&<p className='bulk-trader__simulation-notice' role='note'>SIMULATED — NO REAL FUNDS</p>);
    const executeControl = (<button className='bulk-trader__execute' type='button' disabled={!canExecute||isPreflighting} onClick={()=>begin(tradeType,selectedLabel)}>
                        Execute ×{valid?numberTrades:'—'}
                    </button>);
    const quickDigits = (requiresDigit&&<>
                        <span className='bulk-trader__quick-label'>{mobileLayout?'Quick digits · tap to execute '+selectedLabel:'Quick digit · select & execute'}</span>
                        <div className='bulk-trader__digit-choices' aria-label='Quick digit execution'>
                            {Array.from({length:10},(_,n)=><button key={n} type='button' aria-label={'Execute '+selectedLabel+' '+n}
                                aria-pressed={Number(prediction)===n} disabled={configLocked||!valid||!validBulkDigit(tradeType,n)||availableContracts&&!availableContracts.has(tradeType)}
                                onClick={()=>dispatchDigitNow(n)}>{n}</button>)}
                        </div>
                    </>);
    const validationNotice = (!valid&&<p className='bulk-trader__notice' role='status'>{validation.errors.join(' ')}</p>);
    const liveControl = (<div className='bulk-trader__live'>
                    <h2>Digit circles</h2><span className='bulk-trader__market-name'>{chosenMarket?.label || market}</span>
                    <strong>{currentPrice}</strong>
                    <span role='status' className='bulk-trader__analysis-status'>
                        {sampleCount}/{sampleSize} ticks · {analysis.status}
                    </span>
                    {analysis.error && <span>{analysis.error}</span>}
                </div>);
    const sampleControl = (<div className='bulk-trader__analysis-control'>
                    <label>Analysis ticks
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

                        </div>);
    const analysisBody = (<div className='bulk-trader__analysis-body'>
                <div className='bulk-trader__digits'>
                    {counts.map((count, digit) => {
                        const rank = topThree[0] === digit ? 'top' : topThree[1] === digit ? 'second' :
                            topThree[2] === digit ? 'third' : lowest === digit ? 'least' : '';
                        const latest = digit === lastDigit;
                        const rankLabel = {top:'1st',second:'2nd',third:'3rd',least:'Least frequent'}[rank];
                        return <div key={digit} className='bulk-trader__digit-cell'>
                            <span className='bulk-trader__tick-indicator' aria-hidden='true'>
                                {latest && <svg viewBox='0 0 28 20' focusable='false'><path d='M1 1H27L14 19Z' fill='currentColor'/></svg>}
                            </span>
                            <div className={`bulk-trader__digit${rank ? ' bulk-trader__digit--'+rank : ''}`}
                                role='img' aria-label={`Digit ${digit}: ${percentage(count)}${rankLabel?', '+rankLabel:''}${latest?', latest tick':''}`}
                                title={count+' of '+sampleCount+' ticks'+(rankLabel?' · '+rankLabel:'')+(latest?' · Latest tick':'')}>
                                <svg className='bulk-trader__digit-ring' viewBox='0 0 100 100' aria-hidden='true' focusable='false'>
                                    <circle className='bulk-trader__ring-track' cx='50' cy='50' r='44' fill='none' strokeWidth='5'/>
                                    <path className='bulk-trader__mobile-arc-track' d='M 6 50 A 44 44 0 0 1 94 50' fill='none' strokeWidth='5' strokeLinecap='round'/>
                                    {rank && <path className='bulk-trader__ring-arc' d='M 6 50 A 44 44 0 0 1 94 50'
                                        fill='none' strokeWidth='5' strokeLinecap='round'/>}
                                </svg>
                                <b>{digit}</b>
                                <small>{percentage(count)}</small>
                            </div>
                        </div>;
                    })}
                </div>
                <div className='bulk-trader__rank-legend' aria-label='Historical frequency rankings'>
                    <span className='rank-first'>● 1st</span><span className='rank-second'>● 2nd</span>
                    <span className='rank-third'>● 3rd</span><span className='rank-least'>● Least</span>
                </div>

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
                <span className='bulk-trader__frequency-note'>Past ticks · not a prediction</span>

                    </div>);
    const mobileDurationControl = <label>Duration (ticks)<input aria-label='Duration (ticks)' type='number' min='1' max='10' step='1' disabled={configLocked} value={duration} onChange={e=>setDuration(e.target.value)}/></label>;
    const apiStatus = (<BulkApiStatus readBudget={tradingBudgetSnapshot}
                isConnected={()=>!!activeAccountId&&api_base.account_id===activeAccountId&&api_base.is_authorized&&api_base.api?.connection?.readyState===1&&isAdminTestActive()===isSimulated&&(!isSimulated||isAdminTestTransportReady(api_base))}
                running={isRunning} waiting={capacityWait} open={records.filter(row=>row.status==='open').length}
                reserved={records.filter(row=>['quoting','buying','unconfirmed'].includes(row.status)).length}
                maxOpen={maxOpen} simulated={isSimulated} simple />);
    const executionDock=(
        <div className='bulk-trader__execution-dock' aria-label='Trading execution controls'>
            {!mobileLayout&&apiStatus}
            <section className='bulk-trader__instant-dispatch' aria-label='1-Click Instant Dispatch'>
                <h2>{mobileLayout?'Quick trades · Over / Under':'Quick trades'}</h2>
                <div className='bulk-trader__dispatch-grid'>
                    {instantShortcuts.map(item=>{
                        const offered=!availableContracts||availableContracts.has(item.type),quote=payoutQuotes[item.key];
                        return <button key={item.id} type='button' aria-label={item.label}
                            className='bulk-trader__dispatch-button' data-contract-type={item.type} disabled={configLocked||!valid||!item.valid||!offered}
                            title={item.label+' · '+(quote?'Indicative gross payout multiplier; final payout may differ.':'Submit one batch')}
                            onClick={()=>begin(item.type,item.label,item.digit)}>
                            <span>{mobileLayout?(item.type==='DIGITOVER'?'O':'U')+item.digit:item.label}</span><small>{quote?quote.multiplier.toFixed(2)+'×':'—'}</small>
                        </button>;
                    })}
                </div>
            </section>
            {mobileLayout&&apiStatus}
            {!mobileLayout&&isPreflighting&&!isRunning&&<button className='bulk-trader__stop' type='button' onClick={stop}>Cancel queued trade</button>}
            {!mobileLayout&&isRunning&&<button className='bulk-trader__stop' type='button' onClick={stop}>Stop · {progress}/{sessionProgress.total}</button>}
            {!mobileLayout&&message&&<p className='bulk-trader__feedback' role='status' aria-live='polite'>{message}</p>}
        </div>
    );

    const openMobileReport = index => {
        setMobileReportSection(index);
        setReportsOpen(true);
    };
    const overallMobileMetrics = mobileLayout ? getSessionMetrics(records.map(row=>({...row,sessionId:'overall-report'})), 'overall-report') : null;
    const mobileReportsStrip = mobileLayout&&(
        <section className='bulk-trader__mobile-reports-strip' aria-label='Mobile trading reports'>
            <nav aria-label='Quick report access'>
                {['Summary','Transactions','Journal'].map((label,index)=><button key={label} type='button'
                    aria-label={'Open '+label+' report'} aria-controls={reportsOpen?'bulk-reports-panel':undefined}
                    aria-expanded={reportsOpen&&mobileReportSection===index} onClick={()=>openMobileReport(index)}>{label}</button>)}
            </nav>
            <div className='bulk-trader__mobile-report-stats' aria-label='Overall recorded trades and win rate'>
                <span>{overallMobileMetrics.winRate===null?'—':overallMobileMetrics.winRate.toFixed(1)+'%'} WR</span>
                <span>{overallMobileMetrics.confirmed} runs</span>
            </div>
        </section>
    );
    const requestedBatch = sessionDetails?.total || 0;
    const confirmedBatch = sessionMetrics.confirmed;
    const batchProfit = sessionMetrics.netProfit;
    const batchCurrency = sessionDetails?.currency || currency;
    const mobileExecutionDock = (
        <section className='bulk-trader__mobile-bottom-dock' aria-label='Mobile execution dock'>
            <div className='bulk-trader__mobile-batch-metrics'>
                <div><small>Batch P/L</small><strong className={batchProfit>0?'is-positive':batchProfit<0?'is-negative':''}>{sessionId?(batchProfit>0?'+':'')+batchProfit.toFixed(2)+' '+batchCurrency:'—'}</strong></div>
                <div><small>Purchased / requested</small><strong className='bulk-trader__mobile-purchase-count' data-testid='mobile-purchase-count'>{confirmedBatch}/{requestedBatch||'—'}</strong></div>
                <div><small>{sessionId?'Batch requested stake':'Requested stake'}</small><strong>{sessionId?(sessionDetails.stake*requestedBatch).toFixed(2)+' '+batchCurrency:valid?exposure.toFixed(2)+' '+currency:'—'}</strong></div>
            </div>
            {requestedBatch>0&&<progress className='bulk-trader__mobile-purchase-progress' aria-label='Confirmed purchases out of requested' max={requestedBatch} value={Math.min(confirmedBatch,requestedBatch)}/>}
            {sessionId&&!isRunning&&!isPreflighting&&confirmedBatch<requestedBatch&&<small className='bulk-trader__mobile-partial-note'>{sessionMetrics.unconfirmed>0?'Unconfirmed purchases — check account statement.':'Batch closed. Remaining orders not queued.'}</small>}
            {sessionId&&sessionMetrics.unconfirmed>0&&(isRunning||isPreflighting)&&<small className='bulk-trader__mobile-partial-note'>Unconfirmed purchases — check account statement.</small>}
            {message&&<p className='bulk-trader__feedback bulk-trader__mobile-feedback' role='status' aria-live='polite'>{message}</p>}
            <div className='bulk-trader__mobile-dock-actions'>
                <button className='bulk-trader__execute' type='button' disabled={!canExecute||configLocked} onClick={()=>begin(tradeType,selectedLabel)}>
                    <span>Execute ×{valid?numberTrades:'—'}</span><small>{valid?exposure.toFixed(2)+' '+currency:'—'}{isReal&&!isSimulated?' · REAL':isSimulated?' · SIMULATED':''}</small>
                </button>
                <button className='bulk-trader__mobile-dock-stop' type='button' disabled={!configLocked} onClick={stop}
                    aria-label={isPreflighting&&!isRunning?'Cancel queued trade':isRunning?'Stop · '+progress+'/'+requestedBatch:'Stop'}>
                    {isPreflighting&&!isRunning?'Cancel':'Stop'}{isRunning&&<small>{progress}/{requestedBatch}</small>}
                </button>
            </div>
        </section>
    );
    return (
        <section className={`bulk-trader bulk-trader--terminal bulk-trader--friendly${mobileLayout ? ' bulk-trader--mobile-terminal' : ''}${reportsOpen ? ' bulk-trader--reports-open' : ''}`} aria-label='Bulk Trader'>
                <div className='bulk-trader__report-toolbar'>
                    <div className='bulk-trader__report-title'>
                        <strong>Bulk Trader</strong>
                        {isSimulated&&<span>SIMULATED — NO REAL FUNDS</span>}
                    </div>
                    <button
                        type='button'
                        className='bulk-trader__report-toggle'
                        onClick={() => { if(mobileLayout&&!reportsOpen)openMobileReport(0);else setReportsOpen(previous => !previous); }}
                        aria-controls='bulk-reports-panel'
                        aria-expanded={reportsOpen}
                    >
                        <span aria-hidden='true'>▤</span>
                        {reportsOpen ? 'Hide reports' : mobileLayout ? 'Reports' : 'View Summary / Transactions / Journal'}
                        <span aria-hidden='true'>{reportsOpen ? '›' : '‹'}</span>
                    </button>
                </div>

            {mobileLayout ? <div className='bulk-trader__workspace bulk-trader__mobile-workspace'>
                <section className='bulk-trader__mobile-top' aria-label='Mobile market and contract controls'>
                    <div className='bulk-trader__mobile-market-row'>{marketControl}{sampleControl}</div>
                    <div className='bulk-trader__mobile-contract-row'>{typeControl}{mobileDurationControl}</div>
                    {marketError&&<p className='bulk-trader__market-error' role='status'>{marketError}</p>}
                </section>
                <section className='bulk-trader__market-panel' aria-label='Live digit analysis and execution'>
                    {liveControl}
                    {analysisBody}
                </section>
                <section className='bulk-trader__configuration' aria-label='Trading configuration'>
                    <div className='bulk-trader__mobile-config-grid'>{digitControl}{stakeControl}{quantityControl}{totalControl}</div>
                    {realNotice}{simulationNotice}
                    {quickDigits}
                    {validationNotice}
                    {executionDock}
                </section>
            </div> : <div className='bulk-trader__workspace'>
                <section className='bulk-trader__configuration' aria-label='Trading configuration'>
                    <header className='bulk-trader__panel-heading'><h2>Bulk Trader</h2></header>
                    {marketControl}
                    {marketError&&<p className='bulk-trader__market-error' role='status'>{marketError}</p>}
                    {typeControl}
                    {digitControl}
                    {stakeControl}
                    {quantityControl}
                    {durationControl}
                    {totalControl}
                    {realNotice}
                    {simulationNotice}
                    {executeControl}
                    {quickDigits}
                    {validationNotice}
                    {!reportsOpen&&!mobileLayout&&sessionId&&sessionPanel}
                </section>
                <section className='bulk-trader__market-panel' aria-label='Live digit analysis and execution'>
                    <div className='bulk-trader__analysis-header'>
                {liveControl}
                    {sampleControl}
                    </div>
                    {analysisBody}
                    {executionDock}
                </section>
            </div>}
            {mobileReportsStrip}
            {mobileLayout&&mobileExecutionDock}
            <BulkReports reportTitle='Trading reports' records={records} journal={journal} accountId={activeAccountId}
                currency={currency} balance={walletBalance} isRunning={isRunning || isPreflighting || sessionSettling}
                onReset={resetReport} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} simulated={isSimulated}
                terminalSessionPanel={sessionPanel} terminalLayout terminalMobile={mobileLayout} simpleLayout softTraderTheme mobileInitialSection={mobileReportSection}
                onStop={stop} stopLabel={isPreflighting&&!isRunning?'Cancel queued trade':isRunning?'Stop · '+progress+'/'+sessionProgress.total:''}
                terminalSessionKey={sessionId} terminalMobileSummary={{profit:sessionMetrics.netProfit,
                    confirmed:sessionMetrics.confirmed, settled:sessionMetrics.settled, open:sessionMetrics.open,
                    total:sessionProgress.total, completed:progress, running:isRunning, reason:sessionReason}} />

        </section>
    );
});

export default BulkTrader;
