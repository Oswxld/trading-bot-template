import {getSessionMetrics,sessionLifecycle} from './bulk-session-risk';
export const overallBulkMetrics=records=>getSessionMetrics(records.map(row=>({...row,sessionId:'overall-report'})),'overall-report');
export function bulkPerformance({metrics,session,progress,inFlight,status,waiting,reason,preflight}){
    const hasSession=!!session;
    const requested=hasSession&&Number.isInteger(session.total)&&session.total>0?session.total:null;
    const running=status==='running';
    const processed=hasSession?Math.max(0,progress.completed||0):null;
    const active=hasSession?Math.max(0,inFlight||0):null;
    return {hasSession,requested,processed,active,running,
        lifecycle:sessionLifecycle({status,preflight,waiting,reason,metrics}),
        remaining:requested!==null&&running?Math.max(0,requested-processed-active):null,
        notDispatched:requested!==null&&!running?Math.max(0,progress.notDispatched||0):null,
        confirmedProgress:requested!==null?Math.min(requested,metrics.confirmed):null,
        partial:requested!==null&&!running&&!preflight&&metrics.confirmed<requested,
        unresolved:metrics.unconfirmed+metrics.unverified};
}
