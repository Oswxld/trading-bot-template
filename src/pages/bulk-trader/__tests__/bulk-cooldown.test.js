import {formatCooldown,describeCapacity,capacityStatus} from '../bulk-cooldown';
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

describe('Cooldown source labels',()=>{
    it('identifies the reported 92/240 and 177/12000 example as API backoff, not our cap',()=>{
        const state=describeCapacity({...ready,minuteUsed:92,hourUsed:177,backoffRemainingMs:19000,nextOperationWaitMs:19000},true);
        expect(state).toMatchObject({reason:'broker',countdown:'00:19',remaining:148});
        expect(capacityStatus(state,false,'').title).toBe('Broker cooldown');
        expect(capacityStatus(state,false,'').detail).toContain('internal request allowance is not exhausted');
    });
    it.each([[239,100,'minute'],[0,11999,'hourly'],[240,12000,'minute and hourly']])('identifies local budget exhaustion (%s/min, %s/hour)',(minuteUsed,hourUsed,window)=>{
        const state=describeCapacity({...ready,minuteUsed,hourUsed,nextOperationWaitMs:30000},true);
        expect(capacityStatus(state,true,'').title).toBe('Internal cooldown');
        expect(capacityStatus(state,true,'').detail).toContain('Internal '+window+' request budget');
    });
    it('reports both causes when active and keeps the longer countdown',()=>{
        const state=describeCapacity({...ready,minuteUsed:240,backoffRemainingMs:19000,nextOperationWaitMs:45000},true);
        expect(state).toMatchObject({reason:'both',countdown:'00:45',brokerCountdown:'00:19'});
        expect(capacityStatus(state,true,'').title).toBe('Broker + internal cooldown');
        expect(capacityStatus(state,true,'').detail).toContain('backoff 00:19');
    });
    it('does not mislabel a simulator error as a genuine Deriv error',()=>{
        const state=describeCapacity({...ready,backoffRemainingMs:1000},true);
        const display=capacityStatus(state,false,'',true);
        expect(display.title).toBe('Simulated API cooldown');
        expect(display.detail).not.toContain('Deriv');
    });
    it('keeps connection and contract-slot waits separate',()=>{
        expect(capacityStatus(describeCapacity(ready,false),true,'open').title).toBe('API connection unavailable');
        expect(capacityStatus(describeCapacity(ready,true),true,'open').title).toBe('Waiting for open contracts');
        expect(capacityStatus(describeCapacity(ready,true),false,'').title).toBe('API Ready');
    });
});
