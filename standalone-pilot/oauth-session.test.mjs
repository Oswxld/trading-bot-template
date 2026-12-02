import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createStandaloneOAuthPilot} from './oauth-session.mjs';
const env={CLIENT_ID:'test-app',PILOT_OAUTH_REDIRECT_URI:'http://localhost:8181/pilot/oauth/callback'};
const binding='A'.repeat(43),other='B'.repeat(43);
function fixture({accounts=[{account_id:'CR_TEST',account_type:'real'},{account_id:'VRTC_TEST',account_type:'demo'}],clock=()=>1800000000000}={}){
 const requests=[],events=[];
 const identity={registerLogin:async session=>{events.push(['register',session]);return {customer_id:'fixture',analysis:{has_access:false}};},checkAccess:async session=>{events.push(['check',session]);return {analysis:{has_access:false}};}};
 const fetcher=async(url,init)=>{requests.push({url,init});return new Response(JSON.stringify(url.endsWith('/token')?{access_token:'fixture-token',token_type:'Bearer',expires_in:3600}:{data:accounts}));};
 const pilot=createStandaloneOAuthPilot({env,fetcher,identity,clock});
 const start=()=>new URL(pilot.begin({operatorBinding:binding,consent:true}).authorizationUrl);
 const finish=async url=>pilot.complete({operatorBinding:binding,state:url.searchParams.get('state'),code:'fixture-code'});
 return {pilot,requests,events,start,finish};
}
test('consent and dedicated redirect required',()=>{
 const f=fixture();assert.throws(()=>f.pilot.begin({operatorBinding:binding,consent:false}),/OPERATOR_CONSENT_REQUIRED/);
 assert.throws(()=>createStandaloneOAuthPilot({env:{...env,PILOT_OAUTH_REDIRECT_URI:'https://example.com/'}}),/PILOT_OAUTH_NOT_CONFIGURED/);
});
test('OAuth PKCE exchange; verified account selection registers once and later checks access',async()=>{
 const f=fixture(),url=f.start();assert.equal(url.origin,'https://auth.deriv.com');
 const result=await f.finish(url);
 assert.deepEqual(result.accounts,[{accountId:'CR_TEST',type:'real'},{accountId:'VRTC_TEST',type:'demo'}]);
 assert.equal(f.events.length,0);
 const body=new URLSearchParams(f.requests[0].init.body);
 assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),url.searchParams.get('code_challenge'));
 assert.equal(body.get('redirect_uri'),env.PILOT_OAUTH_REDIRECT_URI);
 assert.equal(f.requests[1].url,'https://api.derivws.com/trading/v1/options/accounts');
 await f.pilot.select({operatorBinding:binding,accountId:'CR_TEST'});
 await f.pilot.select({operatorBinding:binding,accountId:'VRTC_TEST'});
 assert.deepEqual(f.events.map(x=>x[0]),['register','check']);assert.equal(f.events[0][1].id,f.events[1][1].id);
 assert.equal(f.events[1][1].activeAccountId,'VRTC_TEST');
 await assert.rejects(f.finish(url),/OAUTH_STATE_INVALID/);
});
test('wrong binding and tampered state never exchange credentials',async()=>{
 const f=fixture(),url=f.start();
 await assert.rejects(f.pilot.complete({operatorBinding:other,state:url.searchParams.get('state'),code:'x'}),/OAUTH_STATE_INVALID/);
 await assert.rejects(f.pilot.complete({operatorBinding:binding,state:'bad',code:'x'}),/OAUTH_STATE_INVALID/);
 assert.equal(f.requests.length,0);
 await assert.rejects(f.finish(url),/OAUTH_STATE_INVALID/);
});
test('simulated or conflicting account lists never reach identity adapter',async()=>{
 for(const accounts of [[{account_id:'CR_ADMIN_TEST',account_type:'real'}],[{account_id:'A',account_type:'real'},{account_id:'B',account_type:'real'}]]){
  const f=fixture({accounts});await assert.rejects(f.finish(f.start()),/ACCOUNT_CONFLICT/);assert.equal(f.events.length,0);
 }
});
test('unverified selection, different binding and logout fail closed',async()=>{
 const f=fixture();await f.finish(f.start());
 for(const [operatorBinding,accountId] of [[binding,'CR_ADMIN_TEST'],[binding,'unknown'],[other,'CR_TEST']])await assert.rejects(f.pilot.select({operatorBinding,accountId}),/GENUINE_SESSION_REQUIRED/);
 f.pilot.logout(binding);await assert.rejects(f.pilot.select({operatorBinding:binding,accountId:'CR_TEST'}),/GENUINE_SESSION_REQUIRED/);assert.equal(f.events.length,0);
});
test('expired state and sessions are not reused',async()=>{
 let now=1800000000000;const f=fixture({clock:()=>now});const old=f.start();now+=301000;await assert.rejects(f.finish(old),/OAUTH_STATE_INVALID/);
 await f.finish(f.start());now+=901000;await assert.rejects(f.pilot.select({operatorBinding:binding,accountId:'CR_TEST'}),/GENUINE_SESSION_REQUIRED/);
});
