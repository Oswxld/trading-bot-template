// Session-local accounting and latched risk decisions. No broker calls.
export function money(value){
    if(value===null||value===undefined||value===''||typeof value==='boolean')return null;
    const n=Number(value);return Number.isFinite(n)?n:null;
}

export function getSessionMetrics(rows,sessionId){
    const result={confirmed:0,settled:0,wins:0,losses:0,open:0,pending:0,unconfirmed:0,failed:0,skipped:0,unverified:0,totalStake:0,netProfit:0,totalPayout:0,winRate:null};
    if(!sessionId)return result;
    const seen=new Set();
    for(const row of rows){
        if(row.sessionId!==sessionId)continue;
        if(row.status==='unconfirmed'){result.unconfirmed++;continue;}
        if(row.status==='buying'||row.status==='quoting'){result.pending++;continue;}
        if(row.status==='failed'){result.failed++;continue;}
        if(row.status==='skipped'){result.skipped++;continue;}
        if(!row.contractId||!['open','won','lost'].includes(row.status))continue;
        const key=String(row.contractId);
        if(seen.has(key))continue;
        seen.add(key);result.confirmed++;
        const price=money(row.price);
        if(price!==null&&price>=0)result.totalStake+=price;
        if(row.status==='open'){result.open++;continue;}
        const profit=money(row.profit);
        if(profit===null){result.unverified++;continue;}
        result.settled++;result.netProfit+=profit;
        if(price!==null&&price>=0)result.totalPayout+=Math.max(0,price+profit);
        if(row.status==='won')result.wins++;else result.losses++;
    }
    for(const field of ['totalStake','netProfit','totalPayout'])result[field]=Number(result[field].toFixed(8));
    result.winRate=result.settled?100*result.wins/result.settled:null;
    return result;
}

export function riskStopReason(config,metrics){
    if(!config||!metrics)return '';
    if(metrics.unverified>0)return 'Settlement verification required';
    const loss=money(config.stopLoss),profit=money(config.takeProfit);
    if(loss!==null&&loss>0&&metrics.netProfit<=-loss)return 'Stop Loss reached';
    if(profit!==null&&profit>0&&metrics.netProfit>=profit)return 'Take Profit reached';
    return '';
}

export function sessionLifecycle({status,preflight=false,waiting='',reason='',metrics}){
    if(preflight)return 'Starting';
    if(status==='running'){
        if(reason)return 'Stopping';
        if(waiting==='capacity')return 'API cooldown';
        if(waiting==='open')return 'Waiting for settlement';
        return 'Running';
    }
    if(!metrics||status==='idle')return 'Idle';
    if(metrics.unconfirmed||metrics.unverified)return 'Reconciliation required';
    if(metrics.open||metrics.pending)return 'Settling';
    return status==='finished'?'Completed':'Stopped';
}

export function createRiskLatch(config){
    let reason='';
    return {
        check(metrics){if(!reason)reason=riskStopReason(config,metrics);return reason;},
        stop(message){if(!reason)reason=message;return reason;},
        reason(){return reason;}
    };
}
