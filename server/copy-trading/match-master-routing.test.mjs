import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareMasterEntry,confirmedBuyPayout} from './master-entry.mjs';
import {resolveVerifiedUsdMasterRoute} from '../../src/pages/manual-trader/manual-master-transport.mjs';
import {prepareMatchMasterRound,matchPurchaseSlots} from '../../src/pages/match-hunter/match-master-routing.mjs';

const tick={id:'R_100:fixture',epoch:1800000000,quote:'123.45'};
const ids=['11111111-2222-4333-8444-555555555555','11111111-2222-4333-8444-555555555556','11111111-2222-4333-8444-555555555557'];
function fixture(kind='demo',outcome='success'){
 const accountId=kind==='demo'?'DOT100':'CR100',requests=[];let active=true,token='fixture-token',requestsReserved=0,i=0,lookups=0;
 const opts={enabled:'true',realEnabled:'true',kind,accountId,getSessionToken:()=>token,canSend:()=>active,canReceive:()=>true,
  fetchAccounts:async()=>{lookups++;return [{account_id:accountId,account_type:kind,currency:'USD'}];},
  fetcher:async(path,options)=>{
   const body=JSON.parse(options.body);requests.push({path,body});
   if(path.endsWith('/role'))return Response.json({success:true,enabled:true,executionEnabled:false,role:'master',accountId,accountType:kind,
    manualMasterOrderEnabled:kind==='demo',manualRealMasterOrderEnabled:kind==='real'});
   if(outcome==='unknown')throw Error('lost reply');
   const base={operationId:body.operationId,accountId,accountType:kind,currency:'USD',retryAllowed:false,copyExecutionAuthorized:false};
   if(outcome==='stale')return Response.json({...base,success:false,code:'MASTER_ENTRY_STALE',noPurchaseSent:true});
   const n=Number(body.payload.parameters.barrier);
   return Response.json({...base,success:true,purchaseResponseCorrelated:true,brokerContractVerified:true,contractId:String(100+n),transactionId:String(200+n),
    buyPrice:.5,...(outcome==='missing-payout'?{}:{buyPayout:4.5})});
  }};
 return {opts,requests,get lookups(){return lookups;},get reserved(){return requestsReserved;},stop:()=>{active=false;},changeToken:()=>{token='different';},
  plan:async(overrides={})=>prepareMatchMasterRound({route:await resolveVerifiedUsdMasterRoute(opts),symbol:'R_100',digits:[1,2,3],stake:50,tick,allowed:()=>active,
   reserve:n=>{requestsReserved+=n;return true;},createId:()=>ids[i++],...overrides})};
}
test('entry deadline is exact, bounded by market cadence and cannot accompany other contract types',()=>{
 let now=tick.epoch*1000;
 const p={parameters:{contract_type:'DIGITMATCH',duration:1,duration_unit:'t',underlying_symbol:'R_100',currency:'USD'}};
 const guard=prepareMasterEntry({tickEpoch:tick.epoch},p,()=>now);
 assert.equal(guard.fresh(),true);now+=1999;assert.equal(guard.fresh(),true);now++;assert.equal(guard.fresh(),false);
 now=tick.epoch*1000+1000;
 assert.equal(prepareMasterEntry({tickEpoch:tick.epoch},{parameters:{...p.parameters,underlying_symbol:'1HZ100V'}},()=>now).fresh(),false);
 assert.throws(()=>prepareMasterEntry({tickEpoch:tick.epoch},{parameters:{...p.parameters,contract_type:'CALL'}}),/INVALID/);
 assert.throws(()=>prepareMasterEntry({tickEpoch:tick.epoch,deadline:now+10000},p),/INVALID/);
});
test('only authenticated correlated payout value is returned; missing or malformed payouts are omitted',()=>{
 assert.deepEqual(confirmedBuyPayout({buy:{payout:'4.50'}},.5),{buyPayout:4.5});
 for(const raw of [undefined,null,true,.4,'abc',4.555,Infinity])assert.deepEqual(confirmedBuyPayout({buy:{payout:raw}},.5),{});
});
for(const kind of ['demo','real'])test(kind+' master prepares three operations, reserves six requests and returns actual receipts',async()=>{
 const f=fixture(kind),plan=await f.plan();
 assert.equal(f.requests.length,1);assert.equal(f.lookups,1);assert.equal(f.reserved,0);
 assert.deepEqual(plan.orders.map(o=>o.operationId),ids);
 plan.start();assert.equal(f.reserved,6);
 const receipts=await Promise.all(plan.orders.map(o=>o.send()));
 assert.deepEqual(receipts,[{id:'101',price:50,payout:450},{id:'102',price:50,payout:450},{id:'103',price:50,payout:450}]);
 for(const [i,{path,body}] of f.requests.slice(1).entries()){
  assert.equal(path,kind==='real'?'/api/copy-trading/real-master-order':'/api/copy-trading/manual-master-order');
  assert.equal(body.operationId,ids[i]);assert.deepEqual(body.entry,{tickEpoch:tick.epoch});
  assert.equal(body.payload.parameters.barrier,String(i+1));assert.equal(body.payload.parameters.amount,.5);
 }
 await assert.rejects(plan.orders[0].send());assert.throws(()=>plan.start());assert.equal(f.requests.length,4);
});
test('default-off and non-enabled verified account modes keep direct path',async()=>{
 const f=fixture('real');
 const route=await resolveVerifiedUsdMasterRoute({...f.opts,realEnabled:undefined});
 assert.equal(route.kind,'direct');assert.equal(f.requests.length,0);assert.equal(matchPurchaseSlots(route,3),3);
 assert.equal(prepareMatchMasterRound({route}),null);
 const disabled=await resolveVerifiedUsdMasterRoute({...f.opts,enabled:undefined,realEnabled:undefined});assert.equal(disabled.kind,'direct');assert.equal(f.lookups,1);
 const wrong=fixture();await assert.rejects(resolveVerifiedUsdMasterRoute({...wrong.opts,fetchAccounts:async()=>[{account_id:'DOT100',account_type:'real',currency:'USD'}]}),/identity mismatch/);
});
test('denied reservation or stopped account sends no order',async()=>{
 for(const action of ['budget','stop']){
  const f=fixture(),plan=await f.plan({reserve:()=>false});
  if(action==='stop')f.stop();
  assert.throws(()=>plan.start(),e=>e.staleSignal===true);
  await assert.rejects(plan.orders[0].send(),e=>e.staleSignal===true);
  assert.equal(f.requests.length,1);
 }
});
test('stale, unknown and missing-payout responses never fall back or retry; known ID survives missing payout',async()=>{
 for(const outcome of ['stale','unknown','missing-payout']){
  const f=fixture('real',outcome),plan=await f.plan();plan.start();
  await assert.rejects(plan.orders[0].send(),e=>outcome==='missing-payout'?e.contractId==='101':(e.staleSignal===true)===(outcome==='stale'));
  await assert.rejects(plan.orders[0].send());assert.equal(f.requests.length,2);
 }
});
