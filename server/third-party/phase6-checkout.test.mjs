import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCheckoutCatalog,parsePaymentRecord,paymentAmount,parsePilotCheckout} from './checkout-catalog.mjs';
import {issueCheckoutQuote,verifyCheckoutQuote,matchesCheckoutQuote} from './checkout-consent.mjs';
import {createIdentityHandler} from '../../api/third-party/identity.mjs';
import {issueLoginReceipt} from './login-receipt.mjs';
const clientId='11111111-1111-4111-8111-111111111111',channel='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333',login='44444444-4444-4444-8444-444444444444';
const now=1796494000000,clock=()=>now,expiry=new Date(now+60000).toISOString(),accessToken='mock-token';
const env={THIRD_PARTY_CLIENT_ID:clientId,THIRD_PARTY_SITE_SIGNING_SECRET:'a'.repeat(64),CLIENT_ID:'app-one',THIRD_PARTY_API_URL:'https://example.supabase.co/functions/v1',OAUTH_REDIRECT_URI:'https://one.example/'};
const session={id:login,mode:'verified-deriv',accessToken,activeAccountId:'CR123'};
const analysis=(price='500.00',currency='KES')=>({website_active:true,has_purchased:false,paywall_enabled:true,has_access:false,price,currency,reason:'purchase_required'});
const catalog=(price='500.00',currency='KES',amount='500',recipient='Authorized merchant',shortcode='1234567')=>({product:{name:'Analysis Tool',price,currency,billing_type:'one_time',access_type:'lifetime'},quote_only:true,pending_payment:null,payment_methods:[{channel_id:channel,method:'mpesa',currency:'KES',required_fields:['phone_number'],available:true,estimated_amount:amount,exchange_rate:'1.00000000',quote_valid_until:expiry,recipient,shortcode}],quote_available:true,pricing:{estimated:true,quote_valid_until:expiry}});
const issue=c=>issueCheckoutQuote(c,c.payment_methods[0],session,{env,clock});
test('dynamic prices, currency conversion and merchant catalog',()=>{
 for(const [price,currency,amount] of [['5.00','KES','5'],['500.00','KES','500'],['10000.00','KES','10000'],['75.00','USD','9769']]){
  const c=catalog(price,currency,amount);assert.ok(parseCheckoutCatalog(c,analysis(price,currency)));assert.ok(parsePilotCheckout({channel_id:channel,amount,currency:'KES',recipient:'Other merchant',shortcode:'12345'}));
 }
 assert.equal(paymentAmount('5.50','mpesa','KES'),null);
 assert.equal(paymentAmount('9007199254740992','mpesa','KES'),null);
});
test('quote is bound to session, account, site, product, channel, recipient, amount and time',()=>{
 const c=catalog(),token=issue(c),q=verifyCheckoutQuote(token,session,{env,clock});
 assert.ok(matchesCheckoutQuote(q,c,c.payment_methods[0]));
 for(const changed of [catalog('700.00','KES','700'),catalog('500.00','KES','500','Changed merchant'),catalog('500.00','KES','500','Authorized merchant','7654321')])assert.equal(matchesCheckoutQuote(q,changed,changed.payment_methods[0]),false);
 assert.throws(()=>verifyCheckoutQuote(token,{...session,activeAccountId:'CR456'},{env,clock}));
 assert.throws(()=>verifyCheckoutQuote(token,session,{env:{...env,THIRD_PARTY_CLIENT_ID:id},clock}));
 assert.throws(()=>verifyCheckoutQuote(token,session,{env,clock:()=>now+60001}));
 assert.throws(()=>verifyCheckoutQuote(token.slice(0,-1)+(token.endsWith('a')?'b':'a'),session,{env,clock}));
});
test('unsupported provider cannot become a live method',()=>{
 const c=catalog();c.payment_methods[0]={...c.payment_methods[0],method:'binance',currency:'USDT',required_fields:[]};
 assert.equal(parseCheckoutCatalog(c,analysis()),null);
});
test('historical transaction keeps original amount across a price change',()=>{
 assert.equal(parsePaymentRecord({id,payment_method:'mpesa',currency:'KES',amount:'500.00000000',status:'paid',paid_at:expiry,expires_at:expiry},id).amount,'500.00000000');
 assert.equal(parsePaymentRecord({id,payment_method:'mpesa',currency:'KES',amount:'500',status:'paid'},id),null);
});
async function exercise({changed=false,missing=false,pending=false,wrongResponse=false,providerError=false}={}){
 const original=catalog(),token=issue(original);
 const receipt=issueLoginReceipt(accessToken,3600,{env,clock,uuid:()=>login});
 let dispatches=0;
 const h=createIdentityHandler({env,clock,fetcher:async(input)=>{
  if(typeof input==='string'){
   const c=changed?catalog('700.00','KES','700'):catalog();
   const pendingPayment=pending?{id,payment_method:'mpesa',amount:'500',currency:'KES',status:'pending',expires_at:expiry}:null;
   if(pending){c.pending_payment=pendingPayment;c.payment_methods=[];c.quote_available=false;c.pricing.quote_valid_until=null;}
   return new Response(JSON.stringify({success:true,analysis:analysis(c.product.price),checkout_catalog:c,pending_payment:pendingPayment?{id,status:'pending'}:null,payment_methods:[]}));
  }
  dispatches++;const b=await input.json();assert.equal(b.expected_amount,'500.00000000');assert.equal(b.channel_id,channel);assert.equal(input.headers.get('x-client-signature-version'),'3');
  if(providerError)throw Error('mock provider failure');
  return new Response(JSON.stringify({success:true,payment:{id,method:'mpesa',amount:wrongResponse?'700':'500.00000000',currency:'KES',status:'pending',expires_at:expiry},checkout:{outcome:'accepted'}}));
 }});
 const body={action:'checkout',accountId:'CR123',receipt,paymentId:id,phone:'0712345678',...(missing?{}:{quoteToken:token})};
 const res=await h(new Request('https://one.example/api/third-party/identity',{method:'POST',headers:{Origin:'https://one.example','Content-Type':'application/json',Authorization:'Bearer '+accessToken},body:JSON.stringify(body)}));
 return {status:res.status,data:await res.json(),dispatches};
}
test('confirmed dynamic checkout dispatches once with authorized amount',async()=>{const r=await exercise();assert.equal(r.status,200);assert.equal(r.dispatches,1);});
test('stale quote, missing consent and pending payment never dispatch',async()=>{
 for(const [options,code] of [[{changed:true},'PRICE_OR_CHANNEL_CHANGED'],[{missing:true},'QUOTE_CONFIRMATION_REQUIRED'],[{pending:true},'PAYMENT_PENDING']]){
  const r=await exercise(options);assert.equal(r.status,409);assert.equal(r.data.code,code);assert.equal(r.dispatches,0);
 }
});
test('mismatched response or lost response is uncertain, never retried',async()=>{
 for(const options of [{wrongResponse:true},{providerError:true}]){const r=await exercise(options);assert.equal(r.status,503);assert.equal(r.data.code,'CHECKOUT_OUTCOME_UNKNOWN');assert.equal(r.dispatches,1);}
});
