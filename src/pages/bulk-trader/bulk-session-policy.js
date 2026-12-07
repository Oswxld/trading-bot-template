// AlphaPips standalone bulk execution policy. Capacity is derived from the
// observed shared request budget, user limits, broker balance and exposure.
export const MAX_BULK_TRADES = 2000;
export const PURCHASE_REQUEST_BUDGET = 72;
export const QUOTE_TTL_MS = 3500;
const STANDARD_MARKETS = new Set(['R_10','R_25','R_50','R_75','R_100']);
export const isSameTickMarket = symbol => STANDARD_MARKETS.has(symbol);
export const whole = value => Number.isInteger(value) && value >= 1 && value <= MAX_BULK_TRADES;
export const validBulkSettings = ({limit,batchSize,cap,stopLoss,takeProfit,stake,execution,mode,repetition}) =>
    whole(limit) && whole(batchSize) && whole(cap) && Number.isFinite(stake) && stake > 0 &&
    Number.isFinite(stopLoss) && stopLoss >= stake &&
    (takeProfit === null || Number.isFinite(takeProfit) && takeProfit > 0) &&
    ['sequential','concurrent'].includes(execution) && ['same-tick','continuous'].includes(mode) &&
    ['single','repeat'].includes(repetition);

export function eligibleWave({remaining,cap,open,pending=0,balance,stake,profit,stopLoss,openExposure}) {
    if (![remaining,cap,open,pending,balance,stake,profit,stopLoss,openExposure].every(Number.isFinite) || stake <= 0) return 0;
    const funds = Math.max(0,balance-pending*stake);
    const risk = Math.max(0,stopLoss+profit-openExposure-pending*stake);
    return Math.max(0,Math.floor(Math.min(remaining,cap-open-pending,(funds+1e-9)/stake,(risk+1e-9)/stake)));
}

// Reserve both requests per contract; no separate purchase-worker ceiling.
export function pairedCapacity(desired,waitMs) {
    let lo=0,hi=Math.max(0,Math.min(Math.floor(desired),Math.floor(PURCHASE_REQUEST_BUDGET/2)));
    while(lo<hi) {
        const mid=Math.ceil((lo+hi)/2);
        if(waitMs(mid*2)===0) lo=mid; else hi=mid-1;
    }
    return lo;
}
export const cooldownDelay = attempt => Math.min(300000,60000*2**Math.min(3,Math.max(0,attempt-1)));
export const safeRateRejection = (error,phase,isRateLimit) =>
    isRateLimit({code:error?.bulkRequest?.apiCode || error?.code,message:error?.message}) &&
    (phase==='proposal' || error?.bulkRequest?.kind==='api_rejected' || error?.bulkRequest?.dispatched===false);

export const freshTick = (tick,symbol,now=Date.now()) =>
    Boolean(tick && tick.symbol===symbol && Number.isFinite(tick.epoch) &&
        now-tick.receivedAt >= 0 && now-tick.receivedAt < 2200);
export async function waitForFreshDispatchTick({readTick,canWait,symbol,quotes,now=Date.now,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
    if (!quotes.length || quotes.some(q=>!Number.isFinite(q.quotedAt))) return null;
    const previous=readTick()?.key;
    const deadline=Math.min(now()+QUOTE_TTL_MS,...quotes.map(q=>q.quotedAt+QUOTE_TTL_MS));
    while(canWait() && now()<deadline) {
        const tick=readTick();
        if(tick?.key && tick.key!==previous && freshTick(tick,symbol,now())) return tick;
        await wait(20);
    }
    return null;
}
