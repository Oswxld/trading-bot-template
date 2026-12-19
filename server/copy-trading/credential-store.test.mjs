import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {enrollPendingFollower} from './credential-store.mjs';
import {openFollowerCredential} from './credential-vault.mjs';
import {COPY_CONSENT_VERSION} from './follower-authorization.mjs';
const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR123',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT456',COPY_TRADING_PAT_APP_ID:'pat-app',CLIENT_ID:'oauth-app',OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_CREDENTIAL_KEY:randomBytes(32).toString('base64')};
const recordId='11111111-2222-4333-8444-555555555555';
const args={accountId:'DOT789',accountType:'demo',accessToken:'oauth-fixture',pat:'pat-fixture',consent:{accepted:true,version:COPY_CONSENT_VERSION,accountId:'DOT789',accountType:'demo'}};
const fetcher=async()=>Response.json({data:[{account_id:args.accountId,account_type:'demo',currency:'USD',status:'active'}]});
const row={record_id:recordId,account_id:args.accountId,account_type:'demo',currency:'USD',consent_version:COPY_CONSENT_VERSION,consent_at:'2026-12-17T00:00:00Z',state:'pending',execution_enabled:false};
test('verifies and encrypts before a parameterized insert; returns only pending metadata',async()=>{
 let calls=0;
 const query=async(sql,values)=>{
  calls++;
  assert.match(sql,/values \(\$1::uuid,\$2,\$3,\$4,\$5,\$6,\$7,\$8::text::jsonb\)/);
  assert.equal(values.length,8);assert.equal(values[4],'DOT456');
  assert.equal(JSON.stringify(values).includes(args.pat),false);
  assert.equal(JSON.stringify(values).includes(args.accessToken),false);
  assert.equal(openFollowerCredential(JSON.parse(values[7]),{recordId,accountId:args.accountId,accountType:'demo',currency:'USD',consentVersion:COPY_CONSENT_VERSION,revision:1},{env}),args.pat);
  return {rows:[row]};
 };
 const result=await enrollPendingFollower(args,{env,fetcher,query,uuid:()=>recordId});
 assert.equal(calls,1);assert.equal(result.state,'pending');assert.equal(result.executionAuthorized,false);
 assert.equal(result.credentialStored,true);assert.equal(JSON.stringify(result).includes(args.pat),false);
});
test('no insert for unverified follower, missing consent or missing vault',async()=>{
 const query=()=>assert.fail('unexpected insert');
 await assert.rejects(enrollPendingFollower({...args,consent:null},{env,fetcher,query}),{code:'FOLLOWER_CONSENT_REQUIRED'});
 await assert.rejects(enrollPendingFollower(args,{env,fetcher:async()=>Response.json({data:[]}),query}),{code:'FOLLOWER_ACCOUNT_NOT_VERIFIED'});
 await assert.rejects(enrollPendingFollower(args,{env:{...env,COPY_TRADING_CREDENTIAL_KEY:''},fetcher,query}),{code:'CREDENTIAL_STORE_DISABLED'});
});
test('duplicate enrollment or database failure never silently replaces a credential',async()=>{
 for(const code of ['23505','08006']){
  const query=async()=>{throw Object.assign(Error(args.pat),{code});};
  await assert.rejects(enrollPendingFollower(args,{env,fetcher,query,uuid:()=>recordId}),{message:code==='23505'?'FOLLOWER_ENROLLMENT_EXISTS':'CREDENTIAL_STORE_UNAVAILABLE'});
 }
});
test('unexpected database result cannot grant execution',async()=>{
 await assert.rejects(enrollPendingFollower(args,{env,fetcher,query:async()=>({rows:[{...row,execution_enabled:true}]}),uuid:()=>recordId}),{code:'ENROLLMENT_OUTCOME_UNKNOWN'});
});
