import React,{useState} from 'react';
import MasterBroadcastControls from './master-broadcast-controls';
import useBrokerDashboard from './use-broker-dashboard';
export const MASTER_METRICS=['Total Followers','Active Followers','Copied Trades','Settled Purchases','Total Follower P/L','Unconfirmed Orders'];
const reportTabs=['Summary','Transactions','Journal'];
const reportMetrics=['Gross Profit','Gross Loss','Total Follower Stake','Win / Loss Trades'];
export const money=(v,currency='USD')=>typeof v==='number'&&Number.isFinite(v)?currency+' '+(v/100).toFixed(2):'—';
export const formatTime=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString():'—';
const label=s=>s==='settings_changed'?'Settings changed':s==='unconfirmed'?'Unconfirmed':s?.replace(/^./,x=>x.toUpperCase())||'—';
export function MetricCards({labels,values={}}){
 return <section className='ct-metrics' aria-label='Copy trading performance'>{labels.map((label,i)=><div className='ct-card ct-metric' key={label}><span className={'ct-metric-icon ct-tone-'+i} aria-hidden='true'>{['◎','◉','▣','✓','↗','!'][i%6]}</span><span>{label}</span><strong aria-label={values[label]==null?label+' not available':label}>{values[label]??'—'}</strong></div>)}</section>;
}
export function reportValues(s,stakeLabel='Total Follower Stake'){
 if(!s)return {};
 return {'Gross Profit':money(s.grossProfitMinor),'Gross Loss':money(s.grossLossMinor),[stakeLabel]:money(s.stakeMinor),'Win / Loss Trades':s.won+' / '+s.lost,'Won / Lost':s.won+' / '+s.lost};
}
function Pages({offset,total,size,busy,onChange}){
 return <div className='ct-controls'>
  <button type='button' disabled={busy||offset===0} onClick={()=>onChange(Math.max(0,offset-size))}>Previous</button>
  <span className='ct-muted'>{total?offset+1+'–'+Math.min(offset+size,total)+' of '+total:'0 records'}</span>
  <button type='button' disabled={busy||offset+size>=total} onClick={()=>onChange(offset+size)}>Next</button>
 </div>;
}
export function CopyReports({title='Reports',metrics=reportMetrics,dashboard}){
 const [tab,setTab]=useState('Summary'),d=dashboard?.data,values=reportValues(d?.summary,metrics.includes('Total Stake')?'Total Stake':'Total Follower Stake');
 return <aside className='ct-card ct-reports' aria-label={title}>
  <header className='ct-section-header'><h2>{title}</h2><span className='ct-muted'>{d?'Verified ledger · USD':'Not loaded'}</span></header>
  <div className='ct-report-tabs' aria-label='Report view'>{reportTabs.map(item=><button type='button' key={item} aria-pressed={tab===item} onClick={()=>setTab(item)}>{item}</button>)}</div>
  {tab==='Summary'?<div className='ct-report-summary'>{metrics.map(label=><div key={label}><span>{label}</span><strong>{values[label]??'—'}</strong></div>)}</div>:
  !d?.activity?.length?<div className='ct-empty'>{tab==='Transactions'?'No verified copied transactions available.':'No copy execution journal available.'}</div>:
  <>
  <div className='ct-table-scroll'><table><thead><tr>{(tab==='Transactions'?['Account','Contract','Stake','P/L','Status','Time']:['Account','Event','Contract ID','Time']).map(x=><th key={x} scope='col'>{x}</th>)}</tr></thead><tbody>
  {d.activity.filter(t=>tab==='Journal'||t.contractId).map(t=><tr key={t.orderId}>{tab==='Transactions'?<>
  <td>{t.accountId}</td><td>{t.market} · {t.contractType}{t.barrier!=null?' '+t.barrier:''} · {t.duration}t</td><td>{money(t.stakeMinor)}</td><td>{money(t.profitMinor)}</td><td>{label(t.state)}</td><td>{formatTime(t.purchaseAt)}</td></>:<>
  <td>{t.accountId}</td><td>{t.state==='unconfirmed'?'Reservation — outcome unconfirmed':t.state==='settled'?'Broker settlement verified':'Broker purchase verified'}</td><td>{t.contractId??'—'}</td><td>{formatTime(t.settledAt??t.purchaseAt??t.reservedAt)}</td></>}</tr>)}
  </tbody></table></div>
  {tab==='Transactions'&&!d.activity.some(t=>t.contractId)&&<p className='ct-muted'>No confirmed purchases on this page. See Journal for unconfirmed reservations.</p>}
  <Pages offset={d.tradeOffset} total={d.totalActivity} size={50} busy={dashboard.busy} onChange={tradeOffset=>dashboard.refresh({tradeOffset})}/>
  </>}
 </aside>;
}
const stake=f=>f.stakeMode==='fixed'?money(f.fixedStakeMinor,f.currency):f.stakeMode==='exact'?'Exact stake':f.stakeMode==='multiplier'?(f.multiplierMinor/100).toFixed(2)+'×':'—';
export default function MasterConsole({accountId,accountType,dashboardEnabled=false,getSessionToken}){
 const dashboard=useBrokerDashboard({accountId,accountType,role:'master',enabled:dashboardEnabled,getSessionToken});
 const {data:d,busy,error,balances}=dashboard,[search,setSearch]=useState('');
 const s=d?.summary,values=s?{'Total Followers':s.followers,'Active Followers':s.activeFollowers,'Copied Trades':s.copied,'Settled Purchases':s.settled,'Total Follower P/L':money(s.profitMinor),'Unconfirmed Orders':s.unresolved}:{};
 return <>
  <section className='ct-card ct-master-header' aria-label='Master Trader controls'>
   <div className='ct-master-identity'><span className='ct-mark' aria-hidden='true'>✓</span><div><div className='ct-badges'><h1>Master Trader</h1><span className='ct-badge ct-status'><i/>{d?.broadcast.configured&&d.broadcast.state==='active'?'Broadcast active':d?'Broadcast off':'Status not loaded'}</span></div><p><span className='ct-badge'>{accountType.toUpperCase()}</span> <span className='ct-account'>{accountId}</span> · Deriv Options</p></div></div>
   <MasterBroadcastControls dashboard={dashboard} enabled={dashboardEnabled}/>
   {error&&<p role='alert'>{error}</p>}
  </section>
  <MetricCards labels={MASTER_METRICS} values={values}/>
  <div className='ct-workspace'>
   <div className='ct-left'>
    <section className='ct-card' aria-label='Follower Management'>
     <header className='ct-section-header'><h2>Follower Management</h2><span className='ct-muted'>{d?('Updated '+formatTime(d.asOf)):'Not loaded'}</span><form className='ct-tools' onSubmit={e=>{e.preventDefault();dashboard.refresh({search,offset:0});}}><input type='search' aria-label='Search followers' placeholder='Search accounts' maxLength={128} value={search} onChange={e=>setSearch(e.target.value)} disabled={!dashboardEnabled||busy}/><button type='submit' disabled={!dashboardEnabled||busy||! /^[A-Za-z0-9_-]*$/.test(search)}>Search</button></form></header>
     <div className='ct-table-scroll'><table><thead><tr>{['Account ID','Balance','Type','Status','Stake','Trades','Net P/L','Actions'].map(label=><th key={label} scope='col'>{label}</th>)}</tr></thead><tbody>{d?.followers?.length?d.followers.map(f=><tr key={f.accountId}>
      <td>{f.accountId}</td><td>{balances[f.accountId]?<>{balances[f.accountId].currency} {balances[f.accountId].balance.toFixed(2)} <small>{formatTime(balances[f.accountId].asOf)}</small></>:f.balanceShared?'Not checked':'Private'}</td>
      <td>{f.accountType.toUpperCase()}</td><td>{label(f.state)}</td><td>{stake(f)}</td><td>{f.copied}</td><td>{money(f.profitMinor)}</td><td><button type='button' disabled={busy||!f.balanceShared} onClick={()=>dashboard.balance(f.accountId)} aria-label={'Check balance '+f.accountId}>Check balance</button></td>
     </tr>):<tr><td colSpan={8} className='ct-empty'>{d?'No matching followers.':'Follower activity not loaded.'}</td></tr>}</tbody></table></div>
     {d&&<Pages offset={d.offset} total={d.matchingFollowers} size={25} busy={busy} onChange={offset=>dashboard.refresh({offset})}/>}
    </section>
    <section className='ct-card' aria-label='Recent copy activity'><header className='ct-section-header'><h2>Recent copy activity</h2><span className='ct-muted'>{d?'Latest ledger activity':'Not loaded'}</span></header>
    {d?.activity?.length?<div className='ct-table-scroll'><table><thead><tr><th>Follower</th><th>Contract</th><th>Status</th><th>P/L</th></tr></thead><tbody>{d.activity.slice(0,10).map(t=><tr key={t.orderId}><td>{t.accountId}</td><td>{t.contractType}</td><td>{label(t.state)}</td><td>{money(t.profitMinor)}</td></tr>)}</tbody></table></div>:<div className='ct-empty'>No copy executions in this view.</div>}</section>
   </div>
   <CopyReports dashboard={dashboard}/>
  </div>
  <p className='ct-note'>Demo and real accounts are isolated. Only independently verified purchases and settlements contribute to performance. Unconfirmed reservations are not counted as losses or retried.</p>
 </>;
}
