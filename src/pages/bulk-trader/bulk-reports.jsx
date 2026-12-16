import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AnalysisSessionMonitor from './analysis-session-monitor';
import AnalysisPerformanceSummary, { AnalysisFinancialHeadlines } from './analysis-performance-summary';
import AnalysisWallet from './analysis-wallet';
import CustomFinancialHeadlines from '../custom-trader/custom-financial-headlines';
import { AnalysisTransactions, AnalysisJournal, AnalysisTransactionFooter, CustomTransactionFooter } from './analysis-activity';
import BulkTransactionFooter from './bulk-transaction-footer';
import {bulkReportRows} from './bulk-report-model.mjs';
import './analysis-session-monitor.scss';
import DraggableResizeWrapper from '@/components/draggable/draggable-resize-wrapper';
import { StatisticsSummary } from '@/components/run-panel/run-panel';
import { MarketIcon } from '@/components/market/market-icon';
import { TradeTypeIcon } from '@/components/trade-type/trade-type-icon';
import { TransactionFieldLoader } from '@/components/transactions/transaction-loaders';
import { LegacyRadioOffIcon, LegacyRadioOnIcon } from '@deriv/quill-icons';
import { realizedPayoutForRecord } from './bulk-contract-monitor';
import { isBulkRowAwaitingData } from './bulk-trade-records';
import { getSessionMetrics } from './bulk-session-risk';
import './bulk-reports.scss';

