import { useMemo } from 'react';
import { analysisSessionMetrics,recoveryTradeMetrics } from './analysis-session-metrics';
import { readOverall, resetOverall, realizedMarkupEstimate } from './analysis-overall-ledger';
import { readLiveAnalysisWallet } from './analysis-wallet';
import { performanceSnapshot } from './analysis-performance-model';
const count=n=>Number.isFinite(n)?n.toLocaleString():'—';
const money=(n,c,signed=false)=>Number.isFinite(n)?(signed&&n>0?'+':'')+n.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8})+(c?' '+c:''):'—';
const tone=n=>n>0?'positive':n<0?'negative':'neutral';
const rate=n=>Number.isFinite(n)?n.toFixed(1)+'%':'—';
function useSnapshot(session){
    const totals=useMemo(()=>analysisSessionMetrics(session.rows||[]),[session.rows]);
    const overall=readOverall(session.identity);
    return { ...performanceSnapshot(session,overall,totals),overall };
}
const Icon=({overall=false})=><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>{overall?<><path d='M3 19h18M5 15l5-5 4 3 5-8M15 5h4v4'/></>:<><rect x='3' y='5' width='18' height='14' rx='3'/><path d='M21 10h-6a2 2 0 0 0 0 4h6m-5-2h.01'/></>}</svg>;
export function AnalysisFinancialHeadlines({session,currency,simulated}){
    const p=useSnapshot(session);
    const c=session.identity?.currency||currency;
    return <section className='ac-financial-headlines' aria-label='Performance overview'>
        <article className='ac-financial-card'><div><span>Session P/L</span><strong data-tone={tone(p.profit)}>{money(p.profit,c,true)}</strong><small>{p.current?(p.historical?'Last recorded session · ':'')+count(p.settled)+' settled':'Waiting to start'}</small></div><span className='ac-financial-icon'><Icon/></span></article>
        <article className='ac-financial-card ac-financial-card--overall'><div><span>Overall Net P/L</span><strong data-tone={tone(p.all?.profit)}>{money(p.all?.profit,c,true)}</strong><small>{p.all?count(p.all.settled)+' settled · since login / reset':'No verified account totals'}</small></div><span className='ac-financial-icon'><Icon overall/></span></article>
        {simulated&&<span className='ac-financial-simulated'>SIMULATED · No real funds</span>}
    </section>;
}
export default function AnalysisPerformanceSummary({session,currency,simulated,onInfo,onReset,canReset,onRefresh,exportAction}){
    const p=useSnapshot(session),s=p.summary,t=p.totals,a=p.all,c=session.identity?.currency||currency;
    const hypothetical=simulated||session.identity?.kind==='paper'||session.identity?.mode==='demo';
    const recovery=session.hasCurrent?recoveryTradeMetrics(session.rows||[]):null;
    const metric=(label,value,accent='neutral')=><div className={'ac-performance-metric ac-performance-metric--'+accent} key={label}><span>{label}</span><strong>{value}</strong></div>;
    const resetAll=()=>{if(session.locked||!window.confirm('Reset overall Analyser statistics for this account? The last execution, local reports and wallet balance will not be changed.'))return;if(!resetOverall(session.identity,readLiveAnalysisWallet(session)))window.alert('Overall statistics could not be reset while another execution is active or storage is unavailable.');onRefresh();};
    const warning=/unconfirmed|reconcil|settling|insufficient|error|failed|blocked|invalid|check|unavailable|not started/i.test(p.status);
    return <section className='ac-performance-summary' aria-label='Trading performance summary'>
        {p.countdown!==null?<div className='ac-performance-status ac-performance-status--warning' role='status'><div><strong>API cooldown</strong><span>Trading pauses until the request window allows it.</span></div><b aria-label='Estimated cooldown remaining'>{p.countdown}</b></div>: <div className={'ac-performance-status'+(warning?' ac-performance-status--warning':'')} role='status'><div><strong>{session.running?'Session active':session.locked?'Session busy':'Session status'}</strong><span>{p.status}</span></div></div>}
        {session.marketRecovering&&<p className='ac-performance-status ac-performance-status--warning' role='status'>Reconnecting market data. New purchases wait for fresh verified ticks; submitted orders can still settle.</p>}
        {p.current?<><div className='ac-performance-grid'>
            {metric('Win rate',rate(p.winRate),'mint')}{metric('Trades settled',count(p.settled))}
            {metric('Wins / losses',count(t.wins)+' W / '+count(t.losses)+' L','lavender')}
            {metric('Max drawdown',money(p.drawdown,c),'peach')}
            {metric('Trades purchased',count(p.purchased)+' / '+count(p.limit))}
            {metric('Open / pending',count(t.open)+' / '+count(t.pending))}
            {metric('Runs remaining',count(p.remaining),'mint')}
            {metric('Available slots',count(s.slots))}
        </div>
        <div className='ac-performance-progress'><div><strong>Run progress</strong><span>{count(p.purchased)} / {count(p.limit)} confirmed</span></div><div className='ac-performance-track' role='img' aria-label={'Run progress '+rate(p.progress)}>{p.progress!==null&&<i style={{width:p.progress+'%'}}/>}</div></div>
        {s.bulk&&<div className='ac-performance-progress'><div><strong>Batch progress</strong><span>{count(s.batchConfirmed)} / {count(s.batchRequested)} confirmed</span></div><div className='ac-performance-track' role='img' aria-label='Confirmed batch purchases'>{s.batchRequested>0&&<i style={{width:Math.max(0,Math.min(100,100*s.batchConfirmed/s.batchRequested))+'%'}}/>}</div><small>{count(s.batchAttempted)} attempted · {count(s.batchSettled)} settled</small></div>}
        </>:<div className='ac-performance-empty'><span className='ac-financial-icon'><Icon/></span><h3>Ready when you are!</h3><p>Choose your trading settings and start a session to see your recorded performance here.</p></div>}
        {recovery&&<details className='ac-performance-more'><summary>Recovery trades · current session</summary><div className='ac-performance-grid'>{metric('Recovery purchases',count(recovery.purchased))}{metric('Recovery settled',count(recovery.settled))}{metric('Recovery stake',money(recovery.stake,c))}{metric('Recovery trades P/L',money(recovery.profit,c,true),recovery.profit<0?'peach':'mint')}</div><p>Recovery trades only. This excludes the normal trades that triggered recovery, and is already included in session P/L.</p></details>}
        {t?.unresolved>0&&<p className='ac-performance-status ac-performance-status--warning' role='alert'>{count(t.unresolved)} unresolved order(s). Review your account records before further purchases.</p>}
        <details className='ac-performance-more'><summary>More statistics</summary>
            <h4>Session details</h4><div className='ac-performance-grid'>
                {metric('Total stake',money(t?.stake,c))}{metric('Realised payout',money(t?.payout,c))}
                {metric('Execution mode',s.execution||'—')}{metric('Open contract limit',count(s.cap))}
                {metric('Exposure',money(s.exposure??t?.exposure,c))}{metric('Available funds',money(s.balance,c))}
                {metric('Purchases / min',Number.isFinite(s.perMinute)?s.perMinute.toFixed(1):'—')}{metric('Unresolved orders',count(t?.unresolved))}
                {s.bulk&&metric('Batches started',count(s.batchCount??s.batchStats?.executed))}
                {s.bulk&&metric('Batches completed',count(s.batchStats?.completed))}
                {s.bulk&&metric('Profitable / unprofitable batches',count(s.batchStats?.profitable)+' / '+count(s.batchStats?.unprofitable))}
                {s.bulk&&metric('Break-even batches',count(s.batchStats?.breakEven))}
                {s.bulk&&metric('Batch win rate',s.batchStats?.completed?rate(100*s.batchStats.profitable/s.batchStats.completed):'—')}
                {s.bulk&&metric('Largest shared exit group',count(s.batchLargestGroup??s.batchStats?.largestExitGroup)+' / '+count(s.batchExitKnown??s.batchStats?.knownExitTimes))}
            </div>
            <h4>Overall recorded results</h4><div className='ac-performance-grid'>
                {metric('Total purchases',count(a?.purchased))}{metric('Total settled',count(a?.settled))}
                {metric('Overall win rate',a?.settled?rate(100*a.wins/a.settled):'—')}{metric('Wins / losses',count(a?.wins)+' / '+count(a?.losses))}
                {metric('Starting wallet',money(p.overall?.startBalance,c))}{metric('Executions started / ended',count(p.overall?.executions)+' / '+count(p.overall?.completed))}
                {metric('Total stake',money(a?.stake,c))}{metric('Realised payout',money(a?.payout,c))}
                {metric('Gross profit',money(a?.grossProfit,c),'mint')}{metric('Overall max drawdown',money(a?.drawdown,c),'peach')}
                {metric('Matches & Differs P/L',money(p.overall?.byMode?.matches?.profit??(a?0:null),c,true))}
                {metric('Over & Under P/L',money(p.overall?.byMode?.['over-under']?.profit??(a?0:null),c,true))}
            </div>
            <details className='ac-performance-more'><summary>{hypothetical?'Potential platform revenue · hypothetical':'Platform revenue estimate'} · 3% markup</summary>
                <div className='ac-performance-grid'>{metric('Realised payout base',money(a?.payout,c))}{metric(hypothetical?'Could have earned':'Estimated commission',money(realizedMarkupEstimate(a,session.identity),c))}
                    {hypothetical&&metric('Actual earned commission',money(0,c))}</div>
                <p>Estimate = 3% × recorded realised payout. {hypothetical?'Hypothetical only; no actual commission earned.':'Actual Deriv markup may use a different payout basis.'} Not verified revenue or an extra charge.</p>
            </details>
            <p>Overall results include both Analyser modes in this account's local tracking period. External trades and wallet transfers are excluded. Download full session records before leaving or refreshing.</p>
            <div className='ac-performance-buttons'><button type='button' onClick={resetAll} disabled={session.locked||!p.overall}>Reset overall statistics</button>{exportAction}</div>
        </details>
        <div className='ac-performance-buttons'><button type='button' onClick={onInfo}>About stats</button><button type='button' disabled={!canReset} onClick={onReset}>Reset reports</button>{session.canStop&&<button type='button' className='ac-performance-stop' onClick={session.onStop}>Stop Trader</button>}</div>
    </section>;
}
