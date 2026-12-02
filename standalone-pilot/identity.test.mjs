import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {createPilotIdentityClient,pilotConfig} from './identity.mjs';
const uuid='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',customer='33333333-3333-4333-8333-333333333333';
const env={THIRD_PARTY_CLIENT_ID:uuid,THIRD_PARTY_SITE_SIGNING_SECRET:'12'.repeat(32),THIRD_PARTY_API_URL:'https://example.supabase.co/functions/v1',CLIENT_ID:'test-app'};
const session={id:sessionId,mode:'verified-deriv',consent:true,activeAccountId:'TEST_BROKER_ACCOUNT',accessToken:'fixture-token'};
const access={website_active:true,has_purchased:false,paywall_enabled:true,has_access:false,price:'75.00',currency:'USD',reason:'purchase_required'};
const ok={success:true,customer_id:customer,session_id:sessionId,is_new_customer:true,is_new_login:true,analysis:access};
const response=(data=ok,status=200)=>new Response(JSON.stringify(data),{status});
const hash=s=>createHash('sha256').update(s).digest('hex');
test('missing config and invalid destinations fail closed',()=>{
 assert.throws(()=>pilotConfig({}),/PILOT_NOT_CONFIGURED/);
 for(const url of ['http://example.supabase.co/functions/v1','https://example.com/functions/v1','https://example.supabase.co/functions/v1?redirect=1'])assert.throws(()=>pilotConfig({...env,THIRD_PARTY_API_URL:url}),/PILOT_NOT_CONFIGURED/);
});
test('registration matches deployed tp-v2 HMAC contract; repeat uses same session, fresh nonce',async()=>{
 const requests=[];const client=createPilotIdentityClient({env,clock:()=>1800000000000,fetcher:async(url,init)=>{requests.push({url,...init});return response();}});
 for(let i=0;i<2;i++)assert.equal((await client.registerLogin(session)).customer_id,customer);
 for(const r of requests){const h=r.headers;assert.equal(h['x-oauth-session-id'],sessionId);assert.equal(h['x-client-id'],uuid);assert.equal(h['x-deriv-app-id'],'test-app');assert.equal(r.redirect,'error');
 const expected=JSON.stringify(['tp-v2','POST',new URL(r.url).pathname,uuid,'test-app',sessionId,h['x-client-issued-at'],h['x-client-nonce'],hash(session.accessToken),hash(r.body)]);
 assert.equal(h['x-client-signature'],createHmac('sha256',Buffer.from(env.THIRD_PARTY_SITE_SIGNING_SECRET,'hex')).update(expected).digest('hex'));
 assert.deepEqual(JSON.parse(r.body),{active_account_id:session.activeAccountId,session_id:sessionId});}
 assert.notEqual(requests[0].headers['x-client-nonce'],requests[1].headers['x-client-nonce']);
});
test('check access supports verified alternate account without creating a login',async()=>{
 const client=createPilotIdentityClient({env,fetcher:async(url,init)=>{assert.ok(url.endsWith('/third-party-check-access'));assert.deepEqual(JSON.parse(init.body),{active_account_id:'OTHER_BROKER_ACCOUNT'});return response({success:true,analysis:{...access,has_purchased:true,has_access:true,reason:'active_license'}});}});
 assert.equal((await client.checkAccess({...session,activeAccountId:'OTHER_BROKER_ACCOUNT'})).analysis.has_access,true);
});
test('simulated sessions, fictional account IDs and missing consent never reach backend',async()=>{
 let calls=0;const client=createPilotIdentityClient({env,fetcher:async()=>{calls++;return response();}});
 for(const s of [{...session,mode:'simulated'},{...session,activeAccountId:'CR_ADMIN_TEST'},{...session,consent:false},{...session,accessToken:''}])await assert.rejects(client.registerLogin(s),/GENUINE_SESSION_REQUIRED/);
 assert.equal(calls,0);
});
test('backend refusal does not grant access or retry',async()=>{
 let calls=0;const client=createPilotIdentityClient({env,fetcher:async()=>{calls++;return response({success:false,code:'FORBIDDEN'},403);}});
 await assert.rejects(client.registerLogin(session),/FORBIDDEN/);assert.equal(calls,1);
});
test('malformed and contradictory entitlement responses fail closed',async()=>{
 for(const data of [{...ok,session_id:uuid},{...ok,analysis:{...access,has_access:true}},{...ok,analysis:{...access,price:'0'}}]){
 const client=createPilotIdentityClient({env,fetcher:async()=>response(data)});await assert.rejects(client.registerLogin(session),/INVALID_PILOT_RESPONSE/);}
});
