/**
 * Client-side soft budget for Deriv's shared trading WebSocket request group:
 * proposal, buy, sell and proposal_open_contract.
 *
 * Deriv currently documents 80 requests per minute for this shared bucket.
 * The hourly ceiling is a local derived safeguard (80 x 60), not a separate
 * published broker quota. Other tabs/devices are not visible to this meter.
 *
 * Install on the *WebSocket* before constructing DerivAPIBasic so ALL actual
 * outgoing trading frames on this browser connection are counted, even when
 * another component uses its own API helper. Only Bulk Trader's orders are
 * delayed by this module; Analysis master requests reserve their off-socket
 * allowance explicitly. Existing Bot Builder sends are never intercepted
 * or modified beyond read-only metering.
 */
export const TRADING_SOFT_LIMITS = Object.freeze({
    minute: 80,
    hour: 4800,
});

// Keep part of the shared quota available for already purchased contracts.
export const SETTLEMENT_RESERVE = 8;
export const PURCHASE_LIMITS = Object.freeze({minute:TRADING_SOFT_LIMITS.minute-SETTLEMENT_RESERVE,hour:TRADING_SOFT_LIMITS.hour-SETTLEMENT_RESERVE});
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
// Remember the exact wrapper so a later overwrite cannot silently bypass
// the meter. A bypass must make Bulk Trader fail closed instead of undercount.
const trackedSockets = new WeakMap();

// Intentionally shared across socket replacements in the same browser page;
// reconnecting does not reset the locally observed hourly budget.
const meter = {
    minute: [],
    hour: [],
    gate: Promise.resolve(),
    waitingSettlements: 0,
    backoffUntil: 0,
    consecutiveRateLimits: 0,
    lastRateLimitAt: 0,
    incidentStartedAt: 0,
    lastDiagnostic: null,
    diagnostics: [],
    hintUntil: 0,
};

const isTradingPayload = payload => Boolean(
    payload && typeof payload === 'object' &&
    ['proposal', 'buy', 'sell', 'proposal_open_contract'].some(key =>
        Object.prototype.hasOwnProperty.call(payload, key))
);

export const isTradingRateLimitError = error => {
    const detail = String([error?.code, error?.message, error?.name].filter(Boolean).join(' '));
    return /rate.?limit|throttl|too many requests|request.?limit|calls.?limit/i.test(detail);
};

const prune = now => {
    while (meter.minute.length && meter.minute[0] <= now - MINUTE_MS) meter.minute.shift();
    while (meter.hour.length && meter.hour[0] <= now - HOUR_MS) meter.hour.shift();
};

const observeFrame = frame => {
    let tradingFrame = false;
    if (typeof frame !== 'string') {
        // DerivAPIBasic normally sends JSON text. Count unexpected binary
        // frames conservatively to avoid understating usage, never block
        // unrelated Bot Builder requests or inspect account credentials.
        tradingFrame = true;
    } else {
        try {
            tradingFrame = isTradingPayload(JSON.parse(frame));
        } catch {
            // Invalid/unrecognized frames must not create an unmetered hole.
            tradingFrame = true;
        }
    }
    if (!tradingFrame) return;
    const now = Date.now();
    prune(now);
    meter.minute.push(now);
    meter.hour.push(now);
};

/** Read-only observation of all trading sends on an underlying WebSocket. */
export const trackTradingSocket = socket => {
    if (!socket || typeof socket.send !== 'function') {
        throw new Error('Trading rate limiter needs an active WebSocket.');
    }
    if (trackedSockets.has(socket)) {
        if (socket.send !== trackedSockets.get(socket)) {
            throw new Error('WebSocket send was replaced after installing the trading request meter.');
        }
        return;
    }

    const original = socket.send;
    const wrapped = function (frame) {
        // A failed socket.send does not consume a local request allowance.
        const result = original.call(this, frame);
        observeFrame(frame);
        return result;
    };

    socket.send = wrapped;
    if (socket.send !== wrapped) {
        throw new Error('Cannot observe the shared WebSocket request budget.');
    }
    trackedSockets.set(socket, wrapped);
};

