import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {configuredIdentityOrigin,isApprovedIdentityRequest} from './identity-origin.mjs';
import {identityEnabled,issueLoginReceipt,verifyLoginReceipt} from './login-receipt.mjs';
import {pilotConfig,createPilotIdentityClient} from './identity-client.mjs';
import {buildMpesaCheckoutRequest} from './checkout-request.mjs';
import {createIdentityHandler} from '../../api/third-party/identity.mjs';

const one='11111111-1111-4111-8111-111111111111',two='22222222-2222-4222-8222-222222222222';
const sessionId='33333333-3333-4333-8333-333333333333',nonce='44444444-4444-4444-8444-444444444444';
const token='genuine-mock-token',clock=()=>1796494000000,uuid=()=>sessionId;
const env={THIRD_PARTY_CLIENT_ID:one,THIRD_PARTY_SITE_SIGNING_SECRET:'a'.repeat(64),CLIENT_ID:'app-one',THIRD_PARTY_API_URL:'https://example.supabase.co/functions/v1',OAUTH_REDIRECT_URI:'https://one.example/'};
const env2={...env,THIRD_PARTY_CLIENT_ID:two,CLIENT_ID:'app-two',THIRD_PARTY_SITE_SIGNING_SECRET:'b'.repeat(64),OAUTH_REDIRECT_URI:'https://two.example/'};
const issue=(e=env)=>issueLoginReceipt(token,3600,{env:e,clock,uuid});
const verify=(r,e=env,t=token,c=clock)=>verifyLoginReceipt(r,t,{env:e,clock:c});
test('configured sites receive their own origin-bound receipts',()=>{
 for(const e of [env,env2]){
  assert.equal(identityEnabled(e),true);
  assert.deepEqual(verify(issue(e),e),{id:sessionId,mode:'verified-deriv',accessToken:token});
 }
});
test('no cross-site, app, token, origin or expiry substitution',()=>{
 const receipt=issue();
 for(const e of [env2,{...env,CLIENT_ID:'wrong'},{...env,OAUTH_REDIRECT_URI:'https://other.example/'},{...env,THIRD_PARTY_SITE_SIGNING_SECRET:'c'.repeat(64)}])
  assert.throws(()=>verify(receipt,e));
 assert.throws(()=>verify(receipt,env,'another-token'));
 assert.throws(()=>verify(receipt,env,token,()=>clock()+3600000));
 assert.throws(()=>verify(receipt.slice(0,-1)+(receipt.endsWith('a')?'b':'a')));
});
test('no missing or unsafe trusted origin',()=>{
 for(const uri of [undefined,'http://one.example','https://one.example:1234','https://one.example/a','https://one.example/?x=1','https://user@one.example','https://one.example/#x']){
  const e={...env,OAUTH_REDIRECT_URI:uri};
  assert.equal(configuredIdentityOrigin(e),null);
  assert.equal(identityEnabled(e),false);
  assert.equal(issue(e),null);
 }
 assert.equal(identityEnabled({...env,THIRD_PARTY_SITE_SIGNING_SECRET:undefined}),false);
});
test('legacy receipt accepted only by the original configured site',()=>{
 const old={...env,THIRD_PARTY_CLIENT_ID:'ac3c3fa1-e114-43ae-9000-78c52ad33aa2',OAUTH_REDIRECT_URI:'https://oswaldtest.vercel.app/'};
 const hash=createHash('sha256').update(token).digest('hex'),iat=clock()/1000;
 const body=Buffer.from(JSON.stringify([1,old.THIRD_PARTY_CLIENT_ID,old.CLIENT_ID,sessionId,iat,iat+3600,hash])).toString('base64url');
 const key=createHmac('sha256',Buffer.from(old.THIRD_PARTY_SITE_SIGNING_SECRET,'hex')).update('oswaldtest-login-receipt-v1').digest();
 const receipt=body+'.'+createHmac('sha256',key).update(body).digest('hex');
 assert.equal(verify(receipt,old).id,sessionId);
 assert.throws(()=>verify(receipt,env));
 assert.throws(()=>verify(receipt,{...old,OAUTH_REDIRECT_URI:'https://other.example/'}));
});
test('real Node HMAC binds request origin and body',async()=>{
 const s={...verify(issue()),activeAccountId:'CR123'};
 const request=buildMpesaCheckoutRequest(s,{paymentId:nonce,channelId:sessionId,amount:'500.00',phone:'0712345678'},{env,clock,nonce:()=>nonce});
 const body=await request.text(),url=new URL(request.url),cfg=pilotConfig(env);
 const hash=x=>createHash('sha256').update(x,'utf8').digest('hex');
 const expected=createHmac('sha256',Buffer.from(cfg.secret,'hex')).update(JSON.stringify(['tp-v3','POST',url.pathname,cfg.clientId,cfg.appId,s.id,String(clock()/1000),nonce,hash(token),hash(body),'https://one.example'])).digest('hex');
 assert.equal(request.headers.get('x-client-signature'),expected);
 assert.equal(request.headers.get('x-client-origin'),'https://one.example');
 assert.equal(request.headers.get('x-client-signature-version'),'3');
 assert.throws(()=>buildMpesaCheckoutRequest({...s,mode:'admin-test'},{},{env,clock}));
});
test('genuine identity client signs both websites independently',async()=>{
 for(const e of [env,env2]){
  const client=createPilotIdentityClient({env:e,clock,nonce:()=>nonce,fetcher:async(url,init)=>{
   assert.equal(init.headers['x-client-id'],e.THIRD_PARTY_CLIENT_ID);
   assert.equal(init.headers['x-client-origin'],configuredIdentityOrigin(e));
   assert.equal(init.headers['x-client-signature-version'],'3');
   return {ok:true,json:async()=>({success:true,analysis:{website_active:true,has_purchased:false,paywall_enabled:true,has_access:false,price:'5.00',currency:'KES',reason:'purchase_required'}})};
  }});
  await client.checkAccess({...verify(issue(e),e),activeAccountId:'CR123'});
  await assert.rejects(()=>client.checkAccess({mode:'admin-test',activeAccountId:'CR123_ADMIN_TEST'}));
 }
});
test('identity endpoint rejects cross-origin, wrong domain and simulation accounts before network',async()=>{
 const h=createIdentityHandler({env,clock,fetcher:async()=>{throw Error('No network expected')}});
 const request=(target,origin,account='CR123')=>new Request(target,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'check',accountId:account,receipt:issue()})});
 assert.equal((await h(request('https://one.example/api/third-party/identity','https://two.example'))).status,403);
 assert.equal((await h(request('https://two.example/api/third-party/identity','https://one.example'))).status,403);
 assert.equal((await h(request('https://one.example/api/third-party/identity','https://one.example','CR123_ADMIN_TEST'))).status,400);
});

