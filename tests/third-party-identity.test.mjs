import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueLoginReceipt,verifyLoginReceipt} from '../server/third-party/login-receipt.mjs';
import {createIdentityHandler} from '../api/third-party/identity.mjs';
import {parsePaymentMethods} from '../server/third-party/identity-client.mjs';
const origin='https://oswaldtest.vercel.app',token='fixture-token',clock=()=>1800000000000;
const clientId='11111111-1111-4111-8111-111111111111',customer='22222222-2222-4222-8222-222222222222';
const env={OAUTH_REDIRECT_URI:origin,CLIENT_ID:'fixture-app',THIRD_PARTY_CLIENT_ID:clientId,THIRD_PARTY_SITE_SIGNING_SECRET:'ab'.repeat(32),THIRD_PARTY_API_URL:'https://fixture.supabase.co/functions/v1'};
const analysis={website_active:true,has_purchased:false,paywall_enabled:true,has_access:false,price:'75.00',currency:'USD',reason:'purchase_required'};
const receipt=issueLoginReceipt(token,3600,{env,clock});
test('receipt binds one genuine token, website, app, expiry and login UUID without storing the bearer',()=>{
 const first=verifyLoginReceipt(receipt,token,{env,clock});
 assert.equal(first.id,verifyLoginReceipt(receipt,token,{env,clock}).id);
 assert.notEqual(first.id,verifyLoginReceipt(issueLoginReceipt(token,3600,{env,clock}),token,{env,clock}).id);
 assert.ok(!Buffer.from(receipt.split('.')[0],'base64url').toString().includes(token));
 assert.throws(()=>verifyLoginReceipt(receipt,'other-token',{env,clock}),/GENUINE_SESSION_REQUIRED/);
 assert.throws(()=>verifyLoginReceipt(receipt,token,{env:{...env,CLIENT_ID:'another-app'},clock}),/GENUINE_SESSION_REQUIRED/);
 assert.throws(()=>verifyLoginReceipt(receipt,token,{env,clock:()=>clock()+3600000}),/GENUINE_SESSION_REQUIRED/);
 const otherEnv={...env,OAUTH_REDIRECT_URI:'https://another.example.com'};
 const other=issueLoginReceipt(token,3600,{env:otherEnv,clock});
 assert.ok(other);
 assert.throws(()=>verifyLoginReceipt(receipt,token,{env:otherEnv,clock}),/GENUINE_SESSION_REQUIRED/);
 assert.throws(()=>verifyLoginReceipt(other,token,{env,clock}),/GENUINE_SESSION_REQUIRED/);
});
function harness(){
 const calls=[];
 const handler=createIdentityHandler({env,clock,fetcher:async(url,init)=>{
  calls.push({url,init});
  const session=init.headers['x-oauth-session-id'];
  return new Response(JSON.stringify({success:true,analysis,...(url.endsWith('authenticate-customer')?{customer_id:customer,session_id:session,is_new_customer:true,is_new_login:true}:{})}));
 }});
 const request=(body={},opts={})=>handler(new Request((opts.origin??origin)+'/api/third-party/identity',{method:'POST',headers:{origin:opts.headerOrigin??origin,'Content-Type':'application/json',Authorization:'Bearer '+(opts.token??token)},body:JSON.stringify({action:'register',accountId:'FIXTURE_REAL',receipt,...body})}));
 return {calls,request};
}
test('register and check use one stable session ID and fresh signed request nonces',async()=>{
 const h=harness();
 const first=await (await h.request()).json();assert.equal(first.success,true);assert.equal(first.customer_id,customer);
 const second=await (await h.request({action:'check',accountId:'FIXTURE_DEMO'})).json();assert.equal(second.analysis.has_access,false);
 assert.ok(h.calls[0].url.endsWith('authenticate-customer'));assert.ok(h.calls[1].url.endsWith('check-access'));
 assert.equal(h.calls[0].init.headers['x-oauth-session-id'],h.calls[1].init.headers['x-oauth-session-id']);
 assert.notEqual(h.calls[0].init.headers['x-client-nonce'],h.calls[1].init.headers['x-client-nonce']);
 assert.match(h.calls[0].init.headers['x-client-signature'],/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(first).includes(token));assert.ok(!JSON.stringify(second).includes(token));
});
test('no calls for simulation IDs, forged receipts, mismatched tokens and origins',async()=>{
 const h=harness();
 for(const [body,opts,status] of [[{accountId:'CR_ADMIN_TEST'},{},400],[{receipt:'fake'},{},401],[{},{token:'forged'},401],[{},{origin:'https://other.example.com'},403],[{},{headerOrigin:'https://other.example.com'},403],[{extra:true},{},400]]){
  assert.equal((await h.request(body,opts)).status,status);
 }
 assert.equal(h.calls.length,0);
});

test('upstream authentication failure is distinct from invalid local login receipt',async()=>{
 const handler=createIdentityHandler({env,clock,fetcher:async()=>new Response(JSON.stringify({success:false,code:'UNAUTHORIZED'}),{status:401})});
 const response=await handler(new Request(origin+'/api/third-party/identity',{method:'POST',headers:{origin,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'register',accountId:'FIXTURE_REAL',receipt})}));
 assert.equal(response.status,502);
 assert.equal((await response.json()).code,'UPSTREAM_AUTH_REJECTED');
});

test('payment method preview accepts only recognized disabled methods and strips private fields',()=>{
 const row={method:'mpesa',currency:'KES',configured:true,available:false,status:'inactive',privateField:'fixture'};
 assert.deepEqual(parsePaymentMethods([row]),[{method:'mpesa',currency:'KES',configured:true,available:false,status:'inactive'}]);
 for(const value of [null,[{...row,available:true}],[row,row],[{...row,currency:'USD'}],[{...row,method:'unknown'}]])assert.equal(parsePaymentMethods(value),null);
 assert.deepEqual(parsePaymentMethods([]),[]);
});
