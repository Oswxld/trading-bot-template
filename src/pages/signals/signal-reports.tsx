import {useState} from 'react';
import {Stat,percent} from './signal-ui';
import type {PaperState} from './signal-paper';
import type {BrokerSnapshot} from './signal-broker-session';
import {reportRows,reportCsv,type RecordedTotals,type ReportRow} from './report-model';
import {takeProfitProgress,trailingFloor} from './signal-risk';
type Tab='summary'|'transactions'|'journal';
type Props={paper:PaperState;broker:BrokerSnapshot|null;actual:boolean;recorded:RecordedTotals;tab:Tab;onTab:(t:Tab)=>void;onClose:()=>void;nextStake:number|null;brokerBlocked:boolean};
const usd=(n:number)=>'USD '+(n/100).toFixed(2);
const tone=(n:number)=>n>0?'win':n<0?'loss':'neutral';
const time=(n:number|null)=>n===null?'—':new Date(n*1000).toLocaleTimeString();
function Financial({label,value}:{label:string;value:number|null}){return <div className="sh-stat st-financial" data-result={value===null?'neutral':tone(value)}><small>{label}</small><strong>{value===null?'—':usd(value)}</strong></div>;}
export default function SignalReports(p:Props){
 const [expanded,setExpanded]=useState<string|null>(null),[filter,setFilter]=useState<'all'|'won'|'lost'|'void'>('all'),[downloadError,setDownloadError]=useState('');
 const s=p.actual?p.broker?.risk??null:p.paper;
 const ready=!!s?.limits&&s.startedAt!==null;
 const rows=reportRows(p.paper,p.broker,p.actual),shown=rows.filter(r=>filter==='all'||r.status===filter).slice().reverse();
 const mode=p.actual?p.broker?.kind??null:'paper';
 const previous=p.actual?p.recorded.broker:p.recorded.paper,previousSessions=p.actual?p.recorded.brokerSessions:p.recorded.paperSessions;
 const progress=s?takeProfitProgress(s.limits,s):null,trail=s?.limits?trailingFloor(s.limits,s):null;
 const remaining=ready&&s?.limits?Math.max(0,s.limits.maxTrades-s.wins-s.losses-s.voids-Number(!!s.pending)):null;
 const display=(n:number|null)=>n===null?'—':usd(n);
 const save=()=>{if(!mode||!rows.length)return;try{const blob=new Blob([reportCsv(rows,mode)],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='signal-trader-'+mode+'-session.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);setDownloadError('');}catch{setDownloadError('Could not export session transactions.');}};
 const detail=(r:ReportRow)=><div className="st-tx-details"><Stat label="Signal tick time" value={time(r.entryEpoch)}/><Stat label="Exit time" value={time(r.exitEpoch)}/><Stat label="Payout / refund" value={usd(r.payout)}/><Stat label="Timing audit" value={r.timing}/><Stat label="Contract ID" value={r.id}/></div>;
 return <aside className="st-reports sh-card" aria-label="Trading reports">
  <button type="button" className="st-report-back" onClick={p.onClose}>← Back to Signal Trader</button><h2>Trading Reports</h2><span className="sh-pill" data-tone="violet">{p.actual?(p.broker?'Deriv '+p.broker.kind+' · USD':'Deriv account · no active session'):'Paper simulation · virtual USD'}</span>
  <div className="st-finance"><Financial label="Session Net P/L" value={ready&&s?s.profit:null}/><Financial label="Overall Recorded Net P/L" value={ready||previousSessions?previous+(ready&&s?s.profit:0):null}/></div><p>Overall: this workspace, including reset sessions; not account lifetime history.</p>
  <div className="sh-stats"><Financial label="Gross profit" value={ready&&s?s.grossProfit:null}/><Financial label="Gross loss" value={ready&&s?-s.grossLoss:null}/></div>
  <div className="st-segment" role="group" aria-label="Trading reports tabs">{(['summary','transactions','journal'] as const).map(t=><button type="button" key={t} aria-pressed={p.tab===t} onClick={()=>p.onTab(t)}>{t[0].toUpperCase()+t.slice(1)}</button>)}</div>
  {(p.actual&&(p.brokerBlocked||p.broker?.unconfirmed))&&<div className="st-report-warning" role="alert">Purchase evidence unresolved or unavailable. Totals include confirmed settlements only; check Deriv statement.</div>}
  <div className="st-report-content" tabIndex={0} aria-label={p.tab+" report content"}>
  {p.tab==='summary'?<>
   <div className="sh-stats">{([['Total settled trades',(s?.wins??0)+(s?.losses??0)],['Wins',s?.wins],['Losses',s?.losses],['Voided',s?.voids],['Win rate',s&&s.wins+s.losses?percent(s.wins/(s.wins+s.losses)):'—'],['Total stake',usd(s?.totalStake??0)],['Total payout',usd(s?.totalPayout??0)],['Remaining trades',remaining],['Maximum drawdown',usd(s?.maxDrawdown??0)],['Recovery attempts',s?.recovery.totalAttempts],['Recovered cycles',s?.recovery.recoveredCycles],['Unrecovered cycle loss',usd(s?.recovery.loss??0)],['Accepted recovery losses',usd(s?.recovery.acceptedLoss??0)]] as const).map(([label,value])=><Stat key={label} label={label} value={ready?value??'—':'—'}/>)}</div>
   {progress&&<div className="sh-evidence-block"><strong>Take profit progress</strong><span>{progress.mode==='wins'?progress.current+' / '+progress.target+' wins':usd(progress.current)+' / '+usd(progress.target)}</span><progress aria-label="Take profit progress" max={1} value={progress.fraction}/></div>}
   {ready&&s?.limits?.trailingActivation!=null&&<Stat label="Trailing profit floor" value={trail===null?'Not activated':usd(trail)}/>}<p>{p.broker?.reason??s?.reason??'No session started'}</p>
  </>:p.tab==='transactions'?<>
   <div className="st-report-tools"><label>Status <select aria-label="Transaction status" value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="all">All</option><option value="won">Wins</option><option value="lost">Losses</option><option value="void">Voided</option></select></label><button type="button" disabled={!rows.length} onClick={save}>Download CSV</button></div>
   {downloadError&&<p role="alert">{downloadError}</p>}
   {!p.actual&&s?.pending&&<div className="st-report-warning">Pending virtual contract · {s.pending.symbol} · {usd(s.pending.stake)}</div>}
   {p.actual&&p.broker?.busy&&<p>Broker request or settlement in progress. No estimated result recorded.</p>}
   {shown.length?<div className="st-tx-list" role="list" aria-label="Session transactions">{shown.map(r=><article role="listitem" key={r.id} className="st-tx" data-result={r.status==='won'?'win':r.status==='lost'?'loss':'neutral'}><button type="button" className="st-tx-head" aria-expanded={expanded===r.id} onClick={()=>setExpanded(expanded===r.id?null:r.id)}><span className="st-tx-icon" aria-hidden="true">{r.status==='won'?'↗':r.status==='lost'?'↘':'–'}</span><span><strong>{r.contract}</strong><small>{r.symbol} · {r.id}</small></span><span className="st-tx-profit"><strong>{usd(r.profit)}</strong><small>{r.status.toUpperCase()}</small></span></button><div className="st-tx-spots"><span>Entry <b>{r.entry??'—'}</b></span><span>Exit <b>{r.exit??'—'}</b></span><span>Buy <b>{usd(r.stake)}</b></span></div>{expanded===r.id&&detail(r)}</article>)}</div>:<div className="sh-no-signal"><strong>No matching transactions</strong><p>Confirmed results appear after settlement. Unconfirmed purchases are not wins or losses.</p></div>}
  </>:<div className="st-journal" role="log" aria-label="Session journal">{s?.journal.length?s.journal.map((event,i)=><div className="st-journal-event" key={i+':'+event}><i aria-hidden="true"/><span><small>Event {i+1}</small><p>{event}</p></span></div>):<div className="sh-no-signal">No recorded session events.</div>}</div>}
  </div>
  <div className="st-report-bottom" role="group" aria-label="Persistent session metrics"><Stat label="Current drawdown" value={ready&&s?usd(s.peak-s.balance):'—'}/><Stat label="Next trade stake" value={display(p.nextStake)}/><Stat label={p.actual?'Recorded session balance':'Virtual available balance'} value={ready&&s&&!(p.actual&&(p.broker?.busy||p.broker?.unconfirmed||p.brokerBlocked))?usd(s.balance-(s.pending?.stake??0)):'—'}/></div>
 </aside>;
}