const waitNeeded = (now, settlement=false) =>
    tradingCapacityWaitMs(settlement?TRADING_SOFT_LIMITS.minute:PURCHASE_LIMITS.minute,1,now,settlement?TRADING_SOFT_LIMITS.hour:PURCHASE_LIMITS.hour);

/** Serialize only the actual permit check and synchronous send.
 * Release the gate before waiting, so a blocked purchase cannot strand
 * settlement reads behind it. All calls still honor the shared broker backoff.
 */
export const sendTradingRequestWithinBudget = async (api, send, canSend, onThrottle, {settlement=false,immediateOnly=false}={}) => {
    trackTradingSocket(api?.connection);
    if(settlement)meter.waitingSettlements++;
    let notified=false;
    try {
        while(true){
            if(!canSend())throw new Error('Bulk trading stopped before sending this request.');
            let release;
            const predecessor=meter.gate;
            meter.gate=new Promise(resolve=>{release=resolve;});
            await predecessor;
            let remaining;
            try{
                if(!canSend())throw new Error('Bulk trading stopped before sending this request.');
                remaining=waitNeeded(Date.now(),settlement);
                // Give queued status reads first access to any free allowance.
                if(!settlement&&meter.waitingSettlements>0)remaining=Math.max(remaining,50);
                if(remaining<=0){send();return;}
            }finally{release();}
            if(immediateOnly)throw new Error('Bulk trading stopped before sending this request. No immediate API capacity; order not queued.');
            if(!notified){onThrottle?.(remaining);notified=true;}
            await new Promise(resolve=>setTimeout(resolve,Math.min(200,remaining)));
        }
    }finally{if(settlement)meter.waitingSettlements--;}
};

// Optional hints are NOT documented as guaranteed WebSocket fields.
// Honor only unambiguous numeric durations; never guess units from prose.
export function readRetryDelayMs(error,reply){
    const sources=[error,error?.details,reply,reply?.meta,reply?.error,reply?.error?.details];
    let delay=null;
    for(const source of sources){
        if(!source||typeof source!=='object')continue;
        for(const [field,multiplier] of [['retry_after_ms',1],['retry_after_seconds',1000],['retry_after',1000]]){
            const raw=source[field];
            if(typeof raw!=='number'&&!(typeof raw==='string'&&/^\d+(?:\.\d+)?$/.test(raw)))continue;
            const ms=Math.ceil(Number(raw)*multiplier);
            if(Number.isSafeInteger(ms)&&ms>=0&&ms<=Number.MAX_SAFE_INTEGER-Date.now())delay=Math.max(delay??0,ms);
        }
    }
    return delay;
}

// Never log raw responses, echo_req, URLs, credentials or arbitrary error
// details. Retain the actionable rate-limit metadata in a bounded local log.
export const tradingRateLimitDiagnostics = () => meter.diagnostics.map(item=>({...item}));

/** One rejection incident, not one escalation per concurrently rejected request.
 * The next real rejection after the wait can increase the delay. No ambiguous
 * purchase is replayed by this meter. The request gate remains authoritative.
 */
export const noteTradingRateLimit = (api,error,reply,context={}) => {
    if (!api?.connection) return;
    const now = Date.now();
    const retryMs=readRetryDelayMs(error,reply);
    const dispatchedAt=Number.isFinite(context.dispatchedAt)?context.dispatchedAt:now;
    const sameIncident=meter.consecutiveRateLimits>0&&
        (now<meter.backoffUntil||dispatchedAt<=meter.incidentStartedAt);
    if(!sameIncident){
        if(now-meter.lastRateLimitAt>=MINUTE_MS)meter.consecutiveRateLimits=0;
        meter.consecutiveRateLimits++;
        meter.incidentStartedAt=now;
        meter.hintUntil=0;
        const fallback=Math.min(30000,1000*2**Math.min(5,meter.consecutiveRateLimits-1));
        // Estimate capacity for a single status read, not a two-request purchase.
        const estimated=tradingCapacityWaitMs(TRADING_SOFT_LIMITS.minute,1,now);
        meter.backoffUntil=Math.max(meter.backoffUntil,now+fallback,now+estimated);
    }
    if(retryMs!==null){
        meter.hintUntil=Math.max(meter.hintUntil,now+retryMs);
        meter.backoffUntil=Math.max(meter.backoffUntil,meter.hintUntil);
    }
    meter.lastRateLimitAt=now;
    const rawCode=String(error?.code||error?.name||'RateLimit');
    const code=/^[A-Za-z][A-Za-z_]{0,79}$/.test(rawCode)?rawCode:'RateLimit';
    const type=['proposal','buy','sell','proposal_open_contract','other'].includes(context.requestType)?context.requestType:'other';
    const diagnostic={at:now,code,requestType:type,source:context.correlated?'broker-response':'api-sdk',
        retryAfterMs:retryMs,incident:meter.consecutiveRateLimits,combined:sameIncident,
        minuteUsed:meter.minute.length,hourUsed:meter.hour.length,
        estimatedWaitMs:Math.max(0,meter.backoffUntil-now)};
    meter.lastDiagnostic=diagnostic;
    meter.diagnostics.push(diagnostic);
    if(meter.diagnostics.length>50)meter.diagnostics.shift();
    if(typeof console!=='undefined')console.warn('[Trading rate limit]',diagnostic);
};

