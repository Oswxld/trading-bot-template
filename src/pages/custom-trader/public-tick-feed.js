import PublicMarketDataClient from '../../features/digit-analyzer/services/public-market-data-client';
import { LiveTickStream } from '../../features/digit-analyzer/services/live-tick-stream';

const OPEN_TIMEOUT_MS = 12000;

// One isolated read-only connection per attempt. Closing the owned socket
// clears any ambiguous subscription without affecting account/settlement traffic.
export function createCustomPublicFeed(symbol, onTick, {
    client = new PublicMarketDataClient(), timeoutMs = OPEN_TIMEOUT_MS,
} = {}) {
    const stream = new LiveTickStream(client);
    let closed = false;
    let starting;
    const close = () => {
        if (closed) return;
        closed = true;
        client.dispose();
        void stream.dispose();
    };
    const start = () => {
        if (closed) return Promise.reject(new Error('Market feed closed'));
        if (starting) return starting;
        let timer;
        const open = async () => {
            await client.connect();
            if (closed) throw Error('Market feed closed');
            await stream.subscribe(symbol, tick => {
                if (closed) return;
                const precision = tick.quote.split('.')[1]?.length || 0;
                onTick({ symbol, epoch: tick.epoch, quote: tick.quote, pip_size: precision });
            });
            if (closed) throw Error('Market feed closed');
        };
        starting = Promise.race([
            open(),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(Error('Live market connection timed out')), timeoutMs);
            }),
        ]).catch(error => { close(); throw error; }).finally(() => clearTimeout(timer));
        return starting;
    };
    const history = async count => {
        if (closed || client.getState() !== 'live') throw Error('Market feed not connected');
        const response = await client.request({ticks_history:symbol,count,end:'latest',style:'ticks'});
        if (closed) throw Error('Market feed closed');
        if (response.subscription) { close(); throw Error('Unexpected history subscription'); }
        return response;
    };
    return { start, close, history };
}
