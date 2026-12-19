import React,{useState} from 'react';
import {AnalysisTransactions,AnalysisJournal} from '../bulk-trader/analysis-activity';
import {manualReportMetrics} from './manual-report-model';

const sections=['Summary','Transactions','Journal'];
const tone=n=>n>0?'positive':n<0?'negative':'neutral';
const money=(n,currency,signed=false)=>currency&&Number.isFinite(n)?(signed&&n>0?'+':'')+n.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8})+' '+currency:'—';
const stat=(label,value,color)=> <div key={label}><dt>{label}</dt><dd data-tone={color||'neutral'}>{value}</dd></div>;

export default function ManualReports({execution,simulated,openedAt}){
    const [active,setActive]=useState('Summary');
    const currency=execution.currency||execution.records[0]?.currency;
    const {rows,excluded,totals,session,grossProfit,grossLoss,maxDrawdown}=manualReportMetrics(execution.records,currency,openedAt);
    const format=(n,signed=false)=>money(n,currency,signed);
    const winRate=totals.winRate===null?'—':totals.winRate.toFixed(1)+'%';
    return <aside className="mt-panel mt-reports" aria-label="Trading reports">
        <header className="mt-report-headlines">
            <div><span>Session P/L</span><strong data-tone={tone(session.netProfit)}>{format(session.netProfit,true)}</strong><small>Since opening Manual Trader</small></div>
            <div><span>Overall Net P/L</span><strong data-tone={tone(totals.netProfit)}>{format(totals.netProfit,true)}</strong><small>Retained history</small></div>
        </header>
        <nav className="mt-report-tabs" aria-label="Report views">
            {sections.map(section=><button type="button" key={section} aria-current={active===section?'page':undefined} onClick={()=>setActive(section)}>{section}</button>)}
        </nav>
        <div className="mt-report-body">
            {excluded>0&&<p className="mt-report-notice" role="status">{excluded} record(s) in another or unknown currency excluded from these figures.</p>}
            {active==='Summary'&&<section aria-label="Manual Trader summary">
                <dl className="mt-report-metrics">
                    {stat('Gross profit',format(grossProfit,true),'positive')}
                    {stat('Gross loss',format(grossLoss,true),'negative')}
                    {stat('Win rate',winRate)}
                    {stat('Trades purchased',totals.confirmed)}
                    {stat('Contracts won',totals.wins,'positive')}
                    {stat('Contracts lost',totals.losses,'negative')}
                    {stat('Open contracts',totals.open)}
                    {stat('Pending purchases',totals.pending)}
                    {stat('Max. drawdown',format(maxDrawdown))}
                    {stat('Unconfirmed',totals.unconfirmed+totals.unverified)}
                </dl>
                {!rows.length&&<p className="mt-report-empty">No manual trades recorded yet.</p>}
                <p className="mt-report-notice">Locally recorded manual contracts only. Deriv's account statement remains authoritative.</p>
            </section>}
            {active==='Transactions'&&<AnalysisTransactions bulk records={rows} currency={currency||''} simulated={simulated} scope="Manual Trader history"/>}
            {active==='Journal'&&<AnalysisJournal journal={execution.journal} simulated={simulated}/>}
        </div>
        <footer className="mt-report-footer" aria-label="Trading totals">
            <dl className="mt-report-metrics">
                {stat('Total stake',format(totals.totalStake))}
                {stat('Total payout',format(totals.totalPayout))}
                {stat('Win rate',winRate)}
                {stat('Net P/L',format(totals.netProfit,true),tone(totals.netProfit))}
            </dl>
            {execution.records.some(row=>['buying','open','unconfirmed'].includes(row.status))&&<p className="mt-report-notice">Outstanding trade records cannot be reset.</p>}
            <button type="button" disabled={!execution.canReset} onClick={()=>{if(window.confirm('Reset the local Manual Trader reports for this account? Deriv account statements will not change.'))execution.reset();}}>Reset reports</button>
        </footer>
    </aside>;
}
