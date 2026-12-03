// Server-only request construction. No transport or payment dispatch in this module.
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {pilotConfig} from './identity-client.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
const hash=s=>createHash('sha256').update(s,'utf8').digest('hex');
export function buildMpesaCheckoutRequest(session,input,{env=process.env,clock=Date.now,nonce=randomUUID}={}){
 const config=pilotConfig(env);
 if(session?.mode!=='verified-deriv'||!UUID.test(session.id??'')||!ACCOUNT.test(session.activeAccountId??'')||
 /_ADMIN_TEST$/i.test(session.activeAccountId)||!(/^[A-Za-z0-9._~+/=-]{1,8192}$/).test(session.accessToken??''))throw Error('GENUINE_SESSION_REQUIRED');
 if(!input||Object.keys(input).sort().join(',')!=='amount,channelId,paymentId,phone'||
 !UUID.test(input.paymentId??'')||!UUID.test(input.channelId??'')||typeof input.amount!=='string'||
 !/^\d{1,10}(?:\.0{1,2})?$/.test(input.amount)||Number(input.amount)<=0||
 typeof input.phone!=='string'||input.phone.length>24)throw Error('INVALID_CHECKOUT');
 const phone=input.phone.replace(/[ -]/g,'').replace(/^\+/,'').replace(/^0/,'254');
 if(!/^254[17]\d{8}$/.test(phone))throw Error('INVALID_PHONE');
 const url=new URL(config.base+'/third-party-create-checkout');
 const body=JSON.stringify({active_account_id:session.activeAccountId,payment_id:input.paymentId,payment_method:'mpesa',channel_id:input.channelId,expected_amount:input.amount,expected_currency:'KES',phone_number:phone});
 const issued=String(Math.floor(clock()/1000)),n=nonce();
 if(!/^\d{10}$/.test(issued)||!UUID.test(n))throw Error('INVALID_REQUEST_METADATA');
 const signature=createHmac('sha256',Buffer.from(config.secret,'hex')).update(JSON.stringify(['tp-v2','POST',url.pathname,config.clientId,config.appId,session.id,issued,n,hash(session.accessToken),hash(body)]),'utf8').digest('hex');
 return new Request(url,{method:'POST',headers:{Authorization:'Bearer '+session.accessToken,'Content-Type':'application/json','x-client-id':config.clientId,'x-deriv-app-id':config.appId,'x-oauth-session-id':session.id,'x-client-issued-at':issued,'x-client-nonce':n,'x-client-signature':signature},body,redirect:'error',cache:'no-store'});
}
