import {bulkApiView} from './bulk-api-view-model.mjs';

const show=n=>Number.isFinite(n)?n.toLocaleString():'—';
function BudgetWindow({label,window}){
    return <div className='bt-api-window'><div><span>{label}</span><strong>{show(window.used)} / {show(window.limit)}</strong></div>
        {window.percent!==null&&<progress aria-label={label+' usage'} max={100} value={window.percent}/>}
        <small>{show(window.remaining)} remaining in local window</small></div>;
}
export default function BulkClayApiCard({sample,running,waiting,open,reserved,pending,unconfirmed,maxOpen,simulated,sessionReason}){
    const v=bulkApiView(sample.budget,sample.connected,running,waiting,simulated);
    const d=v.state.lastRateLimit;
    return <details className='bt-api-card bt-clay-card' data-warning={v.warning} aria-label='Bulk Trader API status'>
        <summary><span className='bt-api-icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7'><circle cx='12' cy='5' r='3'/><circle cx='5' cy='19' r='3'/><circle cx='19' cy='19' r='3'/><path d='M10.7 7.7 6.4 16.3m6.9-8.6 4.3 8.6M8 19h8'/></svg></span>
            <span className='bt-api-caption'><strong>API &amp; Execution</strong><small>{sample.connected?'Connected':'Disconnected'} · {show(open)} / {show(Number(maxOpen))} open · {v.title}</small></span>
            {v.countdown!==null&&<span className='bt-api-clock' aria-label='API cooldown countdown'>{v.countdown}</span>}
            <span className='bt-api-chevron' aria-hidden='true'/>
        </summary>
        <div className='bt-api-body'>
            <div className='bt-api-state' data-warning={v.warning}><strong>{v.title}</strong><small>{sessionReason&&running?sessionReason:v.detail}</small>
            {v.countdown!==null&&<small>Cooldown estimates when request capacity may return; broker limits may change.</small>}</div>
            <dl className='bt-api-metrics'>
                {[['Confirmed open',open],['Maximum open',Number(maxOpen)],['Pending purchases',pending],['Unconfirmed purchases',unconfirmed],['Reserved / unresolved',reserved],['Purchase request slots',v.available]].map(([label,n])=><div key={label}><dt>{label}</dt><dd>{show(n)}</dd></div>)}
            </dl>
            <BudgetWindow label='Requests / minute (local)' window={v.minute}/>
            <BudgetWindow label='Requests / hour (local)' window={v.hour}/>
            <small className='bt-api-note'>Shared browser request meter, not an account-wide broker quota. {show(v.state.settlementReserve)} slots reserved for settlement checks. {simulated?'Simulated operations may require two requests.':'Direct buys require one request.'}</small>
            {open>0&&<small className='bt-api-note'>{v.state.settlementWaitMs>0?'Settlement updates remain active; direct checks resume when shared capacity returns.':'Settlement checks have priority within the shared request allowance.'}</small>}
            {unconfirmed>0&&<small className='bt-api-warning'>Unconfirmed purchases are not retried automatically. Check the account statement.</small>}
            {d&&['broker','both'].includes(v.state.reason)&&<small className='bt-api-note'>Last rate limit: {d.code} · {d.requestType} · {d.source==='broker-response'?'Broker response':'API/SDK error'}</small>}
        </div>
    </details>;
}
