// Display only: never schedule or retry a purchase.
export function mobileBatchProgress({requested,confirmed,settled,unconfirmed,unverified,running,checking,settling,hasSession}){
    const valid=hasSession&&Number.isInteger(requested)&&requested>0;
    const unresolved=Math.max(0,unconfirmed||0)+Math.max(0,unverified||0);
    return {show:valid&&(running||settling||(!checking&&confirmed<requested)||unresolved>0),
        requested:valid?requested:null,confirmed:valid?confirmed:null,settled:valid?settled:null,
        value:valid?Math.max(0,Math.min(requested,confirmed)):null,
        partial:valid&&!running&&!checking&&confirmed<requested,
        unresolved,checking};
}

/** A compact report-button status. Confirmed is not the same as settled. */
export function mobileReportFeedback({message,status,executionStatus,progress,running,checking,settling}){
    if(progress.unresolved>0)return {tone:'warning',text:progress.unresolved+' require verification · Check account statement',detail:message||'Some orders require verification.'};
    if(checking)return {tone:'waiting',text:'Checking account and batch exposure…',detail:message||status};
    if(running)return {tone:'active',text:(status||'Executing')+(progress.requested!==null?' · '+progress.confirmed+'/'+progress.requested+' confirmed':''),detail:message||status};
    if(progress.partial)return {tone:'warning',text:(executionStatus==='stopped'?'Stopped':'Partial batch')+' · '+progress.confirmed+'/'+progress.requested+' confirmed'+(settling?' · Settling…':''),detail:message||'Remaining orders not queued.'};
    if(message&&/^Completed\./i.test(message)&&progress.requested!==null)return {tone:'complete',text:'Completed · '+progress.confirmed+'/'+progress.requested+' confirmed'+(settling?' · Settling…':''),detail:message};
    if(message)return {tone:'warning',text:message,detail:message};
    return {tone:'idle',text:'Summary · Transactions · Journal',detail:'Open trading reports'};
}
