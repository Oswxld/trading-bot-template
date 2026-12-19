import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDemoCopyStore,demoCopyStakeMinor,DEMO_COPY_CANDIDATES,DEMO_COPY_RESERVE,DEMO_COPY_RECEIPT,DEMO_COPY_SETTLEMENT,DEMO_COPY_OPEN} from './demo-copy-orders.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100'};
const now=1800000000000,recordId='12345678-1234-4234-8234-123456789abc',orderId='12345678-1234-4234-8234-123456789abd';
const parameters={contractType:'DIGITOVER',market:'R_100',basis:'stake',amount:0.5,duration:1,durationUnit:'t',barrier:'4'};
const hint={accountId:'DOT100',currency:'USD',contractId:'123',transactionId:'456',metadataComplete:true,buyPrice:0.5,parameters};
const receipt={hint,kind:'server.transport.correlated_purchase',accountType:'demo',transportCorrelated:true,sentAt:now-1000,observedAt:now};
const verified={brokerContractVerified:true,accountId:'DOT100',accountType:'demo',contractId:'123',transactionId:'456',currency:'USD',buyPrice:0.5,market:'R_100',contractType:'DIGITOVER',purchaseTime:Math.floor(now/1000)};
const row={record_id:recordId,account_id:'DOT200',currency:'USD',settings_revision:3,consent_revision:2,sizing_mode:'fixed',fixed_stake_minor:25,multiplier_minor:null,max_stake_minor:100};
const outcome={brokerContractVerified:true,accountId:'DOT200',accountType:'demo',contractId:'789',transactionId:'987',currency:'USD',stakeMinor:25,market:'R_100',contractType:'DIGITOVER',
 purchaseTime:Math.floor(now/1000),settlementVerified:true,sellTransactionId:'988',sellPriceMinor:0,profitMinor:-25};
function fixture({rows=[row],deny=false}={}){
 const calls=[];let time=now;
 const query=async(statement,args)=>{
  calls.push([statement,args]);
  if(statement===DEMO_COPY_CANDIDATES)return {rows};
  if(statement===DEMO_COPY_RESERVE){
   if(deny)return {rows:[]};
   return {rows:[{order_id:orderId,record_id:recordId,follower_account_id:'DOT200',master_account_id:'DOT100',currency:'USD',stake_minor:25,settings_revision:3,consent_revision:2}]};
  }
  if(statement===DEMO_COPY_RECEIPT)return {rows:[{order_id:orderId,contract_id:'789',transaction_id:'987'}]};
  if(statement===DEMO_COPY_SETTLEMENT)return {rows:[{order_id:orderId,sell_transaction_id:'988',profit_minor:-25}]};
  throw Error('unexpected query');
 };
 return {store:createDemoCopyStore({env,query,clock:()=>time,makeUuid:()=>orderId}),calls,setTime:t=>time=t};
}
test('stake sizing uses saved exact, fixed, multiplier and hard cap',()=>{
 assert.equal(demoCopyStakeMinor(row,50),25);
 assert.equal(demoCopyStakeMinor({...row,sizing_mode:'exact',fixed_stake_minor:null},50),50);
 assert.equal(demoCopyStakeMinor({...row,sizing_mode:'multiplier',fixed_stake_minor:null,multiplier_minor:125},51),63);
 assert.equal(demoCopyStakeMinor({...row,max_stake_minor:20},50),null);
 assert.equal(demoCopyStakeMinor({...row,sizing_mode:'multiplier',fixed_stake_minor:null,multiplier_minor:1000},50),null);
});
test('reserve carries verified master and exact saved revisions; no duplicate attempt',async()=>{
 const f=fixture();const [c]=await f.store.candidates(receipt,verified);
 const reserved=await f.store.reserve(c);assert.equal(reserved.stakeMinor,25);
 assert.deepEqual(f.calls[1][1],[orderId,recordId,3,2,'123','456',now/1000,50,25,'R_100','DIGITOVER',1,'4']);
 assert.equal(await f.store.reserve(c),null);assert.equal(await f.store.reserve({...c}),null);
 const result=await f.store.recordVerifiedReceipt(reserved,outcome);
 assert.equal(result.state,'settled');assert.deepEqual(f.calls[3][1],[orderId,'988',0,-25]);
});
test('demo account type, source, matching evidence and freshness are mandatory',async()=>{
 for(const [r,v] of [[{...receipt,accountType:'real'},verified],[receipt,{...verified,accountType:'real'}],
  [receipt,{...verified,contractId:'456'}],[{...receipt,transportCorrelated:false},verified]]){
  const f=fixture();await assert.rejects(f.store.candidates(r,v),{code:'DEMO_MASTER_UNVERIFIED'});assert.equal(f.calls.length,0);
 }
 const s=fixture();const [c]=await s.store.candidates(receipt,verified);s.setTime(now+20001);
 assert.equal(await s.store.reserve(c),null);assert.equal(s.calls.length,1);
});
test('database denial, cap exclusion, and conflicting candidate identities fail closed',async()=>{
 const d=fixture({deny:true});const [c]=await d.store.candidates(receipt,verified);assert.equal(await d.store.reserve(c),null);assert.equal(await d.store.reserve(c),null);
 const cap=fixture({rows:[{...row,max_stake_minor:10}]});assert.deepEqual(await cap.store.candidates(receipt,verified),[]);
 const dup=fixture({rows:[row,row]});await assert.rejects(dup.store.candidates(receipt,verified),{code:'DEMO_COPY_CANDIDATES_UNAVAILABLE'});
});
test('does not record a real or mismatched follower receipt',async()=>{
 const f=fixture();const [c]=await f.store.candidates(receipt,verified);const r=await f.store.reserve(c);
 for(const change of [{accountType:'real'},{accountId:'DOT201'},{stakeMinor:26},{brokerContractVerified:false}])await assert.rejects(f.store.recordVerifiedReceipt(r,{...outcome,...change}),{code:'DEMO_COPY_RECEIPT_INVALID'});
 assert.equal(f.calls.length,2);
});

