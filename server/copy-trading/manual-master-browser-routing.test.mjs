import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requiresManualMasterRoute,resolveManualPurchaseRoute} from '../../src/pages/manual-trader/manual-master-transport.mjs';
const accountId='DOT100',operationId='11111111-2222-4333-8444-555555555555';
const payload={buy:'1',price:.5,parameters:{amount:.5,basis:'stake',currency:'USD',contract_type:'DIGITOVER',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}};
const role={success:true,enabled:true,executionEnabled:false,accountId,accountType:'demo',role:'master',manualMasterOrderEnabled:true};
const receipt={success:true,accountId,accountType:'demo',operationId,currency:'USD',buyPrice:.5,contractId:'123',transactionId:'456',purchaseResponseCorrelated:true,brokerContractVerified:true,retryAllowed:false,copyExecutionAuthorized:false};
function fixture({roleResponse=role,purchaseResponse=receipt,purchaseError=false}={}){
 const calls=[];let token='fixture-token',eligible=true;
 const fetcher=async(path,options)=>{
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');
  assert.equal(options.headers.Authorization,'Bearer fixture-token');
  calls.push({path,body:JSON.parse(options.body)});
  if(path.endsWith('/role'))return Response.json(roleResponse);
  assert.equal(path,'/api/copy-trading/manual-master-order');
  if(purchaseError)throw Error('fixture secret');
  return Response.json(purchaseResponse);
 };
 return {calls,resolve:()=>resolveManualPurchaseRoute({accountId,getSessionToken:()=>token,canSend:()=>eligible,fetcher}),invalidate:()=>{token='other-token';eligible=false;}};
}
test('routing changes only opted-in genuine demo sessions',()=>{
 for(const enabled of ['true','false',undefined])for(const simulated of [true,false])for(const mode of ['real','demo','unavailable'])
  assert.equal(requiresManualMasterRoute({enabled,simulated,mode}),enabled==='true'&&!simulated&&mode==='demo');
});
test('fresh follower uses direct route; disabled/mismatched/missing master role blocks',async()=>{
 const f=fixture({roleResponse:{...role,role:'follower',manualMasterOrderEnabled:false}});
 assert.equal((await f.resolve()).kind,'direct');assert.equal(f.calls.length,1);
 for(const response of [{...role,manualMasterOrderEnabled:false},{...role,accountId:'DOT999'},{...role,accountType:'real'},{...role,enabled:false},{...role,executionEnabled:true},{...role,role:'follower'},{}]){
  const x=fixture({roleResponse:response});
  await assert.rejects(x.resolve(),/No purchase sent/);assert.equal(x.calls.length,1);
 }
});
test('server route preserves exact UUID/payload and returns only correlated purchase data',async()=>{
 const f=fixture(),route=await f.resolve();
 assert.equal(route.kind,'server');
 const buy=route.prepare(payload,operationId);
 assert.equal(f.calls.length,1);
 assert.deepEqual(await buy(),{buy:{contract_id:'123',buy_price:.5}});
 assert.deepEqual(f.calls[1].body,{accountId,accountType:'demo',simulated:false,operationId,payload});
 await assert.rejects(buy(),/could not be confirmed/);
 assert.equal(f.calls.length,2);
});
test('unsupported terms and session change fail before purchase; ambiguous response cannot retry',async()=>{
 const f=fixture(),route=await f.resolve();
 for(const p of [{...payload,parameters:{...payload.parameters,contract_type:'CALL'}},{...payload,parameters:{...payload.parameters,duration:11}},{...payload,parameters:{...payload.parameters,barrier:'9'}}])
  assert.throws(()=>route.prepare(p,operationId),/supports digit and barrier-free Rise\/Fall orders/);
 const buy=route.prepare(payload,operationId);f.invalidate();await assert.rejects(buy());assert.equal(f.calls.length,1);
 for(const opts of [{purchaseError:true},{purchaseResponse:{...receipt,operationId:'different'}},{purchaseResponse:{...receipt,retryAllowed:true}},{purchaseResponse:{...receipt,buyPrice:.6}},{purchaseResponse:{...receipt,accountId:'DOT999'}},{purchaseResponse:{success:false}}]){
  const x=fixture(opts),invoke=(await x.resolve()).prepare(payload,operationId);
  await assert.rejects(invoke(),/Server purchase could not be confirmed/);await assert.rejects(invoke());assert.equal(x.calls.length,2);
 }
});

test('an in-flight automated buy can be acknowledged after stop but not after identity loss',async()=>{
 for(const identityLost of [false,true]){
  let running=true,identity=true,resolveReply;
  const route=await resolveManualPurchaseRoute({accountId,getSessionToken:()=> 'fixture-token',canSend:()=>running&&identity,canReceive:()=>identity,
   fetcher:async path=>path.endsWith('/role')?Response.json(role):new Promise(resolve=>{resolveReply=resolve;})});
  const buy=route.prepare(payload,operationId);
  const pending=buy();
  running=false;if(identityLost)identity=false;
  resolveReply(Response.json(receipt));
  if(identityLost)await assert.rejects(pending,/could not be confirmed/);
  else assert.deepEqual(await pending,{buy:{contract_id:'123',buy_price:.5}});
  await assert.rejects(buy());
 }
});

test('shared bot purchase reporting obtains the real numeric contract and transaction IDs without changing ordinary receipts',async()=>{
 const f=fixture(),route=await f.resolve();
 assert.deepEqual(await route.prepare(payload,operationId,undefined,{botReceipt:true})(),{buy:{contract_id:123,transaction_id:456,buy_price:.5}});
 assert.deepEqual(f.calls[1].body,{accountId,accountType:'demo',simulated:false,operationId,payload});
});

test('browser transport admits barrier-free Rise/Fall without changing the original terms',async()=>{
 for(const contract_type of ['CALL','PUT']){
  const f=fixture(),route=await f.resolve();
  const {barrier,...parameters}=payload.parameters;
  const order={...payload,parameters:{...parameters,contract_type,duration:5}};
  assert.deepEqual(await route.prepare(order,operationId)(),{buy:{contract_id:'123',buy_price:.5}});
  assert.deepEqual(f.calls[1].body.payload,order);
  assert.throws(()=>route.prepare({...order,parameters:{...order.parameters,barrier:'123.45'}},operationId));
 }
});
