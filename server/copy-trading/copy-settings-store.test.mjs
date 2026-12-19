import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFollowerSettings,saveFollowerSettings,COPY_SETTINGS_READ,COPY_SETTINGS_INSERT,COPY_SETTINGS_UPDATE} from './copy-settings-store.mjs';
const id={recordId:'11111111-2222-4333-8444-555555555555',accountId:'DOT200',accountType:'demo',currency:'USD'};
const args={...id,accessToken:'fixture-only'};
const settings={mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'2.00',maxConcurrent:3,stopLoss:'10.00',takeProfit:'5.00'};
const row={record_id:id.recordId,currency:'USD',settings_version:1,revision:1,sizing_mode:'fixed',fixed_stake_minor:50,multiplier_minor:null,max_stake_minor:200,max_concurrent:3,stop_loss_minor:1000,take_profit_minor:500,updated_at:'2026-12-17T00:00:00Z'};
const fetcher=async()=>Response.json({data:[{account_id:id.accountId,account_type:id.accountType,currency:'USD'}]});
test('reads only the verified pending enrollment and normalizes decimal settings',async()=>{
 const result=await readFollowerSettings(args,{fetcher,query:async(sql,v)=>{
  assert.equal(sql,COPY_SETTINGS_READ);assert.deepEqual(v,[id.recordId,id.accountId,id.accountType,'USD']);return {rows:[row]};
 }});
 assert.deepEqual(result.settings,settings);assert.equal(result.executionAuthorized,false);
 assert.equal('accessToken' in result,false);
});
test('initial save and revision update bind all values, never overwrite on stale revision',async()=>{
 for(const revision of [0,1]){
  const result=await saveFollowerSettings({...args,expectedRevision:revision,settings},{fetcher,query:async(sql,v)=>{
   assert.equal(sql,revision?COPY_SETTINGS_UPDATE:COPY_SETTINGS_INSERT);
   assert.deepEqual(v,[id.recordId,id.accountId,id.accountType,'USD','fixed',50,null,200,3,1000,500,...(revision?[revision]:[])]);
   return {rows:[{...row,revision:revision+1}]};
  }});
  assert.equal(result.revision,revision+1);assert.equal(result.executionAuthorized,false);
 }
 await assert.rejects(saveFollowerSettings({...args,expectedRevision:1,settings},{fetcher,query:async()=>({rows:[]})}),{code:'SETTINGS_CONFLICT'});
});
test('rejects invalid settings, wrong currency or membership before database access',async()=>{
 const query=()=>assert.fail('unexpected query');
 await assert.rejects(saveFollowerSettings({...args,expectedRevision:0,settings:{...settings,maxConcurrent:101}},{fetcher,query}),{code:'INVALID_COPY_SETTINGS'});
 await assert.rejects(saveFollowerSettings({...args,currency:'EUR',expectedRevision:0,settings},{fetcher,query}),{code:'SETTINGS_CURRENCY_MISMATCH'});
 await assert.rejects(readFollowerSettings(args,{fetcher:async()=>Response.json({data:[]}),query}),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
});
test('empty or stale enrollment and ambiguous results fail closed',async()=>{
 await assert.rejects(readFollowerSettings(args,{fetcher,query:async()=>({rows:[]})}),{code:'SETTINGS_ENROLLMENT_UNAVAILABLE'});
 await assert.rejects(saveFollowerSettings({...args,expectedRevision:0,settings},{fetcher,query:async()=>({rows:[{...row,fixed_stake_minor:60}]})}),{code:'SETTINGS_OUTCOME_UNKNOWN'});
 await assert.rejects(saveFollowerSettings({...args,expectedRevision:0,settings},{fetcher,query:async()=>{throw Error(args.accessToken);}}),{message:'SETTINGS_OUTCOME_UNKNOWN'});
});
