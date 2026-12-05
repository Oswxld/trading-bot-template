import { useMemo, useState } from 'react';
import { analysisSessionMetrics } from './analysis-session-metrics';

const count = x => Number.isFinite(x) ? x.toLocaleString() : '—';
const money = (x, currency) => Number.isFinite(x) ? x.toFixed(2)+' '+currency : '—';

export default function AnalysisSessionMonitor({ session, currency, simulated, onInfo, onReset, canReset }) {
    // Session rows come from the owning trader, not the retained history table.
    const totals = useMemo(() => analysisSessionMetrics(session.rows), [session.rows]);
    const s = session.summary || {};
    const purchased = s.purchased ?? totals.purchased;
    const settled = s.settled ?? totals.settled;
    const wins = s.wins ?? totals.wins;
    const losses = s.losses ?? totals.losses;
    const limit = s.limit;
    const open = s.open ?? totals.open;
    const pending = s.pending ?? totals.pending;
    const cap = s.cap;
    const profit = s.profit ?? totals.profit;
    const status = session.status || 'Automatic trading is off.';
    const cooling = /temporarily paused.*API cooldown/i.test(status);
    const seconds = cooling ? status.match(/estimated next window (\d+)s/i)?.[1] : null;
    const timer = seconds == null ? null : String(Math.floor(Number(seconds)/60)).padStart(2,'0')+':'+String(Number(seconds)%60).padStart(2,'0');
    const tone = cooling || /unconfirmed|reconcil|settling|insufficient/i.test(status) ? 'warning' : /error|failed|blocked|stop.loss/i.test(status) ? 'danger' : session.running ? 'active' : 'neutral';
    const [more, setMore] = useState(false);
    const metric = (label, value, color) => <div className='quant-session-metric' key={label}><span>{label}</span><strong data-tone={color}>{value}</strong></div>;
    return <section className='quant-session-monitor' aria-label={simulated?'Simulated session performance':'Live session performance'}>
        <div className='quant-session-status' data-tone={tone} role='status'>
            <span>{simulated?'SIMULATED · ':''}{cooling?'API cooldown':session.running?'Session active':session.locked?'Session busy':'Session status'}</span>
            {timer && <strong aria-label='Estimated cooldown remaining'>{timer}</strong>}
            <p>{status}</p>
        </div>
        <div className='quant-session-grid'>
            {metric('Net P/L',money(profit,currency),profit>0?'positive':profit<0?'negative':'neutral')}
            {metric('Win rate',settled?(100*wins/settled).toFixed(2)+'%':'—')}
            {metric('Total stake',money(totals.stake,currency))}
            {metric('Total payout',money(totals.payout,currency))}
            {metric('No. of runs',count(purchased)+' / '+count(limit))}
            {metric('Runs remaining',Number.isFinite(limit)?count(Math.max(0,limit-purchased)):'—')}
            {metric('Concurrent open',count(open)+' / '+count(cap))}
            {metric('Wins / losses',count(wins)+' / '+count(losses))}
            {metric('Settled / pending',count(settled)+' / '+count(pending))}
        </div>
        <button type='button' className='quant-session-more' onClick={()=>setMore(v=>!v)} aria-expanded={more}>{more?'Hide additional statistics':'More statistics'} <span aria-hidden='true'>{more?'▴':'▾'}</span></button>
        {more && <div className='quant-session-grid quant-session-extra'>
            {metric('Execution mode',s.execution || '—')}
            {metric('Available purchase slots',count(s.slots))}
            {metric('Current exposure',money(s.exposure ?? totals.exposure,currency))}
            {metric('Available session funds',money(s.balance,currency))}
            {metric('Purchases / min',Number.isFinite(s.perMinute)?s.perMinute.toFixed(1):'—')}
            {metric('Unresolved orders',count(totals.unresolved))}
        </div>}
        <div className='quant-session-footer'>
            <button type='button' onClick={onInfo}>About stats</button>
            <button type='button' onClick={onReset} disabled={!canReset}>Reset</button>
            <button type='button' className='quant-session-stop' disabled={!session.canStop} onClick={session.onStop}>Stop Trader</button>
        </div>
    </section>;
}
