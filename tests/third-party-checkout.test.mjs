import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {issueLoginReceipt,verifyLoginReceipt} from '../server/third-party/login-receipt.mjs';
import {buildMpesaCheckoutRequest} from '../server/third-party/checkout-request.mjs';
import {testCheckoutHandler,testPalplussProvider,testSharedRoute} from './fixtures/checkout-v27.mjs';
const clientId='11111111-1111-4111-8111-111111111111',customerId='22222222-2222-4222-8222-222222222222',channelId='33333333-3333-4333-8333-333333333333',target='44444444-4444-4444-8444-444444444444',transactionId='55555555-5555-4555-8555-555555555555';
const developer='b3785f0e-5560-4fd6-b33b-7cc7364fba4e',tenant='3cfb30fa-d19b-4a96-a4f3-9a9fdf60c260';
const token='fixture-only-token',account='FIXTURE_REAL',clock=()=>1800000000000;
const config={OAUTH_REDIRECT_URI:'https://oswaldtest.vercel.app',CLIENT_ID:'fixture-app',THIRD_PARTY_CLIENT_ID:clientId,THIRD_PARTY_SITE_SIGNING_SECRET:'ab'.repeat(32),THIRD_PARTY_API_URL:'https://fixture.supabase.co/functions/v1'};
const merchant={provider:'palpluss',scope:'developer_mpesa',channel_id:developer,tenant_id:tenant,currency:'KES',environment:'production',enabled:true,verification_enabled:true,api_key_env:'THIRD_PARTY_MERCHANT_PALPLUSS_DEVELOPER_API_KEY'};
const session={...verifyLoginReceipt(issueLoginReceipt(token,3600,{env:config,clock}),token,{env:config,clock}),activeAccountId:account};
function fixture(options={}){
 const calls=[],nonces=new Set(),payments=new Map(),outcomes=new Map();
 const values={THIRD_PARTY_SITE_SECRETS_JSON:JSON.stringify({[clientId]:config.THIRD_PARTY_SITE_SIGNING_SECRET}),THIRD_PARTY_CHECKOUT_FINGERPRINT_KEY:'cd'.repeat(32),THIRD_PARTY_MERCHANTS_JSON:JSON.stringify({developer_mpesa:merchant}),THIRD_PARTY_MERCHANT_PALPLUSS_DEVELOPER_API_KEY:'fixture-only-api-key',THIRD_PARTY_LIVE_CHECKOUT_ENABLED:options.disabled?'false':'true',THIRD_PARTY_SHARED_CLIENT_ROUTING_ENABLED:'true',THIRD_PARTY_SHARED_CLIENT_VERIFICATION_READY:'true',SUPABASE_URL:'https://fixture.supabase.co'};
 const env=k=>values[k];
 const row={id:channelId,client_id:clientId,payment_method:'mpesa',provider:'palpluss',currency:'KES',is_active:true,recipient_type:'client',recipient_name:'Fixture merchant',provider_channel_id:target,credentials_ref:'developer_mpesa',configuration:{provider_scope:'developer_mpesa',shared_account_ref:'developer_mpesa',draft:false,routing_ready:true,authorization_status:'independently_verified',authorization_reference:'fixture only',channel_type:'TILL',shortcode:'1234567'}};
 const shared=testSharedRoute(row,merchant,env);
 assert.ok(shared);
 const route={provider:'palpluss',scope:'developer_mpesa',ref:'developer_mpesa',channelId:options.shared?target:developer,currency:'KES',recipientType:options.shared?'client':'developer',recipientName:options.shared?'Fixture merchant':'Meridian Analysis'};
 const inventory={success:true,data:{items:[{id:developer,tenantId:tenant,name:'Meridian Analysis',shortcode:'1979737',type:'TILL',category:'MERCHANT'},{id:target,tenantId:tenant,name:'Fixture merchant',shortcode:options.badInventory?'9999999':'1234567',type:'TILL',category:'MERCHANT'}]}};
 // No network fallback: only these exact mocked requests are accepted.
 const fetcher=async(url,init)=>{
  if(url==='https://api.derivws.com/trading/v1/options/accounts')return Response.json({data:[{account_id:account,account_type:'real'}]});
  if(url==='https://api.palpluss.com/v1/payment-wallet/channels'){calls.push({type:'inventory'});return Response.json(inventory);}
  if(url==='https://api.palpluss.com/v1/payments/stk'){
   const body=JSON.parse(init.body);calls.push({type:'stk',body});
   assert.equal(init.method,'POST');assert.equal(init.headers.Authorization,'Basic '+btoa('fixture-only-api-key:'));
   if(options.timeout)throw Error('fixture timeout');
   return Response.json({data:{status:'PENDING',type:'STK',tenantId:tenant,channelId:options.badResponse?target:body.channelId,accountReference:body.accountReference,currency:'KES',amount:body.amount,transactionId}});
  }
  throw Error('Unexpected fixture URL');
 };
 const deps={env,fetcher,now:()=>Math.floor(clock()/1000),clock,
 store:{getClient:async id=>id===clientId?{id,deriv_app_id:config.CLIENT_ID,is_active:true,paywall_enabled:true}:null,
 admitRequest:async(_client,_session,n)=>{if(nonces.has(n))return 'replay';nonces.add(n);return 'accepted';},
 findCustomers:async(id,field,value)=>id===clientId&&field==='deriv_real_account_id'&&value===account?[{id:customerId,client_id:clientId,deriv_real_account_id:account,deriv_demo_account_id:null}]:[]},
 rpc:{checkAccess:async()=>({website_active:true,has_access:false,price:'5.00',currency:'KES'})},
 read:{pending:async()=>[...payments.values()].find(x=>x.status==='pending')??null,
 channels:async id=>id===clientId?[{id:channelId,method:'mpesa',currency:'KES',ready:!options.inactive,...(options.shared?{sharedDestination:shared}:{})}]:[]},
 rates:{quote:async()=>({rate:'1',validUntil:new Date(clock()+60000).toISOString()})},
 checkout:{get:async(c,u,id)=>c===clientId&&u===customerId?payments.get(id)??null:null,
 prepare:async i=>{const p={...i,id:i.paymentId,reference:'TP-'+i.paymentId.replaceAll('-',''),route,status:'pending',claimedAt:null};payments.set(p.id,p);return p;},
 claim:async(p,f)=>{if(p.claimedAt||p.fingerprint!==f)return false;p.claimedAt=new Date(clock()).toISOString();return true;},
 record:async(p,result)=>{outcomes.set(p.id,result);},outcome:async p=>outcomes.get(p.id)??null},
 providers:{palpluss:testPalplussProvider(fetcher)}};
 const handler=testCheckoutHandler(deps),input={paymentId:randomUUID(),channelId,amount:'5',phone:'0712345678'};
 const request=(overrides={},identity=session)=>buildMpesaCheckoutRequest(identity,{...input,...overrides},{env:config,clock});
 return {calls,payments,outcomes,input,request,handler,run:async(overrides={},identity=session)=>{const res=await handler(request(overrides,identity));return {status:res.status,body:await res.json()};}};
}
const stk=f=>f.calls.filter(c=>c.type==='stk');
test('signed request reaches actual handler and provider adapter; accepted remains pending',async()=>{
 const f=fixture(),r=await f.run();assert.equal(r.status,200);assert.equal(r.body.payment.status,'pending');assert.equal(r.body.checkout.outcome,'accepted');assert.equal(r.body.next_action,'check_payment_status');assert.equal(stk(f).length,1);
 assert.deepEqual(stk(f)[0].body,{amount:5,phone:'254712345678',accountReference:'TP-'+f.input.paymentId.replaceAll('-',''),transactionDesc:'Analysis Tool lifetime access',channelId:developer,callbackUrl:'https://fixture.supabase.co/functions/v1/third-party-palpluss-webhook'});
 assert.ok(!JSON.stringify(r.body).includes(token));
});
test('shared account dispatch uses configured client channel, not developer channel',async()=>{
 const f=fixture({shared:true}),r=await f.run();assert.equal(r.status,200);assert.equal(r.body.checkout.outcome,'accepted');assert.equal(stk(f)[0].body.channelId,target);assert.equal(f.calls.filter(c=>c.type==='inventory').length,2);
});
test('same payment ID is not dispatched twice; different pending payment blocked',async()=>{
 const f=fixture();await f.run();const retry=await f.run();assert.equal(retry.body.checkout.outcome,'accepted');assert.equal(stk(f).length,1);const second=await f.run({paymentId:randomUUID()});assert.equal(second.body.code,'PAYMENT_PENDING');
});
test('disabled checkout, inactive channel and changed price do not create payment',async()=>{
 for(const [opts,overrides,code] of [[{disabled:true},{},'METHOD_UNAVAILABLE'],[{inactive:true},{},'METHOD_UNAVAILABLE'],[{}, {amount:'6'},'PRICE_CHANGED'],[{}, {channelId:randomUUID()},'METHOD_UNAVAILABLE']]){
  const f=fixture(opts),r=await f.run(overrides);assert.equal(r.body.code,code);assert.equal(f.payments.size,0);assert.equal(stk(f).length,0);
 }
});
test('client inventory mismatch blocks request before payment preparation',async()=>{
 const f=fixture({shared:true,badInventory:true}),r=await f.run();assert.equal(r.body.code,'METHOD_UNAVAILABLE');assert.equal(f.payments.size,0);assert.equal(stk(f).length,0);
});
test('provider mismatch or timeout stays pending and cannot automatically resend',async()=>{
 for(const opts of [{badResponse:true},{timeout:true}]){
  const f=fixture(opts),r=await f.run();assert.equal(r.status,202);assert.equal(r.body.payment.status,'pending');assert.equal(r.body.checkout.outcome,'unknown');await f.run();assert.equal(stk(f).length,1);
 }
});
test('invalid phone and synthetic admin session rejected before signing',()=>{
 const f=fixture();assert.throws(()=>f.request({phone:'123'}),/INVALID_PHONE/);assert.throws(()=>f.request({}, {...session,activeAccountId:'CR_ADMIN_TEST'}),/GENUINE_SESSION_REQUIRED/);
});
test('forged signature and account not owned by session rejected',async()=>{
 const f=fixture(),req=f.request();req.headers.set('x-client-signature','0'.repeat(64));const invalid=await f.handler(req);assert.equal(invalid.status,401);const other=await f.run({}, {...session,activeAccountId:'OTHER_ACCOUNT'});assert.equal(other.status,403);assert.equal(stk(f).length,0);
});
