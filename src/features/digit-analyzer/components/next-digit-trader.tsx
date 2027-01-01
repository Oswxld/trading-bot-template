import { tradingRoute } from '../../../pages/copy-trading/broadcast-session.mjs';
import { notifyTradingExecutionError } from '@/services/trading-execution-errors';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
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
import { TradingSettingCard, StrategyOptions, ExecutionChoice, executionSummary as describeExecution, bulkSummary, riskSummary } from './trading-setting-card';
import { NextTradeCommand, TradeSetupCard } from './next-trade-command';
import { AnalysisFinancialHeadlines } from '@/pages/bulk-trader/analysis-performance-summary';
import { useWorkspaceSession, type WorkspaceSession } from './analysis-workspace-session';
import { validExplorerTransfer, type ExplorerTransfer } from './explorer-transfer';
import { brokerRecoveryOptions, reconcileAnalysis, waitForAnalysisRecovery, unresolvedAnalysisRow } from '../services/analysis-settlement-recovery';
import { analysisSessionMetrics } from '@/pages/bulk-trader/analysis-session-metrics';
import { overallIdentity, readOverall, beginOverall, recordOverall, completeOverall, sameConfiguration } from '@/pages/bulk-trader/analysis-overall-ledger';
import { getAdminAuthUser } from '@/services/admin-supabase-auth';
import {resolveAnalysisPurchaseGuard,ANALYSIS_ROUTE_CHANGED} from '../services/analysis-master-guard.mjs';
import { placeNextDigitMatch, preflightNextDigitAccount, selectNextDigitBatchCandidate, prepareNextDigitBatchQuotes } from '../services/next-digit-order';
import { nextDigitCandidates, nextDigitLabel } from '../services/next-digit-contract-choice';
import { MAX_NEXT_DIGIT_TRADES, validateNextDigitSettings, stopReason, slots, funds, waveSize, batchTarget, canStartBatch, nextDigitSummary, singleBatchOutcome, analysisBatchCapacity, analysisMasterBatchError, ANALYSIS_MASTER_ORDER_REQUESTS, waitForBatchDispatchTick, allowsNextDigitMarket, SAME_TICK_MARKET_NOTICE } from '../services/next-digit-session.mjs';
import { overUnderRequest, overUnderWaitMs, reserveAnalysisMasterQuote, safeToPause } from '../services/over-under-rate-limit';
import { readBrokerBalance, syncBrokerClock, quoteRecovery, execute as executeRecoveryOrder } from '../services/over-under-order';
import { isFreshBrokerTick, estimate } from '../services/over-under-model';
import { EXPLORER_FAMILIES } from '../services/contract-intelligence';
import { defaultRecoveryConfig, validateRecoveryConfig } from '../services/recovery-config';
import {advancedRunErrors,restoreAdvancedSettings,sameAdvancedSettings} from '../services/advanced-session-settings';
import type {AdvancedSettings} from '../services/advanced-session-settings';
import { createRecoveryState, reserveRecoveryTrade, releaseRejectedRecoveryTrade, settleRecoveryTrade, haltRecovery } from '../services/recovery-state';
import type { RecoveryState } from '../services/recovery-state';
import { resolveRecoveryPlan, recoveryCatalog, rankRecoveryCandidates } from '../services/recovery-strategy';
import { pruneReport } from '../services/over-under-session';
import { defaultStakeSizing,validateStakeSizing,createSizingState,settleSizing,liveSizedStake } from '../services/stake-sizing';
import type { SizingState,StakeSizingConfig } from '../services/stake-sizing';
import type { NextDigitPrediction } from '../services/next-digit-transition';
import type { AnalyzerTick } from '../types/digit-analyzer.types';
import {describeAdvancedPreview} from '../services/advanced-preview';
import {advancedTradeFields} from '../services/advanced-trade-fields';
import type {AdvancedTradeFields} from '../services/advanced-trade-fields';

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
type ReportRow = AdvancedTradeFields & {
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
    overallRecovery?: {epoch:string;id:string;family:string;trackingId:string};
    batchId?:number;
    signalTickId?:string;
    dispatchTickId?:string;
    operationId?:string;
    entryTickTime?:number|null;
    exitTickTime?:number|null;
};
type JournalRow = { id: number; timestamp: number; message: string };
type Candidate = {contractType:string;digit:number;p?:number};
type Batch = {id:number; signal:AnalyzerTick; dispatchTick:AnalyzerTick|null;requested:number;attempted:number;confirmed:number;settled:number;closed:boolean;choice:Candidate|null;candidates:Candidate[];exitKnown:number;exitGroups:Map<string,number>};
const recoveryContracts=Object.values(EXPLORER_FAMILIES).flat();
type RunState = {
    routeCurrent:Awaited<ReturnType<typeof resolveAnalysisPurchaseGuard>>;
    sizing?:SizingState;
    baseStake?:number;
    recovery?:RecoveryState;
    recoveryAvailable?:Set<string>;
    recoveryScan?:{cycle:number;attempt:number;index:number;quotes:Record<string,Awaited<ReturnType<typeof quoteRecovery>>>};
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

/** Broker-backed accounts and explicitly authenticated local simulations are separate. */
const readAccount = (): Account => {
    if (typeof window === 'undefined') return emptyAccount;
    const id = localStorage.getItem('active_loginid') || '';
    if (isAdminTestActive()) {
        // These are the ONLY two simulated IDs. Never decide simulation from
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
    // When a Test Kit login has been requested but not verified, NEVER fall
    // through to a genuine broker socket or reuse cached Deriv OAuth data.
    if (isAdminTestRequested()) {
        return { ...emptyAccount, simulated: true,
            reason: 'Waiting for the selected Deriv Options account to authenticate.' };
    }
    if ((api_base.api as (typeof api_base.api & { isAdminSimulation?: boolean }) | null)?.isAdminSimulation) {
        return { ...emptyAccount, reason: 'Account session is not ready. Reconnect to Deriv OAuth.' };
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
    symbol, marketName, prediction, ticks=[], latestTick, tickStatus, marketRecovering=false, onRunMarketCheck, onSameTickMarketRestriction, workspaceVisible = true, onWorkspaceSession, explorerTransfer, onTransferApplied, marketSetup, recoverySetup, recoveryConfig=defaultRecoveryConfig(), sizingSetup, stakeSizing=defaultStakeSizing(), onRestoreAdvanced,onResetAdvanced,
}: {
    symbol: string;
    marketName: string;
    prediction: NextDigitPrediction | null;
    ticks?: readonly AnalyzerTick[];
    latestTick: AnalyzerTick | null;
    tickStatus: string;
    marketRecovering?: boolean;
    onRunMarketCheck?: ()=>void;
    onSameTickMarketRestriction?:(restricted:boolean)=>void;
    workspaceVisible?: boolean;
    onWorkspaceSession?: (state: WorkspaceSession) => void;
    explorerTransfer?: ExplorerTransfer | null;
    onTransferApplied?: (selection: null) => void;
    marketSetup?: ReactNode;
    recoverySetup?: ReactNode;
    sizingSetup?: ReactNode;
    stakeSizing?: StakeSizingConfig;
    onRestoreAdvanced?: (settings:AdvancedSettings)=>void;
    onResetAdvanced?: ()=>void;
    recoveryConfig?: import('../services/recovery-config').RecoveryConfig;
}) => {
    const [account, setAccount] = useState<Account>(readAccount);
    const variableSizing=stakeSizing.method!=='fixed';
    const sizingDecision=(run:RunState)=>liveSizedStake(run.sizing!,{baseStake:run.baseStake??run.stake,balance:run.balance,brokerBalance:run.brokerBalance,profit:run.profit,stopLoss:run.stopLoss,currency:run.currency});
    const sizingStillAllowed=(run:RunState)=>{if(!run.sizing)return true;const d=sizingDecision(run);return d.allowed&&d.stake===run.stake;};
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
    const [repetition,setRepetition]=useState<'single'|'repeat'>('repeat');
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
    const [reportsOpen, setReportsOpen] = useState(true);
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
    const recoveryModel=useMemo(()=>recoveryConfig?.enabled&&tickStatus==='streaming'?estimate(symbol,ticks,recoveryContracts):null,[recoveryConfig?.enabled,symbol,ticks,tickStatus]);
    const recoveryModelRef=useRef(recoveryModel);recoveryModelRef.current=recoveryModel;
    const armingRef = useRef(false);
    const reportsRef = useRef<HTMLDivElement>(null);
    const report = (id: string, entry: ReportRow, strict=false) => {
        if (!id) return;
        if (runRef.current?.id === id && (sessionRows.current.has(entry.localId) || entry.localId.startsWith('next-digit:'))) {
            const provenance=recordOverall(runRef.current.overallTracker, entry);
            if(provenance)entry={...entry,overallRecovery:provenance};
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
        if (!reportsOpen || !workspaceVisible || window.innerWidth<=750) return;
        // Show the three tabs immediately on desktop and small screens without
        // requiring a second click or hunting below the auto-trade form.
        if (typeof window.requestAnimationFrame !== 'function') return;
        const frame = window.requestAnimationFrame(() => {
            if (typeof reportsRef.current?.scrollIntoView === 'function') {
                reportsRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        });
        return () => window.cancelAnimationFrame(frame);
    }, [reportsOpen, workspaceVisible]);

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
    const finish = (run: RunState, reason: string, executionError = false) => {
        if (executionError && mountedRef.current) notifyTradingExecutionError('Analysis Auto Trader', reason);
        if(run.recovery)run.recovery=haltRecovery(run.recovery,reason);
        if(run.running)run.finalReason=reason;
        run.running=false;
        if(run.batch)run.batch.closed=true;
        if(mountedRef.current){setRunning(false);setDraining(run.inFlight>0||run.busy);setStatus(run.finalReason+(run.inFlight?' · Settling submitted contracts…':''));}
        publish(run);drain(run);
    };
    const applyRecoverySettlement=(run:RunState,ticketId:string,result:{contractId:string;profit:number})=>{
        const priorExit=run.recovery?.lastExit;
        if(run.recovery){
            const previous=run.recovery;
            run.recovery=settleRecoveryTrade(previous,{ticketId,contractId:result.contractId,verified:true,status:result.profit===0?'void':result.profit<0?'lost':'won',profit:result.profit});
            if(run.recovery.pending){finish(run,'Recovery settlement could not be verified by the state machine.',true);return;}
            if(run.running&&run.recovery.mode==='stopped'){finish(run,run.recovery.reason);return;}
            if(run.running&&previous.mode!==run.recovery.mode)log(run.id,run.recovery.mode==='recovering'?'Recovery activated after '+run.recovery.lossStreak+' losses.':'Recovery exited; original next-digit strategy restored.');
        }
        if(run.sizing&&run.running)run.sizing=settleSizing(run.sizing,{contractId:result.contractId,verified:true,profit:result.profit,recoveryExited:!!run.recovery?.lastExit&&run.recovery.lastExit!==priorExit});
    };
    const blockRun=(run:RunState,message:string)=>{
        try{sessionStorage.setItem(blockedKey(run.id),message);}catch{/* session remains halted */}
        if(mountedRef.current&&readAccount().id===run.id)setBlocked(message);
        run.finalReason='UNCONFIRMED ORDER — '+message;
        notifyTradingExecutionError('Analysis Auto Trader', run.finalReason+' — check your account statement.');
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

    const publishRecovered = (id:string,result:any) => {
        if(!result||!mountedRef.current||readAccount().id!==id)return;
        setRecords(result.rows);
        setBlocked(result.blocked ? (result.unknown ? 'An earlier purchase has no verified contract ID. Check the Deriv statement.' : result.marker || 'Reconciling previous broker contracts…') : '');
        const changedSession=result.rows.some(row=>sessionRows.current.has(row.localId)&&JSON.stringify(sessionRows.current.get(row.localId))!==JSON.stringify(row));
        if(result.recovered||changedSession){
            for(const row of result.rows)if(sessionRows.current.has(row.localId))sessionRows.current.set(row.localId,row);
            const m=analysisSessionMetrics([...sessionRows.current.values()]);
            if(sessionRows.current.size){
                setSummary({count:m.settled,profit:m.profit});
                setExecutionSummary(prev=>prev?{...prev,count:m.settled,profit:m.profit,purchased:m.purchased,open:m.open,pending:m.pending,exposure:m.exposure}:prev);
            }
            if(result.recovered)log(id,'Verified '+result.recovered+' previous contract settlement(s) directly with Deriv.');
            if(!armingRef.current&&!runRef.current)setStatus(result.blocked?'Reconciling previous broker contracts…':'Previous contracts reconciled. Press Run to start a new session.');
        }
    };
    useEffect(()=>{
        if(!account.verified||account.simulated)return;
        let cancelled=false;
        const sweep=async()=>{
            if(cancelled||runRef.current||armingRef.current)return;
            const api=api_base.api,socket=api?.connection;
            if(!api)return;
            const canObserve=()=>!cancelled&&mountedRef.current&&safeSocket(account.id,account.currency,api,false)&&api.connection===socket;
            const result=await reconcileAnalysis(brokerRecoveryOptions({accountId:account.id,api,identity:overallIdentity(account),canObserve}));
            if(canObserve()&&!runRef.current&&!armingRef.current)publishRecovered(account.id,result);
        };
        void sweep();const timer=setInterval(()=>void sweep(),1500);
        return()=>{cancelled=true;clearInterval(timer);};
    },[account.id,account.currency,account.verified,account.simulated,account.mode]);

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
        if(armingRef.current)setStatus('Cancelling queued run. No new purchases will be sent.');
        const current = runRef.current;
        if (current) {
            log(current.id, 'STOP requested. No new purchases; already purchased contracts still need settlement.');
            finish(current, 'Stopped. Any submitted order may still settle on Deriv; check its statement.');
        }
    };

    useWorkspaceSession(onWorkspaceSession, locked, running, running || arming, stop);
    useEffect(() => {
        if (!workspaceVisible || locked || !validExplorerTransfer(explorerTransfer,'matches',symbol)) return;
        setContractMode(explorerTransfer.key.startsWith('differ:')?'differs':'matches');
        setManualDigit(String(explorerTransfer.barrier));
        onTransferApplied?.(null);
    }, [workspaceVisible,locked,explorerTransfer,symbol,onTransferApplied]);

    const resetReports = () => {
        if (locked || blocked || runRef.current || readReportRows(account.id).some(unresolvedAnalysisRow)) return;
        try {
            sessionStorage.removeItem(reportsKey(account.id));
            sessionStorage.removeItem(journalKey(account.id));
        } catch { /* local history may be unavailable */ }
        setRecords([]);
        setJournal([]);
        setStatus('Local reports cleared. No broker contracts or statements were changed.');
    };

    const runError = (message: string) => {
        notifyTradingExecutionError('Analysis Auto Trader', message);
        setStatus(message);
        log(readAccount().id, message);
    };
    const start = async () => {
        // Run always opens the familiar reports immediately, including failed preflight.
        setReportsOpen(true);
        setExpandRequest(n => n + 1);
        onRunMarketCheck?.();
        if (armingRef.current || runRef.current) {
            runError('The previous run is still active or reconciling a contract.');
            return;
        }
        const sizingErrors=validateStakeSizing(stakeSizing,!!recoveryConfig?.enabled);
        if(sizingErrors.length){runError(sizingErrors.join(' '));return;}
        if(variableSizing&&(bulk||execution!=='sequential')){runError('Variable stake sizing requires sequential single-contract execution. Disable bulk and select Sequential.');return;}
        if(recoveryConfig?.enabled){
            const errors=validateRecoveryConfig(recoveryConfig);
            if(errors.length){runError(errors.join(' '));return;}
            if(bulk||execution!=='sequential'){runError('Recovery requires sequential single-contract execution. Disable bulk and select Sequential.');return;}
        }
        log(readAccount().id, 'Run requested: validating the selected Deriv account and risk limits.');
        const amount=Number(stake),limit=Number(maxTrades),maxLoss=Number(stopLoss);
        const config={stake:amount,limit,stopLoss:maxLoss,takeProfit:takeProfit.trim()===''?null:Number(takeProfit),lossLimit:Number(lossLimit),execution,cap:execution==='sequential'&&!bulk?1:Number(maxConcurrent),bulk,batchSize:bulk?Number(batchSize):1,batchExecution,repetition};
        const advancedErrors=advancedRunErrors({recoveryConfig,stakeSizing,maxTrades:limit,lossLimit:config.lossLimit,execution,bulk});
        if(advancedErrors.length){runError(advancedErrors.join(' '));return;}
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
        // A simulated account may need to recreate its local-only mock socket
        // after a reload. Never use OAuth or a genuine socket for this recovery.
        if (isAdminTestRequested()) {
            if (!isAdminTestActive()) {
                runError('Selected account authentication or balance synchronization is not ready.');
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
        if(variableSizing&&(current.simulated||current.currency!=='USD')){runError('Variable stake sizing currently requires a USD Deriv account.');return;}
        if(recoveryConfig?.enabled&&current.simulated){runError('Recovery execution is not connected for this account yet.');return;}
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
            (recoveryConfig?.enabled?'Recovery enabled · sequential single contracts · '+(current.mode==='real'?'conservative positive risk-adjusted ROI filter':'no ROI minimum')+' · settings: '+JSON.stringify(recoveryConfig)+'\n':'')+
            (variableSizing?`Variable stake sizing: ${JSON.stringify(stakeSizing)} · base stake ${amount.toFixed(2)} · maximum per contract ${stakeSizing.maxStake} ${current.currency}\n`:`Stake: ${amount.toFixed(2)} ${current.currency} per purchase\n`) +
            `Maximum trades: ${limit} (max gross stake ${((variableSizing?Number(stakeSizing.maxStake):amount) * limit).toFixed(2)} ${current.currency})\n` +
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
        log(current.id, 'User confirmed automatic trading for the selected account.');
        armingRef.current = true;
        setArming(true);
        setStatus('Verifying Deriv account, contract availability and available balance…');
        log(current.id, `Preflight: ${current.mode.toUpperCase()} ${current.id}, ${marketName}, maximum ${limit} trades at ${amount.toFixed(2)} ${current.currency}.`);
        try {
            const previousRows=readReportRows(current.id);
            if(previousRows.some(unresolvedAnalysisRow)||sessionStorage.getItem(blockedKey(current.id))){
                if(current.simulated)throw Error('Review the unconfirmed order records before restarting.');
                const socket=api.connection;
                const canObserve=()=>mountedRef.current&&safeSocket(current.id,current.currency,api,false)&&api.connection===socket;
                const canContinue=()=>canObserve()&&!armCancel.current&&symbolRef.current===symbol;
                setStatus('Reconciling previous broker contracts — new run queued for up to 30 seconds. Press Stop to cancel.');
                const ready=await waitForAnalysisRecovery(brokerRecoveryOptions({accountId:current.id,api,identity:overallIdentity(current),canObserve}),canContinue,result=>{
                    publishRecovered(current.id,result);
                    if(canContinue())setStatus('Reconciling previous session · '+result.remaining+' outstanding. Press Stop to cancel.');
                });
                if(!ready||!canContinue())throw Error('New run not started. Previous contracts will continue to reconcile; orders without an ID require statement review.');
            }
            if (current.simulated) {
                // Admin Test Kit has a Supabase-authenticated local transport.
                // It must never fetch/require a Deriv OAuth token.
                if (!isAdminTestSessionReady(api_base) ||
                    !getAdminTestAccounts().some(row => row.account_id === current.id &&
                        row.account_type === current.mode && row.currency === current.currency)) {
                    throw new Error('Selected account or socket was not verified.');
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
            const canSend=()=>!armCancel.current&&mountedRef.current&&safeSocket(current.id,current.currency,api,current.simulated)&&symbolRef.current===symbol;
            const routeCurrent=await resolveAnalysisPurchaseGuard({...tradingRoute('analysis', current.id,current.mode,()=>OAuthTokenExchangeService.getAccessToken(),current.simulated),simulated:current.simulated,mode:current.mode,accountId:current.id,getSessionToken:()=>OAuthTokenExchangeService.getAccessToken(),canSend,canReceive:()=>mountedRef.current&&safeSocket(current.id,current.currency,api,current.simulated),readTick:()=>latestRef.current,reserveQuoteCapacity:()=>reserveAnalysisMasterQuote(api)});
            if(!canSend()||!routeCurrent())throw Error(ANALYSIS_ROUTE_CHANGED);
            const masterBatchError=analysisMasterBatchError({master:!!routeCurrent.prepareQuote,...config});
            if(masterBatchError)throw Error(masterBatchError);
            const recoveryAvailable=new Set<string>();
            const initialBalance = await preflightNextDigitAccount({
                api, symbol, accountId: current.id, currency: current.currency,
                stake: amount, maxTrades: limit, contractMode,
                onContracts:(types:string[])=>types.forEach(type=>recoveryAvailable.add(type)),
                canSend: () => !armCancel.current && mountedRef.current && safeSocket(current.id, current.currency, api, current.simulated) &&
                    symbolRef.current === symbol,
            });
            if(recoveryConfig?.enabled&&recoveryConfig.method!=='strategy'){
                if(recoveryConfig.selection==='specific'){
                    const steps=recoveryConfig.pattern==='fixed'?[recoveryConfig.fixed]:recoveryConfig.sequence;
                    if(steps.some(c=>!recoveryAvailable.has(c.type)))throw Error('A configured recovery contract is unavailable on this market.');
                }else if(recoveryConfig.families.some(f=>!EXPLORER_FAMILIES[f].some(c=>recoveryAvailable.has(c.type))))throw Error('A selected recovery family is unavailable on this market.');
            }
            const sizing=variableSizing?createSizingState(stakeSizing,!!recoveryConfig?.enabled):undefined;
            const firstSizing=sizing?liveSizedStake(sizing,{baseStake:amount,balance:initialBalance,brokerBalance:initialBalance,profit:0,stopLoss:maxLoss,currency:current.currency}):null;
            if(firstSizing&&!firstSizing.allowed)throw Error(firstSizing.reason);
            const clock=await syncBrokerClock({api,canSend:()=>!armCancel.current&&mountedRef.current&&safeSocket(current.id,current.currency,api,current.simulated)&&symbolRef.current===symbol});
            if (!routeCurrent() || armCancel.current || !mountedRef.current || !safeSocket(current.id, current.currency, api, current.simulated) || symbolRef.current !== symbol) {
                throw new Error('Account or market changed during verification. No trading started.');
            }
            if(readReportRows(current.id).some(unresolvedAnalysisRow)||sessionStorage.getItem(blockedKey(current.id)))throw Error('Previous purchases still require reconciliation.');
            if (!acquireBulkRun(current.id)) {
                throw new Error('Bulk Trader or another trader is already active on this account.');
            }
            const run: RunState = {
                routeCurrent,sizing,baseStake:amount,recovery:recoveryConfig?.enabled?createRecoveryState(recoveryConfig):undefined,recoveryAvailable,
                id: current.id, mode: current.mode, simulated: current.simulated,
                currency: current.currency,
                symbol, api,clock,running:true,busy:false,locked:true,
                ...config,stake:firstSizing?.stake??amount,manualDigit:manualDigit===''?null:Number(manualDigit),
                balance:initialBalance,brokerBalance:initialBalance,pending:0,inFlight:0,purchased:0,attempted:0,batchCount:0,batch:null,open:new Map(),startedAt:performance.now(),finalReason:'Session ended',
                lastTickId: latestRef.current?.id || '',
                count: 0, profit: 0, losses: 0,
                contractMode,
            };
            run.overallTracker = beginOverall(overallIdentity(current,current.simulated,current.simulated?getAdminAuthUser()?.id:''),'matches',symbol,{stake,maxTrades,stopLoss,contractMode,takeProfit,lossLimit,execution,maxConcurrent,bulk,batchSize,batchExecution,repetition,manualDigit,...(sizing?{stakeSizing:sizing.config}:{}),...(recoveryConfig?.enabled?{recoveryConfig}:{})},initialBalance);
            sessionRows.current = new Map();
            setSessionLimit(limit);
            runRef.current = run;
            setRunning(true);
            publish(run);
            const accountLabel = current.mode.toUpperCase();
            setStatus(`RUNNING on ${accountLabel} ${current.id}. Waiting for a fresh LIVE Deriv tick prediction.`);
            log(current.id, `AUTO TRADE RUNNING. Predictions and purchases use Deriv data and the selected account. Max ${limit} trades.`);
        } catch (error) {
            if (!armCancel.current && mountedRef.current) notifyTradingExecutionError('Analysis Auto Trader', messageOf(error));
            setStatus(messageOf(error));
            log(current.id, `Run could not start: ${messageOf(error)}`);
        } finally {
            armingRef.current = false;
            if (mountedRef.current) setArming(false);
        }
    };

    // One scheduler owns all reservations and purchase slots. Settlement workers
    // may outlive Stop, but cannot authorize a new order.
    useEffect(()=>{
        const run=runRef.current;
        if(!run?.running||run.busy)return;
        const why=stopReason(run);
        if(why){finish(run,why);return;}
        const observe=()=>safeSocket(run.id,run.currency,run.api,run.simulated);
        if(!observe()||symbolRef.current!==run.symbol||!mountedRef.current){finish(run,'Account, market or connection changed.',true);return;}
        if(!run.routeCurrent()){finish(run,ANALYSIS_ROUTE_CHANGED,true);return;}
        if(!allowsNextDigitMarket(run.symbol,run.bulk,run.batchExecution)){finish(run,SAME_TICK_MARKET_NOTICE,true);return;}
        const live=()=>feedRef.current.tickStatus==='streaming'&&!feedRef.current.marketRecovering&&
            latestRef.current?.id.startsWith(run.symbol+':')===true&&isFreshBrokerTick(run.clock,latestRef.current,performance.now());
        const closeBatch=(batch:Batch,reason:string)=>{
            if(batch.closed)return;
            batch.closed=true;
            log(run.id,'Batch '+batch.id+' dispatch closed: '+reason+' · '+batch.confirmed+'/'+batch.requested+' confirmed so far.');
            publish(run);
        };
        if(run.bulk&&run.batch&&!run.batch.closed){
            if(run.batchExecution==='same-tick'&&run.batch.dispatchTick&&(!live()||latestRef.current?.id!==run.batch.dispatchTick.id))closeBatch(run.batch,'Dispatch tick changed; unsent purchases skipped');
            else if(run.batchExecution==='same-tick'&&!run.batch.dispatchTick&&!isFreshBrokerTick(run.clock,run.batch.signal,performance.now()))closeBatch(run.batch,'Preparation signal expired before dispatch; no buy sent');
            else if(!run.pending&&run.batch.attempted>=run.batch.requested)closeBatch(run.batch,'Requested order attempts reached');
        }
        if(run.bulk&&run.repetition==='single'&&run.batch?.closed){
            const outcome=singleBatchOutcome(run);
            if(outcome==='waiting')return;
            if(outcome==='complete'){finish(run,'Single batch dispatch complete');return;}
            setStatus('Previous opportunity ended without a confirmed purchase. Preparing the next eligible batch.');
        }
        if(run.pending||run.sizing&&(run.open.size>0||run.inFlight>0))return;
        if(run.sizing){
            const d=sizingDecision(run);
            if(!d.allowed||d.stake===null){finish(run,d.reason,true);return;}
            if(d.stake!==run.stake){run.stake=d.stake;run.recoveryScan=undefined;publish(run);log(run.id,'Next stake '+run.stake.toFixed(2)+' '+run.currency+' · sizing '+run.sizing.config.method);}
        }
        const delay=overUnderWaitMs('purchase',run.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS+(!run.bulk&&run.contractMode==='auto'?1:0):3);
        if(delay>0){setStatus('Trading temporarily paused — API cooldown · estimated next window '+Math.ceil(delay/1000)+'s');return;}
        if(!live()||!latestTick||latestTick.id!==latestRef.current?.id)return;
        if(slots(run)<1){
            if(!run.open.size&&funds(run)+1e-9<run.stake){finish(run,'Insufficient available session funds',true);}
            return;
        }
        const signal=latestTick;
        if(run.recovery){
            const plan=resolveRecoveryPlan(run.recovery,{family:'matches',mode:run.contractMode});
            if(!plan.allowed){if(run.recovery.mode==='stopped'||!run.recovery.pending)finish(run,plan.reason);return;}
            if(plan.active){
                const attempt=plan.attempt;
                if(typeof attempt!=='number'||!Number.isInteger(attempt)||attempt<1){finish(run,'Invalid recovery attempt.',true);return;}
                // One quote scan or one sequential purchase per scheduler turn. No buy
                // uses an indicative scan proposal; refresh the chosen quote first.
                if(run.open.size||run.inFlight||signal.id===run.lastTickId)return;
                const list=recoveryCatalog(plan).filter((c:{type:string})=>run.recoveryAvailable?.has(c.type));
                if(!list.length){finish(run,'Selected recovery contracts are unavailable on this market.',true);return;}
                if(!recoveryModelRef.current||recoveryModelRef.current.tickId!==signal.id){setStatus('Recovery waiting for synchronized market estimates');return;}
                if(!run.recoveryScan||run.recoveryScan.cycle!==run.recovery.cycle||run.recoveryScan.attempt!==attempt){run.recoveryScan={cycle:run.recovery.cycle,attempt,index:0,quotes:{}};}
                const scan=run.recoveryScan;
                const currentRank=(quotes:typeof scan.quotes)=>{
                    const m=recoveryModelRef.current;
                    return rankRecoveryCandidates({plan,model:m?{...m,rows:m.rows.filter((c:{type:string})=>run.recoveryAvailable?.has(c.type))}:null,quotes,symbol:run.symbol,tickId:latestRef.current?.id,currency:run.currency,stake:run.stake,min:0,roiFilter:run.mode==='real'?'conservative':'off',minRoi:0});
                };
                const allowed=()=>run.running&&run.routeCurrent()&&mountedRef.current&&observe()&&symbolRef.current===run.symbol&&live()&&isFreshBrokerTick(run.clock,signal,performance.now())&&!stopReason(run);
                run.lastTickId=signal.id;run.busy=true;publish(run);
                void(async()=>{
                    let row:ReportRow|undefined,confirmed=false,reserved=false;
                    const release=()=>{if(reserved){run.pending--;reserved=false;publish(run);}};
                    try{
                        if(scan.index<list.length){
                            const item=list[scan.index];
                            setStatus('Recovery attempt '+plan.attempt+' · checking '+item.side+(item.barrier===null?'':' '+item.barrier)+' payout');
                            try{scan.quotes[item.key]=await quoteRecovery({api:run.api,symbol:run.symbol,currency:run.currency,stake:run.stake,contract:item,canSend:allowed,kind:'scan'});scan.index++;}
                            catch(e){if(safeToPause(e)||(e as {staleSignal?:boolean})?.staleSignal)throw e;delete scan.quotes[item.key];scan.index++;log(run.id,'Recovery quote unavailable: '+item.key+' · '+messageOf(e));}
                            return;
                        }
                        const chosen=currentRank(scan.quotes).candidate;
                        if(!chosen){scan.index=0;scan.quotes={};setStatus('Recovery waiting for an eligible contract under payout and risk filters');return;}
                        const broker=await readBrokerBalance({api:run.api,accountId:run.id,currency:run.currency,canSend:allowed});run.brokerBalance=broker;
                        if(!allowed())return;
                        if(run.sizing){const d=sizingDecision(run);if(!d.allowed){finish(run,d.reason,true);return;}if(d.stake!==run.stake){run.recoveryScan=undefined;return;}}
                        if(funds(run)+1e-9<run.stake){finish(run,'Insufficient available broker balance',true);return;}
                        const q=await quoteRecovery({api:run.api,symbol:run.symbol,currency:run.currency,stake:run.stake,contract:chosen,canSend:allowed});
                        if(!allowed())return;
                        if(currentRank({...scan.quotes,[chosen.key]:q}).candidate?.key!==chosen.key){scan.quotes[chosen.key]=q;return;}
                        const localId='next-digit:'+run.id+':'+run.startedAt+':'+(++run.attempted);
                        run.recovery=reserveRecoveryTrade(run.recovery!,localId);
                        if(run.recovery.pending?.id!==localId)return;
                        row={...makePendingBulkRecord({localId,number:run.attempted,symbol:run.symbol,symbolName:marketName,contractType:chosen.side,prediction:chosen.barrier===null?null:String(chosen.barrier)}),...advancedTradeFields(run,plan),signalTickId:signal.id} as ReportRow;
                        run.pending++;run.inFlight++;reserved=true;publish(run);
                        const canBuy=()=>allowed()&&run.pending===1&&run.open.size===0&&run.purchased+run.pending<=run.limit&&Math.min(run.balance,run.brokerBalance)+1e-9>=run.stake&&sizingStillAllowed(run)&&q.stake===run.stake&&currentRank({...scan.quotes,[chosen.key]:q}).candidate?.key===chosen.key;
                        log(run.id,'Recovery cycle '+run.recovery!.cycle+' · attempt '+plan.attempt+' · '+chosen.side+(chosen.barrier===null?'':' '+chosen.barrier)+' · '+plan.mode+' · requested stake '+run.stake.toFixed(2)+' '+run.currency);
                        const result=await executeRecoveryOrder({api:run.api,q,canBuy,canObserve:observe,
                        prepareServerPurchase:run.routeCurrent.prepareQuote?(quoted:any,fresh:()=>boolean)=>run.routeCurrent.prepareQuote!({...quoted,quotedAt:quoted.at,contractType:chosen.type,barrier:chosen.barrier},latestRef.current,fresh):null,
                        beforeBuy:({operationId}:{operationId?:string})=>{row={...row!,status:'buying',price:q.ask,...(operationId?{operationId}:{})};report(run.id,row,true);},onBought:({contractId,price}:{contractId:string;price:number})=>{
                            confirmed=true;run.purchased++;run.balance-=price;run.brokerBalance-=price;run.open.set(localId,{contractId,price});row={...row!,status:'open',contractId,price};
                            try{report(run.id,row,true);}catch(e){blockRun(run,messageOf(e));}release();
                        }});
                        row={...row!,...result};report(run.id,row);run.open.delete(localId);run.count++;run.profit+=result.profit;run.balance+=result.payout;run.brokerBalance+=result.payout;run.losses=result.profit<0?run.losses+1:0;
                        applyRecoverySettlement(run,localId,result);run.recoveryScan=undefined;
                        log(run.id,'Recovery settlement #'+result.contractId+' · '+result.profit.toFixed(2)+' '+run.currency);
                        if(run.running)setStatus('Recovery attempt '+plan.attempt+' settled · '+result.profit.toFixed(2)+' '+run.currency);
                        if(stopReason(run))finish(run,stopReason(run));
                    }catch(e){
                        const unknown=confirmed||!!(e as {unconfirmed?:boolean})?.unconfirmed;
                        const skipped=!unknown&&((e as {staleSignal?:boolean})?.staleSignal||safeToPause(e,true));
                        if(row){report(run.id,{...row,status:unknown?'unconfirmed':skipped?'skipped':'failed',reason:messageOf(e)});run.open.delete(row.localId);if(skipped&&run.recovery)run.recovery=releaseRejectedRecoveryTrade(run.recovery,row.localId);}
                        if(unknown)blockRun(run,messageOf(e));else if(!skipped)finish(run,messageOf(e),true);else if(run.running)setStatus(messageOf(e));
                    }finally{release();if(row)run.inFlight--;run.busy=false;publish(run);drain(run);}
                })();return;
            }
        }
        const makeCandidates=():Candidate[]=>{
            if(run.manualDigit!==null)return [{contractType:run.contractMode==='differs'?'DIGITDIFF':'DIGITMATCH',digit:run.manualDigit}];
            if(!prediction||prediction.status!=='ready'||prediction.entryDigit!==signal.digit)return [];
            return nextDigitCandidates(prediction,run.contractMode);
        };
        let batch=run.bulk?run.batch:null;
        let candidates:Candidate[];
        if(run.bulk&&(!batch||batch.closed)){
            if(!canStartBatch(run)||signal.id===run.lastTickId)return;
            candidates=makeCandidates();if(!candidates.length)return;
            run.lastTickId=signal.id;
            batch={id:++run.batchCount,signal,dispatchTick:null,requested:batchTarget(run),attempted:0,confirmed:0,settled:0,closed:false,
                choice:candidates.length===1?candidates[0]:null,candidates,exitKnown:0,exitGroups:new Map()};
            run.batch=batch;
            log(run.id,'Batch '+batch.id+' authorized · '+batch.requested+' requested · '+run.batchExecution+' · '+signal.id);
            publish(run);
        }else if(!run.bulk){
            if(signal.id===run.lastTickId)return;
            candidates=makeCandidates();if(!candidates.length)return;
            run.lastTickId=signal.id;
        }else candidates=batch!.choice?[batch!.choice]:batch!.candidates;
        const ownedBatch=batch;
        const sameTick=!!ownedBatch&&run.batchExecution==='same-tick';
        // Freeze the analysed contract, not the purchase window. Balance and
        // quote preparation may take place across ticks. Once a fresh dispatch
        // tick is selected, all unsent buys are cancelled on a tick change.
        const recent=()=>live()&&(sameTick?(ownedBatch!.dispatchTick?latestRef.current?.id===ownedBatch!.dispatchTick.id:isFreshBrokerTick(run.clock,ownedBatch!.signal,performance.now())):run.bulk||isFreshBrokerTick(run.clock,signal,performance.now()));
        const base=()=>run.running&&run.routeCurrent()&&!ownedBatch?.closed&&mountedRef.current&&observe()&&symbolRef.current===run.symbol&&allowsNextDigitMarket(run.symbol,run.bulk,run.batchExecution)&&recent()&&!stopReason(run);
        run.busy=true;
        // Refresh the authoritative balance once per wave, with no pending buys.
        // The local ledger is conservative between broker reads.
        void(async()=>{
            try{
                if(sameTick&&mountedRef.current)setStatus('Preparing batch · checking broker balance…');
                const broker=await readBrokerBalance({api:run.api,accountId:run.id,currency:run.currency,canSend:base});
                run.brokerBalance=broker;
                if(!base())return;
                if(run.sizing){const d=sizingDecision(run);if(!d.allowed){finish(run,d.reason,true);return;}if(d.stake!==run.stake)return;}
                // Auto selects the shared contract without purchasing a first
                // order. Then reserve and launch all eligible batch workers.
                if(ownedBatch&&!ownedBatch.choice){
                    const selected=await selectNextDigitBatchCandidate({
                        api:run.api,symbol:run.symbol,currency:run.currency,stake:run.stake,
                        candidates:ownedBatch.candidates,canBuy:base,request:overUnderRequest,
                    });
                    if(!base())return;
                    ownedBatch.choice={contractType:selected.contractType,digit:selected.digit};
                    log(run.id,'Batch '+ownedBatch.id+' selected '+nextDigitLabel(selected.contractType)+' '+selected.digit+' before dispatch.');
                }
                const eligible=waveSize({...run,busy:false},ownedBatch);
                if(eligible<1){if(!run.open.size&&funds(run)+1e-9<run.stake)finish(run,'Insufficient available broker balance',true);return;}
                // Each fresh proposal consumes a request; leave enough room for its buy.
                let size=ownedBatch?analysisBatchCapacity(eligible,(n:number)=>overUnderWaitMs('purchase',n),!!run.routeCurrent.prepareQuote):eligible;
                if(size<1){setStatus('Trading temporarily paused — API cooldown · estimated next window '+Math.ceil(overUnderWaitMs('purchase',run.routeCurrent.prepareQuote?ANALYSIS_MASTER_ORDER_REQUESTS:2)/1000)+'s');return;}
                if(ownedBatch&&size<eligible)log(run.id,'Current '+(run.routeCurrent.prepareQuote?'server quote wave and API':'API')+' capacity permits '+size+' of '+eligible+' eligible quote/buy operations.');
                let prepared:Awaited<ReturnType<typeof prepareNextDigitBatchQuotes>>=[];
                if(sameTick){
                    if(mountedRef.current)setStatus('Preparing '+size+' individual proposals for '+nextDigitLabel(ownedBatch!.choice!.contractType)+' '+ownedBatch!.choice!.digit+'…');
                    prepared=await prepareNextDigitBatchQuotes({
                        api:run.api,symbol:run.symbol,currency:run.currency,stake:run.stake,
                        candidate:ownedBatch!.choice,count:size,canBuy:base,request:overUnderRequest,
                    });
                    if(!base())return;
                    if(prepared.length<size)log(run.id,'Prepared '+prepared.length+'/'+size+' distinct usable proposals; skipped duplicates or cancelled quotes.');
                    if(!prepared.length){closeBatch(ownedBatch!,'No distinct usable proposals returned; no buy sent');return;}
                    if(mountedRef.current)setStatus(prepared.length+' proposals ready · waiting for a fresh dispatch tick…');
                    const target=await waitForBatchDispatchTick({
                        readTick:()=>latestRef.current,canWait:base,
                        isFresh:(tick:AnalyzerTick)=>tick.id.startsWith(run.symbol+':')&&isFreshBrokerTick(run.clock,tick,performance.now()),
                        quotes:prepared,
                    });
                    if(!target||!base()){
                        closeBatch(ownedBatch!,'Prepared quotes or analysis expired before fresh dispatch tick; no buy sent');return;
                    }
                    ownedBatch!.dispatchTick=target;
                    run.lastTickId=target.id;
                    size=Math.min(prepared.length,waveSize({...run,busy:false},ownedBatch));
                    if(!base()||size<1)return;
                    log(run.id,'Dispatch tick '+target.id+' · '+size+' prepared purchases · frozen analysis '+ownedBatch!.signal.id);
                    if(mountedRef.current)setStatus('Dispatching '+size+' prepared purchases on one fresh tick…');
                }
                const jobs:{row:ReportRow;choices:Candidate[];preparedQuote?:typeof prepared[number]}[]=[];
                for(let i=0;i<size;i++){
                    const chosen=ownedBatch?.choice?[ownedBatch.choice]:candidates;
                    const row={...makePendingBulkRecord({
                        localId:'next-digit:'+run.id+':'+run.startedAt+':'+(++run.attempted),
                        number:run.attempted,symbol:run.symbol,symbolName:marketName,
                        contractType:chosen.length===1?nextDigitLabel(chosen[0].contractType):'Selecting contract',
                        prediction:chosen.length===1?String(chosen[0].digit):null
                    }),...advancedTradeFields(run,null),batchId:ownedBatch?.id,signalTickId:ownedBatch?.signal.id??signal.id,dispatchTickId:ownedBatch?.dispatchTick?.id} as ReportRow;
                    jobs.push({row,choices:chosen,preparedQuote:prepared[i]});
                }
                // Reserve every slot and the full stake before launching workers.
                run.pending+=jobs.length;run.inFlight+=jobs.length;
                if(ownedBatch)ownedBatch.attempted+=jobs.length;
                publish(run);
                for(const job of jobs)void(async()=>{
                    let row=job.row,confirmed=false,released=false;
                    const release=()=>{if(!released){released=true;run.pending--;publish(run);}};
                    const canBuy=()=>base()&&run.pending>0&&run.open.size+run.pending<=run.cap&&run.purchased+run.pending<=run.limit&&
                        Math.min(run.balance,run.brokerBalance)+1e-9>=run.pending*run.stake&&sizingStillAllowed(run);
                    try{
                        if(run.recovery){run.recovery=reserveRecoveryTrade(run.recovery,row.localId);if(run.recovery.pending?.id!==row.localId){finish(run,'Recovery reservation failed.',true);return;}}
                        report(run.id,row);
                        const result=await placeNextDigitMatch({
                            api:run.api,symbol:run.symbol,accountId:run.id,currency:run.currency,
                            digit:job.choices[0].digit,stake:run.stake,contractType:job.choices[0].contractType,
                            candidates:job.choices.length===2?job.choices:null,request:overUnderRequest,preparedQuote:job.preparedQuote??null,
                            canBuy,canObserve:observe,
                            prepareServerPurchase:run.routeCurrent.prepareQuote?(quoted:any,fresh:()=>boolean)=>{
                                const tick=latestRef.current;
                                const plan=run.routeCurrent.prepareQuote!(quoted,tick,fresh);
                                row={...row,dispatchTickId:tick?.id};
                                return plan;
                            }:null,
                            onSelected:(selected:Candidate)=>{
                                if(ownedBatch&&!ownedBatch.choice)ownedBatch.choice={contractType:selected.contractType,digit:selected.digit};
                                row={...row,contractType:nextDigitLabel(selected.contractType),prediction:String(selected.digit)};
                            },
                            beforeBuy:({price,operationId}:{price:number;operationId?:string})=>{
                                row={...row,status:'buying',price,...(operationId?{operationId}:{})};report(run.id,row,true);
                            },
                            onBought:({contractId,price}:{contractId:string;price:number})=>{
                                confirmed=true;run.purchased++;run.balance-=price;run.brokerBalance-=price;
                                run.open.set(row.localId,{contractId,price});
                                if(ownedBatch)ownedBatch.confirmed++;
                                row={...row,status:'open',contractId,price};
                                try{report(run.id,row,true);}catch(e){blockRun(run,messageOf(e));}
                                release();log(run.id,'Buy confirmed #'+contractId+(ownedBatch?' · batch '+ownedBatch.id:''));
                                if(stopReason(run))finish(run,stopReason(run));
                            },
                        });
                        row={...row,...result,payout:Math.max(0,result.price+result.profit)};
                        report(run.id,row);
                        run.open.delete(row.localId);run.count++;run.profit+=result.profit;
                        run.balance+=row.payout!;run.brokerBalance+=row.payout!;
                        run.losses=result.profit<0?run.losses+1:0;
                        applyRecoverySettlement(run,row.localId,result);
                        if(ownedBatch){
                            ownedBatch.settled++;
                            if(!run.simulated&&Number.isSafeInteger(result.exitTickTime)&&result.exitTickTime>0){
                                const key=String(result.exitTickTime);ownedBatch.exitKnown++;
                                ownedBatch.exitGroups.set(key,(ownedBatch.exitGroups.get(key)||0)+1);
                            }
                        }
                        storeHistory(run.id,{...result,contractType:row.contractType,at:Date.now()});
                        log(run.id,'Settlement #'+result.contractId+' · '+result.status+' · '+result.profit.toFixed(2)+' '+run.currency+(ownedBatch?' · batch '+ownedBatch.id:'')+(result.exitTickTime?' · exit tick '+result.exitTickTime:''));
                        if(mountedRef.current&&readAccount().id===run.id){setHistory(readHistory(run.id));if(run.running)setStatus(row.contractType+' '+row.prediction+' · '+result.status+' · '+result.profit.toFixed(2)+' '+run.currency);}
                        if(stopReason(run))finish(run,stopReason(run));
                    }catch(e){
                        const unknown=confirmed||!!(e as {unconfirmed?:boolean})?.unconfirmed;
                        const skipped=!unknown&&((e as {staleSignal?:boolean})?.staleSignal||safeToPause(e,!!run.recovery||!!run.sizing));
                        row={...row,status:unknown?'unconfirmed':skipped?'skipped':'failed',reason:messageOf(e)};
                        report(run.id,row);run.open.delete(row.localId);
                        log(run.id,(unknown?'UNCONFIRMED: ':skipped?'Skipped: ':'Order failed: ')+messageOf(e));
                        if(unknown)blockRun(run,messageOf(e));
                        else if(!skipped)finish(run,'Stopped: '+messageOf(e),true);
                        else {if(run.recovery)run.recovery=releaseRejectedRecoveryTrade(run.recovery,row.localId);if(run.running&&mountedRef.current)setStatus(messageOf(e));}
                    }finally{
                        release();run.inFlight--;publish(run);drain(run);
                    }
                })();
            }catch(e){
                if(run.running){
                    if(safeToPause(e)||(e as {staleSignal?:boolean})?.staleSignal){
                        log(run.id,'Batch preparation skipped: '+messageOf(e));
                        if(sameTick&&ownedBatch&&!ownedBatch.dispatchTick)closeBatch(ownedBatch,messageOf(e));
                        if(mountedRef.current)setStatus(messageOf(e));
                    }else finish(run,messageOf(e),true);
                }
            }
            finally{run.busy=false;publish(run);drain(run);}
        })();
    },[latestTick?.id,prediction,tickStatus,account.id,account.verified,symbol,heartbeat,running,marketRecovering]);

    const acknowledge = () => {
        if (locked || runRef.current || !account.id || !window.confirm(
            'Only clear this block AFTER checking your Deriv account statement and reconciling any pending order. Continue?'
        )) return;
        // Acknowledgement must persist on the unsettled rows as well: otherwise
        // the next Run would immediately recreate the lock from old 'buying' rows.
        const rows = readReportRows(account.id).map(row =>
            (['buying','open','unconfirmed'].includes(row.status))
                ? { ...row, status: 'unconfirmed', reconciled: true, reason: row.reason || 'Statement manually reconciled by user; no settlement inferred.' }
                : row
        );
        try { sessionStorage.setItem(reportsKey(account.id), JSON.stringify(rows)); sessionStorage.removeItem(blockedKey(account.id)); } catch { setStatus('Could not persist statement reconciliation. The order block remains active.');return; }
        setRecords(rows);
        setBlocked('');
        setStatus('Statement reconciliation acknowledged. Trading remains OFF until you press Start.');
        log(account.id, 'User acknowledged Deriv account statement reconciliation. Unconfirmed order block cleared.');
    };

    const overallAccount=overallIdentity(account,account.simulated,account.simulated?getAdminAuthUser()?.id:'');
    const previousExecution=readOverall(overallAccount)?.last.matches;
    const canRerun=!!previousExecution?.ended&&!locked&&!blocked&&account.verified&&!runRef.current&&!armingRef.current;
    const rerun=()=>{
        if(!canRerun)return;
        if(previousExecution.symbol!==symbol){setStatus('Select the previous market '+previousExecution.symbol+' before rerunning.');return;}
        const c=previousExecution.settings;
        const advanced=restoreAdvancedSettings(c);
        if(!advanced){runError('Saved recovery or stake sizing settings are invalid. Configure a new run.');return;}
        if(!sameAdvancedSettings(advanced,{recoveryConfig,stakeSizing})){if(!onRestoreAdvanced){runError('Cannot restore advanced settings in this workspace.');return;}onRestoreAdvanced(advanced);setStatus('Recovery and stake sizing restored. Press Rerun again to review the remaining settings.');return;}
        const previousMode:ContractMode=c.contractMode==='auto'||c.contractMode==='differs'?c.contractMode:'matches';
        const previous={stake:c.stake,maxTrades:c.maxTrades,stopLoss:c.stopLoss,contractMode:previousMode,takeProfit:c.takeProfit??'',lossLimit:c.lossLimit??'3',execution:c.execution??'sequential',maxConcurrent:c.maxConcurrent??'5',bulk:c.bulk??false,batchSize:c.batchSize??'60',batchExecution:c.batchExecution??'same-tick',repetition:c.repetition??'single',manualDigit:c.manualDigit??''};
        if(!sameConfiguration(previous,{stake,maxTrades,stopLoss,contractMode,takeProfit,lossLimit,execution,maxConcurrent,bulk,batchSize,batchExecution,repetition,manualDigit})){
            setStake(previous.stake);setMaxTrades(previous.maxTrades);setStopLoss(previous.stopLoss);setContractMode(previous.contractMode);
            setTakeProfit(previous.takeProfit);setLossLimit(previous.lossLimit);setExecution(previous.execution);setMaxConcurrent(previous.maxConcurrent);
            setBulk(previous.bulk);setBatchSize(previous.batchSize);setBatchExecution(previous.batchExecution);setRepetition(previous.repetition);setManualDigit(previous.manualDigit);
            setStatus('Previous configuration restored. Press Rerun again to authorize it.');return;
        }
        void start();
    };

    const resetSettings=()=>{if(locked||runRef.current||armingRef.current)return;onResetAdvanced?.();setContractMode('matches');setManualDigit('');setStake('0.50');setMaxTrades('5');setStopLoss('2.50');setTakeProfit('');setLossLimit('3');setExecution('sequential');setMaxConcurrent('5');setBulk(false);setBatchSize('60');setBatchExecution('same-tick');setRepetition('repeat');setStatus('Settings reset. Trading history unchanged.');};
    const previewCandidate=manualDigit===''&&contractMode!=='auto'?nextDigitCandidates(prediction,contractMode)[0]:null;
    const previewRun=runRef.current;
    const advancedPreview=previewRun?describeAdvancedPreview({recovery:previewRun.recovery,sizing:previewRun.sizing,original:{family:'matches',mode:previewRun.contractMode},currency:previewRun.currency,stake:previewRun.stake,decision:previewRun.sizing?sizingDecision(previewRun):null,pending:previewRun.pending>0||previewRun.open.size>0||previewRun.inFlight>0,running:previewRun.running,model:recoveryModel,quotes:previewRun.recoveryScan?.quotes??{},symbol,tickId:latestTick?.id,min:0,roiFilter:previewRun.mode==='real'?'conservative':'off',minRoi:0,availableTypes:previewRun.recoveryAvailable,marketReady:tickStatus==='streaming'&&!marketRecovering}):null;
    const analysisReportSession={ marketRecovering, identity:overallAccount,family:'matches',hasCurrent:sessionLimit!==null,wallet:account.simulated&&account.verified?getAdminTestBalances()[account.id]:null,canRerun,onRerun:rerun,rows: Array.from(sessionRows.current.values()), summary: executionSummary??{limit:sessionLimit??Number(maxTrades),cap:execution==='sequential'&&!bulk?1:Number(maxConcurrent),execution}, status, running, locked, canStop: running||arming, onStop: stop };
    return (
        <section className='digit-analyzer__next-trader quant-trader' aria-label='Automated next-digit trading'>
<div className='ac-trader-columns'><div className='ac-mobile-finance'><AnalysisFinancialHeadlines session={analysisReportSession} currency={account.currency||'USD'} simulated={account.simulated}/></div><div className='ac-trader-config'><NextTradeCommand advanced={advancedPreview} workspaceVisible={workspaceVisible} onShowReports={()=>{setReportsOpen(true);setExpandRequest(n=>n+1);}} marketName={marketName} stake={runRef.current?.sizing?String(runRef.current.stake):stake} contract={manualDigit!==''?(contractMode==='differs'?'Differs ':'Matches ')+manualDigit:contractMode==='auto'?'Auto · evaluating candidates':previewCandidate?nextDigitLabel(previewCandidate.contractType)+' '+previewCandidate.digit:'Waiting for signal'} probability={manualDigit===''&&contractMode!=='auto'&&previewCandidate&&'p' in previewCandidate?Number(previewCandidate.p):null} detail={blocked?'Previous purchase needs review.':!marketAllowed?SAME_TICK_MARKET_NOTICE:contractMode==='auto'?'Fresh candidate quotes are compared at execution.':'Candidate is indicative; payout is checked before purchase.'} state={running?'Running':arming?'Preparing':draining?'Settling':blocked?'Review required':!account.verified?'Connect account':'Idle'} simulated={account.simulated} currency={account.currency} startLabel={arming?'Verifying Deriv…':'Start Auto Trader'} canStart={!locked&&marketAllowed} startBlockedReason={!locked&&!marketAllowed?SAME_TICK_MARKET_NOTICE:undefined} canStop={running||arming} canRerun={canRerun} canReset={!locked} onStart={()=>void start()} onStop={stop} onRerun={rerun} onReset={resetSettings}/>
<div className='quant-execution'>
{!account.verified&&<p className='digit-analyzer__auto-account' role='status'>{account.reason}</p>}
            <TradeSetupCard marketSetup={marketSetup}><label>Stake per contract <input aria-label='Auto-trade stake' type='number' min='0.01' max='1000' step='0.01' value={stake} disabled={locked} onChange={e=>setStake(e.target.value)}/></label><label>Maximum trades <input aria-label='Maximum auto trades' type='number' min='1' max={MAX_NEXT_DIGIT_TRADES} step='1' value={maxTrades} disabled={locked} onChange={e=>setMaxTrades(e.target.value)}/></label></TradeSetupCard>
{sameTickRestricted&&!marketAllowed&&<p className='digit-analyzer__auto-warning' role='alert'>{SAME_TICK_MARKET_NOTICE}</p>}
<div className='quant-settings'>
              <TradingSettingCard kind='strategy' summary={CONTRACT_MODE_LABELS[contractMode]+' · '+(manualDigit!==''?'Manual digit '+manualDigit:'Analytical selection')}><div className='digit-analyzer__auto-form'>
                <StrategyOptions options={Object.entries(CONTRACT_MODE_LABELS)} value={contractMode} disabled={locked} onChange={value=>{setContractMode(value as ContractMode);setManualDigit('');}}/>
                {contractMode!=='auto'&&<label>Barrier selection<select value={manualDigit} disabled={locked} onChange={e=>setManualDigit(e.target.value)}><option value=''>Next-digit analysis</option>{Array.from({length:10},(_,i)=><option key={i} value={i}>Manual · {i}</option>)}</select></label>}
                <p className='quant-static-setting'>{manualDigit!==''?'Fixed manual barrier':contractMode==='matches'?'Most frequent observed successor':contractMode==='differs'?'Least frequent observed successor':'Compare estimated ROI of fresh Matches and Differs quotes; no positive return guaranteed.'}</p>
              </div></TradingSettingCard>
              {recoverySetup}
              {sizingSetup}
              <TradingSettingCard kind='execution' summary={describeExecution(execution,maxConcurrent,bulk)}><div className='digit-analyzer__auto-form'>
                
                
                <ExecutionChoice value={execution} disabled={locked} onChange={setExecution}/>
                {(execution==='concurrent'||bulk)&&<label>Maximum open + pending contracts<input type='number' min='1' max={MAX_NEXT_DIGIT_TRADES} step='1' value={maxConcurrent} disabled={locked} onChange={e=>setMaxConcurrent(e.target.value)}/><small>Bulk mode attempts all eligible contracts together, subject to available funds and API capacity.</small></label>}
              </div></TradingSettingCard>
              <TradingSettingCard kind='bulk' summary={bulkSummary(bulk,batchSize,batchExecution,repetition)} toggle={{checked:bulk,disabled:locked,onChange:setBulk}}><div className='digit-analyzer__auto-form'>
                {!bulk&&<p className='quant-static-setting'>Single contract per signal. Enable bulk trading to configure batches.</p>}
                {bulk&&<>
                <label>Contracts per batch<input type='number' min='1' max={MAX_NEXT_DIGIT_TRADES} step='1' value={batchSize} disabled={locked} onChange={e=>setBatchSize(e.target.value)}/></label>
                <p className='quant-static-setting'>Requested batch stake: {Number.isFinite(Number(stake)*Number(batchSize))?(Number(stake)*Number(batchSize)).toFixed(2):'—'} {account.currency}</p>
                <label>Batch execution<select value={batchExecution} disabled={locked} onChange={e=>setBatchExecution(e.target.value as typeof batchExecution)}><option value='same-tick'>Same-tick targeting (2s markets)</option><option value='continuous'>Continuous batch</option></select></label>
                {sameTickRestricted&&<p className='quant-static-setting' role={!marketAllowed?'alert':undefined}>{marketAllowed?'Same-tick bulk: standard two-second Volatility markets only.':SAME_TICK_MARKET_NOTICE}</p>}
                <label>Session behaviour<select value={repetition} disabled={locked} onChange={e=>setRepetition(e.target.value as typeof repetition)}><option value='repeat'>Trade until session limit</option><option value='single'>One batch only</option></select></label><p className='quant-static-setting'>Trade until session limit repeats eligible batches until Maximum trades or an existing stopping condition is reached. One batch only stops after a confirmed batch.</p>
                <p className='quant-static-setting'>The selected barrier is frozen per batch. Same-tick targeting prepares quotes first, then attempts purchases on a fresh dispatch tick. Unsent buys stop when that tick changes; actual broker settlement may span ticks. Continuous batches can span ticks. Each contract counts toward the session maximum.</p>
                </>}
              </div></TradingSettingCard>
              <TradingSettingCard kind='risk' summary={riskSummary({loss:stopLoss,target:takeProfit,streak:lossLimit,currency:account.currency})}><div className='digit-analyzer__auto-form'>
                <label>Stop when net loss reaches<input aria-label='Auto-trade loss stop' type='number' min='0.01' step='0.01' value={stopLoss} disabled={locked} onChange={e=>setStopLoss(e.target.value)}/></label>
                <label>Take profit (optional)<input type='number' min='0.01' step='0.01' value={takeProfit} disabled={locked} onChange={e=>setTakeProfit(e.target.value)}/></label>
                <label>Consecutive-loss limit (0 = disabled)<input type='number' min='0' max={MAX_NEXT_DIGIT_TRADES} step='1' value={lossLimit} disabled={locked} onChange={e=>setLossLimit(e.target.value)}/></label>
              </div></TradingSettingCard>
            </div>
            
            <div className='digit-analyzer__auto-actions quant-secondary-actions'>
                <button type='button' className='digit-analyzer__auto-show-reports'
                    onClick={() => setReportsOpen(previous => !previous)} data-desktop-report-trigger>
                    {reportsOpen ? 'Hide reports' : 'Show Summary / Transactions / Journal'}
                </button>
            </div><p aria-live='polite' className='digit-analyzer__auto-status'>{status}</p>
            {blocked && <div className='digit-analyzer__auto-warning'>
                <strong>Trading locked: unconfirmed purchase.</strong><p>{blocked}</p>
                <button type='button' onClick={acknowledge}>I checked my Deriv statement — clear block</button>
            </div>}
            <p className='digit-analyzer__auto-disclaimer'>
                Past digit transitions do not establish a profitable predictive edge. No automatic retries of ambiguous buys. Concurrent and bulk orders may remain outstanding after loss or profit triggers, and contracts sharing a tick are correlated. Leaving the Analysis Tool stops new orders; switching its internal workspace does not.
            </p>
</div>
</div><div className='ac-trader-results'><div className='quant-reporting'>

            <div ref={reportsRef} className='digit-analyzer__auto-reports'>
                <BulkReports
                    workspaceVisible={workspaceVisible} analysisClayLayout={true}
                    records={records}
                    journal={journal}
                    accountId={account.id}
                    currency={account.currency || 'USD'}
                    balance={account.simulated && account.verified ? getAdminTestBalances()[account.id] : null}
                    isRunning={locked}
                    onReset={resetReports}
                    reportsOpen={reportsOpen}
                    onReportsToggle={setReportsOpen}
                    inline={true}
                    simulated={account.simulated}
                    expandRequest={expandRequest}
                    analysisSession={analysisReportSession} reportTitle='Next Digit Auto Trader Reports'
                    emptyMessage={status}
                    resetMessage={"Clear this auto trader account's local report? Deriv contracts and statements will not be changed."}
                />
            </div>
            
</div>

        </div></div>
</section>
    );
};

export default NextDigitTrader;
