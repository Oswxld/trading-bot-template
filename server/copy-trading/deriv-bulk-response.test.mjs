import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectDerivBulkFixture} from './deriv-bulk-response.mjs';
const batch={paperOnly:true,executionAuthorized:false,riskReserved:false,accountType:'demo',stake:'0.50',members:[{accountId:'DOT200',intentId:'a'.repeat(64)},{accountId:'DOT300',intentId:'b'.repeat(64)}]};
const success={account_id:'DOT200',contract_id:123,transaction_id:456,buy_price:0.5};
const failure={account_id:'DOT300',error:{code:'fixture-secret',message:'private-token-fixture'}};
const envelope=rows=>({data:{transactions:rows},meta:{endpoint:'/contracts/bulk-purchase/demo',method:'POST',timing:12}});
const inspect=(rows,httpStatus=200)=>inspectDerivBulkFixture(batch,{httpStatus,body:envelope(rows)});
test('maps unordered per-account results and strips raw error data',()=>{
 const result=inspect([failure,success]);
 assert.equal(result.reportedSuccess,1);assert.equal(result.reportedFailure,1);assert.equal(result.unknown,0);
 assert.equal(result.outcomes[0].contractId,'123');assert.equal(result.outcomes[1].state,'reported_failure');
 assert.equal(result.retryAllowed,false);assert.equal(result.executionAuthorized,false);
 assert.equal(JSON.stringify(result).includes('fixture-secret'),false);
 assert.equal(JSON.stringify(result).includes('private-token-fixture'),false);
});
test('missing and malformed account results cannot count as purchases',()=>{
 assert.equal(inspect([success]).outcomes[1].reason,'MISSING_ACCOUNT_RESULT');
 for(const row of [{...success,buy_price:0.6},{...success,contract_id:Number.MAX_SAFE_INTEGER+1},{...success,transaction_id:null},{...success,error:{code:'x',message:'y'}},{...failure,error:{code:'x'}}]){
  const result=inspect([row]);assert.equal(result.reportedSuccess,0);assert.equal(result.unknown,2);
 }
});
test('unexpected accounts and duplicate identifiers invalidate the response',()=>{
 for(const row of [{...success,account_id:'DOT999'},{...success,account_id:'DOT300'},{...success,account_id:'DOT300',contract_id:124}]){
  const result=inspect([success,row]);assert.equal(result.unknown,2);assert.equal(result.reportedSuccess,0);
 }
 const result=inspect([failure,{...failure,error:{code:'x',message:'y'}}]);
 assert.equal(result.unknown,2);
});
test('HTTP errors and invalid response envelopes stay unknown without retries',()=>{
 for(const status of [400,401,429,502,503,undefined]){
  const result=inspectDerivBulkFixture(batch,{httpStatus:status,body:envelope([success])});
  assert.equal(result.unknown,2);assert.equal(result.retryAllowed,false);
 }
 for(const body of [{transactions:[success]},{...envelope([success]),meta:{method:'GET'}},{...envelope([success]),errors:[]},envelope(Array(101).fill(success))]){
  assert.equal(inspectDerivBulkFixture(batch,{httpStatus:200,body}).unknown,2);
 }
});
test('rejects nonpaper batch, duplicate member identities and invalid account size',()=>{
 for(const b of [{...batch,accountType:'real'},{...batch,executionAuthorized:true},{...batch,members:[batch.members[0],batch.members[0]]},{...batch,members:[]},{...batch,members:[{...batch.members[0],accountId:'D'.repeat(65)}]}]){
  assert.throws(()=>inspectDerivBulkFixture(b,{httpStatus:200,body:envelope([])}),{code:'BULK_FIXTURE_BATCH_INVALID'});
 }
});
