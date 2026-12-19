import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import endpoint,{createFollowerEnrollmentHandler} from '../../server/copy-trading-http/enroll.mjs';
import {COPY_CONSENT_VERSION} from './follower-authorization.mjs';
import {openFollowerCredential} from './credential-vault.mjs';

const env={COPY_TRADING_MASTER_REAL_ACCOUNT:'CR100',COPY_TRADING_MASTER_DEMO_ACCOUNT:'DOT100',COPY_TRADING_PAT_APP_ID:'pat-fixture',CLIENT_ID:'oauth-fixture',OAUTH_REDIRECT_URI:'https://site.example/',COPY_TRADING_CREDENTIAL_KEY:randomBytes(32).toString('base64')};
const accountId='DOT200';
const pat='fixture-pat-secret',accessToken='fixture-oauth-secret';
const body={accountId,accountType:'demo',pat,consent:{accepted:true,version:COPY_CONSENT_VERSION,accountId,accountType:'demo'}};
function request({payload=body,origin='https://site.example',url='https://site.example/api/copy-trading/enroll',authorization='Bearer '+accessToken,site='same-origin',method='POST',contentType='application/json'}={}){
 return new Request(url,{method,headers:{Origin:origin,'Sec-Fetch-Site':site,'Content-Type':contentType,Authorization:authorization},...(method==='POST'?{body:typeof payload==='string'?payload:JSON.stringify(payload)}:{})});
}
function fixture({accounts=[{account_id:accountId,account_type:'demo',currency:'USD',status:'active'}],dbError,patStatus=200,enableEnrollment=true}={}){
 const calls={broker:0,insert:0};
 const handler=createFollowerEnrollmentHandler({env,enableEnrollment,
  fetcher:async(url,options)=>{
   calls.broker++;assert.match(url,/\/options\/accounts$/);assert.equal(options.method,'GET');
   const isPat=options.headers.Authorization==='Bearer '+pat;
   if(isPat)assert.equal(options.headers['Deriv-App-ID'],'pat-fixture');
   return Response.json({data:accounts},{status:isPat?patStatus:200});
  },
  makeDatabase:()=>({query:async(sql,values)=>{
   calls.insert++;
   if(dbError)throw Object.assign(Error(pat),{code:dbError});
   assert.match(sql,/insert into copy_trading_private\.follower_credentials/);
   assert.equal(JSON.stringify(values).includes(pat),false);
   assert.equal(JSON.stringify(values).includes(accessToken),false);
   const [recordId,id,type,currency,master,consentVersion,revision,encrypted]=values;
   assert.equal(master,'DOT100');
   assert.equal(openFollowerCredential(JSON.parse(encrypted),{recordId,accountId:id,accountType:type,currency,consentVersion,revision},{env}),pat);
   return {rows:[{record_id:recordId,account_id:id,account_type:type,currency,consent_version:consentVersion,consent_at:'2026-12-17T00:00:00Z',state:'pending',execution_enabled:false}]};
  }})
 });
 return {handler,calls};
}
test('production export and default factory keep public enrollment disabled',async()=>{
 const f=fixture({enableEnrollment:false});
 const response=await f.handler(request());
 assert.equal(response.status,503);assert.deepEqual(f.calls,{broker:0,insert:0});
 assert.equal((await createFollowerEnrollmentHandler({env})(request())).status,503);
 assert.equal(typeof endpoint.fetch,'function');
});
test('accepts a consented fixture and returns only pending metadata, never tokens',async()=>{
 const f=fixture();const response=await f.handler(request());
 assert.equal(response.status,201);assert.equal(response.headers.get('cache-control'),'no-store');
 const raw=await response.text(),data=JSON.parse(raw);
 assert.equal(raw.includes(pat),false);assert.equal(raw.includes(accessToken),false);
 assert.equal(data.executionEnabled,false);assert.equal(data.enrollment.state,'pending');
 assert.equal(data.enrollment.credentialStored,true);assert.equal(data.enrollment.accountId,accountId);
 assert.deepEqual(f.calls,{broker:2,insert:1});
});
test('rejects cross-origin, mismatched URL, invalid method and non-JSON',async()=>{
 const f=fixture();
 for(const options of [{origin:'https://evil.example'},{site:'cross-site'},{url:'https://site.example/api/copy-trading/enroll?token=bad'},{method:'GET'},{contentType:'text/plain'}]){
  assert.ok((await f.handler(request(options))).status>=400);
 }
 assert.deepEqual(f.calls,{broker:0,insert:0});
});
test('rejects invalid bearer, invalid or excessive payload, simulated account, extra keys and mismatched consent',async()=>{
 const f=fixture();
 for(const options of [{authorization:'Basic fixture'},{payload:'{'},{payload:'x'.repeat(16385)},{payload:{...body,accountId:'DOT200_ADMIN_TEST'}},{payload:{...body,executionEnabled:true}},{payload:{...body,consent:{...body.consent,accepted:false}}},{payload:{...body,consent:{...body.consent,accountType:'real'}}}]){
  assert.ok((await f.handler(request(options))).status>=400);
 }
 assert.deepEqual(f.calls,{broker:0,insert:0});
});
test('wrong broker account or rejected PAT never inserts a credential',async()=>{
 const wrong=fixture({accounts:[]});assert.equal((await wrong.handler(request())).status,403);assert.equal(wrong.calls.insert,0);
 const rejected=fixture({patStatus:403});assert.equal((await rejected.handler(request())).status,422);assert.equal(rejected.calls.insert,0);
});
test('duplicates and outages do not expose secret-bearing database errors',async()=>{
 for(const dbError of ['23505','08006']){
  const f=fixture({dbError});const response=await f.handler(request());const raw=await response.text();
  assert.equal(response.status,dbError==='23505'?409:503);assert.equal(raw.includes(pat),false);
  assert.equal(JSON.parse(raw).executionEnabled,false);
 }
});
