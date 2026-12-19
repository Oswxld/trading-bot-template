import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveSignalMasterRoute,signalPurchaseSlots,prepareSignalMasterPurchase} from '../../src/pages/signals/signal-master-routing.mjs';

function fixture(kind='demo',{master=true,quoteEnabled=true,outcome='confirmed'}={}){
 const accountId=kind==='demo'?'VRTC123':'CR123';
 let token='fixture-token',active=true,identity=true,lookups=0;
 const calls=[];
 const args={enabled:'true',realEnabled:'true',accountId,kind,getSessionToken:()=>token,canSend:()=>active,canReceive:()=>identity,
  fetchAccounts:async t=>{assert.equal(t,token);lookups++;return [{account_id:accountId,account_type:kind,currency:'USD'}];},
  fetcher:async(path,opts)=>{
   const body=JSON.parse(opts.body);calls.push({path,body});
   assert.equal(opts.headers.Authorization,'Bearer fixture-token');
   if(path.endsWith('/role'))return {ok:true,json:async()=>({success:true,enabled:true,executionEnabled:false,accountType:kind,accountId,
    role:master?'master':'follower',manualMasterOrderEnabled:kind==='demo'&&master,manualRealMasterOrderEnabled:kind==='real'&&master,analysisMasterQuoteEnabled:quoteEnabled})};
   if(outcome==='unknown')throw Error('network lost');
   if(outcome==='stale')return {ok:true,json:async()=>({success:false,code:'MASTER_QUOTE_STALE',noPurchaseSent:true,retryAllowed:false,copyExecutionAuthorized:false,
    operationId:body.operationId,accountId,accountType:kind,currency:'USD'})};
   return {ok:true,json:async()=>({success:true,operationId:body.operationId,accountId,accountType:kind,currency:'USD',buyPrice:1,
    contractId:'123',transactionId:'456',purchaseResponseCorrelated:true,brokerContractVerified:true,retryAllowed:false,copyExecutionAuthorized:false})};
  }};
 return {args,calls,get lookups(){return lookups;},stop:()=>{active=false;},switchToken:()=>{token='other-token';},loseIdentity:()=>{identity=false;}};
}
const order=()=>{
 const now=Date.now();
 return {terms:{symbol:'R_100',contractType:'DIGITUNDER',barrier:8,stake:100},
  q:{id:'quote',ask:100,payout:195,at:now},tick:{id:'R_100:fixture',epoch:Math.floor(now/1000),quote:'123.45'}};
};

test('disabled flags and verified non-master routes preserve ordinary request counts',async()=>{
 const f=fixture(),direct=await resolveSignalMasterRoute({...f.args,enabled:undefined,realEnabled:undefined});
 assert.equal(direct.kind,'direct');assert.equal(f.lookups,0);assert.equal(f.calls.length,0);assert.equal(signalPurchaseSlots(direct,2),2);
 const follower=fixture('demo',{master:false}),route=await resolveSignalMasterRoute(follower.args);
 assert.equal(route.kind,'direct');assert.equal(follower.lookups,1);assert.equal(follower.calls.length,1);
 follower.switchToken();assert.equal(route.isCurrent(),false);
 const disabled=fixture('real');
 const other=await resolveSignalMasterRoute({...disabled.args,realEnabled:undefined});
 assert.equal(other.kind,'direct');assert.equal(disabled.lookups,1);assert.equal(disabled.calls.length,0);
});
test('conflicting account type, currency, duplicate account and disabled quote route fail closed',async()=>{
 for(const account of [{account_type:'real',currency:'USD'},{account_type:'demo',currency:'EUR'}]){
  const f=fixture();await assert.rejects(resolveSignalMasterRoute({...f.args,fetchAccounts:async()=>[{...account,account_id:f.args.accountId}]}),/identity mismatch/);
  assert.equal(f.calls.length,0);
 }
 const f=fixture(),a={account_id:f.args.accountId,account_type:'demo',currency:'USD'};
 await assert.rejects(resolveSignalMasterRoute({...f.args,fetchAccounts:async()=>[a,a]}),/identity mismatch/);
 const disabled=fixture('demo',{quoteEnabled:false});await assert.rejects(resolveSignalMasterRoute(disabled.args),/disabled/);
 assert.equal(disabled.calls.length,1);
});
for(const kind of ['demo','real'])test(kind+' master routes exact quote evidence and uses one correlated receipt',async()=>{
 const f=fixture(kind),route=await resolveSignalMasterRoute(f.args),{terms,q,tick}=order();
 assert.equal(signalPurchaseSlots(route,2),4);assert.equal(signalPurchaseSlots(route,1),3);
 let reserved=0;
 const plan=prepareSignalMasterPurchase(route,terms,q,tick,()=>true,()=>{reserved++;return true;});
 assert.equal(f.calls.length,1);assert.equal(reserved,0);
 assert.deepEqual(await plan.send(),{id:'123',price:100});
 const {path,body}=f.calls[1];
 assert.equal(path,kind==='real'?'/api/copy-trading/real-master-order':'/api/copy-trading/manual-master-order');
 assert.equal(body.operationId,plan.operationId);assert.equal(body.accountType,kind);
 assert.deepEqual(body.quote,{ask:1,payout:1.95,quotedAt:q.at,tickEpoch:tick.epoch,spot:123.45});
 assert.deepEqual(body.payload,{buy:'1',price:1,parameters:{amount:1,basis:'stake',contract_type:'DIGITUNDER',currency:'USD',duration:1,duration_unit:'t',underlying_symbol:'R_100',barrier:'8'}});
 await assert.rejects(plan.send());assert.equal(f.calls.length,2);assert.equal(reserved,1);
});
test('stale quote, wrong terms, account change and insufficient capacity send no buy',async()=>{
 const f=fixture(),route=await resolveSignalMasterRoute(f.args),{terms,q,tick}=order();
 assert.throws(()=>prepareSignalMasterPurchase(route,terms,{...q,at:q.at-5000},tick,()=>true,()=>true),e=>e.staleSignal===true);
 assert.throws(()=>prepareSignalMasterPurchase(route,{...terms,stake:200},q,tick,()=>true,()=>true),/verified/);
 const blocked=prepareSignalMasterPurchase(route,terms,q,tick,()=>true,()=>false);
 await assert.rejects(blocked.send(),e=>e.staleSignal===true);
 const stopped=prepareSignalMasterPurchase(route,terms,q,tick,()=>true,()=>true);
 f.stop();await assert.rejects(stopped.send(),e=>e.staleSignal===true);
 assert.equal(f.calls.length,1);
});
test('only exact server stale confirmation is a definitive skip; unknown is never retried',async()=>{
 for(const outcome of ['stale','unknown']){
  const f=fixture('demo',{outcome}),route=await resolveSignalMasterRoute(f.args),{terms,q,tick}=order();
  const plan=prepareSignalMasterPurchase(route,terms,q,tick,()=>true,()=>true);
  await assert.rejects(plan.send(),e=>(e.staleSignal===true)===(outcome==='stale'));
  await assert.rejects(plan.send());assert.equal(f.calls.length,2);
 }
});
