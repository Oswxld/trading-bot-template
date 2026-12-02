import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {createStandaloneOAuthPilot} from './oauth-session.mjs';
const clientId='11111111-1111-4111-8111-111111111111';
const customerId='22222222-2222-4222-8222-222222222222';
const env={CLIENT_ID:'fixture-app',PILOT_OAUTH_REDIRECT_URI:'http://localhost:8181/pilot/oauth/callback',THIRD_PARTY_CLIENT_ID:clientId,THIRD_PARTY_API_URL:'https://fixture.supabase.co/functions/v1',THIRD_PARTY_SITE_SIGNING_SECRET:'ab'.repeat(32)};
const binding='A'.repeat(43),alternate='B'.repeat(43);
const hash=x=>createHash('sha256').update(x).digest('hex');
const json=(x,status=200)=>new Response(JSON.stringify(x),{status});
function harness(){
 const logs=new Set(),nonces=new Set(),requests=[];
 let active=true,purchased=false,customerExists=false;
 const accounts=[{account_id:'FIXTURE_REAL',account_type:'real'},{account_id:'FIXTURE_DEMO',account_type:'demo'}];
 const fetcher=async(raw,init)=>{
  const u=new URL(raw);
  requests.push({url:u.href,method:init.method});
  if(u.href==='https://auth.deriv.com/oauth2/token'){
   assert.equal(init.method,'POST');return json({access_token:'fixture-token',token_type:'Bearer',expires_in:3600});
  }
  if(u.href==='https://api.derivws.com/trading/v1/options/accounts'){
   assert.equal(init.headers.Authorization,'Bearer fixture-token');return json({data:accounts});
  }
  assert.equal(u.origin,'https://fixture.supabase.co');assert.equal(init.method,'POST');
  const h=init.headers,b=JSON.parse(init.body),session=h['x-oauth-session-id'],nonce=h['x-client-nonce'];
  const expected=JSON.stringify(['tp-v2','POST',u.pathname,clientId,env.CLIENT_ID,session,h['x-client-issued-at'],nonce,hash('fixture-token'),hash(init.body)]);
  assert.equal(h['x-client-signature'],createHmac('sha256',Buffer.from(env.THIRD_PARTY_SITE_SIGNING_SECRET,'hex')).update(expected).digest('hex'));
  assert.ok(!nonces.has(nonce));nonces.add(nonce);
  assert.ok(accounts.some(a=>a.account_id===b.active_account_id));
  const analysis={website_active:active,has_purchased:purchased,paywall_enabled:true,has_access:active&&purchased,price:'75.00',currency:'USD',reason:!active?'website_inactive':purchased?'active_license':'purchase_required'};
  if(!active)return json({success:false,code:'FORBIDDEN'},403);
  if(u.pathname.endsWith('/third-party-authenticate-customer')){
   assert.equal(b.session_id,session);const newCustomer=!customerExists,newLogin=!logs.has(session);customerExists=true;logs.add(session);
   return json({success:true,customer_id:customerId,session_id:session,is_new_customer:newCustomer,is_new_login:newLogin,analysis});
  }
  assert.ok(u.pathname.endsWith('/third-party-check-access'));assert.deepEqual(Object.keys(b),['active_account_id']);
  return json({success:true,analysis});
 };
 const pilot=createStandaloneOAuthPilot({env,fetcher});
 async function login(id=binding){
  const url=new URL(pilot.begin({operatorBinding:id,consent:true}).authorizationUrl);
  return pilot.complete({operatorBinding:id,state:url.searchParams.get('state'),code:'fixture-code'});
 }
 return {pilot,login,logs,requests,disable:()=>{active=false;},license:()=>{purchased=true;}};
}
test('offline A+B integration: register, check alternate account, return with stable customer and new login',async()=>{
 const h=harness();await h.login();
 const first=await h.pilot.select({operatorBinding:binding,accountId:'FIXTURE_REAL'});
 assert.equal(first.customer_id,customerId);assert.equal(first.is_new_customer,true);assert.equal(first.is_new_login,true);assert.equal(first.analysis.has_access,false);
 h.license();
 const switched=await h.pilot.select({operatorBinding:binding,accountId:'FIXTURE_DEMO'});
 assert.equal(switched.analysis.has_access,true);assert.equal(h.logs.size,1);
 h.pilot.logout(binding);await h.login(alternate);
 const returning=await h.pilot.select({operatorBinding:alternate,accountId:'FIXTURE_REAL'});
 assert.equal(returning.customer_id,first.customer_id);assert.equal(returning.is_new_customer,false);assert.equal(returning.is_new_login,true);assert.notEqual(returning.session_id,first.session_id);assert.equal(h.logs.size,2);
 assert.ok(!JSON.stringify(returning).includes('fixture-token'));
});
test('offline disabled site, fake account and unauthenticated caller fail closed',async()=>{
 const h=harness();await h.login();const before=h.requests.length;
 for(const [operatorBinding,accountId] of [[binding,'CR_ADMIN_TEST'],[alternate,'FIXTURE_REAL']])await assert.rejects(h.pilot.select({operatorBinding,accountId}),/GENUINE_SESSION_REQUIRED/);
 assert.equal(h.requests.length,before);
 h.disable();await assert.rejects(h.pilot.select({operatorBinding:binding,accountId:'FIXTURE_REAL'}),/FORBIDDEN/);assert.equal(h.logs.size,0);
});
