import { createCustomPublicFeed } from '../public-tick-feed';
import PublicMarketDataClient from '../../../features/digit-analyzer/services/public-market-data-client';

const socket = () => ({
    readyState: 0, sent: [], onopen: null, onmessage: null, onclose: null, onerror: null,
    send(body) { this.sent.push(JSON.parse(body)); },
    close() { this.readyState = 3; },
    open() { this.readyState = 1; this.onopen?.(); },
    reply(body) { this.onmessage?.({data: JSON.stringify(body)}); },
});
const flush = async () => { for(let i=0;i<12;i++) await Promise.resolve(); };
const make = (callback, timeoutMs = 1000) => {
    const ws = socket();
    const client = new PublicMarketDataClient({socketFactory: () => ws});
    return {ws, feed: createCustomPublicFeed('R_100', callback, {client, timeoutMs})};
};
const replyTick = (ws, subscription, reqId, symbol='R_100') => ws.reply({
    msg_type:'tick', req_id:reqId, subscription:{id:subscription},
    tick:{symbol,epoch:1770000000,quote:123.45,pip_size:3},
});
test('Run owns one public subscription and retains broker quote precision', async () => {
    const seen = jest.fn();
    const {ws,feed}=make(seen);
    try {
        const first=feed.start();
        expect(feed.start()).toBe(first);
        ws.open(); await flush();
        expect(ws.sent).toEqual([{ticks:'R_100',subscribe:1,req_id:1}]);
        replyTick(ws,'unrelated',undefined);
        expect(seen).not.toHaveBeenCalled();
        replyTick(ws,'owned',1);
        await first;
        expect(seen).toHaveBeenCalledWith({symbol:'R_100',epoch:1770000000,quote:'123.450',pip_size:3});
        replyTick(ws,'other',undefined);
        replyTick(ws,'owned',undefined,'R_50');
        expect(seen).toHaveBeenCalledTimes(1);
        feed.close();
        replyTick(ws,'owned',undefined);
        expect(seen).toHaveBeenCalledTimes(1);
        expect(ws.readyState).toBe(3);
    } finally {feed.close();}
});
test('Stopping before acknowledgment closes only the public connection and suppresses late data', async () => {
    const seen=jest.fn();const {ws,feed}=make(seen);
    const pending=feed.start();const rejected=expect(pending).rejects.toThrow();
    ws.open();await flush();feed.close();
    replyTick(ws,'owned',1);await rejected;
    expect(seen).not.toHaveBeenCalled();
    expect(ws.readyState).toBe(3);
});
test('A stalled opening is bounded, closes the owned socket and allows a new attempt', async () => {
    jest.useFakeTimers();
    const seen=jest.fn();const {ws,feed}=make(seen,50);
    try {
        const pending=expect(feed.start()).rejects.toThrow('timed out');
        jest.advanceTimersByTime(51);await pending;
        expect(ws.readyState).toBe(3);
        expect(seen).not.toHaveBeenCalled();
        const retry=make(seen);
        const started=retry.feed.start();retry.ws.open();await flush();
        replyTick(retry.ws,'new',1);await started;
        expect(seen).toHaveBeenCalledTimes(1);
        retry.feed.close();
    } finally {feed.close();jest.useRealTimers();}
});
