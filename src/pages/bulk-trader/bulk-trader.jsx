import { tradingRoute } from '../copy-trading/broadcast-session.mjs';
import { notifyTradingExecutionError } from '@/services/trading-execution-errors';
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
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
import { requiresManualMasterRoute, resolveManualPurchaseRoute } from '../manual-trader/manual-master-transport.mjs';
import { BULK_MASTER_MAX_WAVE, blocksAnotherBulkBatch, validateBulkPurchaseRoute, prepareBulkRoutedPurchase } from './bulk-master-routing.mjs';
import { useBulkPayoutQuotes } from './use-bulk-payout-quotes';
import BulkApiStatus from './bulk-api-status';
import BulkPerformance, {BulkFinancialHeadlines} from './bulk-performance';
import BulkMobileDock from './bulk-mobile-dock';
import {overallBulkMetrics} from './bulk-performance-model.mjs';
import BatchPreview from './batch-preview';
import {describeBatchPreview, compactBatchPreview} from './batch-preview-model.mjs';
import BulkTradeSetup from './bulk-trade-setup';
import BulkLiveDigits from './bulk-live-digits';
import {QuickDigitTrading,QuickOverUnder} from './bulk-quick-trades';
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
const getBulkApi = () => isAdminTestActive() ? api_base.api : chart_api.api;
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
    const setPrediction = value => update('prediction', value);
    const setSampleSize = value => update('sampleSize', value);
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
    // Desktop starts with a wide market view; opening reports reserves a third column.
    // The mobile fullscreen report retains its existing behavior.
    const [reportsOpen, setReportsOpen] = useState(false);
    const [desktopSummaryRequest, setDesktopSummaryRequest] = useState(0);
    const [mobileReportSection, setMobileReportSection] = useState(0);
    const [mobileLayout, setMobileLayout] = useState(() => window.innerWidth < 1024);
    useEffect(() => {
        let wasMobile=window.innerWidth<1024;
        const resize = () => {
            const nextMobile=window.innerWidth<1024;
            if(nextMobile!==wasMobile){
                wasMobile=nextMobile;
                setMobileLayout(nextMobile);
                // A breakpoint change must not unexpectedly open a fullscreen report.
                setReportsOpen(false);
            }
        };
        window.addEventListener('resize', resize);
        return () => window.removeEventListener('resize', resize);
    }, []);
    const [message, setMessage] = useState('');
    const [isPreflighting, setIsPreflighting] = useState(false);
    const [preflightPreview,setPreflightPreview]=useState(null);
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
    const accountLabel = isReal ? 'REAL ACCOUNT' : accountMode === 'demo' ? 'Practice account' : 'Select an account';
    const [walletUpdate,setWalletUpdate]=useState(null);
    const walletBalance=isSimulated&&walletUpdate?.accountId===activeAccountId&&walletUpdate.socket===api_base.api?.connection&&walletUpdate.simulated===isSimulated?walletUpdate.balance:client?.balance;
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
        } else {
            setStatus('idle');
            setMessage('');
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
                    }else if(isSimulated&&data.msg_type==='balance'&&data.balance){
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
        market, size: sampleSize, accountId: isSimulated ? activeAccountId : 'public' });
    const { sampleCount, currentPrice } = analysis;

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

    const showExecutionError = reason => { setMessage(reason); notifyTradingExecutionError('Bulk Trader', reason); };
    const begin = async (contractType, buttonLabel, dispatchDigit = Number(prediction)) => {
        if (runRef.current) {
            // Keep the action interactive so a second tap explains why the
            // previous batch has not finished, instead of silently doing nothing.
            if(!mobileLayout)setReportsOpen(true);
            showExecutionError('The previous batch is still processing its outstanding requests. Wait for its completion summary before starting another batch, or press Stop.');
            return;
        }
        if (preflightRef.current) {
            showExecutionError('The previous batch is still checking the selected account. No new orders have been sent.');
            return;
        }
        if (!valid) {
            showExecutionError(validation.errors.join(' '));
            return;
        }
        // A simulated account is never allowed to borrow a real Deriv socket.
        if (isSimulated && !isAdminTestTransportReady(api_base)) {
            showExecutionError('Selected account is not connected. Reconnect and retry.');
            return;
        }
        if (isSimulated && !isAdminTestSessionReady(api_base)) {
            try { await api_base.authorizeAndSubscribe(); }
            catch (error) { showExecutionError('Selected account could not initialize: '+messageFor(error)); return; }
            if (!isAdminTestSessionReady(api_base)) {
                showExecutionError('Selected account could not initialize. Retry the trade.');
                return;
            }
        }
        if (accountMode === 'unavailable') {
            showExecutionError('Select a verified authenticated Deriv account before trading.');
            return;
        }
        if (availableContracts && !availableContracts.has(contractType)) {
            showExecutionError('Deriv does not offer this contract type on the selected market. Choose another trade type or market.');
            return;
        }
        if (chosenMarket?.isOpen === false) {
            showExecutionError('The chosen market is closed or suspended.');
            return;
        }
        if (NEEDS_DIGIT.has(contractType) && (!Number.isInteger(dispatchDigit) ||
            dispatchDigit < 0 || dispatchDigit > 9 ||
            (contractType === 'DIGITOVER' && dispatchDigit === 9) ||
            (contractType === 'DIGITUNDER' && dispatchDigit === 0))) {
            showExecutionError('This contract is not available for the selected digit.');
            return;
        }
        const sessionConfig = makeBulkSessionConfig({ ...config, prediction: String(dispatchDigit) }, {
            accountId: activeAccountId, currency, contractType, buttonLabel,
        });
        const api = api_base.api;
        const executionSocket = api?.connection;
        if (!api || !api_base.is_authorized || executionSocket?.readyState !== 1 || api_base.account_id !== sessionConfig.accountId) {
            showExecutionError('Wait for the selected account WebSocket to connect.');
            return;
        }
        if (api_base.is_running) {
            showExecutionError('Stop your running Deriv bot before bulk trading on the same account.');
            return;
        }
        const previousUnconfirmed = recordsRef.current.some(item => item.status === 'unconfirmed');
        let routing;
        try { routing = tradingRoute('bulk', activeAccountId, accountMode, () => OAuthTokenExchangeService.getAccessToken(), isSimulated); }
        catch (error) { showExecutionError(messageFor(error)); return; }
        const routeRequired = requiresManualMasterRoute({...routing,simulated:isSimulated,mode:accountMode});
        // Unconfirmed records are never retried. A live demo trader can submit
        // an entirely NEW batch once the old operations have finished, without
        // having to erase their journal. Real-money accounts must reconcile
        // ambiguous buys first; keep simulation mode's existing safeguards.
        if (blocksAnotherBulkBatch(recordsRef.current,isReal||isSimulated)) {
            showExecutionError('An earlier purchase has no confirmation. Check the Deriv account statement before starting another batch. Only reset this local report after reconciling those purchases.');
            return;
        }
        if (previousUnconfirmed && !routeRequired) {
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
        let canDispatch = intentSafe;
        let purchaseRoute;
        // Confirmed open contracts are not an ambiguous purchase. They
        // continue settling independently while a fresh, explicit batch may
        // use available slots. The capacity scheduler enforces the combined
        // open/pending ceiling; unknown real-money buys remain blocked.
        setPreflightPreview(sessionConfig);
        setIsPreflighting(true);
        // Open desktop reports as soon as an eligible explicit run enters preflight.
        // Settlements never reopen a panel the user has subsequently hidden.
        if(!mobileLayout){setDesktopSummaryRequest(n=>n+1);setReportsOpen(true);}
        try {
            if(recordsRef.current.some(row=>row.status==='open'))void reconciliationRef.current?.();
            if (!intentSafe()) return;
            if(routeRequired){
                setMessage('Verifying '+(isReal?'real':'demo')+' purchase route…');
                try{
                    purchaseRoute=validateBulkPurchaseRoute(await resolveManualPurchaseRoute({
                        accountId:activeAccountId,mode:accountMode,broadcast:routing.broadcast,getSessionToken:()=>OAuthTokenExchangeService.getAccessToken(),
                        canSend:()=>canDispatch(),canReceive:identitySafe,
                    }));
                }catch(error){if(intentSafe())showExecutionError(messageFor(error));return;}
                if(!intentSafe())return;
                if(purchaseRoute.kind==='server'&&blocksAnotherBulkBatch(recordsRef.current,true)){
                    showExecutionError('An earlier purchase has no confirmation. Check the Deriv account statement before starting another master batch.');return;
                }
            }
            setMessage('Verifying selected account balance and batch exposure…');
            const funds = await verifyFunds(purchaseRoute?.kind==='server'?Math.min(sessionConfig.batchSize,BULK_MASTER_MAX_WAVE):sessionConfig.batchSize);
            if (!intentSafe()) return;
            if (!funds.allowed) { showExecutionError(funds.message); return; }
        } finally {
            preflightRef.current = false;
            if (mountedRef.current) { setIsPreflighting(false); setPreflightPreview(null); }
        }
        if (!intentSafe()) {
            showExecutionError('Account or connection changed before submission. No batch started.');
            return;
        }
        if(blocksAnotherBulkBatch(recordsRef.current,isReal||isSimulated||purchaseRoute?.kind==='server')){
            showExecutionError('An earlier purchase has no confirmation. Check the Deriv account statement before starting another batch.');return;
        }
        // Prevent overlapping batches across Bulk Trader component remounts
        // within THIS browser page (other tabs/devices remain independent).
        if (!acquireBulkRun(activeAccountId)) {
            showExecutionError('Another Bulk Trader batch is still processing on this account. Wait for its outstanding confirmations or check the Deriv statement.');
            return;
        }

        runRef.current = true;
        stopRef.current = false;
        // Preserve the existing mobile behavior: open the fullscreen report
        // only once the batch is accepted. Desktop already opened at preflight.
        setMobileReportSection(0);
        if(window.innerWidth<1024)setReportsOpen(true);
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
        canDispatch=isSafe;
        const runCanContinue=()=>isSafe()&&(!purchaseRoute||purchaseRoute.isCurrent());
        if(purchaseRoute?.kind==='server')log((isReal?'Real':'Demo')+' master server route · up to '+BULK_MASTER_MAX_WAVE+' orders per click; remaining orders expire with this click.');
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
                if (!runCanContinue()) return false;
                let pendingRecord = {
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
                        if(!proposal?.id||!Number.isFinite(price)||price<=0||price>sessionConfig.stake+1e-9)throw Error('Invalid purchase quote.');
                        if(usedProposalIds.has(String(proposal.id)))throw Error('Duplicate proposal identifier; purchase not sent.');
                        usedProposalIds.add(String(proposal.id));
                        payload={buy:proposal.id,price};
                    }else{
                        payload=makeDirectBuy(sessionConfig);
                    }
                    if(!runCanContinue()){
                        skipped++;upsertRunRecord({...pendingRecord,status:'skipped',reason:'Stopped before purchase.'});return false;
                    }
                    const prepared=prepareBulkRoutedPurchase({route:purchaseRoute,payload,
                        directBuy:()=>request(api,payload,15000,runCanContinue,undefined,true)});
                    if(prepared.operationId)pendingRecord={...pendingRecord,operationId:prepared.operationId};
                    phase='buy';
                    // Direct buys are not idempotent: persist intent BEFORE send;
                    // never fall back to a second buy if acknowledgement is lost.
                    upsertRunRecord({...pendingRecord,status:'buying',price},true);
                    const result=await prepared.send();
                    if (!/^\d+$/.test(String(result?.buy?.contract_id??'')) || !Number.isSafeInteger(Number(result?.buy?.contract_id)) || Number(result?.buy?.contract_id)<=0) {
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
                    if (failures===1 || (outcome.status==='unconfirmed' && unconfirmed===1)) notifyTradingExecutionError('Bulk Trader', reason+(outcome.status==='unconfirmed'?' — check your account statement before restarting.':''));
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
                    if (outcome.stop || (purchaseRoute && phase==='proposal') || (isSimulated && failures >= 2)) {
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
                maxWaveSize:purchaseRoute?.kind==='server'?BULK_MASTER_MAX_WAVE:undefined,
                shouldContinue: runCanContinue,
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
            const stopped = stopRef.current || !runCanContinue() || !!stats.reason;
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
                if (!failures && successes===0 && firstFailureReason && !stopRef.current) notifyTradingExecutionError('Bulk Trader', firstFailureReason);
                else if (!runCanContinue() && !stopRef.current) notifyTradingExecutionError('Bulk Trader', 'Account connection changed. Check outstanding purchases before restarting.');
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
                showExecutionError(`Bulk execution stopped unexpectedly: ${messageFor(error)}. Check the Deriv account statement for outstanding purchases.`);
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

    const reportReady=reportAccount===activeAccountId;
    const overallMetrics=overallBulkMetrics(records);
    const financialHeadlines=<BulkFinancialHeadlines sessionPnl={sessionId?sessionMetrics.netProfit:null} overallPnl={overallMetrics.netProfit}
        sessionCurrency={sessionDetails?.currency||currency} currency={currency} simulated={isSimulated}/>;
    const sessionPanel=<BulkPerformance metrics={sessionMetrics} overall={overallMetrics} session={sessionDetails}
        progress={{...sessionProgress,completed:progress,notDispatched}} inFlight={inFlight}
        status={status} waiting={capacityWait} reason={sessionReason} preflight={isPreflighting}
        currency={sessionDetails?.currency||currency} overallCurrency={currency} simulated={isSimulated} message={message}/>;

    const explainBlockedOrder=(type,digit)=>{
        if(configLocked)return;
        if(!valid)showExecutionError(validation.errors.join(' '));
        else if(availableContracts&&!availableContracts.has(type))showExecutionError('Deriv does not offer this contract type on the selected market.');
        else if(!validBulkDigit(type,Number(digit)))showExecutionError('This contract is not available for the selected digit.');
        else showExecutionError('The selected trade is not available. Check the trade settings.');
    };
    const dispatchDigitNow=n=>{
        if(configLocked||!requiresDigit||!validBulkDigit(tradeType,n)||!valid||availableContracts&&!availableContracts.has(tradeType))return;
        setPrediction(String(n));
        void begin(tradeType,selectedLabel,n);
    };
    const tradeSetup=<BulkTradeSetup config={config} markets={markets} availableContracts={availableContracts} marketError={marketError}
        currency={currency} disabled={configLocked} onChange={update}/>;
    const quickDigits = requiresDigit&&<QuickDigitTrading type={tradeType} label={selectedLabel} prediction={prediction}
        locked={configLocked} valid={valid} availableContracts={availableContracts} onExecute={dispatchDigitNow} onBlocked={digit=>explainBlockedOrder(tradeType,digit)} realMoney={isReal&&!isSimulated}/>;
    const validationNotice = (!valid&&<p className='bulk-trader__notice' role='status'>{validation.errors.join(' ')}</p>);
    const liveControl = (<div className='bulk-trader__live'>
                    <h2>Live Digit Analysis</h2><span className='bulk-trader__market-name'>{chosenMarket?.label || market}</span>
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
    const analysisBody = <BulkLiveDigits analysis={analysis} compact={mobileLayout}/>;

    const apiStatus = (<BulkApiStatus readBudget={tradingBudgetSnapshot}
                isConnected={()=>!!activeAccountId&&api_base.account_id===activeAccountId&&api_base.is_authorized&&api_base.api?.connection?.readyState===1&&isAdminTestActive()===isSimulated&&(!isSimulated||isAdminTestTransportReady(api_base))}
                running={isRunning} waiting={capacityWait} open={records.filter(row=>row.status==='open').length}
                reserved={records.filter(row=>['quoting','buying','unconfirmed'].includes(row.status)).length}
                pending={records.filter(row=>['quoting','buying'].includes(row.status)).length}
                unconfirmed={records.filter(row=>row.status==='unconfirmed').length} sessionReason={sessionReason}
                maxOpen={maxOpen} simulated={isSimulated} clay />);
    const quickOverUnder=<QuickOverUnder items={instantShortcuts} quotes={payoutQuotes} locked={configLocked} valid={valid}
        availableContracts={availableContracts} onExecute={(type,label,digit)=>begin(type,label,digit)} onBlocked={(type,digit)=>explainBlockedOrder(type,digit)} realMoney={isReal&&!isSimulated}/>;
    const executionDock=<>{quickOverUnder}{apiStatus}</>;

    const openMobileReport = index => {
        setMobileReportSection(index);
        setReportsOpen(true);
    };
    const reportPanel = (
        <BulkReports reportTitle='Trading reports' records={records} journal={journal} accountId={activeAccountId}
                currency={currency} balance={walletBalance} isRunning={isRunning || isPreflighting || sessionSettling}
                onReset={resetReport} reportsOpen={reportsOpen} onReportsToggle={setReportsOpen} simulated={isSimulated}
                terminalSessionPanel={sessionPanel} bulkClayReports bulkRun={{id:sessionId,status:isPreflighting?'Checking order':isRunning?(sessionReason?'Stopping':capacityWait?'Waiting':'Executing'):sessionSettling?'Settling':status==='finished'?'Completed':status==='stopped'?'Stopped':'Idle',checking:isPreflighting&&!isRunning,canStop:configLocked,onStop:stop}} bulkClayPerformance bulkFinancialHeadlines={financialHeadlines} desktopSummaryRequest={desktopSummaryRequest} terminalLayout terminalMobile={mobileLayout} simpleLayout softTraderTheme mobileInitialSection={mobileReportSection}
                onStop={stop} stopLabel={isPreflighting&&!isRunning?'Cancel queued trade':isRunning?'Stop · '+progress+'/'+sessionProgress.total:''}
                terminalSessionKey={sessionId} terminalMobileSummary={{profit:sessionMetrics.netProfit,
                    confirmed:sessionMetrics.confirmed, settled:sessionMetrics.settled, open:sessionMetrics.open,
                    total:sessionProgress.total, completed:progress, running:isRunning, reason:sessionReason}} />
    );
    const workspaceStatus = isPreflighting ? 'Checking order' : isRunning ? (sessionReason?'Stopping':capacityWait==='open'?'Waiting for settlement':capacityWait?'Waiting for capacity':'Executing') : sessionSettling ? 'Settling previous batch' : status==='finished' ? 'Completed' : status==='stopped' ? 'Stopped' : 'Ready';
    const mobileExecutionDock = <BulkMobileDock reportsOpen={reportsOpen} onReports={()=>openMobileReport(0)}
        canExecute={canExecute} locked={configLocked} checking={isPreflighting} running={isRunning} settling={sessionSettling}
        session={sessionDetails} metrics={sessionMetrics} valid={valid} quantity={numberTrades} exposure={exposure} currency={currency}
        realMoney={isReal&&!isSimulated} onExecute={()=>begin(tradeType,selectedLabel)} onBlocked={()=>explainBlockedOrder(tradeType,prediction)} onStop={stop} message={message} status={workspaceStatus} executionStatus={status}/>;
    // Both previews use the same active/preflight snapshot and validated amounts.
    const previewInput={config,valid,session:sessionDetails,preflight:preflightPreview?.accountId===activeAccountId?preflightPreview:null,
        running:isRunning,checking:isPreflighting,currency,marketLabel:symbol=>markets.find(item=>item.value===symbol)?.label||symbol,metrics:sessionMetrics};
    const headerPreview=compactBatchPreview(describeBatchPreview(previewInput));
    const batchPreview=<BatchPreview {...previewInput} mobile={mobileLayout} canExecute={canExecute&&!configLocked} onExecute={()=>begin(tradeType,selectedLabel)} onBlocked={()=>explainBlockedOrder(tradeType,prediction)} onStop={stop}
        status={workspaceStatus} reason={sessionReason} message={message} realMoney={isReal&&!isSimulated} simulated={isSimulated}/>;
    // Do not display old account records under the new account identity.
    // All hooks remain mounted while the account-switch effect loads records.
    if(!reportReady)return <section className='bulk-trader bulk-trader--terminal bulk-trader--friendly bulk-trader--clay' aria-busy='true'><p role='status'>Loading account reports…</p></section>;
    return (
        <section className={`bulk-trader bulk-trader--terminal bulk-trader--friendly bulk-trader--clay${mobileLayout ? ' bulk-trader--mobile-terminal' : ''}${reportsOpen ? ' bulk-trader--reports-open' : ''}`} aria-label='Bulk Trader'>
                <div className='bulk-trader__report-toolbar'>
                    <div className='bulk-trader__report-title'>
                        <h1>Bulk Trader</h1>
                        {!mobileLayout&&<span>Configure your batch. Execute with precision.</span>}
                    </div>
                    <div className='bt-header-preview' aria-label={headerPreview.description} title={headerPreview.description}>
                        <span>{headerPreview.contractMarket}</span>
                        <span>{headerPreview.amounts}</span>
                    </div>
                    <span className='bt-workspace-status bt-clay-pill' role='status' data-state={isPreflighting||capacityWait?'waiting':isRunning?'active':sessionSettling?'settling':'idle'}><i aria-hidden='true'/>{workspaceStatus}</span>
                    {!mobileLayout&&<button
                        type='button'
                        className='bulk-trader__report-toggle'
                        onClick={() => setReportsOpen(previous => !previous)}
                        aria-controls='bulk-reports-panel'
                        aria-expanded={reportsOpen}
                    >
                        <span aria-hidden='true'>▤</span>
                        {reportsOpen ? 'Hide reports' : 'View Summary / Transactions / Journal'}
                        <span aria-hidden='true'>{reportsOpen ? '›' : '‹'}</span>
                    </button>}
                </div>

            {mobileLayout ? <div className='bulk-trader__workspace bulk-trader__mobile-workspace' aria-label='Trading workspace'>
                {financialHeadlines}
                {batchPreview}
                {tradeSetup}
                {validationNotice}
                <section className='bt-mobile-quick-workspace' aria-label='Live market and immediate execution'>
                    <section className='bulk-trader__market-panel' aria-label='Live digit analysis'>
                        <div className='bulk-trader__analysis-header'>{liveControl}{sampleControl}</div>
                        {analysisBody}
                    </section>
                    {quickDigits}
                    {quickOverUnder}
                </section>
                {apiStatus}
            </div> : <div className='bulk-trader__workspace'>
                <section className='bulk-trader__configuration' aria-label='Trading configuration'>
                    {batchPreview}
                    {tradeSetup}
                    {quickDigits}
                    {validationNotice}
                    {executionDock}
                </section>
                <div className='bt-desktop-monitor'>
                    <section className='bulk-trader__market-panel bt-pinned-analysis' aria-label='Live digit analysis'>
                        <div className='bulk-trader__analysis-header'>
                            {liveControl}
                            {sampleControl}
                        </div>
                        {analysisBody}
                    </section>
                    {!reportsOpen&&financialHeadlines}
                </div>
                <div className='bt-desktop-report-slot' data-open={reportsOpen} aria-hidden={!reportsOpen}>
                    {reportPanel}
                </div>
            </div>}
            {mobileLayout&&mobileExecutionDock}
            {mobileLayout&&reportPanel}

        </section>
    );
});

export default BulkTrader;
