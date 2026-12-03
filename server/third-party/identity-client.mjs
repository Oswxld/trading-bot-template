// Server-only adapter for the genuine Deriv identity integration.
import { createHash, createHmac, randomUUID } from 'node:crypto';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const digest=s=>createHash('sha256').update(s,'utf8').digest('hex');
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
export function parsePaymentMethods(value){
 if(!Array.isArray(value)||value.length>2)return null;
 const result=[],seen=new Set();
 for(const row of value){
  if(!row||typeof row!=='object'||Array.isArray(row)||!['mpesa','binance'].includes(row.method)||seen.has(row.method)||row.currency!==(row.method==='mpesa'?'KES':'USDT')||row.configured!==true||row.available!==false||!['inactive','integration_pending'].includes(row.status))return null;
  seen.add(row.method);result.push({method:row.method,currency:row.currency,configured:true,available:false,status:row.status});
 }
 return result;
}
export function parsePilotCheckout(v){
 if(!v||v.channel_id!=='b5163987-787d-471b-9603-c2af7fbbbf06'||v.amount!=='5.00'||v.currency!=='KES'||v.recipient!=='Meridian Analysis'||v.shortcode!=='1979737')return null;
 return {channel_id:v.channel_id,amount:v.amount,currency:v.currency,recipient:v.recipient,shortcode:v.shortcode};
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
  const payload=JSON.stringify(['tp-v2','POST',url.pathname,config.clientId,config.appId,session.id,issued,n,digest(session.accessToken),digest(body)]);
  const signature=createHmac('sha256',Buffer.from(config.secret,'hex')).update(payload,'utf8').digest('hex');
  let response,data;
  try{
   response=await fetcher(url.href,{method:'POST',headers:{Authorization:'Bearer '+session.accessToken,'Content-Type':'application/json','x-client-id':config.clientId,'x-deriv-app-id':config.appId,'x-oauth-session-id':session.id,'x-client-issued-at':issued,'x-client-nonce':n,'x-client-signature':signature},body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
   data=await response.json();
  }catch{throw error('PILOT_UNAVAILABLE');}
  if(!response.ok||data?.success!==true){
   const code=['UNAUTHORIZED','FORBIDDEN','ACCOUNT_CONFLICT','RATE_LIMITED','CUSTOMER_NOT_FOUND','UNAVAILABLE','BAD_REQUEST','PAYMENT_NOT_FOUND'].includes(data?.code)?data.code:'PILOT_UNAVAILABLE';
   throw error(code);
  }
  const access=analysis(data.analysis);
  if(endpoint==='third-party-payment-status'){
   const p=data.payment;
   if(!p||p.id!==paymentId||p.payment_method!=='mpesa'||p.currency!=='KES'||typeof p.amount!=='string'||!/^5(?:\.0{1,8})?$/.test(p.amount)||!['pending','paid','failed','cancelled','expired','refunded','partially_refunded','chargeback'].includes(p.status))throw error('INVALID_PILOT_RESPONSE');
   return {analysis:access,payment:{id:p.id,status:p.status}};
  }
  if(endpoint==='third-party-check-access'){
   const pending=data.pending_payment;
   if(pending!=null&&(!UUID.test(pending.id??'')||pending.status!=='pending'))throw error('INVALID_PILOT_RESPONSE');
   return {analysis:access,payment_methods:parsePaymentMethods(data.payment_methods),pilot_checkout:parsePilotCheckout(data.pilot_checkout),pending_payment:pending?{id:pending.id,status:'pending'}:null};
  }
  if(!UUID.test(data.customer_id??'')||data.session_id!==session.id||typeof data.is_new_customer!=='boolean'||typeof data.is_new_login!=='boolean'||!access.website_active)throw error('INVALID_PILOT_RESPONSE');
  return {customer_id:data.customer_id,session_id:session.id,is_new_customer:data.is_new_customer,is_new_login:data.is_new_login,analysis:access};
 }
 return Object.freeze({registerLogin:session=>call('third-party-authenticate-customer',session),checkAccess:session=>call('third-party-check-access',session),paymentStatus:(session,id)=>call('third-party-payment-status',session,id)});
}
