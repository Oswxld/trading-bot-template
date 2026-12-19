import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analysisBatchCapacity,analysisMasterBatchError,ANALYSIS_MASTER_WAVE_MAX,ANALYSIS_MASTER_ORDER_REQUESTS,ANALYSIS_MASTER_SERVER_REQUESTS,waveSize,slots} from '../../src/features/digit-analyzer/services/next-digit-session.mjs';
import {availablePurchaseSlots,hasPurchaseSlot} from '../../src/features/digit-analyzer/services/over-under-session.js';
const budget=remaining=>n=>n<=remaining?0:1000;

test('master wave counts browser quote plus all external master requests without changing normal 36-pair capacity',()=>{
 assert.equal(analysisBatchCapacity(2000,budget(72)),36);
 assert.equal(analysisBatchCapacity(2000,budget(72),true),ANALYSIS_MASTER_WAVE_MAX);
 assert.equal(analysisBatchCapacity(2000,budget(15),true),3);
 assert.equal(analysisBatchCapacity(2000,budget(3),true),0);
 assert.equal(ANALYSIS_MASTER_ORDER_REQUESTS,1+ANALYSIS_MASTER_SERVER_REQUESTS);
 assert.equal(analysisBatchCapacity(2,budget(72),true),2);
});

test('same-tick master limit is explicit; larger continuous batches and ordinary modes remain allowed',()=>{
 const base={master:true,bulk:true,batchExecution:'same-tick',batchSize:50,limit:50};
 assert.match(analysisMasterBatchError(base),/up to 10.*Continuous/);
 for(const changes of [{master:false},{bulk:false},{batchExecution:'continuous'},{batchSize:10},{limit:10}])
  assert.equal(analysisMasterBatchError({...base,...changes}),'');
});

test('Matches/Differs continuous batches can consume multiple waves instead of truncating the requested batch',()=>{
 const run={running:true,busy:false,bulk:true,execution:'concurrent',cap:25,limit:23,purchased:0,pending:0,open:new Map(),balance:100,brokerBalance:100,stake:1,profit:0,stopLoss:100,takeProfit:null,lossLimit:0,losses:0};
 const batch={requested:23,attempted:0,confirmed:0,closed:false,choice:{contractType:'DIGITMATCH',digit:4}};
 const counts=[];
 while(batch.attempted<batch.requested){
  const count=analysisBatchCapacity(waveSize(run,batch),budget(72),true);assert.ok(count>0);
  counts.push(count);run.pending=count;assert.equal(waveSize(run,batch),0);
  batch.attempted+=count;
  for(let i=0;i<count;i++){run.pending--;run.purchased++;batch.confirmed++;run.balance--;run.brokerBalance--;}
 }
 assert.deepEqual(counts,[10,10,3]);assert.equal(batch.confirmed,23);assert.equal(slots(run),0);
});

test('Over/Under continuous master batches obey remaining slots, funds and confirmed trade limit across waves',()=>{
 const run={bulk:true,execution:'concurrent',maxConcurrent:8,open:new Map(),pending:0,reserved:0,balance:100,brokerBalance:100,stake:1,limit:23,purchased:0};
 const counts=[];
 while(run.purchased<23){
  const count=analysisBatchCapacity(availablePurchaseSlots(run),budget(72),true);assert.ok(count>0);counts.push(count);
  run.pending=count;run.reserved=count;
  assert.equal(availablePurchaseSlots(run),0);
  run.pending=0;run.reserved=0;run.purchased+=count;run.balance-=count;run.brokerBalance-=count;
 }
 assert.deepEqual(counts,[8,8,7]);assert.equal(availablePurchaseSlots(run),0);
 const concurrent={...run,bulk:false,busy:false,limit:50,open:new Map([['1',{price:1}]])};
 assert.equal(hasPurchaseSlot(concurrent),true);
 assert.equal(hasPurchaseSlot({...concurrent,maxConcurrent:1}),false);
 assert.equal(hasPurchaseSlot({...concurrent,execution:'sequential'}),false);
});

test('off-socket reservation charges shared browser meter, protects settlement headroom and never sends a broker frame',async()=>{
 const meter=await import('../../src/services/trading-request-budget.js?analysis-master-reservation');
 const frames=[];
 const socket={send:raw=>frames.push(JSON.parse(raw))},api={connection:socket};
 meter.trackTradingSocket(socket);
 // One browser quote, followed by its maximum three external requests.
 socket.send(JSON.stringify({proposal:1}));
 assert.equal(meter.reserveExternalTradingRequests(api,ANALYSIS_MASTER_SERVER_REQUESTS),true);
 assert.equal(meter.tradingBudgetSnapshot().minuteUsed,4);
 assert.equal(frames.length,1);
 for(let i=4;i<70;i++)socket.send(JSON.stringify({proposal:1}));
 assert.equal(meter.reserveExternalTradingRequests(api,3),false);
 assert.equal(meter.tradingBudgetSnapshot().minuteUsed,70);
 assert.equal(meter.tradingCapacityWaitMs(meter.TRADING_SOFT_LIMITS.minute,1),0);
 assert.equal(meter.reserveExternalTradingRequests(api,2),true);
 assert.equal(meter.tradingBudgetSnapshot().minuteUsed,72);
 assert.equal(meter.reserveExternalTradingRequests(api,1),false);
 assert.equal(frames.length,67);
 const saved=socket.send;socket.send=()=>{};
 assert.throws(()=>meter.reserveExternalTradingRequests(api,1),/replaced/);
 socket.send=saved;
});
