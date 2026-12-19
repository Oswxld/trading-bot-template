import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planDerivPaperBatches,DERIV_BULK_ACCOUNT_LIMIT} from './deriv-batch-planner.mjs';
const intent=(n,stake='0.50')=>({state:'paper_recorded',paperOnly:true,executionAuthorized:false,riskReserved:false,websiteOriginVerified:false,fullParametersVerified:false,accountType:'demo',accountId:'DOT'+(1000+n),intentId:n.toString(16).padStart(64,'0'),recordId:'11111111-2222-4333-8444-'+String(n).padStart(12,'0'),settingsRevision:1,masterContractId:'12345',masterTransactionId:'67890',currency:'USD',stake,terms:{contractType:'DIGITOVER',market:'R_100',basis:'stake',duration:1,durationUnit:'t',barrier:'4'}});
test('groups different follower stakes into independent homogeneous batches',()=>{
 const result=planDerivPaperBatches([intent(1),intent(2,'1.25'),intent(3)]);
 assert.equal(result.accountCount,3);assert.equal(result.batches.length,2);
 assert.deepEqual(result.batches.map(b=>[b.stake,b.members.length]),[['0.50',2],['1.25',1]]);
 assert.equal(result.executionAuthorized,false);
 assert.ok(result.batches.every(b=>b.paperOnly&&!b.executionAuthorized&&!b.riskReserved));
});
test('splits homogeneous batches at the documented 100-account boundary without dropping members',()=>{
 const result=planDerivPaperBatches(Array.from({length:251},(_,i)=>intent(i+1)));
 assert.equal(DERIV_BULK_ACCOUNT_LIMIT,100);
 assert.deepEqual(result.batches.map(b=>b.members.length),[100,100,51]);
 assert.equal(new Set(result.batches.flatMap(b=>b.members.map(m=>m.accountId))).size,251);
});
test('rejects mixed master events, currency, terms, real accounts and duplicate accounts',()=>{
 for(const other of [{...intent(2),masterContractId:'12346'},{...intent(2),masterTransactionId:'67891'},{...intent(2),currency:'EUR'},{...intent(2),terms:{...intent(2).terms,barrier:'5'}},{...intent(2),accountType:'real'},{...intent(2),accountId:'dot1001'},{...intent(2),intentId:intent(1).intentId}]){
  assert.throws(()=>planDerivPaperBatches([intent(1),other]),{code:'DERIV_PAPER_BATCH_INVALID'});
 }
});
test('rejects unrecorded, unauthorized-shaped or unsupported plans',()=>{
 for(const change of [{state:'paper_planned'},{executionAuthorized:true},{riskReserved:true},{stake:'0.00'},{stake:'1e1'},{accountId:'DOT123_ADMIN_TEST'},{terms:{...intent(1).terms,barrier:'9'}},{terms:{...intent(1).terms,token:'fixture'}}]){
  assert.throws(()=>planDerivPaperBatches([{...intent(1),...change}]),{code:'DERIV_PAPER_BATCH_INVALID'});
 }
});
test('returns immutable metadata only, without passing through arbitrary fields',()=>{
 const result=planDerivPaperBatches([{...intent(1),pat:'secret-fixture',token:'secret-fixture'}]);
 assert.equal(JSON.stringify(result).includes('secret-fixture'),false);
 assert.ok(Object.isFrozen(result.batches[0].members[0]));
 assert.deepEqual(planDerivPaperBatches([]).batches,[]);
});
