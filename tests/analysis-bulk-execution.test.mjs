import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareDistinctQuotes,newBatchStats,recordBatchConfirmation,recordBatchSettlement,finalizeBatch,bulkSummary} from '../src/features/digit-analyzer/services/bulk-execution.mjs';
const b=()=>({requested:10,attempted:0,pending:0,confirmed:0,settled:0,profit:0,closed:false,unknown:0,finalized:false,exitGroups:new Map()});
test('ten proposals start together and remain distinct',async()=>{
 let n=0;const releases=[];
 const pending=prepareDistinctQuotes({count:10,canPrepare:()=>true,requestQuote:()=>new Promise(resolve=>{const id=String(++n);releases.push(()=>resolve({id}));})});
 assert.equal(n,10);releases.forEach(fn=>fn());const quotes=await pending;assert.equal(quotes.length,10);assert.equal(new Set(quotes.map(q=>q.id)).size,10);
});
test('duplicate proposals are not reused, safe skips never become purchases',async()=>{
 let n=0;const quotes=await prepareDistinctQuotes({count:10,canPrepare:()=>true,requestQuote:async()=>{if(++n===3)throw Object.assign(Error('stale'),{staleSignal:true});return {id:'same'};},isSafeSkip:e=>e.staleSignal});assert.equal(quotes.length,1);
});
test('cancelled preparation does not return dispatchable proposals',async()=>{
 let allowed=true;await assert.rejects(prepareDistinctQuotes({count:1,canPrepare:()=>allowed,requestQuote:async()=>{allowed=false;return {id:'q'};}}),{staleSignal:true});
});
test('batch totals reflect confirmations, not attempts, and complete once',()=>{
 const s=newBatchStats(),batch=b();batch.attempted=10;for(let i=0;i<3;i++)recordBatchConfirmation(s,batch);assert.equal(s.executed,1);assert.equal(s.completed,0);
 batch.closed=true;recordBatchSettlement(s,batch,{profit:3,exitTickTime:100});assert.equal(finalizeBatch(s,batch),false);
 recordBatchSettlement(s,batch,{profit:3,exitTickTime:100});recordBatchSettlement(s,batch,{profit:-5,exitTickTime:101});
 assert.equal(finalizeBatch(s,batch),true);assert.equal(finalizeBatch(s,batch),false);assert.equal(s.profitable,1);assert.equal(s.largestExitGroup,2);assert.equal(s.knownExitTimes,3);
});
test('empty or uncertain batches do not produce a completed outcome',()=>{
 const s=newBatchStats(),batch=b();batch.closed=true;assert.equal(finalizeBatch(s,batch),false);recordBatchConfirmation(s,batch);batch.unknown=1;assert.equal(finalizeBatch(s,batch),false);assert.equal(s.completed,0);assert.equal(bulkSummary({bulk:true,batch,batchStats:s}).batchStats.executed,1);
});
test('profit classification includes break-even, losses and missing exit times',()=>{
 const s=newBatchStats();for(const profit of [0,-5]){const batch=b();recordBatchConfirmation(s,batch);batch.closed=true;recordBatchSettlement(s,batch,{profit,exitTickTime:null});assert.equal(finalizeBatch(s,batch),true);}assert.equal(s.completed,2);assert.equal(s.breakEven,1);assert.equal(s.unprofitable,1);assert.equal(s.largestExitGroup,0);
});
