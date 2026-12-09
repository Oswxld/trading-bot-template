import {
    isTradingRateLimitError,
    noteTradingRateLimit,
    sendTradingRequestWithinBudget,
} from '@/services/trading-request-budget';
import { makeBulkRequestError } from './bulk-request-safety';

const messageFor = error => error?.message || error?.error?.message || 'The trading request was rejected.';

/**
 * Execute one Deriv WebSocket request, correlating the authoritative reply by
 * req_id. A request that may have left the browser cannot be safely retried
 * merely because its response was lost.
 *
 * The budget gate controls dispatch only; it must never wait for the broker's
 * reply. The timeout starts when api.send() is attempted, not while queued.
 */
export const requestBulkApi = ({
    api,
    payload,
    reqId,
    timeout = 15000,
    canSend = () => true,
    onThrottle,
    immediateOnly = false,
}) => new Promise((resolve, reject) => {
    const requestType = Object.prototype.hasOwnProperty.call(payload, 'buy') ? 'buy' :
        Object.prototype.hasOwnProperty.call(payload, 'proposal') ? 'proposal' : 'status';
    let subscription;
    let timer;
    let finished = false;
    let dispatched = false;
    let dispatchedAt;
    let rateLimitReported = false;
    const originalSocket = api?.connection;
    const eligible = () => !finished && api?.connection === originalSocket &&
        originalSocket?.readyState === 1 && canSend();

    const failure = (kind, message, code) => makeBulkRequestError(message, {
        kind,
        dispatched,
        requestType,
        apiCode: code,
    });
    const noteRateLimitOnce = (error,reply,correlated=false) => {
        if (!rateLimitReported && isTradingRateLimitError(error)) {
            rateLimitReported = true;
            noteTradingRateLimit(api,error,reply,{dispatchedAt,correlated,requestType:['proposal','buy','sell','proposal_open_contract'].find(key=>Object.prototype.hasOwnProperty.call(payload,key))||'other'});
        }
    };
    const onSocketClose = () => done(failure(
        'connection_lost',
        'Deriv WebSocket disconnected before confirming the request. Check the account statement for any outstanding purchase.'
    ));
    const done = (error, data) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        subscription?.unsubscribe?.();
        originalSocket?.removeEventListener?.('close', onSocketClose);
        if (error) reject(error);
        else resolve(data);
    };

    try {
        if (!Number.isInteger(reqId) || reqId <= 0) {
            throw new Error('Missing request correlation ID.');
        }
        originalSocket?.addEventListener?.('close', onSocketClose);
        const acceptResponse = reply => {
            if (finished || !dispatched) return;
            const data = reply?.data || reply;
            if (Number(data?.req_id ?? data?.echo_req?.req_id) !== reqId) return;
            if (data.error) {
                noteRateLimitOnce(data.error,data,true);
                done(failure('api_rejected', messageFor(data.error), data.error.code));
            } else {
                done(null, data);
            }
        };
        subscription = api.onMessage().subscribe(acceptResponse);

        const send = () => {
            if (finished) return;
            if (!eligible()) { done(failure('cancelled', 'Request stopped before dispatch.')); return; }
            dispatched = true; // Conservatively uncertain if api.send throws.
            dispatchedAt = Date.now();
            timer = setTimeout(() => done(failure(
                'timeout',
                'Deriv did not confirm this request within the timeout. Check the account statement before buying again.'
            )), timeout);
            const result = api.send({ ...payload, req_id: reqId });
            // DerivAPIBasic can resolve this promise without broadcasting the
            // one-shot reply to every onMessage observer. Match req_id from
            // either path, never resending an unconfirmed purchase.
            result?.then?.(acceptResponse, error => {
                if (finished) return;
                // Only a correlated broker error proves a purchase was rejected.
                const data = error?.data || error;
                if (Number(data?.req_id ?? data?.echo_req?.req_id) === reqId && data?.error) {
                    acceptResponse(data); return;
                }
                noteRateLimitOnce(data?.error || error,data,false);
                done(failure('send_rejected', messageFor(data?.error || error), data?.error?.code || error?.code));
            });
        };

        const tradingRequest = ['proposal', 'buy', 'sell', 'proposal_open_contract']
            .some(key => Object.prototype.hasOwnProperty.call(payload, key));

        if (tradingRequest) {
            sendTradingRequestWithinBudget(api, send, eligible, onThrottle, {settlement:payload.proposal_open_contract===1 && !payload.buy && !payload.proposal && !payload.sell,immediateOnly}).catch(error => {
                const cancelled = !dispatched &&
                    String(error?.message || '').includes('Bulk trading stopped before sending this request.');
                done(failure(cancelled ? 'cancelled' : 'dispatch_error', messageFor(error)));
            });
        } else {
            send();
        }
    } catch (error) {
        done(failure('dispatch_error', messageFor(error)));
    }
});
