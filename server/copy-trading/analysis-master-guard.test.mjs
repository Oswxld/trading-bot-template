import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveAnalysisPurchaseGuard,ANALYSIS_MASTER_PENDING} from '../../src/features/digit-analyzer/services/analysis-master-guard.mjs';
const accountId='VRTC123';
const role=(name,enabled=name==='master')=>({success:true,enabled:true,executionEnabled:false,accountType:'demo',accountId,role:name,manualMasterOrderEnabled:enabled});
const setup=(response=role('follower'))=>{
 let token='oauth-token',active=true,requests=0;
 const args={enabled:'true',simulated:false,mode:'demo',accountId,getSessionToken:()=>token,canSend:()=>active,
  fetcher:async(path,options)=>{requests++;assert.equal(path,'/api/copy-trading/role');assert.equal(options.headers.Authorization,'Bearer oauth-token');assert.deepEqual(JSON.parse(options.body),{accountId});return {ok:true,json:async()=>response};}};
 return {args,get requests(){return requests;},stop:()=>{active=false;},changeToken:()=>{token='different';}};
};
test('default-off, genuine real and isolated simulations never request copy roles',async()=>{
 for(const change of [{enabled:undefined},{mode:'real'},{simulated:true}]){
  const x=setup();const guard=await resolveAnalysisPurchaseGuard({...x.args,...change});assert.equal(guard(),true);assert.equal(x.requests,0);
 }
});
test('verified follower route remains current only for its original account/session',async()=>{
 for(const action of ['stop','changeToken']){
  const x=setup();const guard=await resolveAnalysisPurchaseGuard(x.args);
  assert.equal(x.requests,1);assert.equal(guard(),true);x[action]();assert.equal(guard(),false);
 }
});
test('verified master is blocked instead of using either purchase route',async()=>{
 const x=setup(role('master'));
 await assert.rejects(resolveAnalysisPurchaseGuard(x.args),e=>e.message===ANALYSIS_MASTER_PENDING);
 assert.equal(x.requests,1);
});
test('disabled master, invalid account or lost role response are blocked',async()=>{
 for(const response of [role('master',false),{...role('follower'),accountId:'VRTC999'},null]){
  const x=setup(response);await assert.rejects(resolveAnalysisPurchaseGuard(x.args),/No purchase sent/);
 }
 const x=setup();await assert.rejects(resolveAnalysisPurchaseGuard({...x.args,fetcher:async()=>{throw Error('offline');}}),/No purchase sent/);
});
test('stop or token switch while the role request is pending blocks arming',async()=>{
 for(const action of ['stop','changeToken']){
  const x=setup();const pending=resolveAnalysisPurchaseGuard({...x.args,fetcher:async()=>{x[action]();return {ok:true,json:async()=>role('follower')};}});
  await assert.rejects(pending,/No purchase sent/);
 }
});

test('enabled real routing verifies the real role and blocks the master when quote routing is disabled',async()=>{
 for(const name of ['follower','master']){
  const x=setup(),id='CR123';
  const args={...x.args,mode:'real',realEnabled:'true',accountId:id,
   fetcher:async(path,options)=>{
    assert.equal(path,'/api/copy-trading/role');assert.deepEqual(JSON.parse(options.body),{accountId:id});
    return {ok:true,json:async()=>({success:true,enabled:true,executionEnabled:false,accountType:'real',accountId:id,role:name,manualRealMasterOrderEnabled:name==='master'})};
   }};
  if(name==='master')await assert.rejects(resolveAnalysisPurchaseGuard(args),/No purchase sent/);
  else{const guard=await resolveAnalysisPurchaseGuard(args);assert.equal(guard(),true);x.changeToken();assert.equal(guard(),false);}
 }
});

