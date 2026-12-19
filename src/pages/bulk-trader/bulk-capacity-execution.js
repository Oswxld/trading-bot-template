// Capacity-driven scheduling. No fixed purchase pipeline or per-operation pacing.
export function operationCapacity(budget,openCount,maxOpen,remaining,requestsPerOperation=2){
    if(!Number.isSafeInteger(openCount)||openCount<0||!Number.isSafeInteger(maxOpen)||maxOpen<1||!Number.isSafeInteger(remaining)||remaining<1)return 0;
    if(!budget||budget.backoffRemainingMs>0)return 0;
    const minute=(budget.purchaseMinuteLimit??budget.minuteLimit)-budget.minuteUsed,hour=(budget.purchaseHourLimit??budget.hourLimit)-budget.hourUsed;
    if(!Number.isFinite(minute)||!Number.isFinite(hour))return 0;
    // Direct purchases use one request; quote-based execution uses two.
    if(![1,2].includes(requestsPerOperation))return 0;
    return Math.max(0,Math.min(remaining,maxOpen-openCount,Math.floor(Math.min(minute,hour)/requestsPerOperation)));
}

export function sessionTarget(config){
    return config.batchMode==='continuous'?config.maxTrades:Math.min(config.batchSize,config.maxTrades);
}

export function countOutstanding(rows){
    return rows.filter(row=>['open','buying','quoting','unconfirmed'].includes(row.status)).length;
}

export function entryTickStats(rows,sessionId){
    const groups=new Map();let known=0;
    for(const row of rows){
        if(row.sessionId!==sessionId||!row.contractId||!Number.isSafeInteger(row.entryTickTime)||row.entryTickTime<=0)continue;
        known++;const key=row.batchNumber+':'+row.entryTickTime;groups.set(key,(groups.get(key)||0)+1);
    }
    return {known,largest:Math.max(0,...groups.values()),groups:groups.size};
}

export async function runCapacityBatches({config,shouldContinue,getOpenCount,getBudget,verifyFunds,execute,onProgress=()=>{},onWait=()=>{},onBatch=()=>{},onBeforeBatch=()=>{},now=Date.now,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),openWaitMs=120000,requestsPerOperation=2,oneShot=false,maxWaveSize=2000}){
    const total=sessionTarget(config);
    if(!Number.isInteger(total)||total<1||total>2000||!Number.isInteger(config.batchSize)||config.batchSize<1||config.batchSize>2000||!Number.isInteger(config.maxOpen)||config.maxOpen<1||config.maxOpen>2000||!Number.isInteger(maxWaveSize)||maxWaveSize<1||maxWaveSize>2000)throw Error('Invalid session dispatch limits.');
    let started=0,completed=0,active=0,peakInFlight=0,batches=0,confirmed=0,notDispatched=0,reason='',fatal=null;
    const startedAt=now();
    const report=()=>onProgress({total,started,completed,active,peakInFlight,batches,confirmed});
    // Standalone manual execution: sample current capacity once, then send
    // at most one wave. Unsent orders expire with this click, never refill.
    if(oneShot){
        let size=shouldContinue()?operationCapacity(getBudget(),getOpenCount(),config.maxOpen,Math.min(total,config.batchSize,maxWaveSize),requestsPerOperation):0;
        if(size>0){
            const funds=await verifyFunds(size);
            if(!funds?.allowed)reason=funds?.message||'Could not verify available funds.';
            size=reason||!shouldContinue()?0:Math.min(size,operationCapacity(getBudget(),getOpenCount(),config.maxOpen,size,requestsPerOperation));
        }
        if(size>0){
            onBeforeBatch({batchNumber:1,quantity:size});
            started=size;active=size;peakInFlight=size;report();
            const results=await Promise.allSettled(Array.from({length:size},(_,i)=>(async()=>{
                try{
                    if(fatal||!shouldContinue()){notDispatched++;return;}
                    if(await execute(i,1)===true)confirmed++;
                }catch(error){fatal=error;throw error;}
                finally{active--;completed++;report();}
            })()));
            if(fatal||results.some(result=>result.status==='rejected'))throw fatal||Error('Dispatch failed.');
            batches=1;onBatch({batchNumber:1,confirmed,completed});report();
        }
        notDispatched+=total-started;
        return {total,started,completed,active,peakInFlight,batches,confirmed,notDispatched,reason,elapsedMs:now()-startedAt};
    }
    while(started<total&&shouldContinue()){
        const batchNumber=batches+1,batchEnd=Math.min(total,started+config.batchSize);
        let batchConfirmed=0,blockedSince=null;
        onBeforeBatch({batchNumber,quantity:batchEnd-started});
        while(started<batchEnd&&shouldContinue()){
            const open=getOpenCount(),budget=getBudget();
            let size=operationCapacity(budget,open,config.maxOpen,Math.min(batchEnd-started,maxWaveSize),requestsPerOperation);
            if(size===0){
                const waitingOpen=open>=config.maxOpen;
                if(waitingOpen){
                    if(blockedSince===null)blockedSince=now();
                    if(now()-blockedSince>=openWaitMs){reason='Open contract limit did not clear; reconcile outstanding contracts.';break;}
                }else blockedSince=null;
                onWait(waitingOpen?'open':'capacity');
                await wait(200);
                continue;
            }
            blockedSince=null;
            // All prior operations have confirmed/rejected before a new wave.
            // Verify actual funds before reserving the next group of purchases.
            const funds=await verifyFunds(size);
            if(!shouldContinue())break;
            if(!funds?.allowed){reason=funds?.message||'Could not verify available funds.';break;}
            size=Math.min(size,operationCapacity(getBudget(),getOpenCount(),config.maxOpen,batchEnd-started,requestsPerOperation));
            if(size===0)continue;
            const first=started;
            started+=size;active=size;peakInFlight=Math.max(peakInFlight,active);report();
            const results=await Promise.allSettled(Array.from({length:size},(_,offset)=>(async()=>{
                try{
                    if(fatal||!shouldContinue()){notDispatched++;return;}
                    const result=await execute(first+offset,batchNumber);
                    if(result===true){confirmed++;batchConfirmed++;}
                }catch(error){fatal=error;throw error;}
                finally{active--;completed++;report();}
            })()));
            if(fatal||results.some(result=>result.status==='rejected'))throw fatal||Error('Dispatch failed.');
        }
        if(reason||!shouldContinue()||started<batchEnd)break;
        batches++;onBatch({batchNumber,confirmed:batchConfirmed,completed:batchEnd});report();
        // Do not repeat a completely rejected batch unattended.
        if(config.batchMode==='continuous'&&batchConfirmed===0&&started<total){reason='No purchases confirmed in the last batch; continuous execution stopped.';break;}
    }
    return {total,started,completed,active,peakInFlight,batches,confirmed,notDispatched,reason,elapsedMs:now()-startedAt};
}