import {sealFollowerCredential} from './credential-vault.mjs';

test('confirmed open Demo contract is reconciled against its exact broker receipt before next reservation',async()=>{
 const vaultEnv={...env,COPY_TRADING_PAT_APP_ID:'fixture-app',CLIENT_ID:'fixture-client',OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_CREDENTIAL_KEY:Buffer.alloc(32,21).toString('base64')};
 const binding={recordId,accountId:row.account_id,accountType:'demo',currency:'USD',consentVersion:'copy-trading-consent-v1',revision:1};
 const envelope=sealFollowerCredential('fixture-pat',binding,{env:vaultEnv});
 const open={record_id:recordId,account_id:row.account_id,account_type:'demo',currency:'USD',consent_version:binding.consentVersion,
  credential_revision:1,credential_envelope:envelope,order_id:orderId,stake_minor:25,market:'R_100',contract_type:'DIGITOVER',barrier:'4',
  contract_id:outcome.contractId,transaction_id:outcome.transactionId,purchase_time:outcome.purchaseTime};
 const writes=[];
 const store=createDemoCopyStore({env:vaultEnv,clock:()=>now,query:async(sql,values)=>{
  if(sql===DEMO_COPY_CANDIDATES)return {rows:[row]};
  if(sql===DEMO_COPY_OPEN)return {rows:[open]};
  if(sql===DEMO_COPY_SETTLEMENT){writes.push(values);return {rows:[]};}
  throw Error('unexpected query');
 }});
 const [candidate]=await store.candidates(receipt,verified);
 await store.reconcile(candidate,async(token,reference)=>{
  assert.equal(token,'fixture-pat');assert.equal(reference.contractId,outcome.contractId);
  assert.equal(reference.earliestPurchase,outcome.purchaseTime);return {...outcome,accountType:'real'};
 },()=>true);
 assert.equal(writes.length,0);
 await store.reconcile(candidate,async()=>outcome,()=>true);
 assert.deepEqual(writes,[[orderId,'988',0,-25]]);
});
