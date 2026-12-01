import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PublicMarketDataClient } from '@/features/digit-analyzer/services/public-market-data-client';
import { collectHistory } from './collect-history';
import { compileWorkspace } from './workspace-strategy';
import type { WorkspaceStrategy } from './workspace-strategy';
import { scenarioQuote, scaledScenarioQuote } from './scenario-pricing';
import { backtest, strictOver2 } from './backtest';
import type { BacktestResult, HistoricalTick, DigitContract } from './backtest';

const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const cents = (value: string) => /^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
const parseCsv = (source: string): HistoricalTick[] => {
    const lines = source.trim().split(/\r?\n/);
    if (lines[0]?.trim() !== 'epoch,digit') throw new Error('CSV header must be epoch,digit');
    if (lines.length > 1_000_001) throw new Error('Maximum 1 million imported ticks');
    let previous = 0;
    return lines.slice(1).map((line, index) => {
        const match = /^(\d+),([0-9])$/.exec(line.trim());
        if (!match) throw new Error('Invalid CSV row ' + (index + 2));
        const epoch = Number(match[1]);
        if (!Number.isSafeInteger(epoch) || epoch < 1 || epoch > 9999999999 || (previous !== 0 && epoch !== previous + 1)) {
            throw new Error('CSV must contain consecutive one-second timestamps at row ' + (index + 2));
        }
        previous = epoch;
        return { epoch, digit: Number(match[2]) };
    });
};