export const tradingBudgetSnapshot = () => {
    const now = Date.now();
    prune(now);
    return {
        minuteUsed: meter.minute.length,
        minuteLimit: TRADING_SOFT_LIMITS.minute,
        hourUsed: meter.hour.length,
        hourLimit: TRADING_SOFT_LIMITS.hour,
        backoffRemainingMs: Math.max(0, meter.backoffUntil - now),
        brokerRetryRemainingMs: Math.max(0,meter.hintUntil-now),
        lastRateLimit: meter.lastDiagnostic ? {...meter.lastDiagnostic} : null,
        nextRequestWaitMs: waitNeeded(now),
        purchaseMinuteLimit:PURCHASE_LIMITS.minute,
        purchaseHourLimit:PURCHASE_LIMITS.hour,
        settlementReserve:SETTLEMENT_RESERVE,
        settlementWaitMs:waitNeeded(now,true),
        nextPurchaseWaitMs:tradingCapacityWaitMs(PURCHASE_LIMITS.minute,1,now,PURCHASE_LIMITS.hour),
        nextOperationWaitMs: tradingCapacityWaitMs(PURCHASE_LIMITS.minute,2,now,PURCHASE_LIMITS.hour),
    };
};

// Read-only stricter rolling-window policy for individual consumers.
// Count actual outgoing trading frames, including traffic from other modules,
// and explicitly reserved external master capacity.
export const tradingCapacityWaitMs = (minuteLimit, slots = 1, now = Date.now(), hourLimit = TRADING_SOFT_LIMITS.hour) => {
    if (!Number.isInteger(minuteLimit) || minuteLimit < 1 || minuteLimit > TRADING_SOFT_LIMITS.minute ||
        !Number.isInteger(slots) || slots < 1 || slots > minuteLimit || !Number.isInteger(hourLimit) || hourLimit<slots || hourLimit>TRADING_SOFT_LIMITS.hour) throw new Error('Invalid request budget');
    prune(now);
    const index = meter.minute.length - minuteLimit + slots - 1;
    const minuteWait = index >= 0 ? meter.minute[index] + MINUTE_MS - now + 20 : 0;
    const hourlyIndex = meter.hour.length - hourLimit + slots - 1;
    const hourWait = hourlyIndex >= 0 ? meter.hour[hourlyIndex] + HOUR_MS - now + 20 : 0;
    return Math.max(0, minuteWait, hourWait, meter.backoffUntil - now);
};


// Server-routed trades use separate authenticated sockets that the browser
// cannot observe. Reserve their maximum master-account trading-frame cost
// synchronously before dispatching HTTP; never refund an uncertain attempt.
// Existing queued settlement reads retain priority.
export function reserveExternalTradingRequests(api,slots){
    trackTradingSocket(api?.connection);
    const now=Date.now();
    const wait=tradingCapacityWaitMs(PURCHASE_LIMITS.minute,slots,now,PURCHASE_LIMITS.hour);
    if(wait>0||meter.waitingSettlements>0)return false;
    for(let i=0;i<slots;i++){meter.minute.push(now);meter.hour.push(now);}
    return true;
}
