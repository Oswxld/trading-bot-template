import {test} from 'node:test';
import assert from 'node:assert/strict';
import {revokePendingFollower,PENDING_ENROLLMENT_REVOKE} from './follower-revocation.mjs';
const args={accountId:'DOT789',accountType:'demo',recordId:'11111111-2222-4333-8444-555555555555',accessToken:'fixture-oauth'};
const row={record_id:args.recordId,account_id:args.accountId,account_type:'demo',state:'revoked',revoked_at:'2026-12-17T00:00:00Z',execution_enabled:false,credential_removed:true};
const fetcher=async()=>Response.json({data:[{account_id:args.accountId,account_type:'demo',status:'closed'}]});
test('revokes exact record after fresh ownership check even without active trading permission',async()=>{
 const result=await revokePendingFollower(args,{fetcher,query:async(sql,values)=>{
  assert.equal(sql,PENDING_ENROLLMENT_REVOKE);assert.deepEqual(values,[args.recordId,args.accountId,args.accountType]);
  return {rows:[row]};
 }});
 assert.equal(result.state,'revoked');assert.equal(result.credentialStored,false);assert.equal(result.brokerTokenRevoked,false);assert.equal(result.executionAuthorized,false);
});
test('wrong account, mode, duplicate membership, or expired login never reaches database',async()=>{
 for(const data of [[],[{account_id:args.accountId,account_type:'real'}],Array(2).fill({account_id:args.accountId,account_type:'demo'})]){
  await assert.rejects(revokePendingFollower(args,{fetcher:async()=>Response.json({data}),query:()=>assert.fail('unexpected query')}),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 }
 await assert.rejects(revokePendingFollower(args,{fetcher:async()=>new Response(null,{status:401}),query:()=>assert.fail('unexpected query')}),{code:'GENUINE_SESSION_REQUIRED'});
});
test('already absent or stale record is not claimed as revoked; unknown outcomes fail closed',async()=>{
 const absent=await revokePendingFollower(args,{fetcher,query:async()=>({rows:[]})});
 assert.equal(absent.state,'not_pending');assert.equal(absent.executionAuthorized,false);
 assert.equal('credentialStored' in absent,false);
 for(const result of [{rows:[{...row,credential_removed:false}]},{rows:[{...row,execution_enabled:true}]}]){
  await assert.rejects(revokePendingFollower(args,{fetcher,query:async()=>result}),{code:'REVOCATION_OUTCOME_UNKNOWN'});
 }
 await assert.rejects(revokePendingFollower(args,{fetcher,query:async()=>{throw Error(args.accessToken);}}),{message:'REVOCATION_OUTCOME_UNKNOWN'});
});
