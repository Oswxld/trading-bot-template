import {useState} from 'react';
import {analysisSessionMetrics} from './analysis-session-metrics';
import {getSessionMetrics} from './bulk-session-risk';
import {analysisTransaction,analysisCsv,journalTone} from './analysis-activity-model';
const states={quoting:['Quoting','pending'],buying:['Purchasing','pending'],open:['Open','pending'],won:['Won','positive'],lost:['Lost','negative'],unconfirmed:['Unconfirmed','warning'],failed:['Failed','negative'],skipped:['Skipped','neutral']};
const money=(value,currency,signed=false)=>Number.isFinite(value)?(signed&&value>0?'+':'')+value.toFixed(2)+' '+currency:'—';
const customMoney=(value,currency,signed=false)=>Number.isFinite(value)?(signed&&value>0?'+':'')+value.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8})+' '+currency:'—';
const time=value=>{const d=new Date(value);return value&&Number.isFinite(d.getTime())?d.toLocaleString():'—';};
const shown=value=>value===null||value===undefined||value===''?'—':String(value);
function Empty({journal=false}){return <div className='ac-activity-empty'><span className='ac-financial-icon' aria-hidden='true'>{journal?'☷':'↔'}</span><h3>{journal?'No journal entries yet':'No transactions yet'}</h3><p>{journal?'Session events and status messages will appear here.':'Confirmed purchases and settlement results will appear here when a session starts.'}</p></div>;}
function download(records,currency,custom=false,bulk=false){const blob=new Blob(['\uFEFF'+analysisCsv(records,custom)],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=(custom?'custom-trader-':bulk?'bulk-trader-':'analysis-trader-')+currency+'-'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);}
function TransactionRow({record,currency,detailed,custom=false,bulk=false}){
    const format=custom||bulk?customMoney:money;
    const r=analysisTransaction(record),[label,tone]=bulk&&['won','lost'].includes(r.status)&&r.settledProfit===null?['Verification required','warning']:states[r.status]||[r.status||'Unknown','neutral'];
    const direction=/^Over/.test(r.contract)||(bulk&&/^(Rise|CALL)$/i.test(r.contract))?'↗':/^Under/.test(r.contract)||(bulk&&/^(Fall|PUT)$/i.test(r.contract))?'↘':/^Differs/.test(r.contract)?'≠':/^Matches/.test(r.contract)?'=':'•';
    return <tr data-recovery={custom&&r.recovering===true?true:undefined}>
        <th scope='row'><span className='ac-tx-type'><span className='ac-tx-type-icon' aria-hidden='true'>{direction}</span><strong>{r.contract}</strong></span><small>{r.symbolName||r.symbol||'Unknown market'}</small>{custom&&r.recovering===true&&<span className='ct-report-recovery'>Recovery</span>}{!custom&&!bulk&&r.analysisPhase==='recovery'&&<small className='ac-analysis-recovery-tag'>Recovery · cycle {r.recoveryCycle} · attempt {r.recoveryAttempt}{r.recoveryStrategy?' · '+r.recoveryStrategy:''}</small>}{!custom&&!bulk&&r.sizingMethod&&r.sizingMethod!=='fixed'&&<small>Stake sizing: {r.sizingMethod}{Number.isFinite(r.requestedStake)?' · requested '+format(r.requestedStake,currency):''}</small>}</th>
        <td><div className='ac-tx-spot'><i className='ac-tx-entry' aria-hidden='true'/><span className='ac-tx-sr'>Entry: </span>{shown(r.entrySpot)}</div><div className='ac-tx-spot'><i className='ac-tx-exit' aria-hidden='true'/><span className='ac-tx-sr'>Exit: </span>{shown(r.exitSpot)}</div></td>
        <td className='ac-tx-price'><div>{format(r.stake,currency)}</div><div data-tone={r.settledProfit>0?'positive':r.settledProfit<0?'negative':'neutral'}>{r.settledProfit===null?<span className='ac-activity-badge' data-tone={tone}>{label}</span>:format(r.settledProfit,currency,true)}</div>{r.reason&&<small>{r.reason}</small>}</td>
        {detailed&&<><td>{format(r.realizedPayout,currency)}</td><td><span className='ac-activity-badge' data-tone={tone}>{label}</span></td><td>{time(r.timestamp)}</td><td>{shown(r.contractId)}</td></>}
    </tr>;
}
export function AnalysisTransactions({records,currency,simulated,exportAction,scope,canChangeScope,onChangeScope,custom=false,bulk=false}){
    const [detailed,setDetailed]=useState(false),[page,setPage]=useState(0);
    const pageSize=100,pageCount=Math.max(1,Math.ceil(records.length/pageSize)),currentPage=Math.min(page,pageCount-1);
    const visible=records.slice(currentPage*pageSize,(currentPage+1)*pageSize);
    return <section className='ac-activity ac-tx-activity' aria-label='Transactions'>
        <header className='ac-activity-heading'><div><h3>Transactions</h3><p>{scope} · {records.length.toLocaleString()} records{simulated?' · SIMULATED':''}</p></div><div className='ac-activity-actions'><button type='button' disabled={!records.length} onClick={()=>download(records,currency,custom,bulk)}>Download</button><button type='button' aria-pressed={detailed} onClick={()=>setDetailed(v=>!v)}>{detailed?'Compact view':'View detail'}</button>{canChangeScope&&<button type='button' onClick={()=>{setPage(0);onChangeScope();}}>{scope==='Current session'?'Retained history':'Current session'}</button>}{exportAction}</div></header>
        {records.some(r=>r.status==='unconfirmed'&&!r.reconciled)&&<p className='ac-performance-status ac-performance-status--warning' role='alert'>Some purchases remain unconfirmed. Review account records before further purchases.</p>}
        {records.length?<div className='ac-activity-table-scroll ac-tx-scroll' tabIndex={0} role='region' aria-label='Contract transactions'><table className={'ac-activity-table ac-tx-table'+(detailed?' ac-tx-table--detailed':'')}><thead><tr><th scope='col'>Type</th><th scope='col'>Entry / Exit spot</th><th scope='col'>Buy price and P/L</th>{detailed&&<><th scope='col'>Realised payout</th><th scope='col'>Status</th><th scope='col'>Time</th><th scope='col'>Reference</th></>}</tr></thead><tbody>{visible.map((record,i)=><TransactionRow key={record.localId||record.contractId||i} record={record} currency={currency} detailed={detailed} custom={custom} bulk={bulk}/>)}</tbody></table></div>:<Empty/>}
        {pageCount>1&&<div className='ac-activity-actions ac-tx-pages'><button type='button' disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Previous</button><span>{currentPage+1} / {pageCount}</span><button type='button' disabled={currentPage===pageCount-1} onClick={()=>setPage(currentPage+1)}>Next</button></div>}
    </section>;
}
export function AnalysisTransactionFooter({records,session,currency,scope,onInfo,simulated}){
    const t=analysisSessionMetrics(records);
    const latest=records.find(r=>analysisTransaction(r).settledProfit!==null);
    const outcome=latest?.status==='won'?'Won':latest?.status==='lost'?'Lost':session.locked?'In progress':'Idle';
    const item=(label,value,tone='neutral')=><div><dt>{label}</dt><dd data-tone={tone}>{value}</dd></div>;
    return <footer className='ac-tx-footer' aria-label='Transaction totals'>
        <div className='ac-tx-footer-heading'><span>{scope}{simulated?' · SIMULATED':''}</span><button type='button' onClick={onInfo}>What's this?</button></div>
        <dl>{item('Total stake',money(t.stake,currency))}{item('Total payout',money(t.payout,currency))}{item('No. of runs',t.purchased.toLocaleString())}{item('Contracts lost',t.losses.toLocaleString())}{item('Contracts won',t.wins.toLocaleString())}{item('Total profit/loss',money(t.profit,currency,true),t.profit>0?'positive':t.profit<0?'negative':'neutral')}</dl>
        {(t.open>0||t.pending>0||t.unresolved>0)&&<small>{t.open} open · {t.pending} pending · {t.unresolved} unresolved</small>}
        <div className='ac-tx-footer-status'><button type='button' disabled={!session.canStop} onClick={session.onStop}>■ Stop</button><span data-tone={outcome==='Won'?'positive':outcome==='Lost'?'negative':'neutral'}>{latest?'Latest: ':''}{outcome}</span></div>
    </footer>;
}
export function AnalysisJournal({journal,simulated}){return <section className='ac-activity' aria-label='Journal'><header className='ac-activity-heading'><div><h3>Trading journal</h3><p>{journal.length.toLocaleString()} recorded events{simulated?' · SIMULATED':''}</p></div></header>{journal.length?<div className='ac-journal-list'>{journal.map((entry,i)=><article key={entry.id||i} className='ac-journal-entry' data-tone={journalTone(entry.message)}><span className='ac-journal-icon' aria-hidden='true'>{journalTone(entry.message)==='warning'?'!':journalTone(entry.message)==='negative'?'×':journalTone(entry.message)==='positive'?'✓':'•'}</span><div><p>{entry.message}</p><time>{time(entry.timestamp)}</time></div></article>)}</div>:<Empty journal/>}</section>;}

