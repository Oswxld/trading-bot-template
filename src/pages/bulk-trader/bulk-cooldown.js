// Read-only display model for the shared trading request meter.
export function formatCooldown(ms){
    const seconds=Math.ceil(Math.max(0,Number.isFinite(ms)?ms:0)/1000);
    const h=Math.floor(seconds/3600),m=Math.floor(seconds%3600/60),s=seconds%60;
    const pad=n=>String(n).padStart(2,'0');
    return h?pad(h)+':'+pad(m)+':'+pad(s):pad(m)+':'+pad(s);
}

export function describeCapacity(snapshot,connected){
    const minute=Math.max(0,(snapshot?.minuteLimit??0)-(snapshot?.minuteUsed??0));
    const hour=Math.max(0,(snapshot?.hourLimit??0)-(snapshot?.hourUsed??0));
    const wait=Math.max(0,snapshot?.backoffRemainingMs||0,snapshot?.nextOperationWaitMs||0);
    const ready=connected&&wait===0&&Math.min(minute,hour)>=2;
    const reason=!connected?'connection':snapshot?.backoffRemainingMs>0?'broker':wait>0||Math.min(minute,hour)<2?'budget':'ready';
    return {ready,reason,waitMs:wait,remaining:Math.min(minute,hour),countdown:formatCooldown(wait)};
}
