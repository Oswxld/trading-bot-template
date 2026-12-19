import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planPaperCopy} from './paper-copy-planner.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const now=1797465600000;
const settings={mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'2.00',maxConcurrent:3,stopLoss:'10.00',takeProfit:'5.00'};
const master={accountId:'DOT100',accountType:'demo',contractId:'12345',transactionId:'67890',currency:'USD',buyPrice:1.25,market:'R_100',contractType:'DIGITOVER',purchaseTime:now/1000,brokerContractVerified:true,websiteOriginVerified:false,fullParametersVerified:false,executionAuthorized:false};
const follower={accountId:'DOT200',accountType:'demo',masterAccountId:'DOT100',currency:'USD',recordId:'11111111-2222-4333-8444-555555555555',state:'pending',revision:1,executionAuthorized:false,settings};
const terms={contractType:'DIGITOVER',market:'R_100',basis:'stake',duration:1,durationUnit:'t',barrier:'4'};
const fixture={env,siteId:'ct_site_a',now,master,follower,terms};
test('plans fixed, exact and multiplier stakes without any execution authorization',()=>{
 for(const [s,expected] of [[settings,'0.50'],[{...settings,mode:'exact',fixedStake:null},'1.25'],[{...settings,mode:'multiplier',fixedStake:null,multiplier:'1.25'},'1.56']]){
  const result=planPaperCopy({...fixture,follower:{...follower,settings:s}});
  assert.equal(result.state,'paper_planned');assert.equal(result.stake,expected);
  assert.equal(result.paperOnly,true);assert.equal(result.executionAuthorized,false);
  assert.equal(result.websiteOriginVerified,false);assert.equal(result.riskReserved,false);
  assert.equal('buy' in result,false);assert.equal(Object.isFrozen(result.terms),true);
 }
});
test('rejects real, cross-mode, wrong master, self-copy and synthetic follower',()=>{
 for(const input of [{master:{...master,accountType:'real'}},{follower:{...follower,accountType:'real'}},{master:{...master,accountId:'DOT999'}},{follower:{...follower,accountId:'DOT100'}},{follower:{...follower,accountId:'DOT200_ADMIN_TEST'}},{follower:{...follower,masterAccountId:'DOT999'}}]){
  assert.equal(planPaperCopy({...fixture,...input}).state,'skipped');
 }
});
test('fails closed on incomplete verification, revoked credentials, stale event or mismatched currency',()=>{
 for(const input of [{master:{...master,brokerContractVerified:false}},{master:{...master,executionAuthorized:true}},{master:{...master,transactionId:null}},{now:now+30001},{follower:{...follower,state:'revoked'}},{follower:{...follower,currency:'EUR'}},{follower:{...follower,revision:0}}]){
  assert.equal(planPaperCopy({...fixture,...input}).state,'skipped');
 }
});
test('unsupported terms and stakes above the cap are skipped, not silently changed',()=>{
 for(const t of [{...terms,market:'R_50'},{...terms,basis:'payout'},{...terms,barrier:'9'},{...terms,durationUnit:'s'},{...terms,duration:11}]){
  assert.equal(planPaperCopy({...fixture,terms:t}).state,'skipped');
 }
 const result=planPaperCopy({...fixture,follower:{...follower,settings:{...settings,mode:'multiplier',fixedStake:null,multiplier:'2'}}});
 assert.equal(result.reason,'STAKE_LIMIT');
});
test('duplicate identity is stable across revisions and replacement enrollments; separates tenants and master contracts',()=>{
 const original=planPaperCopy(fixture);
 assert.equal(planPaperCopy({...fixture,follower:{...follower,revision:2,recordId:'22222222-2222-4333-8444-555555555555'}}).intentId,original.intentId);
 assert.notEqual(planPaperCopy({...fixture,siteId:'ct_site_b'}).intentId,original.intentId);
 assert.notEqual(planPaperCopy({...fixture,master:{...master,contractId:'12346'}}).intentId,original.intentId);
});
