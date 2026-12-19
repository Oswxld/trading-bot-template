import {mobileBatchProgress,mobileReportFeedback} from './bulk-mobile-dock-model.mjs';
export default function BulkMobileDock({reportsOpen,onReports,canExecute,locked,checking,running,settling,session,metrics,valid,quantity,exposure,currency,realMoney,onExecute,onBlocked,onStop,message,status,executionStatus}){
    const p=mobileBatchProgress({requested:session?.total,confirmed:metrics.confirmed,settled:metrics.settled,unconfirmed:metrics.unconfirmed,unverified:metrics.unverified,running,checking,settling,hasSession:!!session});
    const feedback=mobileReportFeedback({message,status,executionStatus,progress:p,running,checking,settling});
    return <section className='bt-mobile-dock' aria-label='Mobile execution dock'>
        <div className='bt-mobile-dock-controls'>
            <button type='button' className='bt-mobile-show-reports' data-tone={feedback.tone} aria-haspopup='dialog' aria-expanded={reportsOpen} aria-controls={reportsOpen?'bulk-reports-panel':undefined} onClick={onReports} title={feedback.detail}>
                <span className='bt-mobile-report-button-copy'><strong>Show Reports</strong><small role='status' aria-live='polite' data-testid='mobile-purchase-count'>{feedback.text}</small></span><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'><path d='M7 17 17 7M7 7h10v10'/></svg>
            </button>
            <div className='bt-mobile-dock-actions'>
                <button type='button' className='bt-mobile-execute' disabled={locked} aria-disabled={!canExecute||locked} onClick={()=>canExecute?onExecute():onBlocked?.()}>
                    <strong>⚡ Execute ×{valid?quantity:'—'}</strong><small>{valid?exposure.toFixed(2)+' '+currency:'—'}{realMoney?' · REAL':''}</small>
                </button>
                <button type='button' className='bt-mobile-stop' disabled={!locked} onClick={onStop} aria-label={checking&&!running?'Cancel queued trade':'Stop batch'}>
                    <strong>{checking&&!running?'Cancel':'■ Stop'}</strong>{running&&p.requested!==null&&<small>{p.confirmed}/{p.requested} confirmed</small>}
                </button>
            </div>
        </div>
    </section>;
}
