import {test} from 'node:test';
import assert from 'node:assert/strict';
import {followerConfig,verifyFollowerAuthorization,COPY_CONSENT_VERSION} from './follower-authorization.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR123',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT456',COPY_TRADING_PAT_APP_ID:'pat-app-fixture'};
const account={account_id:'DOT789',account_type:'demo',currency:'USD',status:'active'};
const args={accountId:'DOT789',accountType:'demo',accessToken:'oauth-fixture',pat:'pat-fixture',consent:{accepted:true,version:COPY_CONSENT_VERSION,accountId:'DOT789',accountType:'demo'}};
function fixture({oauth=[account],pat=[account],status=200}={}){
 const calls=[];
 const fetcher=async (url,options)=>{
  calls.push({url,...options});
  assert.equal(url,'https://api.derivws.com/trading/v1/options/accounts');
  assert.equal(options.method,'GET');
  assert.equal(options.redirect,'error');
  const isPAT=options.headers.Authorization==='Bearer pat-fixture';
  assert.equal(options.headers['Deriv-App-ID'],isPAT?'pat-app-fixture':undefined);
  return Response.json({data:isPAT?pat:oauth},{status:isPAT?status:200});
 };
 return {calls,options:{env,fetcher}};
}
test('requires independent PAT app configuration',()=>{
 assert.equal(followerConfig({...env,COPY_TRADING_PAT_APP_ID:''}),null);
 assert.equal(followerConfig({...env,COPY_TRADING_MASTER_DEMO_ACCOUNT:''}),null);
 assert.equal(followerConfig(env).appId,'pat-app-fixture');
});
test('verifies matching OAuth and PAT account using only read-only requests',async()=>{
 const f=fixture();
 const result=await verifyFollowerAuthorization(args,f.options);
 assert.deepEqual(result,{accountId:'DOT789',accountType:'demo',currency:'USD',consentVersion:COPY_CONSENT_VERSION,accountAccessVerified:true,credentialKindVerified:false,consentPersisted:false,credentialStored:false,executionAuthorized:false});
 assert.equal(f.calls.length,2);
 assert.equal(JSON.stringify(result).includes('fixture'),false);
});
test('rejects missing consent, wrong account or mode consent, simulated identities and masters before network',async()=>{
 const f=fixture();
 for(const consent of [null,{...args.consent,accepted:false},{...args.consent,accountId:'DOT999'},{...args.consent,accountType:'real'},{...args.consent,version:'old'}])await assert.rejects(verifyFollowerAuthorization({...args,consent},f.options),{code:'FOLLOWER_CONSENT_REQUIRED'});
 await assert.rejects(verifyFollowerAuthorization({...args,accountId:'DOT789_ADMIN_TEST'},f.options),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 await assert.rejects(verifyFollowerAuthorization({...args,accountId:'DOT456'},f.options),{code:'MASTER_CANNOT_FOLLOW'});
 await assert.rejects(verifyFollowerAuthorization({...args,pat:args.accessToken},f.options),{code:'FOLLOWER_CREDENTIAL_REJECTED'});
 assert.equal(f.calls.length,0);
});
test('rejects token for another account, inactive accounts, duplicate rows and account mode/currency mismatch',async()=>{
 for(const pat of [[],[{...account,account_id:'DOT999'}],[{...account,status:'closed'}],[account,account],[{...account,account_type:'real'}],[{...account,currency:'EUR'}]]){
  const f=fixture({pat});await assert.rejects(verifyFollowerAuthorization(args,f.options),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 }
 const f=fixture({oauth:[]});await assert.rejects(verifyFollowerAuthorization(args,f.options),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 assert.equal(f.calls.length,1);
});
test('rejects revoked or insufficient credential and fails closed on outages',async()=>{
 for(const status of [401,403,404,503]){
  const f=fixture({status});
  await assert.rejects(verifyFollowerAuthorization(args,f.options),{code:status===503?'BROKER_VERIFICATION_UNAVAILABLE':'FOLLOWER_CREDENTIAL_REJECTED'});
 }
 await assert.rejects(verifyFollowerAuthorization(args,{env,fetcher:async()=>{throw Error('private token material');}}),{message:'BROKER_VERIFICATION_UNAVAILABLE'});
});
test('real follower preflight remains real and cannot activate execution',async()=>{
 const real={...account,account_id:'CR789',account_type:'real'};
 const f=fixture({oauth:[real],pat:[real]});
 const result=await verifyFollowerAuthorization({...args,accountId:real.account_id,accountType:'real',consent:{...args.consent,accountId:real.account_id,accountType:'real'}},f.options);
 assert.equal(result.accountType,'real');assert.equal(result.executionAuthorized,false);
});
