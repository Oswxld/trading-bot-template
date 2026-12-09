// Server-only receipt for genuine Deriv code exchange, scoped to one website,
// app, configured origin, token and expiring login UUID.
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {pilotConfig} from './identity-client.mjs';
import {configuredIdentityOrigin} from './identity-origin.mjs';
// Preserve the legacy named export for old imports/tests only. Never use it
// as a general origin allowlist.
export const IDENTITY_ORIGIN='https://oswaldtest.vercel.app';
const LEGACY_CLIENT='ac3c3fa1-e114-43ae-9000-78c52ad33aa2';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const digest=x=>createHash('sha256').update(x).digest('hex');
const err=code=>Object.assign(new Error(code),{code});
export function identityEnabled(env=process.env){
 try{return Boolean(configuredIdentityOrigin(env)&&pilotConfig(env));}catch{return false;}
}
function config(env){
 const origin=configuredIdentityOrigin(env);
 if(!origin)throw err('IDENTITY_DISABLED');
 const c=pilotConfig(env);
 const key=createHmac('sha256',Buffer.from(c.secret,'hex')).update(JSON.stringify(['third-party-login-receipt-v2',c.clientId,c.appId,origin])).digest();
 return {...c,key,origin};
}
const sign=(key,body)=>createHmac('sha256',key).update(body).digest('hex');
export function issueLoginReceipt(token,expiresIn,{env=process.env,clock=Date.now,uuid=randomUUID}={}){
 if(!identityEnabled(env)||!TOKEN.test(token??''))return null;
 if(typeof expiresIn!=='number'||!Number.isFinite(expiresIn)||expiresIn<1)return null;
 const {clientId,appId,origin,key}=config(env),id=uuid(),iat=Math.floor(clock()/1000);
 if(!UUID.test(id))throw err('INVALID_RECEIPT');
 const exp=iat+Math.min(3600,Math.floor(expiresIn));
 const body=Buffer.from(JSON.stringify([2,clientId,appId,id,iat,exp,digest(token),origin])).toString('base64url');
 return body+'.'+sign(key,body);
}
export function verifyLoginReceipt(receipt,token,{env=process.env,clock=Date.now}={}){
 const {clientId,appId,key,secret,origin}=config(env);
 if(!TOKEN.test(token??'')||typeof receipt!=='string'||receipt.length>1024||!(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/).test(receipt))throw err('GENUINE_SESSION_REQUIRED');
 const [body,mac]=receipt.split('.');
 let data;
 try{data=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{throw err('GENUINE_SESSION_REQUIRED');}
 if(!Array.isArray(data))throw err('GENUINE_SESSION_REQUIRED');
 let signingKey=key;
 if(data[0]===1&&clientId===LEGACY_CLIENT&&origin===IDENTITY_ORIGIN&&data.length===7){
  // Only the original deployment may finish an unexpired pre-upgrade login.
  signingKey=createHmac('sha256',Buffer.from(secret,'hex')).update('oswaldtest-login-receipt-v1').digest();
 }else if(data[0]!==2||data.length!==8||data[7]!==origin)throw err('GENUINE_SESSION_REQUIRED');
 if(!timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(sign(signingKey,body),'hex')))throw err('GENUINE_SESSION_REQUIRED');
 const now=Math.floor(clock()/1000);
 if(data[1]!==clientId||data[2]!==appId||!UUID.test(data[3]??'')||!Number.isSafeInteger(data[4])||!Number.isSafeInteger(data[5])||data[4]>now+5||data[5]<=now||data[5]<=data[4]||data[5]-data[4]>3600||data[6]!==digest(token))throw err('GENUINE_SESSION_REQUIRED');
 return {id:data[3],mode:'verified-deriv',accessToken:token};
}