export default function BotTester() {
    const [open, setOpen] = useState(false);
    const [workspaceBot, setWorkspaceBot] = useState<WorkspaceStrategy | null>(null);
    const [mode, setMode] = useState<'workspace' | 'baseline'>('workspace');
    const [workspaceError, setWorkspaceError] = useState('');
    const [ticks, setTicks] = useState<HistoricalTick[]>([]);
    const [source, setSource] = useState('');
    const distribution = useMemo(() => {
        const counts = Array<number>(10).fill(0);
        for (const tick of ticks) counts[tick.digit]++;
        return counts;
    }, [ticks]);
    const [balance, setBalance] = useState('100');
    const [stake, setStake] = useState('1');
    const [payoutInputs, setPayoutInputs] = useState<Record<string, string>>({});
    const [markup, setMarkup] = useState('3');
    const [quotes, setQuotes] = useState<Record<string, ReturnType<typeof scenarioQuote>> | null>(null);
    const activeContracts: readonly DigitContract[] = mode === 'workspace' && workspaceBot ? workspaceBot.contracts : [{ type: 'over', barrier: 2 }];
    const dynamicStake = mode === 'workspace' && !!workspaceBot?.dynamicStake;
    const dynamicPrediction = mode === 'workspace' && !!workspaceBot?.dynamicPrediction;
    const contractKey = (contract: DigitContract) => contract.type + ':' + contract.barrier;
    const [maxLoss, setMaxLoss] = useState('5');
    const [maxTrades, setMaxTrades] = useState('1000');
    const [result, setResult] = useState<BacktestResult | null>(null);
    const [busy, setBusy] = useState(false);
    const [historyCount, setHistoryCount] = useState(10000);
    const [loadedCount, setLoadedCount] = useState(0);
    const [error, setError] = useState('');
    const dialog = useRef<HTMLDialogElement>(null);
    const client = useRef<PublicMarketDataClient | null>(null);
    const generation = useRef(0);
    const invalidate = () => { setResult(null); setQuotes(null); setError(''); };

    useEffect(() => {
        if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
        return () => {
            generation.current++;
            client.current?.dispose();
            client.current = null;
        };
    }, [open]);

    const cancel = () => { generation.current++; client.current?.dispose(); client.current = null; setBusy(false); setLoadedCount(0); };
    const close = () => { cancel(); setOpen(false); };
    const loadHistory = async () => {
        const ticket = ++generation.current;
        setBusy(true); invalidate(); setTicks([]); setSource('');
        setLoadedCount(0);
        const connection = new PublicMarketDataClient();
        client.current = connection;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                connection.connect(),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Market data connection timed out')), 15000);
                }),
            ]);
            const history = await collectHistory(connection, historyCount, loaded => {
                if (ticket === generation.current) setLoadedCount(loaded);
            }, () => ticket !== generation.current);
            if (ticket !== generation.current) return;
            if (history.length < 2) throw new Error('Not enough historical ticks');
            setTicks(history);
            setSource('Deriv public history: Volatility 100 (1s)');
        } catch (reason) {
            if (ticket === generation.current) setError(reason instanceof Error ? reason.message : 'History unavailable');
        } finally {
            clearTimeout(timer);
            connection.dispose();
            if (client.current === connection) client.current = null;
            if (ticket === generation.current) { setBusy(false); setLoadedCount(0); }
        }
    };
    const importFile = async (file: File) => {
        const ticket = ++generation.current;
        invalidate(); setTicks([]); setSource(''); setBusy(true);
        try {
            if (file.size > 40_000_000) throw new Error('CSV exceeds 40 MB');
            const history = parseCsv(await file.text());
            if (ticket !== generation.current) return;
            if (history.length < 2) throw new Error('At least two ticks are required');
            setTicks(history);
            setSource('User-provided CSV (market and provenance unverified)');
        } catch (reason) {
            if (ticket === generation.current) setError(reason instanceof Error ? reason.message : 'Import failed');
        } finally {
            if (ticket === generation.current) setBusy(false);
        }
    };
    const captureWorkspace = () => {
        invalidate(); setWorkspaceError(''); setWorkspaceBot(null); setPayoutInputs({});
        try {
            const blockly = window.Blockly;
            if (!blockly?.derivWorkspace) throw new Error('Load a bot into Bot Builder first');
            const xml = blockly.Xml.workspaceToDom(blockly.derivWorkspace);
            const compiled = compileWorkspace(xml);
            setWorkspaceBot(compiled);
            setStake(compiled.stakeCents === null ? '1' : (compiled.stakeCents / 100).toFixed(2));
        } catch (reason) {
            setWorkspaceError(reason instanceof Error ? reason.message : 'Unable to read workspace');
        }
    };
    const openTester = () => { setMode('workspace'); captureWorkspace(); setOpen(true); };
    const run = () => {
        invalidate();
        try {
            if (mode === 'workspace' && !workspaceBot) throw new Error('Load a supported workspace strategy first');
            const referenceStake = mode === 'workspace' && workspaceBot ? (workspaceBot.stakeCents ?? 100) : cents(stake);
            const grossInputs: Record<string, number> = {};
            const markupBps = cents(markup);
            const pricing: Record<string, ReturnType<typeof scenarioQuote>> = {};
            for (const contract of activeContracts) {
                const key = contractKey(contract);
                const input = payoutInputs[key]?.trim() ?? '';
                if (dynamicPrediction && !input) continue;
                grossInputs[key] = cents(input);
                pricing[key] = scenarioQuote(referenceStake, grossInputs[key], markupBps);
            }
            if (!Object.keys(pricing).length) throw new Error('Enter at least one contract payout assumption');
            const priceFor = (contract: DigitContract, actualStake: number) => {
                const key = contractKey(contract);
                const price = pricing[key];
                if (!price) throw new Error('Missing payout assumption for Digit ' + contract.type + ' ' + contract.barrier + '. Enter its gross payout before rerunning. No partial financial results are reported.');
                return dynamicStake ? scaledScenarioQuote(actualStake, referenceStake, grossInputs[key], markupBps) : price;
            };
            setResult(backtest(ticks, {
                startingBalanceCents: cents(balance),
                stakeCents: referenceStake,
                dynamicStake,
                maxTrades: Number(maxTrades),
                maxLossCents: cents(maxLoss),
                payoutCents: (contract, actualStake) => priceFor(contract, actualStake).netPayoutCents,
                markupCents: (contract, actualStake) => priceFor(contract, actualStake).estimatedMarkupCents,
                initialize: mode === 'workspace' ? workspaceBot?.initialize : undefined,
                continueAfterSettlement: mode === 'workspace' ? workspaceBot?.continueAfterSettlement : undefined,
            }, mode === 'workspace' && workspaceBot ? workspaceBot.strategy : strictOver2));
            setQuotes(pricing);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Backtest failed');
        }
    };
    const fields = [
        ['Starting balance (USD)', balance, setBalance],
        [dynamicStake ? 'Reference stake for pricing (USD)' : 'Fixed stake (USD)', stake, setStake],
        ['Scenario markup (%)', markup, setMarkup],
        ['Session loss limit (USD)', maxLoss, setMaxLoss],
        ['Maximum trades', maxTrades, setMaxTrades],
    ] as const;
    return <>
        <button type='button' className='toolbar__btn' onClick={openTester}>Test Bot</button>
        {open && createPortal(
            <dialog ref={dialog} onClose={close} onCancel={close} style={{ maxWidth: 'min(92vw, 680px)', maxHeight: '88vh', overflow: 'auto', padding: 24, color: 'var(--text-general, #222)', background: 'var(--general-main-1, white)', border: '1px solid #888', borderRadius: 12 }}>
                <h2>Bot Tester — historical research</h2>
                <p>Virtual funds only. No live orders. One-tick settlement. Financial results are estimates using gross payout assumptions and markup you supply, not historical contract quotes.</p>
                <label>Strategy <select value={mode} disabled={busy} onChange={e => {
                    const selected = e.target.value === 'workspace' ? 'workspace' : 'baseline';
                    setMode(selected); invalidate(); setPayoutInputs({});
                    if (selected === 'workspace') captureWorkspace(); else setStake('1');
                }}><option value='workspace'>Current Bot Builder workspace</option><option value='baseline'>Baseline: strict Over 2</option></select></label>
                {mode === 'workspace' && <section>
                    <button type='button' disabled={busy} onClick={captureWorkspace}>Reload workspace snapshot</button>
                    {workspaceBot && <p>Loaded snapshot: Volatility 100 (1s), {workspaceBot.dynamicPrediction ? 'Variable-driven digit prediction' : workspaceBot.contracts.map(c => 'Digit ' + c.type + ' ' + c.barrier).join(' / ')}, stake {workspaceBot.stakeCents === null ? 'variable-driven' : money(workspaceBot.stakeCents)}, duration 1 tick. Edits in the builder require reloading the snapshot.</p>}
                    {workspaceError && <p role='alert'>{workspaceError}. Supported: one-tick Over/Under, literal or variable-driven stake and prediction, supported conditional purchases and repeat rules.</p>}
                    <p>To test an XML bot, import it into the existing Bot Builder first.</p>
                </section>}
                <p>Load public history or import a chronological CSV with header epoch,digit (up to 1 million ticks).</p>
                <label>Historical sample <select disabled={busy} value={historyCount} onChange={e => setHistoryCount(Number(e.target.value))}>
                    {[1000, 10000, 100000, 1000000].map(count => <option key={count} value={count}>{count.toLocaleString()} ticks</option>)}
                </select></label>{' '}
                <button type='button' disabled={busy} onClick={() => void loadHistory()}>Download history</button>
                {busy && <button type='button' onClick={cancel}>Cancel download/import</button>}
                <label style={{ display: 'block', marginTop: 12 }}>Import CSV <input type='file' accept='.csv,text/csv' disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) void importFile(file); }} /></label>
                <p>{source} {ticks.length.toLocaleString()} ticks loaded; at most {Math.max(0, ticks.length - 1).toLocaleString()} possible settlements.</p>
                {ticks.length > 1 && <section>
                    <h3>Observed digit distribution</h3>
                    <p>Historical sample: {new Date(ticks[0].epoch * 1000).toISOString()} to {new Date(ticks[ticks.length - 1].epoch * 1000).toISOString()}</p>
                    <p>Observed Over 2 outcome frequency: {(100 * distribution.slice(3).reduce((a, b) => a + b, 0) / ticks.length).toFixed(3)}%. Uniform-digit benchmark: 70%. This is not a prediction or an executed-trade win rate.</p>
                    <table style={{ width: '100%' }}><thead><tr><th>Digit</th><th>Count</th><th>Frequency</th></tr></thead><tbody>
                        {distribution.map((count, digit) => <tr key={digit}><td>{digit}</td><td>{count.toLocaleString()}</td><td>{(100 * count / ticks.length).toFixed(3)}%</td></tr>)}
                    </tbody></table>
                </section>}
                {fields.map(([label, value, setter]) => <label key={label} style={{ display: 'block', margin: '10px 0' }}>
                    {label} <input style={{ display: 'block', width: '100%' }} inputMode='decimal' disabled={mode === 'workspace' && (label === 'Fixed stake (USD)' || label === 'Reference stake for pricing (USD)')} value={value} onChange={e => { setter(e.target.value); invalidate(); }} />
                </label>)}
                <fieldset style={{ margin: '12px 0', padding: 12 }}>
                    <legend>Gross winning payout per contract (USD)</legend>
                    <p>{dynamicPrediction ? 'Enter estimates for the contracts your bot may select. Blank contracts are allowed, but a test stops with an error if it encounters a missing quote.' : 'Enter the total payout including stake, before modeled markup.'}</p>
                    {dynamicStake && <p>Enter each gross payout for a reference $1 stake. The model assumes proportional scaling to the actual stake and rounds to cents; real prices may differ.</p>}
                    {activeContracts.map(contract => {
                        const key = contractKey(contract);
                        return <label key={key} style={{ display: 'block', margin: '8px 0' }}>
                            Digit {contract.type} {contract.barrier}
                            <input style={{ display: 'block', width: '100%' }} inputMode='decimal' value={payoutInputs[key] ?? ''} onChange={e => {
                                const value = e.target.value;
                                setPayoutInputs(previous => ({ ...previous, [key]: value }));
                                invalidate();
                            }} />
                        </label>;
                    })}
                </fieldset>
                <button type='button' disabled={busy || ticks.length < 2 || (mode === 'workspace' && !workspaceBot)} onClick={run}>Run historical test</button>{' '}
                <button type='button' onClick={close}>Close</button>
                {busy && <p role='status'>Loading historical data… {loadedCount > 0 && loadedCount.toLocaleString() + ' / ' + historyCount.toLocaleString()}</p>}
                {error && <p role='alert'>{error}</p>}
                {result && <section aria-live='polite'>
                    <h3>Estimated results</h3>
                    <dl>
                        <dt>Completed trades</dt><dd>{result.completed}</dd>
                        <dt>Wins / losses</dt><dd>{result.wins} / {result.losses}</dd>
                        <dt>Win rate</dt><dd>{result.winRate === null ? 'N/A' : (result.winRate * 100).toFixed(2) + '%'}</dd>
                        <dt>Closing balance</dt><dd>{money(result.closingBalanceCents)}</dd>
                        <dt>Profit / loss</dt><dd>{money(result.profitCents)}</dd>
                        <dt>Turnover</dt><dd>{money(result.turnoverCents)}</dd>
                        <dt>Largest executed stake</dt><dd>{money(result.largestStakeCents)}</dd>
                        <dt>Highest / lowest balance</dt><dd>{money(result.highestBalanceCents)} / {money(result.lowestBalanceCents)}</dd>
                        <dt>Maximum drawdown</dt><dd>{money(result.maxDrawdownCents)}</dd>
                        <dt>Longest losing streak</dt><dd>{result.longestLossStreak}</dd>
                        <dt>Stop reason</dt><dd>{result.stopReason.replace(/_/g, ' ')}</dd>
                        <dt>Last settlement</dt><dd>{result.lastSettlementEpoch === null ? 'N/A' : new Date(result.lastSettlementEpoch * 1000).toISOString()}</dd>
                    </dl>
                    <BalanceChart result={result} />
                    {quotes && <section>
                        <h4>Contract-specific pricing assumptions</h4>
                        {Object.entries(quotes).map(([key, quote]) => <dl key={key}>
                            <dt>Contract</dt><dd>{key.replace(':', ' ')}</dd>
                            <dt>Completed trades</dt><dd>{result.contractCounts[key] ?? 0}</dd>
                            <dt>Contract turnover</dt><dd>{money(result.contractTurnoverCents[key] ?? 0)}</dd>
                            <dt>{dynamicStake ? 'Reference winning payout after modeled markup ($1 stake)' : 'Winning payout after modeled markup'}</dt><dd>{money(quote.netPayoutCents)}</dd>
                            <dt>{dynamicStake ? 'Reference break-even win rate' : 'Contract break-even win rate'}</dt><dd>{(quote.breakEvenProbability * 100).toFixed(2)}%</dd>
                        </dl>)}
                        <p>Estimated app markup on modeled contracts: {money(result.estimatedMarkupCents)}</p>
                    </section>}
                    <p>Markup estimate assumes rounding to the nearest cent per contract. Historical quotes and actual commission credits are not available from ticks alone. This is not a forecast or proof of future returns.</p>
                </section>}
            </dialog>, document.body)}
    </>;
}

