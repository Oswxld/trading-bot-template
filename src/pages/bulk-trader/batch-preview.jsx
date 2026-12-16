import {describeBatchPreview} from './batch-preview-model.mjs';
const amount=(value,currency)=>Number.isFinite(value)?value.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:8})+' '+currency:'—';
export default function BatchPreview({config,valid,session,preflight,running,checking,currency,marketLabel,metrics,mobile,canExecute,onExecute,onBlocked,onStop,status,reason,message,realMoney,simulated}){
    const p=describeBatchPreview({config,valid,session,preflight,running,checking,currency,marketLabel,metrics});
    return <section className='bt-batch-preview bt-clay-card' aria-label='Batch preview'>
        <header className='bt-batch-preview__header'>
            <div><span className='bt-batch-preview__icon' aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinejoin='round'><path d='m13 2-9 12h7l-1 8 10-12h-7l1-8Z'/></svg></span><h2>Batch Preview</h2></div>
            <span className='bt-batch-preview__badge bt-clay-pill'>{checking?'Checking':running?reason?'Stopping':'Executing':'Single Batch'}</span>
        </header>
        <div className='bt-batch-preview__order'>
            <div><strong>{p.contract}</strong><small>{p.market||'—'}{p.duration!==null?' · '+p.duration+(p.duration===1?' tick':' ticks'):''}</small></div>
            <div className='bt-batch-preview__amount'><strong>{amount(p.total,p.currency)}</strong><small>Total requested stake</small></div>
        </div>
        <div className='bt-batch-preview__metrics'>
            <div><small>Stake / contract</small><strong>{amount(p.stake,p.currency)}</strong></div>
            <div><small>Requested contracts</small><strong>{p.quantity??'—'}</strong></div>
        </div>
        {p.progress!==null&&<div className='bt-batch-preview__progress'>
            <div><strong>{p.confirmed} / {p.quantity} confirmed purchases</strong><span>{Math.round(100*p.progress/p.quantity)}%</span></div>
            <progress max={p.quantity} value={p.progress} aria-label='Confirmed purchases out of requested'/>
            <small>{amount(p.confirmedStake,p.currency)} confirmed stake · {p.settled} settled</small>
            {p.unresolved>0&&<small className='bt-batch-preview__warning'>Orders require verification. Check your account statement.</small>}
        </div>}
        <div className='bt-batch-preview__state'><span>Status: <strong>{status}</strong></span>{simulated&&<span>SIMULATED</span>}</div>
        {realMoney&&<p className='bt-batch-preview__warning'>Real money — execution places orders immediately.</p>}
        {!mobile&&<>{checking||running?<button type='button' className='bulk-trader__stop bt-batch-preview__action' onClick={onStop}>■ {checking?'Cancel queued trade':'Stop Batch'}</button>:<button type='button' className='bulk-trader__execute bt-batch-preview__action' aria-disabled={!canExecute} onClick={()=>canExecute?onExecute():onBlocked?.()}>⚡ Execute ×{p.quantity??'—'}</button>}
            {message&&<p className='bt-batch-preview__feedback' role='status'>{message}</p>}
        </>}
    </section>;
}
