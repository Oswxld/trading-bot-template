// A short-lived signed quote binds the amount and visible destination to
// the verified login and deployment. It is not a payment or access grant.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {pilotConfig} from './identity-client.mjs';
import {configuredIdentityOrigin} from './identity-origin.mjs';
import {paymentAmount,isPaymentId} from './checkout-catalog.mjs';
const fail=code=>{throw Object.assign(new Error(code),{code});};
const keyFor=env=>{
 const c=pilotConfig(env),origin=configuredIdentityOrigin(env);
 if(!origin)fail('IDENTITY_DISABLED');
 return createHmac('sha256',Buffer.from(c.secret,'hex')).update(JSON.stringify(['third-party-checkout-consent-v1',c.clientId,c.appId,origin])).digest();
};
const mac=(key,s)=>createHmac('sha256',key).update(s).digest('hex');
function details(catalog,q){
 if(!catalog||!q||q.available!==true||q.method!=='mpesa'||q.currency!=='KES')return null;
 const amount=paymentAmount(q.estimated_amount,q.method,q.currency);
 if(!amount||!isPaymentId(q.channel_id))return null;
 return [q.channel_id,q.method,q.currency,amount,q.recipient,q.shortcode,catalog.product.price,catalog.product.currency];
}
export function issueCheckoutQuote(catalog,q,session,{env=process.env,clock=Date.now}={}){
 const d=details(catalog,q);
 const expiry=Math.min(Date.parse(q?.quote_valid_until??''),clock()+5*60000);
 if(!d||!Number.isFinite(expiry)||expiry<=clock())return null;
 const body=Buffer.from(JSON.stringify([1,session.id,session.activeAccountId,expiry,...d])).toString('base64url');
 return body+'.'+mac(keyFor(env),body);
}
export function verifyCheckoutQuote(token,session,{env=process.env,clock=Date.now}={}){
 if(typeof token!=='string'||token.length>2048||!/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(token))fail('QUOTE_CONFIRMATION_REQUIRED');
 const [body,sig]=token.split('.');
 if(!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(mac(keyFor(env),body),'hex')))fail('QUOTE_CONFIRMATION_REQUIRED');
 let v;try{v=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{fail('QUOTE_CONFIRMATION_REQUIRED');}
 if(!Array.isArray(v)||v.length!==12||v[0]!==1||v[1]!==session.id||v[2]!==session.activeAccountId||!Number.isSafeInteger(v[3]))fail('QUOTE_CONFIRMATION_REQUIRED');
 if(v[3]<=clock())fail('QUOTE_EXPIRED');
 return {expiresAt:v[3],details:v.slice(4),channelId:v[4],amount:v[7]};
}
export function matchesCheckoutQuote(confirmed,catalog,q){
 const d=details(catalog,q);return d!==null&&JSON.stringify(d)===JSON.stringify(confirmed.details);
}
