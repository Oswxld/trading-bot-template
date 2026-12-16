import {bulkPerformance} from './bulk-performance-model.mjs';
const count=n=>Number.isFinite(n)?n.toLocaleString():'—';
const money=(n,c,signed=false)=>Number.isFinite(n)?(signed&&n>0?'+':'')+n.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8})+' '+c:'—';
const tone=n=>n>0?'positive':n<0?'negative':'neutral';
const rate=n=>Number.isFinite(n)?n.toFixed(1)+'%':'—';
export function BulkFinancialHeadlines({sessionPnl,overallPnl,sessionCurrency,currency,simulated}){
    return <section className='bt-financial-headlines' aria-label='Session and overall financial results'>
        <article><div><small>Session P/L</small><strong data-tone={tone(sessionPnl)}>{money(sessionPnl,sessionCurrency||currency,true)}</strong><span>{sessionPnl===null?'No batch yet':'Current / latest batch'}</span></div><span className='bt-financial-icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7'><rect x='3' y='5' width='18' height='14' rx='3'/><path d='M21 10h-6a2 2 0 0 0 0 4h6'/></svg></span></article>
        <article><div><small>Overall Net P/L</small><strong data-tone={tone(overallPnl)}>{money(overallPnl,currency,true)}</strong><span>Locally recorded · this account</span></div><span className='bt-financial-icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7'><path d='M3 19h18M5 15l5-5 4 3 5-8M15 5h4v4'/></svg></span></article>
        {simulated&&<small className='bt-financial-simulated'>SIMULATED · No real funds</small>}
    </section>;
}
export default function BulkPerformance({metrics,overall,session,progress,inFlight,status,waiting,reason,preflight,currency,overallCurrency,simulated,message}){
    const p=bulkPerformance({metrics,session,progress,inFlight,status,waiting,reason,preflight});
    const item=(label,value,color='neutral')=><div key={label} data-tone={color}><dt>{label}</dt><dd>{value}</dd></div>;
    return <section className='bt-performance' aria-label='Bulk Trader financial performance'>
        <div className='bt-performance-status' data-warning={p.unresolved>0||!!waiting||status==='stopped'}><strong>{p.lifecycle}</strong>{(reason||message)&&<small>{message||reason}</small>}</div>
        {p.hasSession?<><dl className='bt-performance-grid'>
            {item('Win rate',rate(metrics.winRate),'mint')}
            {item('Confirmed purchases',count(metrics.confirmed))}
            {item('Settled contracts',count(metrics.settled))}
            {item('Wins / losses',count(metrics.wins)+' W / '+count(metrics.losses)+' L','lavender')}
            {item('Open contracts',count(metrics.open))}
            {item('Requested contracts',count(p.requested))}
            {item(p.running?'Remaining operations':'Not dispatched',count(p.running?p.remaining:p.notDispatched),'peach')}
            {item('Pending purchases',count(metrics.pending))}
        </dl>{p.requested!==null&&<div className='bt-performance-progress'>
            <div><strong>Confirmed purchase progress</strong><span>{metrics.confirmed} / {p.requested}</span></div>
            <progress max={p.requested} value={p.confirmedProgress} aria-label='Confirmed purchases out of requested'/>
            <small>{count(p.processed)} processed · {count(p.active)} in flight · {count(metrics.settled)} settled</small>
            {p.partial&&<p className='bt-performance-warning'>Partial batch: {metrics.confirmed} of {p.requested} confirmed. Remaining orders are not queued for retry.</p>}
        </div>}</>:<div className='bt-performance-empty'><span aria-hidden='true'>↗</span><h3>Ready to trade!</h3><p>Configure your batch and execute a trade to see your results here.</p></div>}
        {p.unresolved>0&&<p className='bt-performance-warning' role='alert'>{p.unresolved} order(s) require verification. Check your account statement before another batch.</p>}
        <details className='bt-performance-more'><summary>More statistics</summary>
            {p.hasSession&&<><h4>Current / latest batch</h4><dl className='bt-performance-grid'>
                {item('Confirmed stake',money(metrics.totalStake,currency))}
                {item('Realised payout',money(metrics.totalPayout,currency))}
                {item('Failed',count(metrics.failed))}
                {item('Skipped operations',count(metrics.skipped))}
                {item('Unconfirmed',count(metrics.unconfirmed),'peach')}
                {item('Unverified settlements',count(metrics.unverified))}
            </dl></>}
            <h4>Overall recorded results</h4><dl className='bt-performance-grid'>
                {item('Win rate',rate(overall.winRate),'mint')}
                {item('Confirmed purchases',count(overall.confirmed))}
                {item('Settled contracts',count(overall.settled))}
                {item('Wins / losses',count(overall.wins)+' W / '+count(overall.losses)+' L','lavender')}
                {item('Confirmed stake',money(overall.totalStake,overallCurrency))}
                {item('Realised payout',money(overall.totalPayout,overallCurrency))}
                {item('Open contracts',count(overall.open))}
                {item('Pending / unresolved',count(overall.pending+overall.unconfirmed+overall.unverified),'peach')}
            </dl>
            <p>Overall results include locally retained Bulk Trader records for this account only. P/L, realised payout and win rate count verified settlements; confirmed stake includes open contracts. {simulated?'These results are simulated.':'The Deriv account statement remains authoritative.'}</p>
        </details>
    </section>;
}
