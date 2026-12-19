import {getSessionMetrics} from './bulk-session-risk';
import {analysisTransaction} from './analysis-activity-model';
export function bulkReportRows(records,sessionId,retained){
    const current=!!sessionId&&!retained;
    return {scope:current?'Current session':'Retained history',rows:current?records.filter(row=>row.sessionId===sessionId):records};
}
export function bulkReportTotals(records){
    const totals=getSessionMetrics(records.map(row=>({...row,sessionId:'bulk-report'})),'bulk-report');
    const settled=records.find(row=>row.contractId&&analysisTransaction(row).settledProfit!==null);
    return {totals,latest:settled?analysisTransaction(settled):null};
}
