import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changePaperSessionControl,PAPER_CONTROL_INSERT} from './paper-session-control.mjs';
const input={sessionId:'22222222-2222-4333-8444-555555555555',recordId:'11111111-2222-4333-8444-555555555555',accountId:'DOT200',action:'pause',expectedRevision:1,simulated:true};
const row={session_id:input.sessionId,revision:2,action:'pause',state:'paused',changed_at:'2026-12-17T00:00:00Z',simulated:true,execution_authorized:false};
test('writes exact session, account, revision and action with inert receipt',async()=>{
 const result=await changePaperSessionControl(input,{query:async(sql,values)=>{
  assert.equal(sql,PAPER_CONTROL_INSERT);
  assert.deepEqual(values,[input.sessionId,2,'pause',input.recordId,'DOT200']);
  return {rows:[row]};
 }});
 assert.equal(result.state,'paused');assert.equal(result.executionAuthorized,false);assert.ok(Object.isFrozen(result));
});
test('rejects invalid action, revision and nonsimulated input before storage',async()=>{
 for(const change of [{action:'activate-real'},{expectedRevision:-1},{expectedRevision:2147483647},{simulated:false},{accountId:'DOT200_ADMIN_TEST'}]){
  await assert.rejects(changePaperSessionControl({...input,...change},{query:()=>assert.fail('unexpected write')}),{code:'PAPER_CONTROL_INVALID'});
 }
});
test('uncertain or conflicting receipt is not automatically retried',async()=>{
 for(const rows of [[],[{...row,revision:3}],[{...row,execution_authorized:true}],[{...row,state:'active'}]]){
  let calls=0;
  await assert.rejects(changePaperSessionControl(input,{query:async()=>{calls++;return {rows};}}),{code:'PAPER_CONTROL_OUTCOME_UNKNOWN'});
  assert.equal(calls,1);
 }
});
