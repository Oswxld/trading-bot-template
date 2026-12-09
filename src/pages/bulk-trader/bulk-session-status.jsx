import { sessionLifecycle } from './bulk-session-risk';

const fmt = (value, currency) => Number(value).toFixed(2) + ' ' + currency;
export default function BulkSessionStatus({ metrics, session, progress, inFlight, status, waiting, reason, preflight, currency, balance, simulated, showIdle = false, simple = false }) {
    if (!session && !preflight && !showIdle) return null;
    const lifecycle = sessionLifecycle({status,preflight,waiting,reason,metrics});
    const total = session?.total || 0;
    const signedProfit = (metrics.netProfit > 0 ? '+' : '') + fmt(metrics.netProfit,currency);
    if(simple)return <section className='bulk-trader__session-status bulk-trader__simple-session' aria-label='Current bulk trading session'>
        <header><strong>{simulated?'SIMULATED · ':''}Current batch</strong><span role='status'>{lifecycle}</span></header>
        <div className='bulk-trader__batch-result'><small>Batch profit / loss</small><b className={metrics.netProfit>0?'is-positive':metrics.netProfit<0?'is-negative':''}>{signedProfit}</b></div>
        <dl className='bulk-reports__metric-list'>
            <div><dt>Purchased / requested</dt><dd className='bulk-trader__purchase-count'>{metrics.confirmed} / {total}</dd></div>
            <div><dt>Settled</dt><dd>{metrics.settled}</dd></div>
            <div><dt>Open</dt><dd>{metrics.open}</dd></div>
            <div><dt>Won / lost</dt><dd><span className='is-positive'>{metrics.wins}</span> / <span className='is-negative'>{metrics.losses}</span></dd></div>
            <div><dt>Win rate</dt><dd>{metrics.winRate===null?'—':metrics.winRate.toFixed(1)+'%'}</dd></div>
        </dl>
        {(metrics.unconfirmed>0||metrics.unverified>0)&&<p role='alert'>Unconfirmed purchases — check {simulated?'the simulated order records':'your Deriv statement'}.</p>}
    </section>;
    return <section className='bulk-trader__session-status' aria-label='Current bulk trading session'>
        <header><strong>{simulated ? 'SIMULATED · ' : ''}Current session</strong>
            <span role='status'>{lifecycle}</span></header>
        {reason && <p className='bulk-trader__session-reason'>{reason}</p>}
        <div className='bulk-trader__session-grid'>
            <div><small>Net profit/loss</small><b className={metrics.netProfit > 0 ? 'is-positive' : metrics.netProfit < 0 ? 'is-negative' : ''}>{signedProfit}</b></div>
            <div><small>Settled win rate</small><b>{metrics.winRate === null ? '—' : metrics.winRate.toFixed(2) + '%'}</b></div>
            <div><small>Confirmed / settled</small><b>{metrics.confirmed} / {metrics.settled}</b></div>
            <div><small>Operations remaining</small><b>{Math.max(0,total-progress.completed)} / {total}</b></div>
            <div><small>Open contracts</small><b>{metrics.open} / {session?.maxOpen ?? '—'}</b></div>
            <div><small>Wins / losses</small><b>{metrics.wins} / {metrics.losses}</b></div>
            <div><small>Confirmed stake</small><b>{fmt(metrics.totalStake,currency)}</b></div>
            <div><small>Realized payout</small><b>{fmt(metrics.totalPayout,currency)}</b></div>
            <div><small>Completed batches</small><b>{progress.batches}</b></div>
            <div><small>In flight / unconfirmed</small><b>{inFlight} / {metrics.unconfirmed}</b></div>
            <div><small>Failed / skipped</small><b>{metrics.failed} / {metrics.skipped + (progress.notDispatched || 0)}</b></div>
            <div><small>Wallet balance</small><b>{balance !== null && balance !== undefined && balance !== '' && Number.isFinite(Number(balance)) ? fmt(balance,currency) : '—'}</b></div>
        </div>
        {session && <p className='bulk-trader__session-limits'>Stop Loss: {session.stopLoss === null ? 'Off' : fmt(session.stopLoss,currency)}
            {' · '}Take Profit: {session.takeProfit === null ? 'Off' : fmt(session.takeProfit,currency)}</p>}
        <small>Current session only. Profit/loss and win rate use verified settled contracts. Already-submitted orders can still settle after a stop.</small>
        {(metrics.unconfirmed > 0 || metrics.unverified > 0) && <p role='alert'>Reconcile unresolved purchases against the account statement. No uncertain purchase is automatically retried.</p>}
    </section>;
}
