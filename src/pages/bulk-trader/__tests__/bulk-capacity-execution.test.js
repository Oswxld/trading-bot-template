import { operationCapacity, runCapacityBatches, countOutstanding, entryTickStats } from '../bulk-capacity-execution';

const budget={minuteLimit:240,minuteUsed:0,hourLimit:12000,hourUsed:0,backoffRemainingMs:0};
const cfg={batchMode:'single',batchSize:20,maxTrades:2000,maxOpen:50};
const common={shouldContinue:()=>true,getOpenCount:()=>0,getBudget:()=>budget,verifyFunds:async()=>({allowed:true})};
describe('capacity-driven Bulk Trader scheduling (mock execution only)',()=>{
    it('derives concurrency from available requests and open slots',()=>{
        expect(operationCapacity(budget,0,2000,2000)).toBe(120);
        expect(operationCapacity({...budget,purchaseMinuteLimit:72},0,2000,2000,1)).toBe(72);
        expect(operationCapacity(budget,7,10,100)).toBe(3);
        expect(operationCapacity({...budget,minuteUsed:239},0,20,20)).toBe(0);
        expect(operationCapacity({...budget,backoffRemainingMs:1},0,20,20)).toBe(0);
        expect(countOutstanding([{status:'open'},{status:'buying'},{status:'unconfirmed'},{status:'won'}])).toBe(3);
    });
    it('attempts a full 2,000-operation session with a final partial batch',async()=>{
        const ids=[];
        const r=await runCapacityBatches({...common,config:{...cfg,batchMode:'continuous',batchSize:60,maxOpen:80},
            execute:async(i)=>{ids.push(i);return true;}});
        expect(r).toMatchObject({completed:2000,confirmed:2000,batches:34,peakInFlight:60});
        expect(new Set(ids).size).toBe(2000);
    });
    it('does not launch a second single batch and respects open slots',async()=>{
        const r=await runCapacityBatches({...common,config:{...cfg,batchSize:17,maxOpen:7},execute:async()=>true});
        expect(r).toMatchObject({completed:17,batches:1,peakInFlight:7});
    });
    it('pauses when open slots are full and never dispatches on insufficient funds',async()=>{
        let open=3;
        const r=await runCapacityBatches({...common,config:{...cfg,batchSize:5,maxOpen:3},
            getOpenCount:()=>open,wait:async()=>{open=0;},execute:async()=>true});
        expect(r.completed).toBe(5);
        const execute=jest.fn();
        const failed=await runCapacityBatches({...common,config:cfg,verifyFunds:async()=>({allowed:false,message:'Funds'}),execute});
        expect(failed.reason).toBe('Funds');expect(execute).not.toHaveBeenCalled();
    });
    it('does not repeat an entirely rejected continuous batch',async()=>{
        const r=await runCapacityBatches({...common,config:{...cfg,batchMode:'continuous',batchSize:3,maxTrades:10},execute:async()=>false});
        expect(r.completed).toBe(3);expect(r.reason).toMatch(/No purchases confirmed/);
    });
    it('honors stop before further operations and reports actual broker entry timestamps only',async()=>{
        let stopped=false;
        const r=await runCapacityBatches({...common,config:{...cfg,maxOpen:5},
            shouldContinue:()=>!stopped,execute:async()=>{stopped=true;return true;}});
        expect(r.confirmed).toBe(1);expect(r.started).toBe(5);expect(r.notDispatched).toBe(4);
        expect(entryTickStats([{sessionId:'s',contractId:'1',batchNumber:1,entryTickTime:2},
            {sessionId:'s',contractId:'2',batchNumber:1,entryTickTime:2},
            {sessionId:'s',contractId:'3',batchNumber:2,entryTickTime:2}], 's')).toMatchObject({known:3,largest:2});
    });
    it('resumes the remaining eligible operations when cooldown clears without replaying earlier indexes', async()=>{
        const ids=[];let backingOff=false;let waits=0;
        const result=await runCapacityBatches({...common,
            config:{...cfg,batchSize:4,maxOpen:2},
            getBudget:()=>({...budget,backoffRemainingMs:backingOff?1000:0}),
            wait:async()=>{waits++;backingOff=false;},
            execute:async i=>{ids.push(i);if(i===1)backingOff=true;return true;}
        });
        expect(result.completed).toBe(4);
        expect(ids).toEqual([0,1,2,3]);expect(waits).toBe(1);
    });
    it('closes a manual 50-order click after the immediately eligible 20, even if capacity later returns',async()=>{
        const execute=jest.fn(async()=>true),wait=jest.fn();
        let open=30;
        const r=await runCapacityBatches({...common,oneShot:true,config:{...cfg,batchSize:50,maxOpen:50},
            getOpenCount:()=>open,wait,execute:async i=>{open=0;return execute(i);}});
        expect(r).toMatchObject({total:50,confirmed:20,completed:20,notDispatched:30,batches:1});
        expect(execute).toHaveBeenCalledTimes(20);expect(wait).not.toHaveBeenCalled();
    });
    it('does not queue a manual click with no current API capacity',async()=>{
        const execute=jest.fn(),wait=jest.fn();
        const r=await runCapacityBatches({...common,oneShot:true,config:cfg,
            getBudget:()=>({...budget,backoffRemainingMs:1000}),wait,execute});
        expect(r).toMatchObject({total:20,confirmed:0,notDispatched:20});
        expect(execute).not.toHaveBeenCalled();expect(wait).not.toHaveBeenCalled();
    });
    it('does not resume after Stop during a capacity wait',async()=>{
        let running=true;const execute=jest.fn();
        const r=await runCapacityBatches({...common,config:cfg,shouldContinue:()=>running,
            getBudget:()=>({...budget,backoffRemainingMs:1000}),
            wait:async()=>{running=false;},execute});
        expect(r.started).toBe(0);expect(execute).not.toHaveBeenCalled();
    });

});
