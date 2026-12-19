/** @jest-environment node */
import {createCustomPublicFeed} from '../../custom-trader/public-tick-feed';
import {createCustomAnalysisWindow,CUSTOM_SAMPLE_SIZE} from '../../custom-trader/market-analysis-model';

const liveTest=process.env.RUN_MANUAL_LIVE_PROBE==='1'?it:it.skip;
function bounded(promise,ms,label){
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label)),ms);})]).finally(()=>clearTimeout(timer));
}
liveTest('Manual Trader public feed loads authentic history and fresh ticks for default and switched market',async()=>{
    // Exact public transport and rolling analysis used by ManualMarketDigits
    // via useCustomMarketPreview. No credentials, account access, quotes or buys.
    for(const market of ['R_100','1HZ100V']){
        const analysis=createCustomAnalysisWindow();
        const received=[];
        let resolveTicks;
        const freshTicks=new Promise(resolve=>{resolveTicks=resolve;});
        const feed=createCustomPublicFeed(market,tick=>{
            if(tick.symbol!==market||Math.abs(Date.now()-tick.epoch*1000)>10000)return;
            if(!analysis.receive(tick))return;
            received.push(tick);
            if(received.length>=2)resolveTicks();
        },{timeoutMs:20000});
        const started=Date.now();
        try{
            await feed.start();
            const history=await bounded(feed.history(CUSTOM_SAMPLE_SIZE),25000,'Public history timed out for '+market);
            expect(history.subscription).toBeUndefined();
            expect(history.history.prices).toHaveLength(CUSTOM_SAMPLE_SIZE);
            expect(history.history.times).toHaveLength(CUSTOM_SAMPLE_SIZE);
            analysis.hydrate(history);
            await bounded(freshTicks,25000,'Two distinct fresh ticks did not arrive for '+market);
            const state=analysis.snapshot('Live');
            expect(state.sampleCount).toBe(CUSTOM_SAMPLE_SIZE);
            expect(state.counts).toHaveLength(10);
            expect(state.counts.reduce((a,b)=>a+b,0)).toBe(CUSTOM_SAMPLE_SIZE);
            expect(state.even+state.odd).toBe(CUSTOM_SAMPLE_SIZE);
            expect(state.lastDigit).toBe(Number(state.currentPrice.slice(-1)));
            expect(received.every(tick=>tick.symbol===market&&Number.isInteger(tick.pip_size))).toBe(true);
            console.log('[MANUAL LIVE]',market,'history:',state.sampleCount,'fresh ticks:',received.length,'latest:',state.currentPrice,'digit:',state.lastDigit,'elapsed ms:',Date.now()-started);
        }finally{feed.close();}
        const stopped=received.length;
        await new Promise(resolve=>setTimeout(resolve,2200));
        expect(received).toHaveLength(stopped);
        console.log('[MANUAL LIVE]',market,'feed closed; no post-close ticks');
    }
},150000);
