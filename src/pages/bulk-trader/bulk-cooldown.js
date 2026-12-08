// Read-only display model for the shared trading request meter.
export function formatCooldown(ms){
    const seconds=Math.ceil(Math.max(0,Number.isFinite(ms)?ms:0)/1000);
    const h=Math.floor(seconds/3600),m=Math.floor(seconds%3600/60),s=seconds%60;
    const pad=n=>String(n).padStart(2,'0');
    return h?pad(h)+':'+pad(m)+':'+pad(s):pad(m)+':'+pad(s);
}

export function describeCapacity(snapshot,connected,requestsPerOperation=2){
    const minute=Math.max(0,(snapshot?.purchaseMinuteLimit??snapshot?.minuteLimit??0)-(snapshot?.minuteUsed??0));
    const hour=Math.max(0,(snapshot?.purchaseHourLimit??snapshot?.hourLimit??0)-(snapshot?.hourUsed??0));
    const wait=Math.max(0,snapshot?.backoffRemainingMs||0,(requestsPerOperation===1?snapshot?.nextPurchaseWaitMs??snapshot?.nextOperationWaitMs:snapshot?.nextOperationWaitMs)||0);
    const ready=connected&&wait===0&&Math.min(minute,hour)>=requestsPerOperation;
    const brokerActive=(snapshot?.backoffRemainingMs||0)>0;
    const minuteBlocked=minute<requestsPerOperation;
    const hourBlocked=hour<requestsPerOperation;
    const localActive=minuteBlocked||hourBlocked||(!brokerActive&&wait>0);
    const reason=!connected?'connection':brokerActive&&localActive?'both':brokerActive?'broker':localActive?'budget':'ready';
    return {ready,reason,waitMs:wait,remaining:Math.min(minute,hour),countdown:formatCooldown(wait),
        minuteBlocked,hourBlocked,requestsPerOperation,settlementWaitMs:snapshot?.settlementWaitMs??wait,settlementReserve:snapshot?.settlementReserve??0,brokerCountdown:formatCooldown(snapshot?.backoffRemainingMs||0),
        brokerHintMs:snapshot?.brokerRetryRemainingMs||0,lastRateLimit:snapshot?.lastRateLimit||null};

}

/** Explain why dispatch is paused, without altering the request limiter. */
export function capacityStatus(state,running,waiting,simulated=false){
    const origin=simulated?'Simulated trading API':'Trading API (Deriv or its SDK)';
    const localWindow=state.minuteBlocked&&state.hourBlocked?'minute and hourly':state.minuteBlocked?'minute':state.hourBlocked?'hourly':'rolling';
    const localDetail='Internal '+localWindow+' request budget has insufficient available slots for '+(state.requestsPerOperation===1?'a direct buy.':'a proposal + buy.')+(state.settlementReserve?' Reserved settlement capacity is protected.':'');
    const timing=state.brokerHintMs>0?' API-provided retry duration remaining: '+formatCooldown(state.brokerHintMs)+'. Timer also respects local capacity.':' No API retry duration is available; the wait is a local estimate.';
    const resume=running?' Eligible queued work resumes automatically when capacity permits.':' Waiting for request capacity.';
    if(state.reason==='connection')return {title:'API connection unavailable',detail:'Reconnect and verify account before starting a new session.'};
    if(state.reason==='both')return {title:'Broker + internal cooldown',detail:origin+' reported a rate-limit error (backoff '+state.brokerCountdown+'). '+localDetail+' Countdown shows the longer wait.'+timing+resume};
    if(state.reason==='broker')return {title:simulated?'Simulated API cooldown':'Broker cooldown',detail:origin+' reported a rate-limit error. Our internal request allowance is not exhausted; the timer is protective backoff.'+timing+resume};
    if(state.reason==='budget')return {title:'Internal cooldown',detail:localDetail+resume};
    if(waiting==='open'&&running)return {title:'Waiting for open contracts',detail:'Waiting for verified settlement before opening more contracts.'};
    return {title:'API Ready',detail:'Local request capacity available.'};
}
