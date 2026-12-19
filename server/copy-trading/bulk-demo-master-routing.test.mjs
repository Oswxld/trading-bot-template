import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BULK_DEMO_MASTER_MAX_WAVE,BULK_MASTER_MAX_WAVE,blocksAnotherBulkBatch,validateBulkPurchaseRoute,prepareBulkRoutedPurchase} from '../../src/pages/bulk-trader/bulk-master-routing.mjs';
import {resolveManualPurchaseRoute} from '../../src/pages/manual-trader/manual-master-transport.mjs';
import {runCapacityBatches} from '../../src/pages/bulk-trader/bulk-capacity-execution.js';
const payload={buy:'1',price:.5,parameters:{contract_type:'DIGITMATCH'}};
const uuid='11111111-2222-4333-8444-555555555555';
test('routed server purchase has one persisted operation ID and never calls the direct transport',async()=>{
 let attempts=0;
 const prepared=prepareBulkRoutedPurchase({route:{kind:'server',isCurrent:()=>true,prepare:(p,id)=>{
  assert.deepEqual(p,payload);assert.equal(id,uuid);
  return async()=>{attempts++;throw Error('unknown receipt');};
 }},payload,createOperationId:()=>uuid,directBuy:()=>assert.fail('direct fallback')});
 assert.equal(prepared.operationId,uuid);
 assert.equal(attempts,0);
 await assert.rejects(prepared.send(),/unknown receipt/);
 await assert.rejects(prepared.send(),/could not be confirmed/);
 assert.equal(attempts,1);
});
test('invalid routes are blocked; verified follower and default-off direct path remain available',async()=>{
 for(const r of [null,{kind:'server',isCurrent:()=>false},{kind:'server',isCurrent:()=>true},{kind:'direct',isCurrent:()=>false}]){
  assert.throws(()=>validateBulkPurchaseRoute(r),/No purchase sent/);
 }
 assert.throws(()=>prepareBulkRoutedPurchase({route:null,payload,directBuy:()=>assert.fail()}));
 assert.throws(()=>prepareBulkRoutedPurchase({route:{kind:'server',isCurrent:()=>true,prepare:()=>undefined},payload,directBuy:()=>assert.fail()}));
 for(const route of [undefined,{kind:'direct',isCurrent:()=>true}]){
  const p=prepareBulkRoutedPurchase({route,payload,directBuy:async()=> 'direct'});
  assert.equal(await p.send(),'direct');assert.equal(p.operationId,undefined);
 }
});
test('ambiguous server records block further batches even if flags later turn off',()=>{
 assert.equal(blocksAnotherBulkBatch([{status:'unconfirmed',operationId:uuid}]),true);
 assert.equal(blocksAnotherBulkBatch([{status:'buying',operationId:uuid}]),true);
 assert.equal(blocksAnotherBulkBatch([{status:'unconfirmed'}]),false);
 assert.equal(blocksAnotherBulkBatch([{status:'unconfirmed'}],true),true);
 assert.equal(blocksAnotherBulkBatch([{status:'open',operationId:uuid}],true),false);
});
test('one-shot server batch applies wave limit, balances and capacity without queuing excess',async()=>{
 const config={batchMode:'single',batchSize:50,maxTrades:50,maxOpen:50};
 const budget={minuteLimit:240,minuteUsed:0,hourLimit:12000,hourUsed:0,backoffRemainingMs:0};
 for(const [maxWaveSize,expected] of [[BULK_DEMO_MASTER_MAX_WAVE,10],[undefined,50]]){
  const sent=[];
  const result=await runCapacityBatches({config,oneShot:true,maxWaveSize,requestsPerOperation:1,
   shouldContinue:()=>true,getOpenCount:()=>0,getBudget:()=>budget,verifyFunds:async n=>{assert.equal(n,expected);return {allowed:true};},
   wait:()=>assert.fail('one-shot orders must not queue'),execute:async i=>{sent.push(i);return true;}});
  assert.equal(sent.length,expected);assert.equal(result.confirmed,expected);assert.equal(result.notDispatched,50-expected);
 }
});

test('real bulk master sends each prepared digit order to the real endpoint, never the demo or browser transport',async()=>{
 const accountId='CR100',requests=[];
 const fullPayload={buy:'1',price:0.5,parameters:{contract_type:'DIGITUNDER',amount:0.5,basis:'stake',currency:'USD',duration:1,duration_unit:'t',barrier:'8',underlying_symbol:'R_100'}};
 const route=await resolveManualPurchaseRoute({accountId,mode:'real',getSessionToken:()=> 'fixture-token',canSend:()=>true,
  fetcher:async(path,options)=>{
   const body=JSON.parse(options.body);requests.push({path,body});
   if(path.endsWith('/role'))return Response.json({success:true,enabled:true,executionEnabled:false,accountType:'real',
    accountId,role:'master',manualRealMasterOrderEnabled:true});
   assert.equal(path,'/api/copy-trading/real-master-order');
   return Response.json({success:true,accountType:'real',accountId,operationId:body.operationId,currency:'USD',
    buyPrice:body.payload.price,contractId:'123',transactionId:'456',purchaseResponseCorrelated:true,
    brokerContractVerified:true,retryAllowed:false,copyExecutionAuthorized:false});
  }});
 const p=prepareBulkRoutedPurchase({route,payload:fullPayload,createOperationId:()=>uuid,directBuy:()=>assert.fail('direct fallback')});
 assert.equal(p.operationId,uuid);
 assert.equal(requests.length,1);
 assert.deepEqual(await p.send(),{buy:{contract_id:'123',buy_price:0.5}});
 assert.deepEqual(requests[1].body,{accountId,accountType:'real',operationId:uuid,simulated:false,payload:fullPayload});
 await assert.rejects(p.send());
 assert.equal(requests.length,2);
 assert.equal(BULK_MASTER_MAX_WAVE,BULK_DEMO_MASTER_MAX_WAVE);
});
