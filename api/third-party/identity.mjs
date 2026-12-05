import {buildMpesaCheckoutRequest} from '../../server/third-party/checkout-request.mjs';
import {createPilotIdentityClient,pilotConfig} from '../../server/third-party/identity-client.mjs';
import {identityEnabled,verifyLoginReceipt} from '../../server/third-party/login-receipt.mjs';
import {configuredIdentityOrigin} from '../../server/third-party/identity-origin.mjs';
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const fail=(code,status)=>respond({success:false,code},status);
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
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
  const fields=body.action==='checkout'?['action','accountId','receipt','paymentId','phone']:body.action==='payment_status'?['action','accountId','receipt','paymentId']:['action','accountId','receipt'];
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
    if(pilotConfig(env).clientId!=='ac3c3fa1-e114-43ae-9000-78c52ad33aa2')return fail('FORBIDDEN',403);
    const latest=await client.checkAccess(session), q=latest.pilot_checkout;
    if(!q||latest.analysis.reason!=='purchase_required')return fail('METHOD_UNAVAILABLE',409);
    let outbound;
    try{outbound=buildMpesaCheckoutRequest(session,{paymentId:body.paymentId,channelId:q.channel_id,amount:q.amount,phone:body.phone},{env,clock});}catch{return fail('BAD_REQUEST',400);}
    // A real provider request, only after the central OswaldTest eligibility check.
    let res,data;
    try{res=await fetcher(outbound,{signal:AbortSignal.timeout(45000)});data=await res.json();}catch{return fail('CHECKOUT_OUTCOME_UNKNOWN',503);}
    if(!res.ok||data?.success!==true){
      const code=['METHOD_UNAVAILABLE','PRICE_CHANGED','PAYMENT_PENDING','CHECKOUT_CONFLICT','ALREADY_PURCHASED','BAD_REQUEST'].includes(data?.code)?data.code:'CHECKOUT_OUTCOME_UNKNOWN';
      return fail(code,code==='CHECKOUT_OUTCOME_UNKNOWN'?503:409);
    }
    const p=data.payment, outcome=data.checkout?.outcome;
    if(!p||p.id!==body.paymentId||p.method!=='mpesa'||p.currency!=='KES'||typeof p.amount!=='string'||!/^5(?:\.0{1,8})?$/.test(p.amount)||p.status!=='pending'||!['accepted','unknown'].includes(outcome))return fail('CHECKOUT_OUTCOME_UNKNOWN',503);
    return respond({success:true,payment:{id:p.id,amount:p.amount,currency:'KES',status:'pending'},outcome},res.status===202?202:200);
   }
   if(body.action==='payment_status'){
    if(pilotConfig(env).clientId!=='ac3c3fa1-e114-43ae-9000-78c52ad33aa2')return fail('FORBIDDEN',403);
    return respond({success:true,...await client.paymentStatus(session,body.paymentId)});
   }
   const result=body.action==='register'?await client.registerLogin(session):await client.checkAccess(session);
   return respond({success:true,...result});
  }catch(e){
   const code=e?.code;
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
