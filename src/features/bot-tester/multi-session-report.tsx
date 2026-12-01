import { useMemo, useState } from 'react';
import type { MultiSessionResult } from './multi-session';
import type { TesterCurrency } from './workspace-strategy';

const PAGE_SIZE = 50;
const utc = (epoch: number) => new Date(epoch * 1000).toISOString();
const pct = (value: number) => (value * 100).toFixed(2) + '%';

export default function MultiSessionReport({ report, currency }: { report: MultiSessionResult; currency: TesterCurrency }) {
    const [filter, setFilter] = useState('all');
    const [page, setPage] = useState(0);
    const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'code' }).format(cents / 100);
    const count = report.sessions.length;
    const filtered = useMemo(() => report.sessions.filter(row => filter === 'all' ||
        (filter === 'profit' && row.profitCents > 0) || (filter === 'loss' && row.profitCents < 0) ||
        (filter === 'flat' && row.completed > 0 && row.profitCents === 0) || (filter === 'none' && !row.completed)), [report, filter]);
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const current = Math.min(page, pages - 1);
    const exportCsv = () => {
        const header = 'session,start_utc,end_utc,currency,trades,wins,losses,profit_loss,closing_balance,max_drawdown_pct,elapsed_seconds,stop_reason';
        const rows = filtered.map(row => [row.session, utc(row.startEpoch), utc(row.endEpoch), currency, row.completed, row.wins, row.losses,
            (row.profitCents / 100).toFixed(2), (row.closingBalanceCents / 100).toFixed(2), (row.maxDrawdownRatio * 100).toFixed(4),
            row.elapsedSeconds ?? '', row.stopReason].join(','));
        const url = URL.createObjectURL(new Blob([header + '\n' + rows.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'bot-tester-sessions-' + currency + '.csv';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return <>
        <div className='bt-metrics'>
            {[
                ['Sessions tested', count.toLocaleString()],
                ['Profitable sessions', pct(report.profitable / count)],
                ['Average session P/L', money(report.averageProfitCents)],
                ['Combined P/L (separate accounts)', money(report.totalProfitCents)],
                ['Overall trade win rate', report.totalTrades ? pct(report.totalWins / report.totalTrades) : '—'],
                ['Worst session drawdown', pct(report.worstDrawdownRatio)],
            ].map(([label, value]) => <div className='bt-metric' key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        <section className='bt-card'>
            <h3>Session outcomes</h3>
            <div className='bt-session-bar' role='img' aria-label={'Profitable: ' + report.profitable + ', unprofitable: ' + report.unprofitable + ', break-even: ' + report.flat + ', no trades: ' + report.noTrades}>
                {([['profit', report.profitable], ['loss', report.unprofitable], ['flat', report.flat], ['none', report.noTrades]] as const).map(([key, value]) =>
                    value > 0 && <span key={key} className={'bt-session-' + key} style={{ width: (100 * value / count) + '%' }}/>)}
            </div>
            <dl className='bt-detail'>{[
                ['Profitable', report.profitable], ['Unprofitable', report.unprofitable],
                ['Break-even (traded)', report.flat], ['No trades', report.noTrades],
                ['Total trades', report.totalTrades.toLocaleString()], ['Wins / losses', report.totalWins + ' / ' + report.totalLosses],
                ['Median session P/L', money(report.medianProfitCents)], ['Best session', money(report.bestProfitCents)],
                ['Worst session', money(report.worstProfitCents)], ['Ticks per window', report.windowTicks.toLocaleString()],
                ['Ticks assigned to windows', report.ticksCovered.toLocaleString()], ['Excluded incomplete tail', report.excludedTailTicks.toLocaleString()],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            <p className='bt-muted'>Each chronological window starts with the original virtual balance and fresh bot variables. Early stops leave the rest of that window unused. The combined P/L is a sum across separate accounts, not a compounded equity curve. Disjoint windows are not proof of statistical independence.</p>
        </section>
        <section className='bt-card'>
            <h3>Stop reasons</h3>
            <dl className='bt-detail'>{Object.entries(report.stopCounts).map(([key, value]) => <div key={key}><dt>{key.replace(/_/g, ' ')}</dt><dd>{value}</dd></div>)}</dl>
            <p className='bt-muted'>Strategy stop includes any internal bot stopping rule; its specific cause is not inferred.</p>
        </section>
        <section className='bt-card'>
            <div className='bt-card-header'><h3>Session history</h3><button type='button' disabled={!filtered.length} onClick={exportCsv}>Export filtered sessions</button></div>
            <label className='bt-field'>Outcome<select value={filter} onChange={e => { setFilter(e.target.value); setPage(0); }}>
                <option value='all'>All sessions</option><option value='profit'>Profitable</option><option value='loss'>Unprofitable</option>
                <option value='flat'>Break-even</option><option value='none'>No trades</option>
            </select></label>
            <div className='bt-table'><table><thead><tr><th>#</th><th>Window start (UTC)</th><th>Window end (UTC)</th><th>Trades</th><th>Win rate</th><th>P/L</th><th>Closing balance</th><th>Drawdown</th><th>Stop reason</th></tr></thead>
                <tbody>{filtered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(row => <tr key={row.session}>
                    <td>{row.session}</td><td>{utc(row.startEpoch)}</td><td>{utc(row.endEpoch)}</td><td>{row.completed}</td>
                    <td>{row.completed ? pct(row.wins / row.completed) : '—'}</td><td className={row.profitCents < 0 ? 'bt-negative' : row.profitCents > 0 ? 'bt-positive' : undefined}>{money(row.profitCents)}</td>
                    <td>{money(row.closingBalanceCents)}</td><td>{pct(row.maxDrawdownRatio)}</td><td>{row.stopReason.replace(/_/g, ' ')}</td>
                </tr>)}</tbody></table></div>
            {!filtered.length && <p className='bt-muted'>No matching sessions.</p>}
            <div className='bt-card-header'><p className='bt-muted'>{filtered.length.toLocaleString()} of {count.toLocaleString()} sessions · Page {current + 1} / {pages}</p>
                <div className='bt-actions'><button type='button' disabled={!current} onClick={() => setPage(current - 1)}>Previous</button><button type='button' disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next</button></div>
            </div>
            <p className='bt-muted'>Batch mode stores session summaries only. Use single-session mode for the full trade journal.</p>
        </section>
    </>;
}
