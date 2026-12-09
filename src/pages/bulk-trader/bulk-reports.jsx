import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AnalysisSessionMonitor from './analysis-session-monitor';
import AnalysisWallet from './analysis-wallet';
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
    if (!timestamp) return '—';
    const parsed = new Date(timestamp);
    return Number.isFinite(parsed.getTime())
        ? `${parsed.toISOString().slice(0, 19).replace('T', ' ')} GMT`
        : '—';
};

const Field = ({ value, loading, label, className = '' }) => (
    hasValue(value)
        ? <span className={className}>{value}</span>
        : loading
            ? <span className='bulk-reports__pending' aria-label={label || 'Waiting for Deriv'}>
                <TransactionFieldLoader />
            </span>
            : <span className='bulk-reports__missing'>—</span>
);

const ProfitField = ({ item, currency, detailed = false }) => {
    if (isSettled(item)) {
        const result = Number(item.profit);
        if (!Number.isFinite(result)) return '—';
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
            : '—'}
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

const TradesTable = ({ records, currency, detailed = false, simulated = false }) => (
    <div className='bulk-reports__table-scroll'>
        <table className={`bulk-reports__table${detailed
            ? ' bulk-reports__table--detailed'
            : ' bulk-reports__table--compact'}`}>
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
                    </tr>
                ) : (
                    <tr>
                        <th scope='col'>Type</th>
                        <th scope='col'>Entry/Exit spot</th>
                        <th scope='col'>Buy price and P/L</th>
                    </tr>
                )}
            </thead>
            <tbody>
                {records.length === 0 ? (
                    <tr><td colSpan={detailed ? 8 : 3} className='bulk-reports__empty'>
                        No bulk trade transactions yet.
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
                                <td><TradeTypeCell item={item} />{(simulated||item.simulated)&&<small>SIMULATED</small>}</td>
                                <td><Field value={item.entrySpot}
                                    loading={isBulkRowAwaitingData(item)} label='Waiting for entry spot' /></td>
                                <td><Field value={item.exitSpot}
                                    loading={isBulkRowAwaitingData(item)} label='Waiting for exit spot' /></td>
                                <td><PriceField item={item} currency={currency} detailed /></td>
                                <td><ProfitField item={item} currency={currency} detailed /></td>
                            </>
                        ) : (
                            <>
                                <td><IconPair item={item} />{(simulated||item.simulated)&&<small>SIMULATED</small>}</td>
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

const exportCsv = (records, currency, simulated = false) => {
    const columns = [...(simulated?['Execution source']:[]),'Timestamp', 'Reference', 'Market', 'Trade type', 'Entry spot', 'Exit spot', 'Buy price', 'Profit/Loss', 'Status', 'Error'];
    const rows = records.map(item => [
        ...(simulated?['SIMULATED — NO REAL FUNDS']:[]),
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
    link.download = `${simulated?'SIMULATED-':''}bulk-trader-${currency}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
};

function BulkReports({ records, journal, accountId, currency, balance, isRunning, onReset, reportsOpen, onReportsToggle, reportTitle = 'Bulk Trader Reports', emptyMessage = 'No bulk trades yet. Select an account and place a trade to see its summary.', inline = false, simulated = false, analysisSession = null, expandRequest = 0, terminalSessionPanel = null, terminalLayout = false, terminalMobile = false, terminalSessionKey = null, terminalMobileSummary = null, simpleLayout = false, softTraderTheme = false, mobileInitialSection = 0, onStop = null, stopLabel = '', resetMessage = 'Reset the bulk trader report for this account? This only clears this website\'s local report. Deriv account statements are not changed.' }) {
    const [active, setActive] = useState(0);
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
    const mobileProfitText = (mobileProfit > 0 ? '+' : '') + (Number.isFinite(mobileProfit) ? mobileProfit.toFixed(2) : '—') + ' ' + currency;
    useEffect(() => {
        if (!analysisSession || !expandRequest) return;
        setActive(0);
        setMaximized(true);
        setDetail(false);
        setShowInfo(false);
        // Only an explicit Run request expands and selects Summary again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [expandRequest]);
    const expandedAnalysis = !!analysisSession && maximized && reportsOpen;
    const [viewport, setViewport] = useState(null);
    const mobileDialogRef = useRef(null);
    const closeMobileRef = useRef(onReportsToggle);
    closeMobileRef.current=onReportsToggle;
    const fullscreen = expandedAnalysis || fullMobile;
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
        if(!fullMobile)return;
        const previous=document.activeElement;
        const root=document.getElementById('root');
        const wasInert=root?.inert;
        if(root)root.inert=true;
        const dialog=mobileDialogRef.current;
        dialog?.querySelector('button')?.focus();
        const onKey=event=>{
            if(event.key==='Escape'){event.preventDefault();closeMobileRef.current(false);}
            if(event.key==='Tab'&&dialog){
                const controls=[...dialog.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex="0"]')].filter(node=>!node.closest('[hidden]'));
                if(!controls.length){event.preventDefault();dialog.focus();return;}
                if(event.shiftKey&&document.activeElement===controls[0]){event.preventDefault();controls.at(-1).focus();}
                else if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0].focus();}
            }
        };
        document.addEventListener('keydown',onKey);
        return ()=>{document.removeEventListener('keydown',onKey);if(root)root.inert=wasInert||false;if(previous?.isConnected)previous.focus();};
    },[fullMobile]);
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
            {reportsOpen && <aside
                id='bulk-reports-panel'
                className={`bulk-reports__panel${maximized && !terminalMobile ? ' bulk-reports__panel--maximized' : ''}${analysisSession ? ' quant-analysis-report' : ''}${terminalLayout ? ' bulk-reports__panel--terminal' : ''}${terminalMobile ? (mobileCollapsed ? ' bulk-reports__panel--terminal-mobile-collapsed' : ' bulk-reports__panel--terminal-mobile-expanded') : ''}`}
                aria-label={reportTitle}
                style={inline && !maximized ? {
                    position: 'relative', inset: 'auto', top: 'auto', right: 'auto',
                    bottom: 'auto', left: 'auto', width: '100%', maxWidth: '100%',
                    height: 'min(660px, 72vh)', minHeight: '340px', maxHeight: 'none',
                    zIndex: 1,
                } : undefined}
            >
                {fullMobile && <header className='bulk-reports__mobile-header'>
                    <button type='button' onClick={()=>onReportsToggle(false)} aria-label='Back to trading'>‹ Back</button>
                    <strong>Trading activity</strong>
                    {onStop&&stopLabel&&<button className='bulk-reports__mobile-stop' type='button' onClick={onStop}>{stopLabel}</button>}
                </header>}
                {!simpleLayout && <header className='bulk-reports__header'>
                    <strong>{reportTitle}</strong>
                    <div className='bulk-reports__header-actions'>
                        <button type='button' onClick={() => setMaximized(value => !value)}
                            aria-expanded={terminalMobile ? maximized : undefined}
                            aria-label={terminalMobile && maximized ? 'Collapse activity' : maximized ? 'Restore reports size' : 'Expand reports'}
                            title={maximized ? 'Restore size' : 'Expand reports'}>
                            {maximized ? (terminalMobile ? 'Collapse' : 'Restore') : 'Expand'}
                        </button>
                        <button type='button' onClick={() => { setMaximized(false); onReportsToggle(false); }}
                            aria-label='Hide Bulk Trader reports'>✕</button>
                    </div>
                </header>}

                {terminalMobile && !simpleLayout && <div className='bulk-reports__mobile-snapshot'>
                    <button type='button' aria-label={mobileCollapsed ? 'Expand activity summary' : 'Collapse activity summary'}
                        aria-expanded={!mobileCollapsed} onClick={() => setMaximized(value => !value)}>
                        <span className={mobileProfit > 0 ? 'bulk-reports__profit' : mobileProfit < 0 ? 'bulk-reports__loss' : ''}>
                            <small>{simulated ? 'SIMULATED P/L' : 'Session P/L'}</small><b>{mobileProfitText}</b>
                        </span>
                        <span><small>Confirmed / settled</small><b>{mobileStats.confirmed}/{mobileStats.settled}</b></span>
                        <span><small>Open</small><b>{mobileStats.open}</b></span>
                        <span><small>{mobileStats.running ? 'Remaining' : 'Processed'}</small><b>{mobileStats.running ? Math.max(0,mobileStats.total-mobileStats.completed) : mobileStats.completed}/{mobileStats.total}</b></span>
                        <span className='bulk-reports__mobile-chevron' aria-hidden='true'>{mobileCollapsed ? '⌃' : '⌄'}</span>
                    </button>
                </div>}
                {!mobileCollapsed && <>
                {simulated&&<p role='note' style={{padding:'8px',fontWeight:700}}>SIMULATED — NO REAL FUNDS · All outcomes and balances are fictional.</p>}
                {expandedAnalysis && <AnalysisWallet session={analysisSession} currency={currency} simulated={simulated}/>}
                <nav className='bulk-reports__tabs' aria-label='Bulk trading report sections'>
                    {sections.map((section, index) => (
                        <button key={section} type='button'
                            className={active === index ? 'bulk-reports__tab bulk-reports__tab--active' : 'bulk-reports__tab'}
                            aria-current={active === index ? 'page' : undefined}
                            onClick={() => { setActive(index); if(fullMobile)setDetail(false); }}>{section}</button>
                    ))}
                </nav>

                <div className='bulk-reports__panel-body'>
                    {active === 0 && terminalSessionPanel}
                    {active === 0 && simpleLayout && <section className='bulk-reports__overall-summary' aria-label='Overall recorded results'>
                        <header><h3>{simulated?'SIMULATED · ':''}Overall results</h3><button type='button' onClick={()=>setShowInfo(true)} aria-label='About overall results' title='About these statistics'>ⓘ</button></header>
                        <div className='bulk-reports__net-result'><span>Net profit / loss</span><strong className={overall.netProfit>0?'bulk-reports__profit':overall.netProfit<0?'bulk-reports__loss':''}>{profitText(overall.netProfit)}</strong></div>
                        <dl className='bulk-reports__metric-list'>
                            <div><dt>Trades purchased</dt><dd>{overall.confirmed}</dd></div>
                            <div><dt>Settled</dt><dd>{overall.settled}</dd></div>
                            <div><dt>Open contracts</dt><dd>{overall.open}</dd></div>
                            <div><dt>Won / lost</dt><dd><span className='bulk-reports__profit'>{overall.wins}</span> / <span className='bulk-reports__loss'>{overall.losses}</span></dd></div>
                            <div><dt>Win rate</dt><dd>{overall.winRate===null?'—':overall.winRate.toFixed(1)+'%'}</dd></div>
                            <div><dt>Total stake</dt><dd>{amount(overall.totalStake,currency)}</dd></div>
                            <div><dt>Total payout</dt><dd>{amount(overall.totalPayout,currency)}</dd></div>
                        </dl>
                        {(overall.unconfirmed>0||overall.unverified>0)&&<p className='bulk-reports__verification-note' role='alert'>{overall.unconfirmed+overall.unverified} order(s) require verification. Check the {simulated?'simulated order records':'Deriv statement'}.</p>}
                        {!records.length&&<p className='bulk-reports__empty-summary'>No trades recorded yet.</p>}
                    </section>}
                    {active === 0 && !simpleLayout && <div className='bulk-reports__summary'>
                        {mostRecent ? <>
                            <span className={mostRecent.status === 'won' ? 'bulk-reports__profit' : mostRecent.status === 'lost' ? 'bulk-reports__loss' : ''}>
                                {isSettled(mostRecent) ? '⚑ Closed' :
                                    mostRecent.status === 'quoting' ? '◷ Getting proposal' :
                                    mostRecent.status === 'buying' ? '◷ Purchasing' : '◷ Awaiting outcome'}
                            </span>
                            <strong className={mostRecent.status === 'won' ? 'bulk-reports__profit' : mostRecent.status === 'lost' ? 'bulk-reports__loss' : ''}>
                                {isSettled(mostRecent) ?
                                    (Number(mostRecent.profit) > 0 ? '+' : '') + amount(mostRecent.profit, currency) :
                                    confirmedPrice(mostRecent) ? amount(mostRecent.price, currency) + ' stake' :
                                        <TransactionFieldLoader />}
                            </strong>
                            <small>{mostRecent.contractId
                                ? `Contract ${mostRecent.contractId}`
                                : simulated?'Waiting for local simulator confirmation':'Waiting for Deriv purchase confirmation'}</small>
                        </> : <span>{emptyMessage}</span>}
                    </div>}

                    {active === 1 && <div className='bulk-reports__transactions'>
                        {fullMobile&&detail ? <div className='bulk-reports__mobile-detail' aria-label='Transactions detailed summary'>
                            <header><button type='button' onClick={()=>setDetail(false)}>‹ Back to transactions</button><strong>{simulated?'SIMULATED · ':''}Transaction details</strong></header>
                            <TradesTable records={records} currency={currency} simulated={simulated} detailed />
                        </div> : <><div className='bulk-reports__actions'>
                            <button type='button' onClick={() => exportCsv(records, currency, simulated)}
                                disabled={!records.length}>Download</button>
                            <button type='button' onClick={() => setDetail(true)}>View Detail</button>
                        </div>
                        <TradesTable records={records} currency={currency} simulated={simulated} />
                        </>}
                    </div>}

                    {active === 2 && <div className='bulk-reports__journal'>
                        {journal.length ? journal.map((entry, index) => (
                            <div className='bulk-reports__log' key={entry.id || index}>
                                <time>{new Date(entry.timestamp).toLocaleTimeString()}</time>
                                <p>{entry.message}</p>
                            </div>
                        )) : <p className='bulk-reports__empty'>There are no messages to display.</p>}
                    </div>}
                </div>

                {expandedAnalysis && <AnalysisSessionMonitor session={analysisSession} currency={currency} simulated={simulated} onInfo={()=>setShowInfo(true)} onReset={onClear} canReset={!!(records.length || journal.length) && !isRunning}/>}
                {!simpleLayout && (!analysisSession || !expandedAnalysis) && active !== 2 && <div className='bulk-reports__stats'>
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

                {!expandedAnalysis && <footer className='bulk-reports__footer'>
                    <button type='button' onClick={onClear} disabled={(!records.length && !journal.length) || isRunning}>Reset</button>
                </footer>}
                </>}
            </aside>}

            {detail && !(terminalMobile&&simpleLayout) && <DraggableResizeWrapper boundary={expandedAnalysis?'.quant-fullscreen-report':'.main'}
                header={simulated?'SIMULATED — Transactions detailed summary':'Transactions detailed summary'}
                onClose={() => setDetail(false)}
                modalWidth={880} modalHeight={430} minWidth={320} minHeight={320} enableResizing>
                <div className='bulk-reports__detail'>
                    <TradesTable records={records} currency={currency} simulated={simulated} detailed />
                    <div className='bulk-reports__detail-stats'>
                        <div><b>Account</b><span>{accountId || '—'}</span></div>
                        <div><b>No. of runs</b><span>{confirmed.length}</span></div>
                        <div><b>Total stake</b><span>{amount(totalStake, currency)}</span></div>
                        <div><b>Total payout</b><span>{amount(totalPayout, currency)}</span></div>
                        <div><b>Win</b><span>{won}</span></div>
                        <div><b>Loss</b><span>{lost}</span></div>
                        <div><b>Total profit/loss</b><span>{amount(profit, currency)}</span></div>
                        <div><b>Balance</b><span>{balance == null ? '—' : amount(balance, currency)}</span></div>
                    </div>
                    <p className='bulk-reports__fine-print'>{simulated?'SIMULATED — all balances, trades and outcomes are fictional.':'Totals reflect this Bulk Trader\'s locally recorded purchases.'} Open contracts have no settled profit/loss yet.</p>
                </div>
            </DraggableResizeWrapper>}

            {showInfo && (!(terminalMobile&&simpleLayout)||fullMobile) && <div className='bulk-reports__info-overlay' role='presentation' onClick={() => setShowInfo(false)}>
                <div className='bulk-reports__info-dialog' role='dialog' aria-modal='true' aria-label='Statistics information' onClick={e => e.stopPropagation()}>
                    <button type='button' onClick={() => setShowInfo(false)} aria-label='Close'>×</button>
                    <h3>About these statistics</h3>
                    {expandedAnalysis?<p>{simulated?'SIMULATED — no real funds. ':' '}Current execution and overall performance are separate. Overall figures accumulate confirmed Analyser orders across both modes in this browser tab's authenticated login period; they exclude external trades, transfers and deposits. Total payout and win rate count settled contracts only. Transactions and detailed reports may include earlier locally retained orders. The markup estimate is 3% of realised payout, not verified commission or an additional deduction. {simulated?'These fictional outcomes do not measure prediction accuracy.':'The Deriv statement remains authoritative.'}</p>:simulated?<p>SIMULATED — these statistics describe local fictional purchases and payouts only. They are not broker results or prediction accuracy.</p>:<p>These statistics are for purchases placed with this Bulk Trader only. Total stake is the cost of confirmed contracts. Total payout is the realized return calculated from the confirmed buy price plus Deriv's settled profit, not the potential payout quoted before settlement. Profit/loss counts verified settled contracts only; Deriv's account statement remains authoritative.</p>}
                </div>
            </div>}
        </>
    );
    if(fullMobile && typeof document!=='undefined')return createPortal(<div ref={mobileDialogRef} role='dialog' aria-modal='true' aria-label='Trading activity' tabIndex={-1} className={`bulk-reports__fullscreen${softTraderTheme?' bulk-reports__fullscreen--soft-trader':''}`} style={viewport||undefined}>{content}</div>,document.body);
    return expandedAnalysis && typeof document !== 'undefined'
        ? createPortal(<div className='quant-fullscreen-report' style={viewport || undefined}>{content}</div>,document.body)
        : content;
}

export default BulkReports;
