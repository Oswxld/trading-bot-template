// Transport-neutral HTTP boundary for a separate authenticated identity pilot.
// Not mounted in the trading application. No trading or payment routes exist here.
import {timingSafeEqual} from 'node:crypto';
import {CONSENT_TEXT} from './oauth-session.mjs';
const OPAQUE=/^[A-Za-z0-9_-]{43}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
const validAccount=s=>typeof s==='string'&&ACCOUNT.test(s)&&!/_ADMIN_TEST$/i.test(s);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&OPAQUE.test(a)&&OPAQUE.test(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"};
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
const fail=(code,status)=>reply({success:false,code},status);
function cleanAnalysis(a){
 if(!a||['website_active','has_access','has_purchased','paywall_enabled'].some(k=>typeof a[k]!=='boolean')||typeof a.price!=='string'||!/^\d{1,10}(?:\.\d{1,2})?$/.test(a.price)||Number(a.price)<=0||!['USD','KES','USDT'].includes(a.currency))throw Error('INVALID_PILOT_RESPONSE');
 const reason=!a.website_active?'website_inactive':a.has_purchased?'active_license':!a.paywall_enabled?'paywall_disabled':'purchase_required';
 if(a.reason!==reason||a.has_access!==(a.website_active&&(a.has_purchased||!a.paywall_enabled)))throw Error('INVALID_PILOT_RESPONSE');
 return {website_active:a.website_active,has_access:a.has_access,has_purchased:a.has_purchased,paywall_enabled:a.paywall_enabled,price:a.price,currency:a.currency,reason};
}
async function json(req){
 if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error('BAD_REQUEST');
 if(Number(req.headers.get('content-length')??0)>2048)throw Error('BAD_REQUEST');
 if(!req.body)throw Error('BAD_REQUEST');
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let count=0,raw='';
 try{
  while(true){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>2048){await reader.cancel();throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}
  raw+=decoder.decode();const body=JSON.parse(raw);
  if(!body||typeof body!=='object'||Array.isArray(body))throw Error('BAD_REQUEST');
  return body;
 }catch{throw Error('BAD_REQUEST');}finally{reader.releaseLock();}
}
function exact(body,keys){return Object.keys(body).length===keys.length&&keys.every(k=>Object.hasOwn(body,k));}
export function createPilotHttpHandler({origin,authenticateOperator,pilot}){
 const base=new URL(origin);
 if(base.origin!==origin||!(base.protocol==='https:'||(base.protocol==='http:'&&base.hostname==='localhost'))||typeof authenticateOperator!=='function'||!pilot)throw Error('PILOT_HTTP_NOT_CONFIGURED');
 return async function handle(req){
  try{
   const url=new URL(req.url);
   if(url.origin!==origin)return fail('FORBIDDEN',403);
   const routes={'/pilot/consent':'GET','/pilot/oauth/begin':'POST','/pilot/oauth/callback':'GET','/pilot/account/select':'POST','/pilot/logout':'POST'};
   if(!Object.hasOwn(routes,url.pathname))return fail('NOT_FOUND',404);
   if(routes[url.pathname]!==req.method)return fail('METHOD_NOT_ALLOWED',405);
   if(req.method==='POST'&&(req.headers.get('origin')!==origin||url.search))return fail('FORBIDDEN',403);
   // The host must verify a trusted authenticated operator session. It must not
   // derive identity or these secrets from arbitrary request headers or JSON.
   const op=await authenticateOperator(req);
   if(op?.authenticated!==true||!OPAQUE.test(op.binding??'')||!OPAQUE.test(op.csrf??''))return fail('UNAUTHORIZED',401);
   if(req.method==='POST'&&!equal(req.headers.get('x-pilot-csrf'),op.csrf))return fail('FORBIDDEN',403);
   if(url.pathname==='/pilot/consent'){
    if(url.search)return fail('BAD_REQUEST',400);
    return reply({success:true,consent:CONSENT_TEXT,csrf:op.csrf});
   }
   if(url.pathname==='/pilot/oauth/begin'){
    const body=await json(req);
    if(!exact(body,['consent'])||body.consent!==true)return fail('CONSENT_REQUIRED',400);
    const result=await pilot.begin({operatorBinding:op.binding,consent:true});
    const destination=new URL(result.authorizationUrl);
    if(destination.origin!=='https://auth.deriv.com'||destination.pathname!=='/oauth2/auth'||destination.username||destination.password)return fail('UNAVAILABLE',503);
    return reply({success:true,authorizationUrl:destination.href});
   }
   if(url.pathname==='/pilot/oauth/callback'){
    // No credential in response body or redirect URL. Never reflect the query.
    if(url.searchParams.has('error')||url.searchParams.getAll('state').length!==1||url.searchParams.getAll('code').length!==1)return fail('OAUTH_STATE_INVALID',400);
    const result=await pilot.complete({operatorBinding:op.binding,state:url.searchParams.get('state'),code:url.searchParams.get('code')});
    if(!Array.isArray(result.accounts)||result.accounts.length<1||result.accounts.length>2||result.accounts.some(a=>!validAccount(a.accountId)||!['real','demo'].includes(a.type)))return fail('UNAVAILABLE',503);
    return reply({success:true,accounts:result.accounts.map(a=>({accountId:a.accountId,type:a.type}))});
   }
   if(url.pathname==='/pilot/account/select'){
    const body=await json(req);
    if(!exact(body,['accountId'])||!validAccount(body.accountId))return fail('BAD_REQUEST',400);
    const result=await pilot.select({operatorBinding:op.binding,accountId:body.accountId});
    const response={success:true,analysis:cleanAnalysis(result.analysis)};
    if(Object.hasOwn(result,'customer_id')){
     if(!UUID.test(result.customer_id)||!UUID.test(result.session_id)||typeof result.is_new_customer!=='boolean'||typeof result.is_new_login!=='boolean')return fail('UNAVAILABLE',503);
     Object.assign(response,{customer_id:result.customer_id,session_id:result.session_id,is_new_customer:result.is_new_customer,is_new_login:result.is_new_login});
    }
    return reply(response);
   }
   const body=await json(req);
   if(!exact(body,[]))return fail('BAD_REQUEST',400);
   await pilot.logout(op.binding);
   return reply({success:true});
  }catch(e){
   const code=e?.code??e?.message;
   if(['BAD_REQUEST','OAUTH_STATE_INVALID','OPERATOR_CONSENT_REQUIRED'].includes(code))return fail(code,400);
   if(['GENUINE_SESSION_REQUIRED','UNAUTHORIZED'].includes(code))return fail('UNAUTHORIZED',401);
   if(code==='FORBIDDEN')return fail('FORBIDDEN',403);
   if(['PILOT_BUSY','ACCOUNT_CONFLICT'].includes(code))return fail(code,409);
   if(code==='RATE_LIMITED')return fail(code,429);
   return fail('UNAVAILABLE',503);
  }
 };
}
