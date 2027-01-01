import { tradingRoute } from '../copy-trading/broadcast-session.mjs';
import { notifyTradingExecutionError } from '@/services/trading-execution-errors';
import { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { api_base } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { isAdminTestActive, isAdminTestSessionReady, isAdminTestTransportReady } from '@/services/admin-test-kit';
import { identifyBulkAccount } from '../bulk-trader/bulk-account-safety';
import { recoverInterruptedBulkRecords, upsertBulkRecord } from '../bulk-trader/bulk-trade-records';
import BulkReports from '../bulk-trader/bulk-reports';
import CustomLiveMarket from './custom-live-market';
import {useCustomMarketPreview} from './use-custom-market-preview';
import {emptyCustomAnalysis} from './market-analysis-model';
import { contracts, initialLane, initialMetrics, needsDigit, pairs, validDigit } from './rules.mjs';
import { startCustomRun } from './run';
import { requiresManualMasterRoute, resolveManualPurchaseRoute } from '../manual-trader/manual-master-transport.mjs';
import NextTradePreview from './next-trade-preview';
import { ContractPicker, DigitPicker } from './trade-setup-pickers';
import { ConfigurationCard, SegmentedChoice } from './configuration-card';
import StakeSizingCard from './stake-sizing-card';
import RecoveryStrategyCard from './recovery-strategy-card';
import RiskLimitsCard from './risk-limits-card';
import CustomPerformance from './custom-performance';
import CustomFinancialHeadlines from './custom-financial-headlines';
import {getSessionMetrics} from '../bulk-trader/bulk-session-risk';
import { executionSummary, alternationSummary, alternationBarrierValid } from './execution-config-model.mjs';
import './custom-trader.scss';
import './custom-trader-clay.scss';

const defaults = {
    market: '1HZ100V', type: 'DIGITEVEN', digit: '5', ticks: '1', stake: '1', take: '', loss: '',
    alternate: 'none', method: 'fixed', step: '1', multiplier: '1.15', recovery: false,
    recoveryType: 'DIGITODD', recoveryDigit: '5', recoveryMultiplier: '', exit: 'win',
    attempts: '5', recoveryLimit: 'stop', concurrent: false, open: '2', maxStake: '', limit: '100',
    minutes: '', trailing: false, activation: '10', drop: '3',
};
const markets = Object.fromEntries([10, 25, 50, 75, 100].flatMap(n => [
    ['R_' + n, 'Volatility ' + n + ' Index'],
    ['1HZ' + n + 'V', 'Volatility ' + n + ' (1s) Index'],
]));
const numeric = (value, min, max = Infinity, integer = false) => value !== '' &&
    Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max &&
    (!integer || Number.isInteger(Number(value)));

function validate(c) {
    if ((!numeric(c.stake, 0.00000001) || !/^\d+(?:\.\d{1,8})?$/.test(c.stake)) || !numeric(c.ticks, 1, 10, true)) return 'Enter a positive stake and 1–10 ticks.';
    if (!validDigit(c.type, c.digit) || (c.recovery && !validDigit(c.recoveryType, c.recoveryDigit))) return 'Choose a valid digit for each contract.';
    if (c.alternate !== 'none' && !validDigit(pairs[c.type], c.digit)) return 'Choose a digit that works for both paired contracts (1–8 for Over/Under).';
    if (['martingale', 'paroli'].includes(c.method) && !numeric(c.multiplier, 1.00000001)) return 'Enter a multiplier greater than 1.';
    if (c.method === 'dalembert' && !numeric(c.step, 0.00000001)) return 'Enter a positive stake step.';
    if (c.recovery && (!numeric(c.attempts, 1, 2000, true) ||
        (c.method === 'martingale' && c.recoveryMultiplier && !numeric(c.recoveryMultiplier, 1.00000001)))) return 'Check recovery attempts and the recovery multiplier.';
    if (!numeric(c.limit, 1, 2000, true) || (c.concurrent && !numeric(c.open, 2, 10, true))) return 'Enter 1–2,000 trades and 2–10 open contracts in concurrent mode.';
    if (['take', 'loss', 'maxStake'].some(key => c[key] !== '' && !numeric(c[key], 0.00000001)) ||
        (c.maxStake && Number(c.maxStake) < Number(c.stake)) || (c.minutes && !numeric(c.minutes, 1 / 60, 35791))) return 'Use positive limits and set maximum stake at or above starting stake.';
    if (c.trailing && (!numeric(c.activation, 0.00000001) || !numeric(c.drop, 0.00000001))) return 'Enter positive trailing activation and allowed drop.';
    return '';
}

const sectionIcons = {
    setup: <><path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 4v4m8 2v4m-6 2v4"/></>,
    strategy: <><rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/></>,
    limits: <><path d="M12 3 4 6v6c0 5 4 8 8 10 4-2 8-5 8-10V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></>,
};
const SectionIcon = ({ name }) => <svg className="custom-trader__section-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{sectionIcons[name]}</svg>;

const CustomTrader = observer(() => {
    const { client } = useStore();
    const id = client?.loginid || localStorage.getItem('active_loginid') || '';
    const simulated = isAdminTestActive();
    const scope = String(simulated) + ':' + id;
    const [market, setMarket] = useState(defaults.market);
    const [settings, setSettings] = useState({});
    const [runningScope, setRunningScope] = useState('');
    const config = { ...(settings[scope] || defaults), market };
    const setConfig = next => {
        const updated = typeof next === 'function' ? next(config) : next;
        setMarket(updated.market);
        setSettings(previous => ({ ...previous, [scope]: updated }));
    };
    const preview = useCustomMarketPreview(market, runningScope !== scope && !simulated);
    return <Trader key={scope} id={id} client={client} simulated={simulated} config={config}
        setConfig={setConfig} preview={preview} onRunning={value => setRunningScope(value ? scope : '')} />;
});

const Trader = observer(({ id, client, simulated, config, setConfig, preview, onRunning }) => {
    const [state, setState] = useState(initialMetrics);
    const [error, setError] = useState('');
    const [journal, setJournal] = useState([]);
    const [reports, setReports] = useState(false);
    const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 1023px)').matches);
    useEffect(() => {
        const viewport = window.matchMedia('(max-width: 1023px)');
        const update = () => {
            setMobile(viewport.matches);
            if (!viewport.matches) setReports(false);
        };
        viewport.addEventListener('change', update);
        update();
        return () => viewport.removeEventListener('change', update);
    }, []);
    const workspaceRef = useRef(null);
    // The dashboard may still use 100vh while mobile browser chrome reduces
    // the visible viewport. Bound only this workspace, not the global layout.
    useEffect(() => {
        const node = workspaceRef.current;
        if (!mobile || !node) return;
        const viewport = window.visualViewport;
        const updateHeight = () => {
            const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
            const top = node.getBoundingClientRect().top;
            const height = Math.max(0, Math.floor(bottom - Math.max(top, viewport?.offsetTop || 0)));
            node.style.setProperty('--ct-visible-height', height + 'px');
        };
        updateHeight();
        window.addEventListener('resize', updateHeight);
        viewport?.addEventListener('resize', updateHeight);
        viewport?.addEventListener('scroll', updateHeight);
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateHeight) : null;
        if (node.parentElement) observer?.observe(node.parentElement);
        return () => {
            window.removeEventListener('resize', updateHeight);
            viewport?.removeEventListener('resize', updateHeight);
            viewport?.removeEventListener('scroll', updateHeight);
            observer?.disconnect();
            node.style.removeProperty('--ct-visible-height');
        };
    }, [mobile]);
    const control = useRef(null);
    const timer = useRef(null);
    const storageKey = 'custom-trader:records:' + simulated + ':' + id;
    const [records, setRecords] = useState(() => {
        try { return recoverInterruptedBulkRecords(JSON.parse(sessionStorage.getItem(storageKey) || '[]')); }
        catch { return []; }
    });
    const rows = useRef(records);
    const save = item => {
        rows.current = upsertBulkRecord(rows.current, item);
        try { sessionStorage.setItem(storageKey, JSON.stringify(rows.current)); }
        catch { throw Error('Trade records could not be saved in this browser.'); }
        setRecords(rows.current);
    };
    useEffect(() => () => {
        clearTimeout(timer.current);
        control.current?.stop('Custom Trader closed');
    }, []);
    const [refreshedAccounts, setRefreshedAccounts] = useState(null);
    const account = (refreshedAccounts || DerivWSAccountsService.getStoredAccounts())?.find(item => item.account_id === id);
    const liveAccount = api_base.account_info;
    const authorized = Boolean(id && id === api_base.account_id && api_base.is_authorized &&
        liveAccount?.loginid === id && api_base.api?.connection?.readyState === 1);
    const mode = identifyBulkAccount(account, id, { liveAccount, socketAuthorized: authorized, clientAccount: client?.accounts?.[id] });
    // Match Bulk Trader's verified-account refresh rather than guessing real-account access.
    useEffect(() => {
        if (simulated || !id || mode !== 'unavailable' || !client?.is_logged_in) return;
        const token = OAuthTokenExchangeService.getAccessToken();
        if (!token) return;
        let cancelled = false;
        DerivWSAccountsService.fetchAccountsList(token)
            .then(accounts => { if (!cancelled && Array.isArray(accounts)) setRefreshedAccounts(accounts); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [id, mode, simulated, client?.is_logged_in]);
    const currency = (authorized && liveAccount?.currency) || account?.currency || client?.currency || 'USD';
    const running = Boolean(state.running);
    const next = running ? (state.stopping || state.dispatched >= state.tradeLimit ? null : state.next) : { contractType: config.type, stake: initialLane(config).stake, digit: config.digit };
    const money = value => value == null || !Number.isFinite(Number(value)) ? '—'
        : Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 8 }) + ' ' + currency;
    const balance = authorized ? client?.balance ?? state.balance : null;

    const showRunError = message => { setError(message); notifyTradingExecutionError('Custom Trader', message); };
    const start = () => {
        if (running) return;
        const invalid = validate(config);
        const api = api_base.api;
        const socket = api?.connection;
        const identitySafe = () => api_base.api === api && api?.connection === socket && socket?.readyState === 1 &&
            api_base.account_id === id && api_base.account_info?.loginid === id && api_base.account_info?.currency === currency &&
            api_base.is_authorized && !api_base.is_running && localStorage.getItem('active_loginid') === id &&
            isAdminTestActive() === simulated &&
            (!simulated || (isAdminTestTransportReady(api_base) && isAdminTestSessionReady(api_base)));
        if (invalid) return showRunError(invalid);
        if (!authorized) return showRunError('The selected Deriv account is not connected. Reconnect before starting.');
        if (mode === 'unavailable') return showRunError('Deriv account type could not be verified. Reconnect your account before trading.');
        if (api_base.is_running) return showRunError('Stop the running Deriv bot before starting Custom Trader.');
        if (simulated && (!isAdminTestTransportReady(api_base) || !isAdminTestSessionReady(api_base))) return showRunError('The trading session is not ready. Reconnect the account.');
        if (!identitySafe()) return showRunError('The selected account or connection changed. Reconnect before starting.');
        if (rows.current.some(row => ['buying', 'open', 'unconfirmed'].includes(row.status))) {
            return showRunError('Check your account statement for unresolved trades before resetting reports.');
        }
        try {
            setError('');
            const routing = tradingRoute('custom', id, mode, () => OAuthTokenExchangeService.getAccessToken(), simulated);
            const routeRequired = requiresManualMasterRoute({ ...routing, simulated, mode });
            const resolvePurchaseRoute = routeRequired ? ({ canSend, canReceive }) => resolveManualPurchaseRoute({
                accountId: id, mode, broadcast: routing.broadcast, canSend, canReceive, getSessionToken: () => OAuthTokenExchangeService.getAccessToken(),
            }) : undefined;
            preview.suspend();
            control.current = startCustomRun({
                api, accountId: id, config, currency, simulated, identitySafe, save, resolvePurchaseRoute,
                broadcasting: Boolean(routing.broadcast),
                publish: snapshot => {
                    onRunning(snapshot.running);
                    setState(snapshot);
                    if (!snapshot.running) clearTimeout(timer.current);
                },
                log: message => setJournal(previous => [{ timestamp: Date.now(), message }, ...previous].slice(0, 300)),
            });
            if (config.minutes) timer.current = setTimeout(() => control.current?.stop('Session duration reached'),
                Math.min(Number(config.minutes) * 60000, 2147483647));
        } catch (failure) { preview.restart(); showRunError(failure.message); }
    };
    const updateConfig = (key, value) => {
        setConfig(previous => ({ ...previous, [key]: value }));
        setError('');
    };
    const field = (key, label, options, wide = false) => <label className={wide ? 'custom-trader__wide' : undefined}>{label}
        {options ? <select value={String(config[key])} onChange={event => updateConfig(key, key === 'concurrent' ? event.target.value === 'true' : event.target.value)}>
            {Object.entries(options).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select> : <input type="number" inputMode="decimal" step="any" value={config[key]}
            onChange={event => updateConfig(key, event.target.value)} />}
    </label>;
    const completed = !running && ['Trade limit reached', 'Take profit reached', 'Session duration reached'].includes(state.status);
    const stopped = !running && ['Stopped by user', 'Stop loss reached', 'Trailing profit stop reached', 'Maximum stake reached', 'Recovery attempt limit reached'].includes(state.status);
    const statusLabel = error ? 'Check settings' : state.stopping ? 'Stopping' : state.paused ? 'Paused' : state.starting ? 'Connecting to market' : running ? 'Running' : completed ? 'Completed' : stopped ? 'Stopped' : state.sessionId ? 'Run ended' : !authorized ? 'Account disconnected' : 'Ready to run';
    const statusTone = error ? 'error' : state.stopping || state.paused || state.starting || !authorized || (state.sessionId && !running && !completed && !stopped) ? 'warning' : running || completed ? 'running' : 'idle';
    const statusDetail = error || (state.stopping ? state.status + ' · awaiting pending orders' : state.starting ? (state.status || 'Connecting to market ticks…') : state.status || statusLabel);
    const overallPnl=useMemo(()=>getSessionMetrics(records.map(row=>({...row,sessionId:'overall-report'})),'overall-report').netProfit,[records]);
    const resetConfig = () => {
        if (!running) {
            setConfig({ ...defaults });
            setError('');
        }
    };
    const nextTrade = next && validDigit(next.contractType, next.digit) && Number.isFinite(next.stake) && next.stake > 0
        ? [money(next.stake), contracts[next.contractType] + (needsDigit(next.contractType) ? ' ' + next.digit : '')].join(' · ') : null;
    const actionBar = (inReports = false) => (
        <div className="custom-trader__actions ct-mobile-dock" data-report-bar={inReports} data-desktop={false} aria-label={inReports?'Report execution controls':'Trading controls'}>
            <div className="ct-mobile-controls">
                {(!inReports||!running)&&<button type="button" className="ct-mobile-start" disabled={running||Boolean(state.stopping)} onClick={start}>▶ Start Run</button>}
                <button type="button" className="ct-mobile-stop" disabled={!running||Boolean(state.stopping)} onClick={()=>control.current?.stop()}>{state.stopping?'Stopping…':'■ Stop'}</button>
                {!inReports&&<button type="button" disabled={running} onClick={resetConfig}>Reset</button>}
                {running&&state.paused&&!state.stopping&&<button type="button" className="ct-mobile-resume" onClick={()=>control.current?.resume()}>▶ Resume</button>}
            </div>
            {!inReports&&<button type="button" className="ct-mobile-show-reports" data-tone={statusTone} aria-haspopup="dialog" aria-expanded={reports} onClick={()=>setReports(true)}>
                <span className="ct-mobile-report-copy"><strong>Show Reports</strong><small>{state.sessionId||error?statusDetail:'Summary · Transactions · Journal'}</small></span><span aria-hidden="true">↗</span>
            </button>}
            {inReports&&<p className="ct-mobile-run-status" role="status">{statusDetail}</p>}
        </div>
    );
    const runMetrics = <CustomPerformance records={records} state={state} money={money}
        statusLabel={statusLabel} statusDetail={statusDetail} statusTone={statusTone}
        config={config} authorized={authorized} validation={validate(config)} nextTrade={nextTrade}/>;

    const marketPanel=<CustomLiveMarket market={config.market} marketName={markets[config.market]||config.market}
        mobile={mobile} simulated={simulated} accountId={id} running={running}
        analysis={running?(state.marketAnalysis||emptyCustomAnalysis()):preview.analysis}/>;

    return <section ref={workspaceRef} className="custom-trader" aria-labelledby="ct-workspace-title">
        <div className="custom-trader__scroll">
        <header className="custom-trader__header">
            <div className="custom-trader__page-title"><h1 id="ct-workspace-title">Custom Trader</h1><p>Configure your rules. Trade your way.</p></div>
            <div className="custom-trader__header-end">
                <span className="custom-trader__status-badge" data-tone={statusTone} role="status">
                    {statusTone === 'idle' ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg> : <i aria-hidden="true"/>}
                    {statusLabel}
                </span>
            </div>
        </header>
        {mobile&&<div className="ct-mobile-financial"><CustomFinancialHeadlines sessionPnl={state.sessionId?state.pnl:null} overallPnl={overallPnl} currency={currency} simulated={simulated}/></div>}
        {mobile&&marketPanel}
        <div className="custom-trader__layout">
            <section className="custom-trader__configuration" aria-label="Custom Trader configuration">
                <NextTradePreview next={next} recoveryTelemetry={state.recoveryPreview} config={config} marketName={markets[config.market] || config.market}
                    money={money} running={running} stopping={Boolean(state.stopping)} paused={Boolean(state.paused)}
                    statusLabel={statusLabel} statusDetail={statusDetail} statusTone={statusTone} mobile={mobile}
                    onStart={start} onStop={()=>control.current?.stop()} onResume={()=>control.current?.resume()} onReset={resetConfig}/>
                <section className="custom-trader__card ct-trade-setup">
                    <header className="custom-trader__card-header">
                        <div><SectionIcon name="setup"/><h2>Trade Setup</h2></div>
                    </header>
                    <fieldset disabled={running} aria-label="Trade setup" className="ct-trade-setup__fields">
                        {field('market', 'Volatility market', markets, true)}
                        <ContractPicker value={config.type} disabled={running} onChange={value=>updateConfig('type',value)}/>
                        <DigitPicker type={config.type} value={config.digit} alternate={config.alternate}
                            disabled={running} onChange={value=>updateConfig('digit',value)}/>
                        <label>Starting stake ({currency})<input type="number" inputMode="decimal" step="any" min="0.00000001"
                            value={config.stake} onChange={event=>updateConfig('stake',event.target.value)}/></label>
                        <label>Duration (ticks)<input type="number" inputMode="numeric" min="1" max="10" step="1"
                            value={config.ticks} onChange={event=>updateConfig('ticks',event.target.value)}/></label>
                    </fieldset>
                </section>
                <ConfigurationCard kind="execution" title="Execution" description={executionSummary(config)}>
                    <fieldset disabled={running} aria-label="Execution settings">
                        <SegmentedChoice label="Execution mode" options={[[false,'Sequential'],[true,'Concurrent']]}
                            value={config.concurrent} disabled={running} onChange={value=>updateConfig('concurrent',value)}/>
                        {config.concurrent && <label className="custom-trader__wide">Maximum open contracts<input type="number" inputMode="numeric"
                            min="2" max="10" step="1" value={config.open} onChange={event=>updateConfig('open',event.target.value)}/></label>}
                        <p className="ct-config-note">{config.concurrent ? 'Each slot follows its own staking and recovery rules. Open contracts can settle after a stop.' : 'Wait for each contract to settle before entering on a new tick.'}</p>
                    </fieldset>
                </ConfigurationCard>
                <ConfigurationCard kind="alternation" title="Contract Alternation" description={alternationSummary(config)}
                    toggle={{checked:config.alternate!=='none',disabled:running,onChange:enabled=>updateConfig('alternate',enabled?'loss':'none')}}>
                    <fieldset disabled={running} aria-label="Contract alternation settings">
                        {config.alternate!=='none'&&<SegmentedChoice label="Switch when" options={[[ 'loss','After a loss'],['every','After every trade']]}
                            value={config.alternate} disabled={running} onChange={value=>updateConfig('alternate',value)}/>}
                        <div className="ct-config-pairs custom-trader__wide" aria-label="Paired contracts">
                            {[[ 'DIGITMATCH','DIGITDIFF'],['DIGITOVER','DIGITUNDER'],['DIGITEVEN','DIGITODD']].map(([first,second])=>
                                <div key={first} data-selected={config.type===first||config.type===second}><span>{contracts[first]}</span><span aria-hidden="true">↔</span><span>{contracts[second]}</span></div>)}
                        </div>
                        <p className="ct-config-note">{config.alternate==='none'?'Enable alternation to switch between paired contracts.':config.alternate==='every'?'Switch the paired normal contract after each ordinary order is dispatched. Recovery temporarily overrides the normal sequence.':'Switch the normal contract after a loss and keep that selection after a win. Recovery temporarily overrides the normal sequence.'}</p>
                        {!alternationBarrierValid(config)&&<p className="ct-setup-invalid" role="alert">Select a digit from 1–8 in Trade Setup before starting Over/Under alternation.</p>}
                    </fieldset>
                </ConfigurationCard>
                <StakeSizingCard config={config} currency={currency} money={money} disabled={running} onChange={updateConfig}/>
                <RecoveryStrategyCard config={config} disabled={running} onChange={updateConfig}/>
                <RiskLimitsCard config={config} state={state} currency={currency} money={money} disabled={running} onChange={updateConfig}/>
            </section>
            {!mobile && <div className="custom-trader__market-column">{marketPanel}</div>}
            <section className="custom-trader__activity" aria-label="Trading activity" data-embedded-mobile={false}>
                <BulkReports customTraderLayout customTraderPerformance customTraderClayReports customTraderRun={{id:state.sessionId,status:statusLabel,detail:statusDetail,tone:statusTone,canStop:running&&!state.stopping,canStart:!running&&!state.stopping,canResume:running&&state.paused&&!state.stopping,onStart:start,onResume:()=>control.current?.resume(),onStop:()=>control.current?.stop()}} customTraderSessionPnl={state.sessionId ? state.pnl : null} inline={!mobile} simpleLayout terminalMobile={mobile} terminalLayout={mobile&&reports}
                    reportTitle="Custom Trader reports" emptyMessage="Trades appear here after a run starts."
                    records={records} journal={journal} accountId={id} currency={currency} balance={balance} simulated={simulated}
                    isRunning={running} reportsOpen={!mobile||reports} onReportsToggle={setReports}
                    terminalSessionPanel={runMetrics}
                    mobileFooter={mobile ? actionBar(true) : null}
                    resetMessage="Reset this account's Custom Trader reports? Check the account statement first if any trades are unresolved."
                    onReset={() => { sessionStorage.removeItem(storageKey); rows.current = []; setRecords([]); setJournal([]); setState(initialMetrics); setError(''); }} />
            </section>
        </div>
        </div>
        {mobile && actionBar()}
    </section>;
});

export default CustomTrader;
