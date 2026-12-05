import { useMemo, useState } from 'react';
import { analysisSessionMetrics } from './analysis-session-metrics';
import { readOverall, resetOverall, realizedMarkupEstimate } from './analysis-overall-ledger';
import { readLiveAnalysisWallet } from './analysis-wallet';

const count = x => Number.isFinite(x) ? x.toLocaleString() : '—';
const money = (x, currency) => Number.isFinite(x) ? x.toFixed(2)+' '+currency : '—';

export default function AnalysisSessionMonitor({ session, currency, simulated, onInfo, onReset, canReset }) {
    // Session rows come from the owning trader, not the retained history table.
    const liveTotals = useMemo(() => analysisSessionMetrics(session.rows), [session.rows]);
    const [,setRevision]=useState(0);
    const overall=readOverall(session.identity);
    const historical=!session.hasCurrent?overall?.last[session.family]:null;
    const totals=historical?.totals||liveTotals;
    const s=historical?{...historical.totals,limit:Number(historical.settings.limit??historical.settings.maxTrades),cap:historical.settings.execution==='concurrent'?Number(historical.settings.maxConcurrent??historical.settings.cap):1,execution:historical.settings.execution||'sequential'}:session.summary||{};
    const all=overall?.totals;
    const hypothetical=simulated||session.identity?.kind==='paper'||session.identity?.mode==='demo';
    const resetAll=()=>{
        if(session.locked||!window.confirm('Reset overall Analyser statistics for this account? The last execution, local reports and wallet balance will not be changed.'))return;
        if(!resetOverall(session.identity,readLiveAnalysisWallet(session)))window.alert('Overall statistics could not be reset while another execution is active or storage is unavailable.');
        setRevision(n=>n+1);
    };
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
    const rate = (won,settled)=>settled>0?(100*won/settled).toFixed(2)+'%':'—';
    const plTone = n=>n>0?'positive':n<0?'negative':'neutral';
    const metric = (label, value, color) => <div className='quant-session-metric' key={label}><span>{label}</span><strong data-tone={color}>{value}</strong></div>;
    return <section className='quant-session-monitor' aria-label={simulated?'Simulated session performance':'Live session performance'}>
        <div className='quant-session-status' data-tone={tone} role='status'>
            <span>{simulated?'SIMULATED · ':''}{cooling?'API cooldown':session.running?'Session active':session.locked?'Session busy':'Session status'}</span>
            {timer && <strong aria-label='Estimated cooldown remaining'>{timer}</strong>}
            <p>{status}</p>
        </div>
        {session.marketRecovering&&<div className='quant-session-status' data-tone='warning' role='status'><span>Market data · reconnecting automatically</span><p>Waiting for fresh public ticks. No new purchase uses a disconnected feed. Existing settlements and API cooldown safeguards remain in effect.</p></div>}
        <div className='quant-session-scroll'>
        <h4 className='quant-session-heading'>Overall performance <small>{simulated?'Simulated · ':''}Since login / last reset</small></h4>
        <div className='quant-session-grid quant-overall-grid'>
            {metric('Overall net P/L',money(all?.profit,currency),plTone(all?.profit))}
            {metric('Total runs',count(all?.purchased))}
            {metric('Gross losses',money(all?-all.grossLoss:undefined,currency),all?.grossLoss?'negative':'neutral')}
            {metric('Overall win rate',rate(all?.wins,all?.settled))}
            {metric('Total losses',count(all?.losses))}
            {metric('Total wins',count(all?.wins))}
        </div>
        {!overall&&<p className='quant-overall-note'>Overall statistics unavailable until an authenticated account and browser storage are available.</p>}
        <h4 className='quant-session-heading'>Current execution {historical&&<small>Last recorded · {historical.ended?'ended':'interrupted / review orders'}</small>}</h4>
        <div className='quant-session-grid'>
            {metric('Net P/L',money(profit,currency),plTone(profit))}
            {metric('No. of runs',count(purchased)+' / '+count(limit))}
            {metric('Runs remaining',Number.isFinite(limit)?count(Math.max(0,limit-purchased)):'—')}
            {metric('Win rate',rate(wins,settled))}
            {metric('Concurrent open',count(open)+' / '+count(cap))}
            {metric('Settled / pending',count(settled)+' / '+count(pending))}
        </div>
        <button type='button' className='quant-session-more' onClick={()=>setMore(v=>!v)} aria-expanded={more}>{more?'Hide additional statistics':'More statistics'} <span aria-hidden='true'>{more?'▴':'▾'}</span></button>
        {more && <div className='quant-more-content'>
            <h4 className='quant-session-heading'>Current execution details</h4>
            <div className='quant-session-grid'>
            {metric('Total stake',money(totals.stake,currency))}
            {metric('Total realised payout',money(totals.payout,currency))}
            {metric('Wins / losses',count(wins)+' / '+count(losses))}
            {metric('Execution mode',s.execution || '—')}
            {metric('Available purchase slots',count(s.slots))}
            {metric('Current exposure',money(s.exposure ?? totals.exposure,currency))}
            {metric('Available session funds',money(s.balance,currency))}
            {metric('Purchases / min',Number.isFinite(s.perMinute)?s.perMinute.toFixed(1):'—')}
            {metric('Unresolved orders',count(totals.unresolved))}
            </div>
            <h4 className='quant-session-heading'>Overall details</h4>
            <div className='quant-session-grid'>
            {metric('Starting wallet',money(overall?.startBalance,currency))}
            {metric('Executions started / ended',count(overall?.executions)+' / '+count(overall?.completed))}
            {metric('Total stake',money(all?.stake,currency))}
            {metric('Total realised payout',money(all?.payout,currency))}
            {metric('Gross profits',money(all?.grossProfit,currency),'positive')}
            {metric('Maximum drawdown',money(all?.drawdown,currency))}
            {metric('Total settled',count(all?.settled))}
            {metric('Matches & Differs P/L',money(overall?.byMode.matches?.profit??(all?0:undefined),currency))}
            {metric('Over & Under P/L',money(overall?.byMode['over-under']?.profit??(all?0:undefined),currency))}
            </div>
            <p className='quant-overall-note'>Recorded Analyser orders in this browser tab from the start of tracking. Transfers and other trades affect the wallet, not these totals.</p>
            <button type='button' className='quant-session-more' disabled={session.locked||!overall} onClick={resetAll}>Reset overall statistics</button>
            <details className='quant-markup-details'>
                <summary>{hypothetical?'Potential platform revenue · hypothetical 3% markup':'Platform revenue · 3% markup estimate'}</summary>
                <div className='quant-session-grid'>
                    {metric('Markup rate','3%')}
                    {metric('Realised payout base',money(all?.payout,currency))}
                    {metric(hypothetical?'Could have earned':'Estimated commission',money(overall?realizedMarkupEstimate(all,session.identity):undefined,currency))}
                    {hypothetical&&metric('Actual earned commission','0.00 '+currency)}
                </div>
                <p className='quant-overall-note'>{hypothetical?'Hypothetical estimate = 3% × overall realised payout. These '+(simulated?'simulated':'Demo')+' trades earned no actual commission. Real trading results and actual Deriv markup may differ; this is not a revenue forecast.':'Estimate = 3% × overall realised payout. Actual Deriv markup may differ because its basis is potential payout. Not verified earnings; no additional charge is deducted.'}</p>
            </details>
        </div>}
        </div>
        <div className='quant-session-footer'>
            <button type='button' onClick={onInfo}>About stats</button>
            <button type='button' onClick={onReset} disabled={!canReset}>Reset</button>
            <button type='button' className='quant-session-rerun' disabled={!session.canRerun} onClick={session.onRerun}>↻ Rerun</button>
            <button type='button' className='quant-session-stop' disabled={!session.canStop} onClick={session.onStop}>Stop Trader</button>
        </div>
    </section>;
}
