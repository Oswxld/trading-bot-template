// Server-only adapter for the genuine Deriv identity integration.
import { randomUUID } from 'node:crypto';
import {signSiteRequest} from './site-request-signature.mjs';
import {parsePaymentMethods,parsePilotCheckout,parseCheckoutCatalog,parsePaymentRecord} from './checkout-catalog.mjs';
export {parsePaymentMethods,parsePilotCheckout};
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const error=code=>Object.assign(new Error(code),{code});
export function pilotConfig(env=process.env){
 const clientId=env.THIRD_PARTY_CLIENT_ID?.trim(), secret=env.THIRD_PARTY_SITE_SIGNING_SECRET?.trim(), appId=env.CLIENT_ID?.trim();
 let url;
 try{url=new URL(env.THIRD_PARTY_API_URL);}catch{throw error('PILOT_NOT_CONFIGURED');}
 if(!UUID.test(clientId??'')||!(/^[a-f0-9]{64}$/).test(secret??'')||!ACCOUNT.test(appId??'')||url.protocol!=='https:'||!(/^[a-z0-9]+\.supabase\.co$/).test(url.hostname)||url.username||url.password||url.port||url.search||url.hash||!/^\/functions\/v1\/?$/.test(url.pathname))throw error('PILOT_NOT_CONFIGURED');
 return Object.freeze({clientId,secret,appId,base:url.origin+'/functions/v1'});
}
function requireSession(session){
 // This object MUST originate from a server-verified OAuth exchange receipt,
 // never from an untrusted browser request or an Admin Test Kit identity.
 if(session?.mode!=='verified-deriv'||!TOKEN.test(session.accessToken??'')||!UUID.test(session.id??'')||!ACCOUNT.test(session.activeAccountId??'')||/_ADMIN_TEST$/i.test(session.activeAccountId))throw error('GENUINE_SESSION_REQUIRED');
}
function analysis(value){
 if(!value||['website_active','has_purchased','paywall_enabled','has_access'].some(k=>typeof value[k]!=='boolean')||typeof value.price!=='string'||!/^\d{1,10}(?:\.\d{1,2})?$/.test(value.price)||Number(value.price)<=0||!['USD','KES','USDT'].includes(value.currency))throw error('INVALID_PILOT_RESPONSE');
 const reason=!value.website_active?'website_inactive':value.has_purchased?'active_license':!value.paywall_enabled?'paywall_disabled':'purchase_required';
 if(value.reason!==reason||value.has_access!==(value.website_active&&(value.has_purchased||!value.paywall_enabled)))throw error('INVALID_PILOT_RESPONSE');
 return {website_active:value.website_active,has_purchased:value.has_purchased,paywall_enabled:value.paywall_enabled,has_access:value.has_access,price:value.price,currency:value.currency,reason};
}
export function createPilotIdentityClient({env=process.env,fetcher=fetch,clock=Date.now,nonce=randomUUID}={}){
 const config=pilotConfig(env);
 async function call(endpoint,session,paymentId){
  requireSession(session);
  const url=new URL(config.base+'/'+endpoint);
  if(endpoint==='third-party-payment-status'&&!UUID.test(paymentId??''))throw error('BAD_REQUEST');
  const body=JSON.stringify({active_account_id:session.activeAccountId,...(endpoint==='third-party-authenticate-customer'?{session_id:session.id}:endpoint==='third-party-payment-status'?{payment_id:paymentId}:{})});
  const issued=String(Math.floor(clock()/1000)),n=nonce();
  if(!/^\d{10}$/.test(issued)||!UUID.test(n))throw error('INVALID_REQUEST_METADATA');
  const signature=signSiteRequest(config,session,{path:url.pathname,body,issued,nonce:n,env});
  let response,data;
  try{
   response=await fetcher(url.href,{method:'POST',headers:{Authorization:'Bearer '+session.accessToken,'Content-Type':'application/json','x-client-id':config.clientId,'x-deriv-app-id':config.appId,'x-oauth-session-id':session.id,'x-client-issued-at':issued,'x-client-nonce':n,...signature},body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
   data=await response.json();
  }catch{throw error('PILOT_UNAVAILABLE');}
  if(!response.ok||data?.success!==true){
   const code=['UNAUTHORIZED','FORBIDDEN','ACCOUNT_CONFLICT','RATE_LIMITED','CUSTOMER_NOT_FOUND','UNAVAILABLE','BAD_REQUEST','PAYMENT_NOT_FOUND'].includes(data?.code)?data.code:'PILOT_UNAVAILABLE';
   throw error(code);
  }
  const access=analysis(data.analysis);
  if(endpoint==='third-party-payment-status'){
   const p=parsePaymentRecord(data.payment,paymentId);
   if(!p)throw error('INVALID_PILOT_RESPONSE');
   return {analysis:access,payment:p};
  }
  if(endpoint==='third-party-check-access'){
   const pending=data.pending_payment;
   if(pending!=null&&(!UUID.test(pending.id??'')||pending.status!=='pending'))throw error('INVALID_PILOT_RESPONSE');
   const catalog=data.checkout_catalog==null?null:parseCheckoutCatalog(data.checkout_catalog,access);
   if(data.checkout_catalog!=null&&!catalog)throw error('INVALID_PILOT_RESPONSE');
   if(catalog&&((catalog.pending_payment?.id??null)!==(pending?.id??null)))throw error('INVALID_PILOT_RESPONSE');
   // Legacy shape remains read-only during the frontend migration. Derive it
   // from the validated catalog rather than trusting a separate pilot quote.
   const q=catalog?.payment_methods.find(r=>r.method==='mpesa'&&r.available);
   const pilot=q?parsePilotCheckout({channel_id:q.channel_id,amount:String(Number(q.estimated_amount))+'.00',currency:q.currency,recipient:q.recipient,shortcode:q.shortcode}):null;
   return {analysis:access,payment_methods:parsePaymentMethods(data.payment_methods),pilot_checkout:pilot,pending_payment:pending?{id:pending.id,status:'pending'}:null,checkout_catalog:catalog};
  }
  if(!UUID.test(data.customer_id??'')||data.session_id!==session.id||typeof data.is_new_customer!=='boolean'||typeof data.is_new_login!=='boolean'||!access.website_active)throw error('INVALID_PILOT_RESPONSE');
  return {customer_id:data.customer_id,session_id:session.id,is_new_customer:data.is_new_customer,is_new_login:data.is_new_login,analysis:access};
 }
 return Object.freeze({registerLogin:session=>call('third-party-authenticate-customer',session),checkAccess:session=>call('third-party-check-access',session),paymentStatus:(session,id)=>call('third-party-payment-status',session,id)});
}
