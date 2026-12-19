import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordPaperCopy,PAPER_INTENT_INSERT} from './paper-copy-store.mjs';
const env={COPY_TRADING_DATABASE_ROLE:'ct_site_a',COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const now=1797465600000;
const master={accountId:'DOT100',accountType:'demo',contractId:'12345',transactionId:'67890',currency:'USD',buyPrice:1.25,market:'R_100',contractType:'DIGITOVER',purchaseTime:now/1000,brokerContractVerified:true,executionAuthorized:false};
const follower={accountId:'DOT200',accountType:'demo',masterAccountId:'DOT100',currency:'USD',recordId:'11111111-2222-4333-8444-555555555555',state:'pending',revision:1,executionAuthorized:false,settings:{mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'2.00',maxConcurrent:3,stopLoss:'10.00',takeProfit:'5.00'}};
const args={master,follower,terms:{contractType:'DIGITOVER',market:'R_100',basis:'stake',duration:1,durationUnit:'t',barrier:'4'}};
const options={env,clock:()=>now};
const keys='intent_id,record_id,settings_revision,master_account_id,master_contract_id,master_transaction_id,follower_account_id,currency,master_stake_minor,stake_minor,market,contract_type,duration_ticks,barrier,purchase_at'.split(',');
const receipt=values=>({...Object.fromEntries(keys.map((key,i)=>[key,values[i]])),state:'paper_planned',paper_only:true,execution_authorized:false,website_origin_verified:false,full_parameters_verified:false,risk_reserved:false});
test('computes paper plan internally and persists only fixed parameters',async()=>{
 const result=await recordPaperCopy(args,{...options,query:async(sql,values)=>{
  assert.equal(sql,PAPER_INTENT_INSERT);assert.equal(values.length,15);
  assert.deepEqual(values.slice(1,14),[follower.recordId,1,'DOT100','12345','67890','DOT200','USD',125,50,'R_100','DIGITOVER',1,'4']);
  return {rows:[receipt(values)]};
 }});
 assert.equal(result.state,'paper_recorded');assert.equal(result.executionAuthorized,false);assert.equal(result.paperOnly,true);
});
test('duplicate is not retried and real or revoked accounts never write',async()=>{
 let writes=0;const query=async()=>{writes++;return {rows:[]};};
 assert.equal((await recordPaperCopy(args,{...options,query})).state,'duplicate');
 for(const a of [{...args,master:{...master,accountType:'real'}},{...args,follower:{...follower,state:'revoked'}}])assert.equal((await recordPaperCopy(a,{...options,query})).state,'skipped');
 assert.equal(writes,1);
});
test('tenant comes only from configuration and uncertain receipt fails closed',async()=>{
 const query=async(sql,values)=>({rows:[receipt(values)]});
 const a=await recordPaperCopy({...args,siteId:'ct_other'},{...options,query});
 const b=await recordPaperCopy(args,{...options,query});
 assert.equal(a.intentId,b.intentId);
 await assert.rejects(recordPaperCopy(args,{...options,query:async(sql,values)=>({rows:[{...receipt(values),execution_authorized:true}]})}),{code:'PAPER_RECORD_OUTCOME_UNKNOWN'});
 await assert.rejects(recordPaperCopy(args,{...options,query:async()=>{throw Error('private fixture');}}),{message:'PAPER_RECORD_OUTCOME_UNKNOWN'});
});
