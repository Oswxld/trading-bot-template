import {formatCooldown,describeCapacity} from '../bulk-cooldown';
const ready={minuteLimit:240,minuteUsed:0,hourLimit:12000,hourUsed:0,nextOperationWaitMs:0,backoffRemainingMs:0};
describe('Bulk Trader cooldown display',()=>{
    it('rounds up seconds and supports hourly waits',()=>{
        expect(formatCooldown(57501)).toBe('00:58');
        expect(formatCooldown(3600000)).toBe('01:00:00');
        expect(formatCooldown(0)).toBe('00:00');
    });
    it('distinguishes connectivity, local capacity and broker backoff',()=>{
        expect(describeCapacity(ready,true).ready).toBe(true);
        expect(describeCapacity(ready,false).reason).toBe('connection');
        expect(describeCapacity({...ready,minuteUsed:239,nextOperationWaitMs:58000},true)).toMatchObject({ready:false,reason:'budget',countdown:'00:58'});
        expect(describeCapacity({...ready,backoffRemainingMs:2000},true)).toMatchObject({ready:false,reason:'broker',countdown:'00:02'});
    });
});
