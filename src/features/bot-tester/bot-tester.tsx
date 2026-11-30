import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PublicMarketDataClient } from '@/features/digit-analyzer/services/public-market-data-client';
import { collectHistory } from './collect-history';
import { backtest, strictOver2 } from './backtest';
import type { BacktestResult, HistoricalTick } from './backtest';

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
    const [ticks, setTicks] = useState<HistoricalTick[]>([]);
    const [source, setSource] = useState('');
    const distribution = useMemo(() => {
        const counts = Array<number>(10).fill(0);
        for (const tick of ticks) counts[tick.digit]++;
        return counts;
    }, [ticks]);
    const [balance, setBalance] = useState('100');
    const [stake, setStake] = useState('1');
    const [payout, setPayout] = useState('');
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
    const invalidate = () => { setResult(null); setError(''); };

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
    const run = () => {
        invalidate();
        try {
            const quotedPayout = cents(payout);
            if (!Number.isSafeInteger(quotedPayout) || quotedPayout <= cents(stake)) throw new Error('Enter a total post-cost payout greater than the stake');
            setResult(backtest(ticks, {
                startingBalanceCents: cents(balance),
                stakeCents: cents(stake),
                maxTrades: Number(maxTrades),
                maxLossCents: cents(maxLoss),
                payoutCents: () => quotedPayout,
            }, strictOver2));
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Backtest failed');
        }
    };
    const fields = [
        ['Starting balance (USD)', balance, setBalance],
        ['Fixed stake (USD)', stake, setStake],
        ['Total winning payout after costs (USD)', payout, setPayout],
        ['Session loss limit (USD)', maxLoss, setMaxLoss],
        ['Maximum trades', maxTrades, setMaxTrades],
    ] as const;
    return <>
        <button type='button' className='toolbar__btn' onClick={() => setOpen(true)}>Bot Tester</button>
        {open && createPortal(
            <dialog ref={dialog} onClose={close} onCancel={close} style={{ maxWidth: 'min(92vw, 680px)', maxHeight: '88vh', overflow: 'auto', padding: 24, color: 'var(--text-general, #222)', background: 'var(--general-main-1, white)', border: '1px solid #888', borderRadius: 12 }}>
                <h2>Bot Tester — historical research</h2>
                <p>Virtual funds only. No live orders. Baseline: strict Digit Over 2, one-tick settlement. Financial results are estimates using a constant payout you supply, not historical contract quotes.</p>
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
                    {label} <input style={{ display: 'block', width: '100%' }} inputMode='decimal' value={value} onChange={e => { setter(e.target.value); invalidate(); }} />
                </label>)}
                <button type='button' disabled={busy || ticks.length < 2} onClick={run}>Run historical test</button>{' '}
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
                        <dt>Maximum drawdown</dt><dd>{money(result.maxDrawdownCents)}</dd>
                        <dt>Longest losing streak</dt><dd>{result.longestLossStreak}</dd>
                        <dt>Stop reason</dt><dd>{result.stopReason.replace(/_/g, ' ')}</dd>
                        <dt>Last settlement</dt><dd>{result.lastSettlementEpoch === null ? 'N/A' : new Date(result.lastSettlementEpoch * 1000).toISOString()}</dd>
                    </dl>
                    <p>Markup is already included in your entered post-cost payout. Historical commission is not available from ticks alone. This is not a forecast or proof of future returns.</p>
                </section>}
            </dialog>, document.body)}
    </>;
}