function BalanceChart({ result }: { result: BacktestResult }) {
    const { balanceHistory, highestBalanceCents, lowestBalanceCents, completed } = result;
    const span = Math.max(1, highestBalanceCents - lowestBalanceCents);
    const x = (trade: number) => 12 + trade / Math.max(1, completed) * 576;
    const y = (balance: number) => 12 + (highestBalanceCents - balance) / span * 156;
    const points = balanceHistory.map(point => x(point.trade) + ',' + y(point.balanceCents)).join(' ');
    return <figure style={{ margin: '20px 0' }}>
        <figcaption>Virtual account balance by completed trade (sampled for large tests)</figcaption>
        <svg viewBox='0 0 600 180' style={{ width: '100%', height: 'auto' }} role='img' aria-label={'Balance from ' + money(balanceHistory[0].balanceCents) + ' to ' + money(result.closingBalanceCents)}>
            <line x1='12' x2='588' y1={y(balanceHistory[0].balanceCents)} y2={y(balanceHistory[0].balanceCents)} stroke='currentColor' strokeDasharray='5 4' opacity='0.4' />
            <polyline points={points} fill='none' stroke='currentColor' strokeWidth='2' strokeLinejoin='round' />
            <circle cx={x(completed)} cy={y(result.closingBalanceCents)} r='4' fill='currentColor' />
        </svg>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Start: {money(balanceHistory[0].balanceCents)}</span><span>Trade {completed}: {money(result.closingBalanceCents)}</span></div>
    </figure>;
}