test('verified quote master prepares one exact server purchase with fresh tick and never uses the browser buy',async()=>{
 const now=Date.now(),calls=[];
 const tick={id:'R_100:fixture',epoch:Math.floor(now/1000),quote:'123.45'};
 const x=setup();
 const guard=await resolveAnalysisPurchaseGuard({...x.args,readTick:()=>tick,reserveQuoteCapacity:()=>true,fetcher:async(path,opts)=>{
  const body=JSON.parse(opts.body);calls.push({path,body});
  if(path.endsWith('/role'))return {ok:true,json:async()=>({...role('master'),analysisMasterQuoteEnabled:true})};
  return {ok:true,json:async()=>({success:true,operationId:body.operationId,accountId,accountType:'demo',currency:'USD',buyPrice:.5,contractId:'123',transactionId:'456',purchaseResponseCorrelated:true,brokerContractVerified:true,retryAllowed:false,copyExecutionAuthorized:false})};
 }});
 const q={symbol:'R_100',currency:'USD',stake:.5,ask:.5,payout:.95,quotedAt:now,contractType:'DIGITUNDER',barrier:8};
 const plan=guard.prepareQuote(q,tick,()=>true);
 assert.equal(calls.length,1);assert.match(plan.operationId,/^[a-f0-9-]{36}$/);
 assert.deepEqual(await plan.send(),{buy:{contract_id:'123',buy_price:.5}});
 assert.equal(calls[1].path,'/api/copy-trading/manual-master-order');
 assert.deepEqual(calls[1].body.quote,{ask:.5,payout:.95,quotedAt:now,tickEpoch:tick.epoch,spot:123.45});
 assert.equal(calls[1].body.payload.parameters.barrier,'8');
 await assert.rejects(plan.send());assert.equal(calls.length,2);
 assert.throws(()=>guard.prepareQuote({...q,quotedAt:now-5000},tick,()=>true),e=>e.staleSignal===true);
 let cancelled=false;
 const canceled=guard.prepareQuote(q,tick,()=>!cancelled); // guard rechecks before dispatch
 cancelled=true;
 await assert.rejects(canceled.send(),e=>e.staleSignal===true);assert.equal(calls.length,2);
});

test('master wave has distinct operation IDs, at most 10 simultaneous posts, and no queued or duplicate orders',async()=>{
 const now=Date.now(),tick={id:'R_100:wave',epoch:Math.floor(now/1000),quote:'123.45'};
 let observed=tick,reservations=0,budgetAvailable=true;const requests=[],releases=[];
 const x=setup(),guard=await resolveAnalysisPurchaseGuard({...x.args,readTick:()=>observed,reserveQuoteCapacity:()=>{
  if(!budgetAvailable)return false;reservations++;return true;
 },fetcher:async(path,opts)=>{
  if(path.endsWith('/role'))return {ok:true,json:async()=>({...role('master'),analysisMasterQuoteEnabled:true})};
  const body=JSON.parse(opts.body);requests.push(body);
  return new Promise(resolve=>releases.push(()=>resolve({ok:true,json:async()=>({success:true,operationId:body.operationId,accountId,accountType:'demo',currency:'USD',buyPrice:.5,contractId:String(1000+requests.indexOf(body)),transactionId:String(2000+requests.indexOf(body)),purchaseResponseCorrelated:true,brokerContractVerified:true,retryAllowed:false,copyExecutionAuthorized:false})})));
 }});
 const quote={symbol:'R_100',currency:'USD',stake:.5,ask:.5,payout:.95,quotedAt:now,contractType:'DIGITMATCH',barrier:4};
 const plans=Array.from({length:11},()=>guard.prepareQuote(quote,tick,()=>true));
 const sent=plans.slice(0,10).map(plan=>plan.send());
 assert.equal(requests.length,10);assert.equal(reservations,10);
 assert.equal(new Set(requests.map(r=>r.operationId)).size,10);
 assert.ok(requests.every(r=>r.quote.tickEpoch===tick.epoch&&r.quote.spot===123.45));
 await assert.rejects(plans[10].send(),e=>e.staleSignal===true);
 assert.equal(requests.length,10);
 releases.splice(0).forEach(release=>release());const receipts=await Promise.all(sent);
 assert.equal(new Set(receipts.map(r=>r.buy.contract_id)).size,10);
 await assert.rejects(plans[0].send());await assert.rejects(plans[10].send());
 assert.equal(requests.length,10);assert.equal(reservations,10);
 budgetAvailable=false;
 await assert.rejects(guard.prepareQuote(quote,tick,()=>true).send(),e=>e.overUnderCooldown===true);
 assert.equal(requests.length,10);
 budgetAvailable=true;
 const stale=guard.prepareQuote(quote,tick,()=>true);
 observed={...tick,id:'R_100:next',epoch:tick.epoch+1};
 await assert.rejects(stale.send(),e=>e.staleSignal===true);assert.equal(reservations,10);
 // A new authorized wave may use a fresh tick; no old request is replayed.
 const next=guard.prepareQuote({...quote,quotedAt:Date.now()},observed,()=>true).send();
 assert.equal(requests.length,11);assert.equal(reservations,11);
 releases.splice(0).forEach(release=>release());
 await next;
});

test('quote master cannot arm without live tick reader and shared budget reservation',async()=>{
 const x=setup({...role('master'),analysisMasterQuoteEnabled:true});
 for(const extra of [{readTick:()=>null},{reserveQuoteCapacity:()=>true},{}])
  await assert.rejects(resolveAnalysisPurchaseGuard({...x.args,...extra}),/No purchase sent/);
});
