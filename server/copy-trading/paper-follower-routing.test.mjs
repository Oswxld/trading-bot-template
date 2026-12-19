import {test} from 'node:test';
import assert from 'node:assert/strict';
import {listPaperFollowerCandidates,PAPER_FOLLOWER_CANDIDATES} from './paper-follower-routing.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const now=1797465600000;
const master={accountId:'DOT100',accountType:'demo',contractId:'12345',transactionId:'67890',currency:'USD',purchaseTime:now/1000,brokerContractVerified:true,executionAuthorized:false};
const row={record_id:'11111111-2222-4333-8444-555555555555',account_id:'DOT200',account_type:'demo',master_account_id:'DOT100',currency:'USD',state:'pending',execution_enabled:false,settings_version:1,revision:1,sizing_mode:'fixed',fixed_stake_minor:50,multiplier_minor:null,max_stake_minor:200,max_concurrent:3,stop_loss_minor:1000,take_profit_minor:500};
const options={env,clock:()=>now};
test('selects only tenant-bound candidate metadata and validates saved settings',async()=>{
 const result=await listPaperFollowerCandidates(master,{...options,query:async(sql,v)=>{
  assert.equal(sql,PAPER_FOLLOWER_CANDIDATES);
  assert.deepEqual(v,['DOT100','USD','CR100']);
  assert.match(sql,/c.tenant_role=session_user/);
  assert.doesNotMatch(sql,/credential_envelope/);
  return {rows:[{...row,credential_envelope:'never expose'}]};
 }});
 assert.equal(result.length,1);assert.equal(result[0].settings.fixedStake,'0.50');
 assert.equal(result[0].executionAuthorized,false);assert.equal('credential_envelope' in result[0],false);
 assert.equal(Object.isFrozen(result),true);
});
test('rejects real, unverified, stale and wrong-master events before querying',async()=>{
 for(const change of [{accountType:'real'},{brokerContractVerified:false},{executionAuthorized:true},{accountId:'DOT999'},{purchaseTime:now/1000-31}]){
  await assert.rejects(listPaperFollowerCandidates({...master,...change},{...options,query:()=>assert.fail('unexpected query')}),{code:'PAPER_MASTER_UNVERIFIED'});
 }
});
test('rejects malformed candidate sets including duplicate identity and invalid preferences',async()=>{
 for(const rows of [[{...row,state:'revoked'}],[{...row,account_type:'real'}],[{...row,currency:'EUR'}],[{...row,account_id:'CR100'}],[{...row,max_concurrent:101}],[row,{...row,account_id:'dot200'}]]){
  await assert.rejects(listPaperFollowerCandidates(master,{...options,query:async()=>({rows})}),{code:'PAPER_ROUTING_UNAVAILABLE'});
 }
});
test('empty candidate list is valid; excessive batch fails explicitly; errors are sanitized',async()=>{
 assert.deepEqual(await listPaperFollowerCandidates(master,{...options,query:async()=>({rows:[]})}),[]);
 await assert.rejects(listPaperFollowerCandidates(master,{...options,query:async()=>({rows:Array(101).fill(row)})}),{code:'PAPER_ROUTING_BATCH_EXCEEDED'});
 await assert.rejects(listPaperFollowerCandidates(master,{...options,query:async()=>{throw Error('private fixture');}}),{message:'PAPER_ROUTING_UNAVAILABLE'});
});
