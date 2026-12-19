import {getSessionMetrics} from '../bulk-trader/bulk-session-risk';

export function customPerformance(records,state){
    const hasSession=!!state.sessionId;
    const currentRows=hasSession?records.filter(row=>row.localId?.startsWith(state.sessionId+':')):[];
    const session=getSessionMetrics(currentRows.map(row=>({...row,sessionId:state.sessionId})),state.sessionId);
    const overall=getSessionMetrics(records.map(row=>({...row,sessionId:'overall-report'})),'overall-report');
    const limit=hasSession&&Number.isInteger(state.tradeLimit)&&state.tradeLimit>0?state.tradeLimit:null;
    const dispatched=hasSession&&Number.isInteger(state.dispatched)?state.dispatched:null;
    const remaining=limit!==null&&dispatched!==null?Math.max(0,limit-dispatched):null;
    const progress=limit!==null?Math.min(100,100*session.settled/limit):null;
    return {hasSession,session,overall,limit,dispatched,remaining,progress};
}
