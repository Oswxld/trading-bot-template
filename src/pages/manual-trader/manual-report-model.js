import {getSessionMetrics,money} from '../bulk-trader/bulk-session-risk';

export function manualReportMetrics(records,currency,openedAt){
    const rows=currency?records.filter(row=>row.currency===currency):[];
    const scoped=rows.map(row=>({...row,sessionId:'manual'}));
    const totals=getSessionMetrics(scoped,'manual');
    const session=getSessionMetrics(scoped.filter(row=>Number(row.timestamp)>=openedAt),'manual');
    const seen=new Set();
    let grossProfit=0,grossLoss=0,net=0,peak=0,maxDrawdown=0;
    // A single manual contract can be outstanding at a time. Use the
    // chronological sequence of verified, distinct closed contracts.
    for(const row of [...rows].sort((a,b)=>Number(a.timestamp)-Number(b.timestamp))){
        const profit=money(row.profit),id=String(row.contractId||'');
        if(!id||seen.has(id)||!['won','lost'].includes(row.status)||profit===null)continue;
        seen.add(id);
        if(profit>0)grossProfit+=profit;
        else grossLoss+=profit;
        net+=profit;peak=Math.max(peak,net);maxDrawdown=Math.max(maxDrawdown,peak-net);
    }
    const round=n=>Number(n.toFixed(8));
    return {rows,excluded:records.length-rows.length,totals,session,grossProfit:round(grossProfit),grossLoss:round(grossLoss),maxDrawdown:round(maxDrawdown)};
}
