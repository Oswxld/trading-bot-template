import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareDerivBulkFixture} from './deriv-bulk-request-fixture.mjs';
import {planDerivPaperBatches} from './deriv-batch-planner.mjs';
import {inspectDerivBulkFixture} from './deriv-bulk-response.mjs';
const intent=(n,terms={})=>({state:'paper_recorded',paperOnly:true,executionAuthorized:false,riskReserved:false,websiteOriginVerified:false,fullParametersVerified:false,accountType:'demo',accountId:'DOT'+(1000+n),intentId:n.toString(16).padStart(64,'0'),recordId:'11111111-2222-4333-8444-'+String(n).padStart(12,'0'),settingsRevision:1,masterContractId:'12345',masterTransactionId:'67890',currency:'USD',stake:'0.50',terms:{contractType:'DIGITOVER',market:'R_100',basis:'stake',duration:1,durationUnit:'t',barrier:'4',...terms}});
const batch=planDerivPaperBatches([intent(1),intent(2)]).batches[0];
test('prepares only schema-shaped offline request with generated placeholders',()=>{
 const f=prepareDerivBulkFixture(batch);
 assert.equal(f.fixtureOnly,true);assert.equal(f.executionAuthorized,false);
 assert.equal(f.contractParametersVerified,false);assert.equal('url' in f,false);
 assert.deepEqual(f.request.headers,{'Deriv-App-ID':'NOT_A_REAL_APP_ID_FIXTURE','Content-Type':'application/json'});
 assert.deepEqual(f.request.body.contract_parameters,{contract_type:'DIGITOVER',underlying_symbol:'R_100',basis:'stake',amount:0.5,currency:'USD',duration:1,duration_unit:'t',barrier:'4'});
 assert.deepEqual(f.request.body.accounts,[{account_id:'DOT1001',token:'NOT_A_REAL_PAT_FIXTURE_1'},{account_id:'DOT1002',token:'NOT_A_REAL_PAT_FIXTURE_2'}]);
 assert.ok(Object.isFrozen(f.request.body.accounts[0]));
});
test('rejects duplicates, malformed members, oversized batches and nonpaper inputs',()=>{
 for(const b of [{...batch,accountType:'real'},{...batch,executionAuthorized:true},{...batch,stake:'0.00'},{...batch,members:[batch.members[0],batch.members[0]]},{...batch,members:Array(2)},{...batch,members:Array(101).fill(batch.members[0])},{...batch,members:[{...batch.members[0],accountId:'D'.repeat(65)}]},{...batch,members:[{...batch.members[0],token:'secret-fixture'}]}]){
  assert.throws(()=>prepareDerivBulkFixture(b),{code:'BULK_REQUEST_FIXTURE_INVALID'});
 }
});
test('supports 100-member batch and omits barrier for parity contracts',()=>{
 const intents=Array.from({length:100},(_,i)=>{
  const item=intent(i+1,{contractType:'DIGITODD'});
  delete item.terms.barrier;
  return item;
 });
 const f=prepareDerivBulkFixture(planDerivPaperBatches(intents).batches[0]);
 assert.equal(f.request.body.accounts.length,100);
 assert.equal(Object.hasOwn(f.request.body.contract_parameters,'barrier'),false);
 assert.equal(new Set(f.request.body.accounts.map(a=>a.token)).size,100);
});
test('offline round-trip preserves per-account failure and unknown handling',()=>{
 const f=prepareDerivBulkFixture(batch);
 const rows=[{account_id:f.request.body.accounts[1].account_id,error:{code:'fixture',message:'denied'}},{account_id:f.request.body.accounts[0].account_id,contract_id:123,transaction_id:456,buy_price:f.request.body.contract_parameters.amount}];
 const result=inspectDerivBulkFixture(batch,{httpStatus:200,body:{data:{transactions:rows},meta:{endpoint:'/contracts/bulk-purchase/demo',method:'POST',timing:10}}});
 assert.equal(result.reportedSuccess,1);assert.equal(result.reportedFailure,1);assert.equal(result.unknown,0);
 assert.equal(result.retryAllowed,false);
});