test('any configured client domain accepts only its exact www/non-www counterpart and keeps canonical signatures',async()=>{
 for(const host of ['apexwealth.site','another-client.co.ke','new-brand.com','sample.example']){
 const apex='https://'+host,www='https://www.'+host;
 for(const canonical of [apex,www]){
  const e={...env,OAUTH_REDIRECT_URI:canonical},receipt=issue(e);
  let calls=0;
  const handler=createIdentityHandler({env:e,clock,fetcher:async(url,init)=>{
   calls++;
   assert.equal(init.headers['x-client-origin'],canonical);
   assert.equal(init.headers['x-client-id'],e.THIRD_PARTY_CLIENT_ID);
   assert.equal(init.headers['x-client-signature-version'],'3');
   return {ok:true,json:async()=>({success:true,analysis:{website_active:true,has_purchased:false,paywall_enabled:true,has_access:false,price:'5.00',currency:'KES',reason:'purchase_required'}})};
  }});
  const req=(target,origin,r=receipt)=>new Request(target+'/api/third-party/identity',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'check',accountId:'CR123',receipt:r})});
  for(const browser of [apex,www]){
   assert.equal(isApprovedIdentityRequest(req(browser,browser),e),true);
   assert.equal((await handler(req(browser,browser))).status,200);
  }
  for(const [target,origin] of [[apex,www],[www,apex],['https://evil.example','https://evil.example'],[apex+'.evil.example',apex+'.evil.example'],[www,'null']]){
   assert.equal(isApprovedIdentityRequest(req(target,origin),e),false);
   assert.equal((await handler(req(target,origin))).status,403);
  }
  assert.equal((await handler(req(www,www,'forged'))).status,401);
  assert.equal(calls,2);
 }
 }
 const approved='https://www.apexwealth.site';
 assert.equal(isApprovedIdentityRequest(new Request(approved,{headers:{Origin:approved}}),env),false);
 for(const host of ['localhost','127.0.0.1','foo.localhost']){
  const e={...env,OAUTH_REDIRECT_URI:'https://'+host},alias='https://www.'+host;
  assert.equal(isApprovedIdentityRequest(new Request(alias,{headers:{Origin:alias}}),e),false);
 }
});
