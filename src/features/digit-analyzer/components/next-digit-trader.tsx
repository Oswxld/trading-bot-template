import { useEffect, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import {
    getAdminTestAccounts,
    getAdminTestBalances,
    isAdminTestActive,
    isAdminTestRequested,
    isAdminTestSessionReady,
    TEST_DEMO_ID,
    TEST_REAL_ID,
} from '@/services/admin-test-kit';
import { acquireBulkRun, releaseBulkRun } from '@/pages/bulk-trader/bulk-request-safety';
import { makePendingBulkRecord, recoverInterruptedBulkRecords, upsertBulkRecord } from '@/pages/bulk-trader/bulk-trade-records';
import BulkReports from '@/pages/bulk-trader/bulk-reports';
import QuantTradingActions from './quant-trading-actions';
import { overallIdentity, readOverall, beginOverall, recordOverall, completeOverall, sameConfiguration } from '@/pages/bulk-trader/analysis-overall-ledger';
import { getAdminAuthUser } from '@/services/admin-supabase-auth';
import { placeNextDigitMatch, preflightNextDigitAccount, selectNextDigitBatchCandidate, prepareNextDigitBatchQuotes } from '../services/next-digit-order';
import { nextDigitCandidates, nextDigitLabel } from '../services/next-digit-contract-choice';
import { MAX_NEXT_DIGIT_TRADES, validateNextDigitSettings, stopReason, slots, funds, waveSize, batchTarget, canStartBatch, nextDigitSummary, singleBatchOutcome, pairedPurchaseCapacity, waitForBatchDispatchTick, allowsNextDigitMarket, SAME_TICK_MARKET_NOTICE } from '../services/next-digit-session.mjs';
import { overUnderRequest, overUnderWaitMs, safeToPause } from '../services/over-under-rate-limit';
import { readBrokerBalance, syncBrokerClock } from '../services/over-under-order';
import { isFreshBrokerTick } from '../services/over-under-model';
import { pruneReport } from '../services/over-under-session';
import type { NextDigitPrediction } from '../services/next-digit-transition';
import type { AnalyzerTick } from '../types/digit-analyzer.types';

type ContractMode = 'matches' | 'differs' | 'auto';
const CONTRACT_MODE_LABELS: Record<ContractMode,string> = {matches:'Matches only',differs:'Differs only',auto:'Auto · Matches & Differs'};
type AccountMode = 'real' | 'demo' | 'unavailable';
type Account = {
    id: string;
    mode: AccountMode;
    currency: string;
    verified: boolean;
    simulated: boolean;
    reason: string;
};
type TradeRecord = { contractType?: string; contractId: string; digit: number; symbol: string; price: number; profit: number; status: string; at: number };
type ReportRow = {
    localId: string;
    number: number;
    timestamp: number;
    contractId: string | null;
    symbol: string;
    symbolName: string;
    contractType: string;
    prediction: string | null;
    price: number | null;
    status: string;
    profit: number | null;
    payout: number | null;
    entrySpot: number | string | null;
    exitSpot: number | string | null;
    reason?: string;
    reconciled?: boolean;
    batchId?:number;
    signalTickId?:string;
    dispatchTickId?:string;
    entryTickTime?:number|null;
    exitTickTime?:number|null;
};
type JournalRow = { id: number; timestamp: number; message: string };
type Candidate = {contractType:string;digit:number;p?:number};
type Batch = {id:number; signal:AnalyzerTick; dispatchTick:AnalyzerTick|null;requested:number;attempted:number;confirmed:number;settled:number;closed:boolean;choice:Candidate|null;candidates:Candidate[];exitKnown:number;exitGroups:Map<string,number>};
type RunState = {
    api:NonNullable<typeof api_base.api>;
    clock:Awaited<ReturnType<typeof syncBrokerClock>>;
    execution:'sequential'|'concurrent';
    cap:number;
    bulk:boolean;
    batchSize:number;
    batchExecution:'same-tick'|'continuous';
    repetition:'single'|'repeat';
    takeProfit:number|null;
    lossLimit:number;
    manualDigit:number|null;
    balance:number;
    brokerBalance:number;
    pending:number;
    inFlight:number;
    purchased:number;
    attempted:number;
    batchCount:number;
    batch:Batch|null;
    open:Map<string,{contractId:string;price:number}>;
    startedAt:number;
    finalReason:string;
    overallTracker?: ReturnType<typeof beginOverall>;
    contractMode: ContractMode;
    id: string;
    mode: Exclude<AccountMode, 'unavailable'>;
    simulated: boolean;
    currency: string;
    symbol: string;
    running: boolean;
    busy: boolean;
    locked: boolean;
    lastTickId: string;
    count: number;
    profit: number;
    losses: number;
    stake: number;
    limit: number;
    stopLoss: number;
};
const emptyAccount: Account = { id: '', mode: 'unavailable', currency: '', verified: false, simulated: false, reason: 'Log in with Deriv to enable trading.' };
const historyKey = (id: string) => `next-digit:history:${id}`;
const blockedKey = (id: string) => `next-digit:unconfirmed:${id}`;
const reportsKey = (id: string) => `next-digit:reports:${id}`;
const journalKey = (id: string) => `next-digit:journal:${id}`;
const readReportRows = (id: string, recover = false): ReportRow[] => {
    if (!id) return [];
    try {
        const result = JSON.parse(sessionStorage.getItem(reportsKey(id)) || '[]');
        return Array.isArray(result) ? pruneReport(recover ? recoverInterruptedBulkRecords(result) : result, 2200) : [];
    } catch { return []; }
};
const readJournal = (id: string): JournalRow[] => {
    try {
        const result = JSON.parse(sessionStorage.getItem(journalKey(id)) || '[]');
        return Array.isArray(result) ? result.slice(0, 200) : [];
    } catch { return []; }
};
let nextJournalId = Date.now();
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Deriv request could not be completed.';
const readHistory = (id: string): TradeRecord[] => {
    if (!id) return [];
    try {
        const value = JSON.parse(sessionStorage.getItem(historyKey(id)) || '[]');
        return Array.isArray(value) ? value.slice(0, 30) : [];
    } catch { return []; }
};
const storeHistory = (id: string, record: TradeRecord) => {
    try {
        sessionStorage.setItem(historyKey(id), JSON.stringify([record, ...readHistory(id)].slice(0, 30)));
    } catch { /* Disabled browser storage must never change broker outcomes. */ }
};

/** Broker-backed accounts and explicitly authenticated local sessions are separate. */
const readAccount = (): Account => {
    if (typeof window === 'undefined') return emptyAccount;
    const id = localStorage.getItem('active_loginid') || '';
    if (isAdminTestActive()) {
        // These are the ONLY two test IDs. Never decide session type from
        // a CR/VRT prefix, a cached balance, or an unverified browser flag.
        const allowed = id === TEST_DEMO_ID || id === TEST_REAL_ID;
        const mock = api_base.api as (typeof api_base.api & {
            isAdminSimulation?: boolean;
            simulatedAccountId?: string;
        }) | null;
        const account = allowed ? getAdminTestAccounts().find(item => item.account_id === id) : null;
        const mode: AccountMode = id === TEST_DEMO_ID && account?.account_type === 'demo'
            ? 'demo' : id === TEST_REAL_ID && account?.account_type === 'real'
                ? 'real' : 'unavailable';
        const verified = Boolean(mode !== 'unavailable' &&
            mock?.isAdminSimulation === true &&
            mock.simulatedAccountId === id && isAdminTestSessionReady(api_base));
        return {
            id: allowed ? id : '',
            mode,
            currency: account?.currency ?? '',
            verified,
            simulated: true,
            reason: verified
                ? 'Connected to the selected Deriv Options account.'
                : 'Waiting for the selected Deriv Options account to authenticate.',
        };
    }
    // When an Admin Test Kit login has been requested but not verified, NEVER fall
    // through to a genuine broker socket or reuse cached Deriv OAuth data.
    if (isAdminTestRequested()) {
        return { ...emptyAccount, simulated: true,
            reason: 'Account session is not authenticated or balance sync is not ready. No trading allowed.' };
    }
    if ((api_base.api as (typeof api_base.api & { isAdminSimulation?: boolean }) | null)?.isAdminSimulation) {
        return { ...emptyAccount, reason: 'Account connection is resetting. Reconnect to Deriv OAuth.' };
    }
    const connected = Boolean(id && api_base.is_authorized &&
        api_base.account_id === id &&
        (api_base.account_info as { loginid?: string }).loginid === id &&
        api_base.api?.connection?.readyState === 1);
    const account = DerivWSAccountsService.getStoredAccounts()?.find(item => item.account_id === id);
    const liveInfo = api_base.account_info as { loginid?: string; is_virtual?: number | boolean; currency?: string };
    const socketMode = connected && liveInfo.is_virtual !== undefined
        ? (liveInfo.is_virtual === 1 || liveInfo.is_virtual === true ? 'demo' : 'real') : 'unavailable';
    const mode: AccountMode = account?.account_type === 'real' || account?.account_type === 'demo'
        ? account.account_type : socketMode;
    const currency = account?.currency || (connected ? liveInfo.currency : '') || '';
    const verified = connected && mode !== 'unavailable' && !!currency;
    return {
        id, mode, currency, verified, simulated: false,
        reason: !id ? 'Log in with Deriv first.' :
            !connected ? 'Waiting for the selected Deriv Options account to authenticate.' :
            mode === 'unavailable' ? 'Account type not verified. Reconnect Deriv OAuth.' :
            'Connected to the selected Deriv Options account.',
    };
};

const NextDigitTrader = ({
    symbol, marketName, prediction, latestTick, tickStatus, marketRecovering=false, onRunMarketCheck, onSameTickMarketRestriction,
}: {
    symbol: string;
    marketName: string;
    prediction: NextDigitPrediction | null;
    latestTick: AnalyzerTick | null;
    tickStatus: string;
    marketRecovering?: boolean;
    onRunMarketCheck?: ()=>void;
    onSameTickMarketRestriction?:(restricted:boolean)=>void;
}) => {
    const [account, setAccount] = useState<Account>(readAccount);
    const [contractMode, setContractMode] = useState<ContractMode>('matches');
    const [stake, setStake] = useState('0.50');
    const [maxTrades, setMaxTrades] = useState('5');
    const [stopLoss, setStopLoss] = useState('2.50');
    const [takeProfit,setTakeProfit]=useState('');
    const [lossLimit,setLossLimit]=useState('3');
    const [execution,setExecution]=useState<'sequential'|'concurrent'>('sequential');
    const [maxConcurrent,setMaxConcurrent]=useState('5');
    const [bulk,setBulk]=useState(false);
    const [batchSize,setBatchSize]=useState('60');
    const [batchExecution,setBatchExecution]=useState<'same-tick'|'continuous'>('same-tick');
    const sameTickRestricted=bulk&&batchExecution==='same-tick';
    const marketAllowed=allowsNextDigitMarket(symbol,bulk,batchExecution);
    useEffect(()=>{
        onSameTickMarketRestriction?.(sameTickRestricted);
        return ()=>onSameTickMarketRestriction?.(false);
    },[sameTickRestricted,onSameTickMarketRestriction]);
    const [repetition,setRepetition]=useState<'single'|'repeat'>('single');
    const [manualDigit,setManualDigit]=useState('');
    const [heartbeat,setHeartbeat]=useState(0);
    const [draining,setDraining]=useState(false);
    const [executionSummary,setExecutionSummary]=useState<ReturnType<typeof nextDigitSummary>|null>(null);
    const feedRef=useRef({tickStatus,marketRecovering});
    feedRef.current={tickStatus,marketRecovering};
    const armCancel=useRef(false);

    const [status, setStatus] = useState('Analysis only. Automatic trading is OFF. Press Run to see account checks and reports.');
    const [running, setRunning] = useState(false);
    const [arming, setArming] = useState(false);
    const locked=running||arming||draining;
    const [summary, setSummary] = useState({ count: 0, profit: 0 });
    const [history, setHistory] = useState<TradeRecord[]>(() => readHistory(readAccount().id));
    const [reportsOpen, setReportsOpen] = useState(false);
    const [expandRequest, setExpandRequest] = useState(0);
    const [sessionLimit, setSessionLimit] = useState<number | null>(null);
    const sessionRows = useRef(new Map<string, ReportRow>());
    const [records, setRecords] = useState<ReportRow[]>(() => readReportRows(readAccount().id, true));
    const [journal, setJournal] = useState<JournalRow[]>(() => readJournal(readAccount().id));
    const [blocked, setBlocked] = useState(() =>
        typeof window !== 'undefined' ? sessionStorage.getItem(blockedKey(readAccount().id)) || '' : ''
    );
    const mountedRef = useRef(true);
    const latestRef = useRef(latestTick);
    latestRef.current = latestTick;
    const symbolRef = useRef(symbol);
    symbolRef.current = symbol;
    const runRef = useRef<RunState | null>(null);
    const armingRef = useRef(false);
    const reportsRef = useRef<HTMLDivElement>(null);
    const report = (id: string, entry: ReportRow, strict=false) => {
        if (!id) return;
        if (runRef.current?.id === id && (sessionRows.current.has(entry.localId) || entry.localId.startsWith('next-digit:'))) {
            recordOverall(runRef.current.overallTracker, entry);
            if(readAccount().id===id&&symbolRef.current===runRef.current.symbol)sessionRows.current.set(entry.localId, { ...sessionRows.current.get(entry.localId), ...entry });
        }
        const rows = pruneReport(upsertBulkRecord(readReportRows(id), entry, Number.MAX_SAFE_INTEGER),2200) as ReportRow[];
        try { sessionStorage.setItem(reportsKey(id), JSON.stringify(rows)); } catch { if(strict)throw Error('Could not persist order evidence. No further purchases allowed.'); }
        if (mountedRef.current && readAccount().id === id) setRecords(rows);
    };
    const log = (id: string, message: string) => {
        const entry = { id: ++nextJournalId, timestamp: Date.now(), message };
        const rows = [entry, ...readJournal(id)].slice(0, 200);
        try { sessionStorage.setItem(journalKey(id), JSON.stringify(rows)); } catch { /* storage may be full */ }
        if (mountedRef.current && readAccount().id === id) setJournal(rows);
    };

    useEffect(() => {
        if (!reportsOpen) return;
        // Show the three tabs immediately on desktop and small screens without
        // requiring a second click or hunting below the auto-trade form.
        if (typeof window.requestAnimationFrame !== 'function') return;
        const frame = window.requestAnimationFrame(() => {
            if (typeof reportsRef.current?.scrollIntoView === 'function') {
                reportsRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        });
        return () => window.cancelAnimationFrame(frame);
    }, [reportsOpen]);

    const publish=(run:RunState)=>{
        if(mountedRef.current&&readAccount().id===run.id&&symbolRef.current===run.symbol){
            setExecutionSummary(nextDigitSummary(run));
            setSummary({count:run.count,profit:run.profit});
        }
    };
    const drain=(run:RunState)=>{
        if(run.running||run.busy||run.inFlight||!run.locked)return;
        releaseBulkRun(run.id);
        run.locked=false;
        completeOverall(run.overallTracker);
        if(runRef.current===run)runRef.current=null;
        if(mountedRef.current){
            setDraining(false);
            if(readAccount().id===run.id)setStatus(run.finalReason+' · '+run.count+' settled / '+run.purchased+' confirmed · net '+run.profit.toFixed(2)+' '+run.currency);
        }
    };
    const finish = (run: RunState, reason: string) => {
        if(run.running)run.finalReason=reason;
        run.running=false;
        if(run.batch)run.batch.closed=true;
        if(mountedRef.current){setRunning(false);setDraining(run.inFlight>0||run.busy);setStatus(run.finalReason+(run.inFlight?' · Settling submitted contracts…':''));}
        publish(run);drain(run);
    };
    const blockRun=(run:RunState,message:string)=>{
        try{sessionStorage.setItem(blockedKey(run.id),message);}catch{/* session remains halted */}
        if(mountedRef.current&&readAccount().id===run.id)setBlocked(message);
        run.finalReason='UNCONFIRMED ORDER — '+message;
        finish(run,run.finalReason);
    };
    useEffect(()=>{
        if(!locked)return;
        const timer=setInterval(()=>setHeartbeat(n=>n+1),200);
        return()=>clearInterval(timer);
    },[locked]);
    const safeSocket = (id: string, currency: string, api: NonNullable<typeof api_base.api>,
        simulated: boolean) => {
        const current = readAccount();
        if (!current.verified || current.simulated !== simulated ||
            current.id !== id || current.currency !== currency ||
            api_base.api !== api || api_base.account_id !== id ||
            api.connection?.readyState !== 1 || api_base.is_running) return false;
        const socket = api as typeof api & { isAdminSimulation?: boolean; simulatedAccountId?: string };
        if (simulated) {
            return isAdminTestSessionReady(api_base) && socket.isAdminSimulation === true &&
                socket.simulatedAccountId === id &&
                (id === TEST_DEMO_ID || id === TEST_REAL_ID);
        }
        return !isAdminTestRequested() && !isAdminTestActive() &&
            socket.isAdminSimulation !== true && api_base.is_authorized;
    };

    // The selected account can change without navigation (header switcher).
    useEffect(() => {
        const refresh = () => {
            const next = readAccount();
            setAccount(previous =>
                previous.id === next.id && previous.mode === next.mode &&
                previous.simulated === next.simulated &&
                previous.currency === next.currency && previous.verified === next.verified &&
                previous.reason === next.reason ? previous : next
            );
        };
        refresh();
        const timer = setInterval(refresh, 1000);
        window.addEventListener('storage', refresh);
        return () => { clearInterval(timer); window.removeEventListener('storage', refresh); };
    }, []);

    // Some valid OAuth sessions restore the authenticated trading socket
    // before sessionStorage's account-type list. Populate it from Deriv REST
    // rather than making Run permanently unavailable or guessing from an ID.
    useEffect(() => {
        let canceled = false;
        let inFlight = false;
        const hydrateAccount = async () => {
            if (canceled || inFlight || isAdminTestRequested() || isAdminTestActive()) return;
            const id = localStorage.getItem('active_loginid') || '';
            if (!id || !api_base.is_authorized || api_base.account_id !== id ||
                api_base.api?.connection?.readyState !== 1 || readAccount().verified) return;
            const token = OAuthTokenExchangeService.getAccessToken();
            if (!token) return;
            inFlight = true;
            try {
                await DerivWSAccountsService.fetchAccountsList(token);
                if (!canceled) setAccount(readAccount());
            } catch { /* Run will display the explicit authentication error. */ }
            finally { inFlight = false; }
        };
        void hydrateAccount();
        const retry = setInterval(() => { void hydrateAccount(); }, 6000);
        return () => { canceled = true; clearInterval(retry); };
    }, []);

    useEffect(() => {
        const current = runRef.current;
        if (current && (current.id !== account.id || current.symbol !== symbol ||
            current.simulated !== account.simulated || current.mode !== account.mode || !account.verified)) {
            finish(current, 'Account, market or authentication changed. No new purchases will be sent.');
        }
        setHistory(readHistory(account.id));
        setRecords(readReportRows(account.id, true));
        setJournal(readJournal(account.id));
        setBlocked(account.id ? sessionStorage.getItem(blockedKey(account.id)) || '' : '');
        setSummary({ count: 0, profit: 0 });
        setExecutionSummary(null);
        sessionRows.current = new Map();
        setSessionLimit(null);
        // Account/market changes invalidate running instructions even between ticks.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [account.id, account.verified, account.mode, account.simulated, symbol]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            armCancel.current=true;
            const current = runRef.current;
            if (current) finish(current, 'Analysis closed. No further purchases.');
        };
        // Cleanup is a safety stop only; never reacquire a live trade on remount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const stop = () => {
        armCancel.current=true;
        const current = runRef.current;
        if (current) {
            log(current.id, 'STOP requested. No new purchases; already purchased contracts still need settlement.');
            finish(current, 'Stopped. Any submitted order may still settle on Deriv; check its statement.');
        }
    };

    const resetReports = () => {
        if (locked || blocked || runRef.current) return;
        try {
            sessionStorage.removeItem(reportsKey(account.id));
            sessionStorage.removeItem(journalKey(account.id));
        } catch { /* local history may be unavailable */ }
        setRecords([]);
        setJournal([]);
        setStatus('Local reports cleared. No broker contracts or statements were changed.');
    };

    const start = async () => {
        // Run always opens the familiar reports immediately, including failed preflight.
        setReportsOpen(true);
        setExpandRequest(n => n + 1);
        onRunMarketCheck?.();
        const runError = (message: string) => {
            setStatus(message);
            log(readAccount().id, message);
        };
        if (armingRef.current || runRef.current) {
            runError('The previous run is still active or reconciling a contract.');
            return;
        }
        log(readAccount().id, 'Run requested: validating the selected Deriv account and risk limits.');
        const amount=Number(stake),limit=Number(maxTrades),maxLoss=Number(stopLoss);
        const config={stake:amount,limit,stopLoss:maxLoss,takeProfit:takeProfit.trim()===''?null:Number(takeProfit),lossLimit:Number(lossLimit),execution,cap:execution==='sequential'&&!bulk?1:Number(maxConcurrent),bulk,batchSize:bulk?Number(batchSize):1,batchExecution,repetition};
        if(!validateNextDigitSettings(config)||lossLimit.trim()===''||
            (manualDigit!==''&&(!/^\d$/.test(manualDigit)||contractMode==='auto'))){
            runError('Enter valid stake, 1–2,000 trades, 1–2,000 open-contract cap and batch size, and valid loss/profit limits.');
            return;
        }
        armCancel.current=false;
        if (!symbol) {
            runError('No market selected. Market data is reconnecting automatically; choose a market and press Run when available.');
            return;
        }
        if(!marketAllowed){runError(SAME_TICK_MARKET_NOTICE);return;}
        // Run can arm while the read-only history and tick stream are loading.
        // Purchases remain disabled until a NEW verified live tick and prediction arrive.
        if (isAdminTestRequested()) {
            if (!isAdminTestActive()) {
                runError('Account authentication or balance synchronization is not ready.');
                return;
            }
            if (!isAdminTestSessionReady(api_base)) {
                setArming(true);
                setStatus('Initializing the selected Deriv account…');
                try {
                    if (!await api_base.ensureAdminTestSession()) {
                        runError('Selected account could not connect. Reconnect and retry.');
                        return;
                    }
                } catch (error) {
                    runError('Account initialization failed: ' + messageOf(error));
                    return;
                } finally {
                    if (mountedRef.current) setArming(false);
                }
            }
        }
        const current = readAccount();
        if (!current.verified || current.mode === 'unavailable') {
            runError(current.reason);
            return;
        }
        if (readReportRows(current.id).some(row => !row.reconciled && (['buying','open','unconfirmed'].includes(row.status))) &&
            !sessionStorage.getItem(blockedKey(current.id))) {
            try { sessionStorage.setItem(blockedKey(current.id), 'An earlier purchase may not have confirmed. Check the Deriv statement before trading again.'); } catch { /* keep blocked in UI */ }
        }
        if (sessionStorage.getItem(blockedKey(current.id))) {
            runError('An unconfirmed purchase requires statement reconciliation first.');
            setBlocked(sessionStorage.getItem(blockedKey(current.id)) || '');
            return;
        }
        const api = api_base.api;
        if (!api || !safeSocket(current.id, current.currency, api, current.simulated)) {
            runError('Selected Deriv account is not connected, or another bot is running.');
            return;
        }
        // Show the real-money authorization dialog directly from the user's
        // click. Browsers can suppress native confirms invoked after awaited
        // broker requests, leaving Run apparently inactive.
        const accepted = current.simulated || window.confirm(
            `ENABLE AUTHENTICATED DERIV AUTO TRADING\n\n` +
            `Account: ${current.id} (${current.mode.toUpperCase()})\n` +
            `Market: ${marketName} (${symbol})\n` +
            `Contract: ${CONTRACT_MODE_LABELS[contractMode]} · 1 tick · ${manualDigit===''?'live next-digit transition analysis':'manual barrier '+manualDigit}\n` +
            (contractMode==='auto'?'Auto compares two fresh quoted returns using uncalibrated model estimates; both may have negative expected returns.\n':'') +
            `Stake: ${amount.toFixed(2)} ${current.currency} per purchase\n` +
            `Maximum trades: ${limit} (max gross stake ${(amount * limit).toFixed(2)} ${current.currency})\n` +
            `Loss stop: ${maxLoss.toFixed(2)} ${current.currency}\n` +
            `Execution: ${execution} · maximum outstanding contracts ${config.cap}\n`+
            (bulk?`Bulk: ${config.batchSize} contracts per batch · requested batch stake ${(amount*config.batchSize).toFixed(2)} ${current.currency} · ${batchExecution} · ${repetition}\nSame-tick alignment is best effort, not guaranteed.\n`:'')+
            `Consecutive-loss limit: ${config.lossLimit||'disabled'} · Take profit: ${config.takeProfit??'disabled'}\nOutstanding purchases may settle after Stop and exceed the loss trigger.\n\n`+
            `No win rate is guaranteed. This places ACTUAL Deriv orders on the selected ${current.mode} account. Continue?`
        );
        if (!accepted) {
            setStatus('Run canceled. No purchases sent.');
            log(current.id, 'User declined automatic trading authorization.');
            return;
        }
        log(current.id, 'User confirmed automatic trading for the selected broker account.');
        armingRef.current = true;
        setArming(true);
        setStatus('Verifying Deriv account, contract availability and available balance…');
        log(current.id, `Preflight: ${current.mode.toUpperCase()} ${current.id}, ${marketName}, maximum ${limit} trades at ${amount.toFixed(2)} ${current.currency}.`);
        try {
            if (current.simulated) {
                if (!isAdminTestSessionReady(api_base) ||
                    !getAdminTestAccounts().some(row => row.account_id === current.id &&
                        row.account_type === current.mode && row.currency === current.currency)) {
                    throw new Error('Selected account type/currency could not be verified with Deriv.');
                }
            } else {
                const token = OAuthTokenExchangeService.getAccessToken();
                if (!token) throw new Error('Deriv OAuth session is missing. Please sign in again.');
                const fresh = await DerivWSAccountsService.fetchAccountsList(token);
                const verified = fresh.find(item => item.account_id === current.id);
                if (!verified || verified.account_type !== current.mode ||
                    verified.currency !== current.currency) {
                    throw new Error('Selected account type/currency could not be verified with Deriv.');
                }
            }
            const initialBalance = await preflightNextDigitAccount({
                api, symbol, accountId: current.id, currency: current.currency,
                stake: amount, maxTrades: limit, contractMode,
                canSend: () => safeSocket(current.id, current.currency, api, current.simulated) &&
                    symbolRef.current === symbol,
            });
            const clock=await syncBrokerClock({api,canSend:()=>!armCancel.current&&mountedRef.current&&safeSocket(current.id,current.currency,api,current.simulated)&&symbolRef.current===symbol});
            if (armCancel.current || !mountedRef.current || !safeSocket(current.id, current.currency, api, current.simulated) || symbolRef.current !== symbol) {
                throw new Error('Account or market changed during verification. No trading started.');
            }
            if (!acquireBulkRun(current.id)) {
                throw new Error('Bulk Trader or another trader is already active on this account.');
            }
            const run: RunState = {
                id: current.id, mode: current.mode, simulated: current.simulated,
                currency: current.currency,
                symbol, api,clock,running:true,busy:false,locked:true,
                ...config,manualDigit:manualDigit===''?null:Number(manualDigit),
                balance:initialBalance,brokerBalance:initialBalance,pending:0,inFlight:0,purchased:0,attempted:0,batchCount:0,batch:null,open:new Map(),startedAt:performance.now(),finalReason:'Session ended',
                lastTickId: latestRef.current?.id || '',
                count: 0, profit: 0, losses: 0,
                contractMode,
            };
            run.overallTracker = beginOverall(overallIdentity(current,current.simulated,current.simulated?getAdminAuthUser()?.id:''),'matches',symbol,{stake,maxTrades,stopLoss,contractMode,takeProfit,lossLimit,execution,maxConcurrent,bulk,batchSize,batchExecution,repetition,manualDigit},initialBalance);
            sessionRows.current = new Map();
            setSessionLimit(limit);
            runRef.current = run;
            setRunning(true);
            publish(run);
            const accountLabel = current.mode.toUpperCase();