export function CustomTransactionFooter({records,run,currency,scope,onInfo,simulated,onReset,canReset,mobile=false}){
    const t=getSessionMetrics(records.map(row=>({...row,sessionId:'custom-report'})),'custom-report');
    const latest=records.find(row=>analysisTransaction(row).settledProfit!==null);
    const outcome=latest?analysisTransaction(latest):null;
    const item=(label,value,tone='neutral')=><div><dt>{label}</dt><dd data-tone={tone}>{value}</dd></div>;
    const tone=n=>n>0?'positive':n<0?'negative':'neutral';
    return <footer className='ac-tx-footer ct-transaction-footer' aria-label='Transaction totals'>
        <div className='ac-tx-footer-heading'><span>{scope}{simulated?' · SIMULATED':''}</span><div><button type='button' onClick={onInfo}>What's this?</button><button type='button' disabled={!canReset} onClick={onReset}>Reset reports</button></div></div>
        <dl>{item('Total stake',customMoney(t.totalStake,currency))}{item('Total payout',customMoney(t.totalPayout,currency))}{item('No. of runs',t.confirmed.toLocaleString())}{item('Contracts lost',t.losses.toLocaleString(),'negative')}{item('Contracts won',t.wins.toLocaleString(),'positive')}{item('Total profit/loss',customMoney(t.netProfit,currency,true),tone(t.netProfit))}</dl>
        {(t.open||t.pending||t.unconfirmed||t.unverified)>0&&<small>{t.open} open · {t.pending} pending · {t.unconfirmed+t.unverified} require verification</small>}
        {run?.tone==='error'&&<p className='ct-footer-error' role='alert'>{run.detail}</p>}
        <div className='ac-tx-footer-status'>{mobile&&run?.canStart&&<button type='button' className='ct-footer-start' onClick={run.onStart}>▶ Start Run</button>}{mobile&&run?.canResume&&<button type='button' className='ct-footer-start' onClick={run.onResume}>▶ Resume</button>}<button type='button' disabled={!run?.canStop} onClick={run?.onStop}>■ Stop</button><span>{run?.status||'Idle'}</span>{outcome&&<span data-tone={tone(outcome.settledProfit)}>Latest recorded: {outcome.contract} · {customMoney(outcome.settledProfit,currency,true)}</span>}</div>
    </footer>;
}
