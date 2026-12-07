import { eligibleWave, pairedCapacity, validBulkSettings, isSameTickMarket, safeRateRejection, cooldownDelay, waitForFreshDispatchTick } from '../bulk-session-policy';
const base={remaining:2000,cap:2000,open:0,balance:1000,stake:0.5,profit:0,stopLoss:1000,openExposure:0};
describe('AlphaPips standalone bulk session policy',()=>{
    it('permits more than five eligible slots and derives dispatch capacity from requests',()=>{
        expect(eligibleWave(base)).toBe(2000);
        expect(pairedCapacity(2000,n=>n<=72?0:1)).toBe(36);
        expect(pairedCapacity(2000,n=>n<=18?0:1)).toBe(9);
        expect(pairedCapacity(2000,()=>1)).toBe(0);
    });
    it('reserves open and pending slots, funds and downside exposure',()=>{
        expect(eligibleWave({...base,cap:20,open:12,pending:2,balance:100})).toBe(6);
        expect(eligibleWave({...base,balance:2,pending:1})).toBe(3);
        expect(eligibleWave({...base,stopLoss:10,profit:-7,openExposure:2})).toBe(2);
    });
    it('validates 2000-trade settings, rejects unsafe settings and limits same-tick markets',()=>{
        const s={limit:2000,batchSize:2000,cap:2000,stake:0.5,stopLoss:10,takeProfit:null,execution:'concurrent',mode:'same-tick',repetition:'repeat'};
        expect(validBulkSettings(s)).toBe(true);
        expect(validBulkSettings({...s,batchSize:2001})).toBe(false);
        expect(validBulkSettings({...s,stopLoss:0.1})).toBe(false);
        expect(isSameTickMarket('R_100')).toBe(true);
        expect(isSameTickMarket('1HZ100V')).toBe(false);
    });
    it('never retries an ambiguous buy merely because its error mentions throttling',()=>{
        const rate=()=>true;
        expect(safeRateRejection({bulkRequest:{kind:'api_rejected',dispatched:true}},'buy',rate)).toBe(true);
        expect(safeRateRejection({bulkRequest:{kind:'timeout',dispatched:true}},'buy',rate)).toBe(false);
        expect(cooldownDelay(1)).toBe(60000);
        expect(cooldownDelay(10)).toBe(300000);
    });
    it('arms a fresh tick after preparation and rejects expired quotes',async()=>{
        let now=1000,tick={key:'R_100:1',symbol:'R_100',epoch:1,receivedAt:1000};
        const options={readTick:()=>tick,canWait:()=>true,symbol:'R_100',quotes:[{quotedAt:1000}],now:()=>now,
            wait:async ms=>{now+=ms;if(now>=1020)tick={key:'R_100:2',symbol:'R_100',epoch:2,receivedAt:now};}};
        expect((await waitForFreshDispatchTick(options)).key).toBe('R_100:2');
        now=5000;
        expect(await waitForFreshDispatchTick(options)).toBeNull();
    });
});
