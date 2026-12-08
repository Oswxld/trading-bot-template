import {buildMpesaCheckoutRequest} from '../../server/third-party/checkout-request.mjs';
import {createPilotIdentityClient} from '../../server/third-party/identity-client.mjs';
import {isPaymentId,sameAmount,parsePaymentRecord} from '../../server/third-party/checkout-catalog.mjs';
import {issueCheckoutQuote,verifyCheckoutQuote,matchesCheckoutQuote} from '../../server/third-party/checkout-consent.mjs';
import {identityEnabled,verifyLoginReceipt} from '../../server/third-party/login-receipt.mjs';
import {configuredIdentityOrigin} from '../../server/third-party/identity-origin.mjs';
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const fail=(code,status)=>respond({success:false,code},status);
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
function presentCatalog(result,session,env,clock){
 const c=result.checkout_catalog;
 if(!c)return result;
 const issuedAt=clock();
 const methods=c.payment_methods.map(q=>{
  const expiry=Date.parse(q.quote_valid_until??'');
  const effective=q.available&&Number.isFinite(expiry)?{...q,quote_valid_until:new Date(Math.min(expiry,issuedAt+300000)).toISOString()}:q;
  const quote_token=issueCheckoutQuote(c,effective,session,{env,clock:()=>issuedAt});
  return quote_token?{...effective,quote_token}:{...q,available:false,reason:q.reason??'PRICING_UNAVAILABLE',estimated_amount:null,exchange_rate:null,quote_valid_until:null};
 });
 const ready=methods.filter(q=>q.available),expiry=ready.map(q=>q.quote_valid_until).sort()[0]??null;
 return {...result,pilot_checkout:ready.length?result.pilot_checkout:null,checkout_catalog:{...c,payment_methods:methods,quote_available:ready.length>0,pricing:{estimated:true,quote_valid_until:expiry}}};
}
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let raw='',n=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4096){await reader.cancel();throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}
  raw+=decoder.decode();return JSON.parse(raw);
 }finally{reader.releaseLock();}
}
export function createIdentityHandler({env=process.env,fetcher=fetch,clock=Date.now}={}){
 return async request=>{
  if(!identityEnabled(env))return fail('NOT_FOUND',404);
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  const origin=configuredIdentityOrigin(env);
  if(!origin||url.origin!==origin||request.headers.get('origin')!==origin||url.search||url.pathname!=='/api/third-party/identity')return fail('FORBIDDEN',403);
  if(request.headers.get('sec-fetch-site')&&!['same-origin','none'].includes(request.headers.get('sec-fetch-site')))return fail('FORBIDDEN',403);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['register','check','checkout','payment_status'].includes(body.action)||typeof body.accountId!=='string'||!ACCOUNT.test(body.accountId)||/_ADMIN_TEST$/i.test(body.accountId))return fail('BAD_REQUEST',400);
  // Phase 7 must return the quote token the customer actually confirmed.
  if(body.action==='checkout'&&!Object.hasOwn(body,'quoteToken'))return fail('QUOTE_CONFIRMATION_REQUIRED',409);
  const fields=body.action==='checkout'?['action','accountId','receipt','paymentId','phone','quoteToken']:body.action==='payment_status'?['action','accountId','receipt','paymentId']:['action','accountId','receipt'];
  if(Object.keys(body).length!==fields.length||!fields.every(k=>Object.hasOwn(body,k)))return fail('BAD_REQUEST',400);
  const auth=request.headers.get('authorization')??'';
  if(!auth.startsWith('Bearer '))return fail('GENUINE_SESSION_REQUIRED',401);
  try{
   const verified=verifyLoginReceipt(body.receipt,auth.slice(7),{env,clock});
   // The central service independently validates the live broker token and
   // account membership. The browser cannot assert an account identity.
   const session={...verified,activeAccountId:body.accountId};
   const client=createPilotIdentityClient({env,fetcher,clock});
   if(body.action==='checkout'){
    if(!isPaymentId(body.paymentId))return fail('BAD_REQUEST',400);
    const confirmed=verifyCheckoutQuote(body.quoteToken,session,{env,clock});
    const latest=await client.checkAccess(session),catalog=latest.checkout_catalog;
    if(latest.analysis.reason!=='purchase_required')return fail('ALREADY_PURCHASED',409);
    if(latest.pending_payment)return respond({success:false,code:'PAYMENT_PENDING',pending_payment:latest.pending_payment},409);
    const q=catalog?.payment_methods.find(r=>r.available&&r.method==='mpesa'&&r.channel_id===confirmed.channelId);
    if(!q||!matchesCheckoutQuote(confirmed,catalog,q)||Date.parse(q.quote_valid_until)<=clock()||confirmed.expiresAt<=clock()){
     return respond({success:false,code:'PRICE_OR_CHANNEL_CHANGED',requires_confirmation:true,...presentCatalog(latest,session,env,clock)},409);
    }
    let outbound;
    try{outbound=buildMpesaCheckoutRequest(session,{paymentId:body.paymentId,channelId:confirmed.channelId,amount:confirmed.amount,phone:body.phone},{env,clock});}catch{return fail('BAD_REQUEST',400);}
    // Use the amount actually confirmed, never silently substitute a fresh quote.
    let res,data;
    try{res=await fetcher(outbound,{signal:AbortSignal.timeout(45000)});data=await res.json();}catch{return fail('CHECKOUT_OUTCOME_UNKNOWN',503);}
    if(!res.ok||data?.success!==true){
     const code=['METHOD_UNAVAILABLE','PRICE_CHANGED','PRICE_OR_CHANNEL_CHANGED','PAYMENT_PENDING','CHECKOUT_CONFLICT','ALREADY_PURCHASED','BAD_REQUEST'].includes(data?.code)?data.code:'CHECKOUT_OUTCOME_UNKNOWN';
     return respond({success:false,code,...(['PRICE_CHANGED','PRICE_OR_CHANNEL_CHANGED'].includes(code)?{requires_confirmation:true}:{})},code==='CHECKOUT_OUTCOME_UNKNOWN'?503:409);
    }
    const rawPayment=data.payment;
    if(!rawPayment||rawPayment.id!==body.paymentId||rawPayment.method!=='mpesa'||rawPayment.currency!=='KES'||!sameAmount(rawPayment.amount,confirmed.amount,'mpesa','KES'))return fail('CHECKOUT_OUTCOME_UNKNOWN',503);
    // Checkout replies omit paid_at. For terminal records read the full
    // authenticated status instead of inventing payment evidence.
    if(rawPayment.status!=='pending'){
     const status=await client.paymentStatus(session,body.paymentId);
     if(!sameAmount(status.payment.amount,confirmed.amount,'mpesa','KES'))return fail('CHECKOUT_OUTCOME_UNKNOWN',503);
     return respond({success:true,payment:status.payment,outcome:'check_status'});
    }
    const p=parsePaymentRecord({...rawPayment,payment_method:rawPayment.method},body.paymentId),outcome=data.checkout?.outcome;
    if(!p)return fail('CHECKOUT_OUTCOME_UNKNOWN',503);
    if(!['accepted','unknown'].includes(outcome))return fail('CHECKOUT_OUTCOME_UNKNOWN',503);
    return respond({success:true,payment:p,outcome},res.status===202?202:200);
   }
   if(body.action==='payment_status')return respond({success:true,...await client.paymentStatus(session,body.paymentId)});
   const result=body.action==='register'?await client.registerLogin(session):await client.checkAccess(session);
   return respond({success:true,...presentCatalog(result,session,env,clock)});
  }catch(e){
   const code=e?.code;
   if(['QUOTE_CONFIRMATION_REQUIRED','QUOTE_EXPIRED'].includes(code))return respond({success:false,code,requires_confirmation:true},409);
   if(code==='GENUINE_SESSION_REQUIRED')return fail('GENUINE_SESSION_REQUIRED',401);
   if(code==='UNAUTHORIZED'){console.warn('[Customer identity] Upstream authentication rejected');return fail('UPSTREAM_AUTH_REJECTED',502);}
   if(code==='FORBIDDEN')return fail('FORBIDDEN',403);
   if(code==='BAD_REQUEST')return fail('BAD_REQUEST',400);
   if(code==='PAYMENT_NOT_FOUND')return fail('PAYMENT_NOT_FOUND',404);
   if(code==='RATE_LIMITED')return fail('RATE_LIMITED',429);
   if(['ACCOUNT_CONFLICT','CUSTOMER_NOT_FOUND'].includes(code))return fail(code,409);
   return fail('UNAVAILABLE',503);
  }
 };
}
export default {fetch:createIdentityHandler()};