// A bulk purchase is not a Deriv Bot run. Render the existing Deriv Drawer,
// Tabs and six-stat summary components, but keep reports sourced ONLY from the
// contracts submitted by this bulk trader, not the Bot Builder's transactions.
const amount = (number, currency) => `${Number(number || 0).toFixed(2)} ${currency}`;
const safeCsv = value => {
    const str = String(value ?? '');
    return '"' + (/^[=+@\-]/.test(str) ? "'" : '') + str.replace(/"/g, '""') + '"';
};

// Use the exact same Deriv SVG icon components as Bot Builder's
// Transactions detailed summary. Bulk records currently save the action label
// (e.g. "Differs") instead of Deriv's API contract_type code.
const BULK_TRADE_TYPE_CODES = {
    Differs: 'DIGITDIFF',
    Matches: 'DIGITMATCH',
    Over: 'DIGITOVER',
    Under: 'DIGITUNDER',
    Even: 'DIGITEVEN',
    Odd: 'DIGITODD',
    Rise: 'CALL',
    Fall: 'PUT',
};
const resolveTradeTypeCode = value => {
    const label = String(value || '');
    return BULK_TRADE_TYPE_CODES[label] || BULK_TRADE_TYPE_CODES[label.replace(/^(Over|Under) [0-9]$/, '$1')] || Object.values(BULK_TRADE_TYPE_CODES)
        .find(code => code === label.toUpperCase()) || null;
};

const MarketCell = ({ item }) => {
    const symbol = item.symbol;
    const name = item.symbolName || symbol || 'Unknown market';
    return symbol ? (
        <span className='bulk-reports__contract-icon' title={name} aria-label={name}>
            <MarketIcon type={symbol} size='sm' />
        </span>
    ) : <span>{name}</span>;
};

const TradeTypeCell = ({ item }) => {
    const contractCode = resolveTradeTypeCode(item.contractType);
    const name = item.contractType || 'Unknown trade type';
    return contractCode ? (
        <span className='bulk-reports__contract-icon' title={name} aria-label={name}>
            <TradeTypeIcon type={contractCode} size='sm' />
        </span>
    ) : <span>{name}</span>;
};

// Deriv Bot uses the same SVG shimmer for missing entry/exit ticks and an
// unresolved profit. Only animate data that Deriv has NOT actually reported.
// An explicit failure/unconfirmed buy shows a status, never fabricated values.
const hasValue = value => value !== null && value !== undefined && value !== '';
const confirmedPrice = item => hasValue(item.price) &&
    Number.isFinite(Number(item.price)) && Number(item.price) > 0;
const isSettled = item => ['won', 'lost'].includes(item.status);

const formatGMT = timestamp => {
    if (!timestamp) return '-';
    const parsed = new Date(timestamp);
    return Number.isFinite(parsed.getTime())
        ? `${parsed.toISOString().slice(0, 19).replace('T', ' ')} GMT`
        : '-';
};

const Field = ({ value, loading, label, className = '' }) => (
    hasValue(value)
        ? <span className={className}>{value}</span>
        : loading
            ? <span className='bulk-reports__pending' aria-label={label || 'Waiting for Deriv'}>
                <TransactionFieldLoader />
            </span>
            : <span className='bulk-reports__missing'>-</span>
);

const ProfitField = ({ item, currency, detailed = false }) => {
    if (isSettled(item)) {
        const result = Number(item.profit);
        if (!Number.isFinite(result)) return '-';
        return (
            <span className={item.status === 'won' ? 'bulk-reports__profit' : 'bulk-reports__loss'}>
                {result > 0 ? '+' : ''}{result.toFixed(2)}{detailed ? '' : ` ${currency}`}
            </span>
        );
    }
    if (isBulkRowAwaitingData(item)) {
        return <Field loading label='Waiting for Deriv to settle the contract' />;
    }
    return <span className='bulk-reports__outcome' title={item.reason || item.status}>
        {item.status === 'unconfirmed' ? 'Unconfirmed'
            : item.status === 'failed' ? 'Failed'
            : item.status === 'skipped' ? 'Skipped'
            : '-'}
    </span>;
};

const PriceField = ({ item, currency, detailed = false }) => confirmedPrice(item)
    ? <span>{Number(item.price).toFixed(2)}{detailed ? '' : ` ${currency}`}</span>
    : <Field loading={isBulkRowAwaitingData(item)}
        label='Waiting for Deriv buy price confirmation' />;

const IconPair = ({ item }) => (
    <div className='bulk-reports__icon-pair'>
        <MarketCell item={item} />
        <TradeTypeCell item={item} />
    </div>
);

const SpotLine = ({ value, entry, loading }) => (
    <div className='bulk-reports__spot-line'>
        <span className='bulk-reports__spot-icon'
            title={entry ? 'Entry spot' : 'Exit spot'}
            aria-label={entry ? 'Entry spot' : 'Exit spot'}>
            {entry ? <LegacyRadioOnIcon width={10} height={10} />
                : <LegacyRadioOffIcon width={10} height={10} />}
        </span>
        <Field value={value} loading={loading}
            label={entry ? 'Waiting for entry spot' : 'Waiting for exit spot'} />
    </div>
);

const ReportIcon = ({ name }) => <svg aria-hidden='true' width='20' height='20' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round'>
    {name === 'download' ? <path d='M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'/> : name === 'detail' ? <><rect x='3' y='4' width='18' height='16' rx='2'/><path d='M3 9h18M9 9v11'/></> : name === 'journal' ? <><rect x='5' y='3' width='14' height='18' rx='2'/><path d='M9 8h6M9 12h6M9 16h4'/></> : <><path d='M4 7h16M4 12h16M4 17h16'/><circle cx='7' cy='7' r='1'/></>}
</svg>;
const ReportEmpty = ({ journal = false }) => <div className='ct-report-empty'>
    <ReportIcon name={journal ? 'journal' : 'transactions'}/>
    <strong>{journal ? 'No journal entries yet' : 'No transactions yet'}</strong>
    <p>{journal ? 'Run events and status messages will appear here.' : 'Contract purchases, entry and exit spots, and confirmed results will appear here when a run starts.'}</p>
</div>;
const tradeStatuses = {
    quoting: ['Quoting', 'pending'], buying: ['Purchasing', 'pending'],
    open: ['Open', 'pending'], won: ['Won', 'positive'], lost: ['Lost', 'negative'],
    unconfirmed: ['Unconfirmed', 'warning'], failed: ['Failed', 'negative'],
    skipped: ['Skipped', 'neutral'],
};
const TradeStatus = ({ item }) => {
    const [label, tone] = tradeStatuses[item.status] || [item.status || 'Unknown', 'neutral'];
    return <span className='ct-report-status' data-tone={tone} title={item.reason || label}>{label}</span>;
};

const TradesTable = ({ records, currency, detailed = false, custom = false }) => (
    <div className='bulk-reports__table-scroll'>
        <table className={`bulk-reports__table${detailed
            ? ' bulk-reports__table--detailed'
            : ' bulk-reports__table--compact'}${custom ? ' ct-report-table' : ''}`}>
            <thead>
                {detailed ? (
                    <tr>
                        <th scope='col'>Timestamp</th>
                        <th scope='col'>Reference</th>
                        <th scope='col'>Market</th>
                        <th scope='col'>Trade type</th>
                        <th scope='col'>Entry spot</th>
                        <th scope='col'>Exit spot</th>
                        <th scope='col'>Buy price</th>
                        <th scope='col'>Profit/Loss</th>
                        {custom && <th scope='col'>Status</th>}
                    </tr>
                ) : (
                    <tr>
                        <th scope='col'>{custom ? 'Market / contract' : 'Type'}</th>
                        <th scope='col'>Entry/Exit spot</th>
                        <th scope='col'>Buy price and P/L</th>
                    </tr>
                )}
            </thead>
            <tbody>
                {records.length === 0 ? (
                    <tr><td colSpan={detailed ? (custom ? 9 : 8) : 3} className='bulk-reports__empty'>
                        {custom ? <ReportEmpty/> : 'No bulk trade transactions yet.'}
                    </td></tr>
                ) : records.map(item => (
                    <tr key={item.localId || item.contractId || item.number}
                        className={isBulkRowAwaitingData(item) ? 'bulk-reports__row--active' : ''}
                        title={item.reason || (item.contractId ? `Contract ${item.contractId}` : item.status)}>
                        {detailed ? (
                            <>
                                <td className='bulk-reports__date'>{formatGMT(item.timestamp)}</td>
                                <td className='bulk-reports__reference'>
                                    <Field value={item.contractId}
                                        loading={item.status === 'quoting' || item.status === 'buying'}
                                        label='Waiting for contract reference' />
                                </td>
                                <td><MarketCell item={item} /></td>
                                <td><TradeTypeCell item={item} /></td>
                                <td><Field value={item.entrySpot}
                                    loading={isBulkRowAwaitingData(item)} label='Waiting for entry spot' /></td>
                                <td><Field value={item.exitSpot}
                                    loading={isBulkRowAwaitingData(item)} label='Waiting for exit spot' /></td>
                                <td><PriceField item={item} currency={currency} detailed /></td>
                                <td><ProfitField item={item} currency={currency} detailed /></td>
                                {custom && <td><TradeStatus item={item}/></td>}
                            </>
                        ) : (
                            <>
                                <td><IconPair item={item} />
                                    {custom && <div className='ct-report-contract-meta'>
                                        <strong>{item.contractType || 'Unknown contract'}</strong>
                                        <small>{item.symbolName || item.symbol || 'Unknown market'}</small>
                                        <TradeStatus item={item}/>
                                    </div>}
                                </td>
                                <td className='bulk-reports__spot-lines'>
                                    <SpotLine entry value={item.entrySpot}
                                        loading={isBulkRowAwaitingData(item)} />
                                    <SpotLine value={item.exitSpot}
                                        loading={isBulkRowAwaitingData(item)} />
                                </td>
                                <td className='bulk-reports__price-lines'>
                                    <div><PriceField item={item} currency={currency} /></div>
                                    <div><ProfitField item={item} currency={currency} /></div>
                                </td>
                            </>
                        )}
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

export { TradesTable };

const exportCsv = (records, currency, custom = false) => {
    const columns = ['Timestamp', 'Reference', 'Market', 'Trade type', 'Entry spot', 'Exit spot', 'Buy price', 'Profit/Loss', 'Status', 'Error'];
    const rows = records.map(item => [
        item.timestamp ? new Date(item.timestamp).toISOString() : '',
        item.contractId, item.symbolName || item.symbol, item.contractType,
        item.entrySpot ?? '', item.exitSpot ?? '', item.price ?? '',
        item.profit ?? '', item.status, item.reason || '',
    ]);
    const contents = [columns, ...rows].map(row => row.map(safeCsv).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + contents], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${custom ? 'custom-trader' : 'bulk-trader'}-${currency}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
};

function BulkReports({ records, journal, accountId, currency, balance, isRunning, onReset, reportsOpen, onReportsToggle, reportTitle = 'Bulk Trader Reports', emptyMessage = 'No bulk trades yet. Select an account and place a trade to see its summary.', inline = false, embeddedMobile = false, simulated = false, analysisSession = null, expandRequest = 0, terminalSessionPanel = null, terminalLayout = false, terminalMobile = false, terminalSessionKey = null, terminalMobileSummary = null, simpleLayout = false, bulkClayPerformance = false, bulkClayReports = false, bulkRun = null, bulkFinancialHeadlines = null, customTraderLayout = false, customTraderPerformance = false, customTraderClayReports = false, customTraderRun = null, customTraderSessionPnl = null, workspaceVisible = true, analysisClayLayout = false, analysisExport = null, softTraderTheme = false, mobileInitialSection = 0, desktopSummaryRequest = 0, mobileFooter = null, onStop = null, stopLabel = '', resetMessage = 'Reset the bulk trader report for this account? This only clears this website\'s local report. Deriv account statements are not changed.' }) {
    const [active, setActive] = useState(0);
    const [,refreshPerformance]=useState(0);
    const clayAnalysis=analysisClayLayout&&!!analysisSession;
    const clayCustom=customTraderLayout&&customTraderClayReports;
    const clayBulk=bulkClayPerformance&&bulkClayReports;
    const bulkCurrent=clayBulk&&!!bulkRun?.id;
    const customCurrent=clayCustom&&!!customTraderRun?.id;
    useEffect(()=>{if(clayCustom)setRetainedTransactionHistory(false);},[clayCustom,customTraderRun?.id]);
    const [retainedTransactionHistory,setRetainedTransactionHistory]=useState(false);
    useEffect(()=>{if(clayBulk)setRetainedTransactionHistory(false);},[clayBulk,bulkRun?.id]);
    // Only a new explicit desktop execution selects Summary. Live updates and
    // manual hide/reopen never reset the tab or interrupt the trading engine.
    useEffect(()=>{
        if(!clayBulk||terminalMobile||!desktopSummaryRequest)return;
        setActive(0);setDetail(false);setShowInfo(false);
    },[desktopSummaryRequest,clayBulk,terminalMobile]);
    const bulkReport=clayBulk?bulkReportRows(records,bulkRun?.id,retainedTransactionHistory):null;
    const currentTransactionScope=clayAnalysis&&analysisSession.hasCurrent&&!retainedTransactionHistory;
    const transactionScope=currentTransactionScope?'Current session':'Retained history';
    const transactionRows=currentTransactionScope?[...(analysisSession.rows||[])].reverse():records;
    const customScope=customCurrent&&!retainedTransactionHistory?'Current session':'Retained history';
    const customRows=customScope==='Current session'?records.filter(row=>row.localId?.startsWith(customTraderRun.id+':')):records;
    const [detail, setDetail] = useState(false);
    const [maximized, setMaximized] = useState(false);
    const [showInfo, setShowInfo] = useState(false);
    useEffect(() => {
        if (!terminalMobile) return;
        setMaximized(false);
        if(!simpleLayout)setActive(0);
    }, [terminalMobile, terminalSessionKey, simpleLayout]);
    useEffect(() => {
        if (terminalMobile && !reportsOpen) setMaximized(false);
    }, [terminalMobile, reportsOpen]);
    const fullMobile = terminalMobile && simpleLayout && reportsOpen;
    const mobileCollapsed = terminalMobile && !simpleLayout && !maximized;
    const mobileStats = terminalMobileSummary || {profit:0,confirmed:0,settled:0,open:0,total:0,completed:0};
    const mobileProfit = Number(mobileStats.profit);
    const mobileProfitText = (mobileProfit > 0 ? '+' : '') + (Number.isFinite(mobileProfit) ? mobileProfit.toFixed(2) : '-') + ' ' + currency;
    useEffect(() => {
        if (!analysisSession || !expandRequest || !workspaceVisible) return;
        setActive(0);
        setMaximized(!clayAnalysis || (typeof window !== 'undefined' && window.innerWidth<=750));
        setDetail(false);
        setShowInfo(false);
        // Only an explicit Run request expands and selects Summary again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [expandRequest]);
    const expandedAnalysis = workspaceVisible && !!analysisSession && maximized && reportsOpen;
    const [viewport, setViewport] = useState(null);
    const mobileDialogRef = useRef(null);
    const closeMobileRef = useRef(onReportsToggle);
    const bulkInfoRef=useRef(null);
    const bulkInfoOpenRef=useRef(false);
    bulkInfoOpenRef.current=clayBulk&&fullMobile&&showInfo;
    closeMobileRef.current=onReportsToggle;
    const fullscreen = expandedAnalysis || fullMobile;
    const clayDialog=clayAnalysis&&expandedAnalysis;
    const modalReport=fullMobile||clayDialog;
    useEffect(() => {
        if (!fullscreen || typeof window === 'undefined') return;
        const v = window.visualViewport;
        const update = () => setViewport({top:v?.offsetTop||0,left:v?.offsetLeft||0,width:v?.width||window.innerWidth,height:v?.height||window.innerHeight});
        update();
        window.addEventListener('resize', update);
        v?.addEventListener('resize',update); v?.addEventListener('scroll',update);
        return () => { window.removeEventListener('resize',update); v?.removeEventListener('resize',update); v?.removeEventListener('scroll',update); };
    }, [fullscreen]);
    useEffect(()=>{
        if(!modalReport)return;
        const previous=document.activeElement;
        const root=document.getElementById('root');
        const bodyOverflow=document.body.style.overflow;
        if(clayBulk&&fullMobile)document.body.style.overflow='hidden';
        const wasInert=root?.inert;
        if(root)root.inert=true;
        const dialog=mobileDialogRef.current;
        (dialog?.querySelector('button:not(:disabled)')||dialog)?.focus();
        const onKey=event=>{
            if(event.key==='Escape'){event.preventDefault();if(bulkInfoOpenRef.current){setShowInfo(false);return;}if(clayDialog)setMaximized(false);else closeMobileRef.current(false);}
            if(event.key==='Tab'&&dialog){
                const focusScope=bulkInfoOpenRef.current&&bulkInfoRef.current?bulkInfoRef.current:dialog;
                const selector=clayBulk?'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]':'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex="0"]';
                const controls=[...focusScope.querySelectorAll(selector)].filter(node=>!node.closest('[hidden],[inert]')&&node.getClientRects().length>0);
                if(clayBulk&&controls.length&&!focusScope.contains(document.activeElement)){event.preventDefault();(event.shiftKey?controls.at(-1):controls[0]).focus();return;}
                if(!controls.length){event.preventDefault();dialog.focus();return;}
                if(event.shiftKey&&document.activeElement===controls[0]){event.preventDefault();controls.at(-1).focus();}
                else if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0].focus();}
            }
        };
        document.addEventListener('keydown',onKey);
        return ()=>{document.removeEventListener('keydown',onKey);if(root)root.inert=wasInert||false;if(clayBulk&&fullMobile)document.body.style.overflow=bodyOverflow;if(previous?.isConnected)previous.focus();};
    },[modalReport,clayDialog,clayBulk,fullMobile]);
    useEffect(()=>{
        if(!clayBulk||!fullMobile||!showInfo)return;
        const previous=document.activeElement;
        const panel=mobileDialogRef.current?.querySelector('.bt-clay-reports');
        const wasInert=panel?.inert;
        if(panel)panel.inert=true;
        bulkInfoRef.current?.querySelector('button')?.focus();
        return ()=>{if(panel)panel.inert=wasInert||false;if(previous?.isConnected)previous.focus();};
    },[clayBulk,fullMobile,showInfo]);
    useEffect(()=>{
        if(!terminalMobile||!simpleLayout)return;
        if(fullMobile)setActive([0,1,2].includes(mobileInitialSection)?mobileInitialSection:0);
        setDetail(false);
        setShowInfo(false);
    },[fullMobile,terminalMobile,simpleLayout,mobileInitialSection]);

    const confirmed = records.filter(r => r.contractId && ['open', 'won', 'lost'].includes(r.status));
    const settled = records.filter(r => r.contractId && ['won', 'lost'].includes(r.status));
    const totalStake = confirmed.reduce((sum, r) => sum + Number(r.price || 0), 0);
    // Use realized returns, not a possibly still-potential Deriv payout quote.
    // Also corrects historical locally cached rows written before this fix.
    const totalPayout = settled.reduce((sum, r) => sum + (realizedPayoutForRecord(r) ?? 0), 0);
    const profit = settled.reduce((sum, r) => sum + Number(r.profit || 0), 0);
    const won = settled.filter(r => r.status === 'won').length;
    const lost = settled.filter(r => r.status === 'lost').length;
    // Newly started operations must be visible before Deriv confirms buy.
    const mostRecent = records.find(item => isBulkRowAwaitingData(item) ||
        isSettled(item)) || confirmed[0];
    const sections = ['Summary', 'Transactions', 'Journal'];
    const overall = simpleLayout ? getSessionMetrics(records.map(row=>({...row,sessionId:'overall-report'})), 'overall-report') : null;
    const profitText = value => (value>0?'+':'')+amount(value,currency);
    // Match Custom Trader's existing amount precision in both financial headlines.
    const headlineMoney = value => value == null || !Number.isFinite(Number(value)) ? '—'
        : (Number(value) > 0 ? '+' : '') + Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 8 }) + ' ' + currency;
    const headlineTone = value => Number(value) > 0 ? 'positive' : Number(value) < 0 ? 'negative' : 'neutral';

    const onClear = () => {
        if (isRunning) return;
        if (window.confirm(resetMessage)) {
            onReset();
        }
    };

    // Render the report as an ordinary right-hand panel inside Bulk Trader.
    // The previous nested, fixed-position Deriv Drawer could show an empty
    // white overlay because of inherited height/overflow/transform rules.
    // The tabs, stats and draggable detail modal are still the same experience.
    const content = (
        <>
            {clayAnalysis && !reportsOpen && <><AnalysisFinancialHeadlines session={analysisSession} currency={currency} simulated={simulated}/><button type='button' className='ac-report-reopen' onClick={()=>onReportsToggle(true)}>Show reports · Summary / Transactions / Journal</button></>}
            {reportsOpen && <aside
                id='bulk-reports-panel'
                className={`bulk-reports__panel${customTraderLayout ? ' bulk-reports__panel--custom-trader' : ''}${clayCustom?' ct-clay-reports'+(active===1?' ct-clay-transactions-active':''):''}${clayBulk?' bt-clay-reports'+(active===1?' bt-clay-transactions-active':''):''}${maximized && !terminalMobile ? ' bulk-reports__panel--maximized' : ''}${analysisSession ? ' quant-analysis-report' : ''}${clayAnalysis ? ' ac-analysis-report'+(active===1?' ac-analysis-transactions-active':'') : ''}${terminalLayout ? ' bulk-reports__panel--terminal' : ''}${terminalMobile ? (mobileCollapsed ? ' bulk-reports__panel--terminal-mobile-collapsed' : ' bulk-reports__panel--terminal-mobile-expanded') : ''}`}
                aria-label={reportTitle}
                style={inline && !maximized ? {
                    position: 'relative', inset: 'auto', top: 'auto', right: 'auto',
                    bottom: 'auto', left: 'auto', width: '100%', maxWidth: '100%',
                    height: clayAnalysis ? 'auto' : 'min(660px, 72vh)', minHeight: '340px', maxHeight: 'none',
                    zIndex: 1,
                } : undefined}
            >
                {fullMobile && (clayBulk?<header className='bt-mobile-report-header'>
                    <button type='button' className='bt-mobile-report-back' onClick={()=>onReportsToggle(false)} aria-label='Back to trading'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'><path d='m12 19-7-7 7-7M5 12h14'/></svg><span>Back to Trading</span></button>
                    <div className='bt-mobile-report-status' data-active={!!bulkRun?.canStop} role='status'><i aria-hidden='true'/><span>{bulkRun?.status||'Idle'}{mobileStats.running&&mobileStats.total>0?' · '+mobileStats.confirmed+'/'+mobileStats.total+' confirmed':''}</span></div>
                </header>:<header className='bulk-reports__mobile-header'>
                    <button type='button' onClick={()=>onReportsToggle(false)} aria-label='Back to trading'>{'<'} Back</button>
                    <strong>{clayCustom?'Custom Trader reports':'Trading activity'}</strong>
                    {clayCustom&&<span className='ct-mobile-report-status'>{customTraderRun?.status||'Idle'}</span>}
                    {onStop&&stopLabel&&<button className='bulk-reports__mobile-stop' type='button' onClick={onStop}>{stopLabel}</button>}
                </header>)}
                {clayAnalysis && <header className='ac-report-heading'><strong>Session reports</strong><div>{analysisSession.canStop&&<button type='button' className='ac-report-stop' onClick={analysisSession.onStop}>Stop Trader</button>}<button type='button' onClick={()=>setMaximized(v=>!v)}>{maximized?'Close':'Expand'}</button><button type='button' onClick={()=>{setMaximized(false);onReportsToggle(false);}}>Hide</button></div></header>}
                {!simpleLayout && !clayAnalysis && <header className='bulk-reports__header'>
                    <strong>{reportTitle}</strong>
                    <div className='bulk-reports__header-actions'>
                        <button type='button' onClick={() => setMaximized(value => !value)}
                            aria-expanded={terminalMobile ? maximized : undefined}
                            aria-label={terminalMobile && maximized ? 'Collapse activity' : maximized ? 'Restore reports size' : 'Expand reports'}
                            title={maximized ? 'Restore size' : 'Expand reports'}>
                            {maximized ? (terminalMobile ? 'Collapse' : 'Restore') : 'Expand'}
                        </button>
                        <button type='button' onClick={() => { setMaximized(false); onReportsToggle(false); }}
                            aria-label='Hide Bulk Trader reports'>?</button>
                    </div>
                </header>}

                {terminalMobile && !simpleLayout && <div className='bulk-reports__mobile-snapshot'>
                    <button type='button' aria-label={mobileCollapsed ? 'Expand activity summary' : 'Collapse activity summary'}
                        aria-expanded={!mobileCollapsed} onClick={() => setMaximized(value => !value)}>
                        <span className={mobileProfit > 0 ? 'bulk-reports__profit' : mobileProfit < 0 ? 'bulk-reports__loss' : ''}>
                            <small>Session P/L</small><b>{mobileProfitText}</b>
                        </span>
                        <span><small>Confirmed / settled</small><b>{mobileStats.confirmed}/{mobileStats.settled}</b></span>
                        <span><small>Open</small><b>{mobileStats.open}</b></span>
                        <span><small>{mobileStats.running ? 'Remaining' : 'Processed'}</small><b>{mobileStats.running ? Math.max(0,mobileStats.total-mobileStats.completed) : mobileStats.completed}/{mobileStats.total}</b></span>
                        <span className='bulk-reports__mobile-chevron' aria-hidden='true'>{mobileCollapsed ? '^' : '?'}</span>
                    </button>
                </div>}
                {!mobileCollapsed && <>
                {bulkClayPerformance && bulkFinancialHeadlines}
                {clayAnalysis && <AnalysisFinancialHeadlines session={analysisSession} currency={currency} simulated={simulated}/>}
                {expandedAnalysis && !clayAnalysis && <AnalysisWallet session={analysisSession} currency={currency} simulated={simulated}/>}
                {customTraderLayout && customTraderPerformance && overall && <CustomFinancialHeadlines sessionPnl={customTraderSessionPnl} overallPnl={overall.netProfit} currency={currency} simulated={simulated}/>}
                {customTraderLayout && !customTraderPerformance && overall && <section className={'ct-financial-headlines'+(customTraderPerformance?' ct-clay-financial-headlines':'')} aria-label='Session and overall financial results'>
                    <div className='ct-financial-headline'>
                        <span className='ct-financial-label'>Session P/L</span>
                        <strong data-tone={headlineTone(customTraderSessionPnl)}>{headlineMoney(customTraderSessionPnl)}</strong>
                        <small>{customTraderPerformance&&!Number.isFinite(customTraderSessionPnl)?'No active session':'Current / latest run'}</small>{customTraderPerformance&&<span className='ct-financial-icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7'><rect x='3' y='5' width='18' height='14' rx='3'/><path d='M21 10h-6a2 2 0 0 0 0 4h6'/></svg></span>}
                    </div>
                    <div className='ct-financial-headline'>
                        <span className='ct-financial-label'>{customTraderPerformance?'Overall Net P/L':'Overall net profit / loss'}</span>
                        <strong data-tone={headlineTone(overall.netProfit)}>{headlineMoney(overall.netProfit)}</strong>
                        <small>All locally recorded runs · this account</small>{customTraderPerformance&&<span className='ct-financial-icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7'><path d='M3 19h18M5 15l5-5 4 3 5-8M15 5h4v4'/></svg></span>}
                    </div>
                    {simulated && <span className='ct-financial-simulated'>SIMULATED</span>}
                </section>}
                <nav className={'bulk-reports__tabs'+(clayAnalysis||clayCustom||clayBulk?' ac-report-tabs':'')} aria-label={reportTitle}>
                    {sections.map((section, index) => (
                        <button key={section} type='button'
                            className={active === index ? 'bulk-reports__tab bulk-reports__tab--active' : 'bulk-reports__tab'}
                            aria-current={active === index ? 'page' : undefined}
                            onClick={() => { setActive(index); if(fullMobile || customTraderLayout || clayAnalysis)setDetail(false); }}>{section}</button>
                    ))}
                </nav>

                <div className='bulk-reports__panel-body'>
                    {active === 0 && terminalSessionPanel}
                    {active === 0 && simpleLayout && !bulkClayPerformance && !(customTraderLayout&&customTraderPerformance) && <section className={`bulk-reports__overall-summary${customTraderLayout ? ' bulk-reports__overall-summary--custom-trader' : ''}`} aria-label='Overall recorded results'>
                        <header><div><h3>Overall results</h3>{customTraderLayout && <p className='bulk-reports__overall-caption'>All recorded Custom Trader runs for this account{simulated ? ' · SIMULATED' : ''}</p>}</div><button type='button' onClick={()=>setShowInfo(true)} aria-label='About overall results' title='About these statistics'><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d='M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z' /></svg></button></header>
                        {!customTraderLayout && <div className='bulk-reports__net-result'><span>Net profit / loss</span><strong className={overall.netProfit>0?'bulk-reports__profit':overall.netProfit<0?'bulk-reports__loss':''}>{profitText(overall.netProfit)}</strong></div>}
                        <dl className='bulk-reports__metric-list'>
                            <div><dt>Trades purchased</dt><dd>{overall.confirmed}</dd></div>
                            <div><dt>{customTraderLayout ? 'Settled contracts' : 'Settled'}</dt><dd>{overall.settled}</dd></div>
                            <div><dt>Open contracts</dt><dd>{overall.open}</dd></div>
                            <div><dt>Won / lost</dt><dd><span className='bulk-reports__profit'>{overall.wins}</span> / <span className='bulk-reports__loss'>{overall.losses}</span></dd></div>
                            <div><dt>Win rate</dt><dd>{overall.winRate===null?(customTraderLayout?'—':'-'):overall.winRate.toFixed(1)+'%'}</dd></div>
                            <div><dt>Total stake</dt><dd>{amount(overall.totalStake,currency)}</dd></div>
                            <div><dt>Total payout</dt><dd>{amount(overall.totalPayout,currency)}</dd></div>
                        </dl>
                        {(overall.unconfirmed>0||overall.unverified>0)&&<p className='bulk-reports__verification-note' role='alert'>{overall.unconfirmed+overall.unverified} order(s) require verification. Check the Deriv statement.</p>}
                        {!records.length&&<p className='bulk-reports__empty-summary'>{customTraderLayout ? 'No trades recorded yet. Overall results will update after contracts are purchased and settled.' : 'No trades recorded yet.'}</p>}
                    </section>}
                    {active === 0 && clayAnalysis && <AnalysisPerformanceSummary session={analysisSession} currency={currency} simulated={simulated} onInfo={()=>setShowInfo(true)} onReset={onClear} canReset={!!(records.length||journal.length)&&!isRunning} onRefresh={()=>refreshPerformance(n=>n+1)} exportAction={analysisExport}/>}
                    {active === 0 && !simpleLayout && !clayAnalysis && <div className='bulk-reports__summary'>
                        {mostRecent ? <>
                            <span className={mostRecent.status === 'won' ? 'bulk-reports__profit' : mostRecent.status === 'lost' ? 'bulk-reports__loss' : ''}>
                                {isSettled(mostRecent) ? 'Closed' :
                                    mostRecent.status === 'quoting' ? 'Getting proposal' :
                                    mostRecent.status === 'buying' ? 'Purchasing' : 'Awaiting outcome'}
                            </span>
                            <strong className={mostRecent.status === 'won' ? 'bulk-reports__profit' : mostRecent.status === 'lost' ? 'bulk-reports__loss' : ''}>
                                {isSettled(mostRecent) ?
                                    (Number(mostRecent.profit) > 0 ? '+' : '') + amount(mostRecent.profit, currency) :
                                    confirmedPrice(mostRecent) ? amount(mostRecent.price, currency) + ' stake' :
                                        <TransactionFieldLoader />}
                            </strong>
                            <small>{mostRecent.contractId
                                ? `Contract ${mostRecent.contractId}`
                                : 'Waiting for Deriv purchase confirmation'}</small>
                        </> : <span>{emptyMessage}</span>}
                    </div>}

                    {active === 1 && clayAnalysis && <AnalysisTransactions key={accountId} records={transactionRows} currency={currency} simulated={simulated} exportAction={analysisExport} scope={transactionScope} canChangeScope={analysisSession.hasCurrent} onChangeScope={()=>setRetainedTransactionHistory(v=>!v)}/>}
                    {active === 1 && clayCustom && <AnalysisTransactions custom key={accountId} records={customRows} currency={currency} simulated={simulated} scope={customScope} canChangeScope={customCurrent} onChangeScope={()=>setRetainedTransactionHistory(v=>!v)}/>}
                    {active === 1 && clayBulk && <AnalysisTransactions bulk key={String(accountId)+':'+String(bulkRun?.id)} records={bulkReport.rows} currency={currency} simulated={simulated} scope={bulkReport.scope} canChangeScope={bulkCurrent} onChangeScope={()=>setRetainedTransactionHistory(v=>!v)}/>}
                    {active === 1 && !clayAnalysis && !clayCustom && !clayBulk && <div className='bulk-reports__transactions'>
                        {customTraderLayout && <header className='ct-report-section-heading'><div><h3>Transactions</h3><p>Recorded contract activity for this account{simulated ? ' · SIMULATED' : ''}</p></div><span>{records.length} records</span></header>}
                        {(fullMobile || embeddedMobile || customTraderLayout)&&detail ? <div className='bulk-reports__mobile-detail' aria-label='Transactions detailed summary'>
                            <header><button type='button' onClick={()=>setDetail(false)}>{'<'} Back to transactions</button><strong>Transaction details</strong></header>
                            <TradesTable records={records} currency={currency} detailed custom={customTraderLayout} />
                            {customTraderLayout && <div className='ct-report-detail-note'>Confirmed purchases: {overall.confirmed} · Settled: {overall.settled} · Net P/L: {profitText(overall.netProfit)}. See Summary for recorded totals.</div>}
                        </div> : <><div className='bulk-reports__actions'>
                            <button type='button' onClick={() => exportCsv(records, currency, customTraderLayout)}
                                disabled={!records.length}>{customTraderLayout && <ReportIcon name='download'/>} {customTraderLayout ? 'Download CSV' : 'Download'}</button>
                            <button type='button' onClick={() => setDetail(true)}>{customTraderLayout && <ReportIcon name='detail'/>} View Detail</button>
                        </div>
                        <TradesTable records={records} currency={currency} custom={customTraderLayout} />
                        </>}
                    </div>}

                    {active === 2 && clayAnalysis && <AnalysisJournal journal={journal} simulated={simulated}/>}
                    {active === 2 && clayCustom && <AnalysisJournal journal={journal} simulated={simulated}/>}
                    {active === 2 && clayBulk && <AnalysisJournal journal={journal} simulated={simulated}/>}
                    {active === 2 && !clayAnalysis && !clayCustom && !clayBulk && <div className='bulk-reports__journal'>
                        {customTraderLayout && <header className='ct-report-section-heading'><div><h3>Trading journal</h3><p>Latest run events first{simulated ? ' · SIMULATED' : ''}</p></div><span>{journal.length} entries</span></header>}
                        {journal.length ? journal.map((entry, index) => (
                            <div className='bulk-reports__log' key={entry.id || index}>
                                {customTraderLayout ? <><span className='ct-report-log-dot' aria-hidden='true'/><div className='ct-report-log-content'><time>{formatGMT(entry.timestamp)}</time><p>{entry.message}</p></div></> : <><time>{new Date(entry.timestamp).toLocaleTimeString()}</time><p>{entry.message}</p></>}
                            </div>
                        )) : customTraderLayout ? <ReportEmpty journal/> : <p className='bulk-reports__empty'>There are no messages to display.</p>}
                    </div>}
                </div>

                {clayBulk && (active===1||fullMobile) && <BulkTransactionFooter records={bulkReport.rows} run={bulkRun} currency={currency} scope={bulkReport.scope} simulated={simulated} onInfo={()=>setShowInfo(true)} onReset={onClear} canReset={!!(records.length||journal.length)&&!isRunning}/>}
                {clayCustom && active===1 && <CustomTransactionFooter mobile={fullMobile} records={customRows} run={customTraderRun} currency={currency} scope={customScope} simulated={simulated} onInfo={()=>setShowInfo(true)} onReset={onClear} canReset={!!(records.length||journal.length)&&!isRunning}/>}
                {clayAnalysis && active===1 && <AnalysisTransactionFooter records={transactionRows} session={analysisSession} currency={currency} scope={transactionScope} onInfo={()=>setShowInfo(true)} simulated={simulated}/>}
                {expandedAnalysis && !clayAnalysis && <AnalysisSessionMonitor session={analysisSession} currency={currency} simulated={simulated} onInfo={()=>setShowInfo(true)} onReset={onClear} canReset={!!(records.length || journal.length) && !isRunning}/>}
                {!clayAnalysis && !simpleLayout && (!analysisSession || !expandedAnalysis) && active !== 2 && <div className='bulk-reports__stats'>
                    {terminalLayout && <h3 className='bulk-reports__overall-heading'>{simpleLayout?'Overall results':'Overall recorded performance'}</h3>}
                    <StatisticsSummary
                        currency={currency}
                        is_mobile={false}
                        lost_contracts={lost}
                        number_of_runs={confirmed.length}
                        total_stake={totalStake}
                        total_payout={totalPayout}
                        toggleStatisticsInfoModal={() => setShowInfo(true)}
                        total_profit={profit}
                        won_contracts={won}
                    />
                </div>}

                {!clayAnalysis && !expandedAnalysis && !((clayCustom||clayBulk)&&active===1) && !(clayBulk&&fullMobile) && <footer className='bulk-reports__footer'>
                    <button type='button' onClick={onClear} disabled={(!records.length && !journal.length) || isRunning}>{customTraderLayout ? 'Reset reports' : 'Reset'}</button>
                </footer>}
                </>}
            </aside>}

            {detail && !clayBulk && !clayAnalysis && !customTraderLayout && !embeddedMobile && !(terminalMobile&&simpleLayout) && <DraggableResizeWrapper boundary={expandedAnalysis?'.quant-fullscreen-report':'.main'}
                header='Transactions detailed summary'
                onClose={() => setDetail(false)}
                modalWidth={880} modalHeight={430} minWidth={320} minHeight={320} enableResizing>
                <div className='bulk-reports__detail'>
                    <TradesTable records={records} currency={currency} detailed />
                    <div className='bulk-reports__detail-stats'>
                        <div><b>Account</b><span>{accountId || '-'}</span></div>
                        <div><b>No. of runs</b><span>{confirmed.length}</span></div>
                        <div><b>Total stake</b><span>{amount(totalStake, currency)}</span></div>
                        <div><b>Total payout</b><span>{amount(totalPayout, currency)}</span></div>
                        <div><b>Win</b><span>{won}</span></div>
                        <div><b>Loss</b><span>{lost}</span></div>
                        <div><b>Total profit/loss</b><span>{amount(profit, currency)}</span></div>
                        <div><b>Balance</b><span>{balance == null ? '-' : amount(balance, currency)}</span></div>
                    </div>
                    <p className='bulk-reports__fine-print'>Totals reflect this Bulk Trader's locally recorded purchases. Open contracts have no settled profit/loss yet.</p>
                </div>
            </DraggableResizeWrapper>}

            {showInfo && (!(terminalMobile&&simpleLayout)||fullMobile) && <div className='bulk-reports__info-overlay' role='presentation' onClick={() => setShowInfo(false)}>
                <div ref={clayBulk&&fullMobile?bulkInfoRef:undefined} className='bulk-reports__info-dialog' role='dialog' aria-modal='true' aria-label='Statistics information' onClick={e => e.stopPropagation()}>
                    <button type='button' onClick={() => setShowInfo(false)} aria-label='Close'>x</button>
                    <h3>About these statistics</h3>
                    {customTraderLayout?<p>Current run metrics describe the latest run. Overall results include the locally recorded Custom Trader contracts for the selected account in this browser tab, not trades placed elsewhere. Total stake counts confirmed purchases. Total payout and net profit/loss count verified settlements; open or unresolved orders are not settled results. Win rate is unavailable until qualifying contracts settle. Resetting the local report does not change the Deriv account statement. {simulated ? 'These are simulated results, not real funds.' : 'The Deriv account statement remains authoritative.'}</p>:(expandedAnalysis||clayAnalysis)?<p>Current execution and overall performance are separate. Overall figures accumulate confirmed Analyser orders across both modes in this browser tab's authenticated login period; they exclude external trades, transfers and deposits. Total payout and win rate count settled contracts only. Transactions and detailed reports may include earlier locally retained orders. The markup estimate is 3% of realised payout, not verified commission or an additional deduction. The Deriv statement remains authoritative.</p>:<p>These statistics are for purchases placed with this Bulk Trader only. Total stake is the cost of confirmed contracts. Total payout is the realized return calculated from the confirmed buy price plus Deriv's settled profit, not the potential payout quoted before settlement. Profit/loss counts verified settled contracts only; Deriv's account statement remains authoritative.</p>}
                </div>
            </div>}
        </>
    );
    if(fullMobile && typeof document!=='undefined')return createPortal(<div ref={mobileDialogRef} role='dialog' aria-modal='true' aria-label={clayBulk?'Bulk Trader reports':'Trading activity'} tabIndex={-1} className={`bulk-reports__fullscreen${customTraderLayout?' bulk-reports__fullscreen--custom-trader':''}${softTraderTheme?' bulk-reports__fullscreen--soft-trader':''}${bulkClayPerformance?' bulk-reports__fullscreen--bulk-clay':''}`} style={viewport||undefined}>{content}{!clayBulk&&!(clayCustom&&active===1)&&mobileFooter}</div>,document.body);
    return expandedAnalysis && typeof document !== 'undefined'
        ? createPortal(<div ref={clayDialog?mobileDialogRef:undefined} role={clayDialog?'dialog':undefined} aria-modal={clayDialog?true:undefined} aria-label={clayDialog?'Session reports':undefined} tabIndex={clayDialog?-1:undefined} className={'quant-fullscreen-report'+(clayAnalysis?' ac-analysis-expanded':'')} style={viewport || undefined}>{content}</div>,document.body)
        : content;
}

export default BulkReports;
