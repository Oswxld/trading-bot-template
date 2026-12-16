import {bulkReportTotals} from './bulk-report-model.mjs';
const money=(n,c,signed=false)=>Number.isFinite(n)?(signed&&n>0?'+':'')+n.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8})+' '+c:'—';
const tone=n=>n>0?'positive':n<0?'negative':'neutral';
export default function BulkTransactionFooter({records,run,currency,scope,simulated,onInfo,onReset,canReset}){
    const {totals:t,latest}=bulkReportTotals(records);
    const item=(label,value,color='neutral')=><div key={label}><dt>{label}</dt><dd data-tone={color}>{value}</dd></div>;
    return <footer className='ac-tx-footer bt-transaction-footer' aria-label='Transaction totals'>
        <div className='ac-tx-footer-heading'><span>{scope}{simulated?' · SIMULATED':''}</span><div><button type='button' onClick={onInfo}>What's this?</button><button type='button' disabled={!canReset} onClick={onReset}>Reset reports</button></div></div>
        <dl>{item('Total stake',money(t.totalStake,currency))}{item('Total payout',money(t.totalPayout,currency))}{item('No. of runs',t.confirmed.toLocaleString())}{item('Contracts lost',t.losses.toLocaleString(),'negative')}{item('Contracts won',t.wins.toLocaleString(),'positive')}{item('Total profit/loss',money(t.netProfit,currency,true),tone(t.netProfit))}</dl>
        {(t.open||t.pending||t.unconfirmed||t.unverified)>0&&<small>{t.open} open · {t.pending} pending · {t.unconfirmed+t.unverified} require verification</small>}
        <div className='ac-tx-footer-status'><button type='button' disabled={!run?.canStop} onClick={run?.onStop}>{run?.checking?'Cancel':'■ Stop'}</button><span>{run?.status||'Idle'}</span>{latest&&<span data-tone={tone(latest.settledProfit)}>Latest recorded: {latest.contract} · {money(latest.settledProfit,currency,true)}</span>}</div>
    </footer>;
}
