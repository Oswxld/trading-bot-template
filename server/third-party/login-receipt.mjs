// Server-only, OswaldTest-only login receipt. No additional credential storage.
// Existing browser OAuth token handling is unchanged; this signed proof binds
// the exact token from a genuine code exchange to one expiring login UUID.
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {pilotConfig} from './identity-client.mjs';
export const IDENTITY_ORIGIN='https://oswaldtest.vercel.app';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const digest=x=>createHash('sha256').update(x).digest('hex');
const err=code=>Object.assign(new Error(code),{code});
export function identityEnabled(env=process.env){
 try{
  const redirect=new URL(env.OAUTH_REDIRECT_URI);
  return redirect.origin===IDENTITY_ORIGIN&&redirect.pathname==='/'&&!redirect.search&&!redirect.hash&&!redirect.username&&!redirect.password;
 }catch{return false;}
}
function config(env){
 if(!identityEnabled(env))throw err('IDENTITY_DISABLED');
 const c=pilotConfig(env);
 // Derive a different key for login receipts; never use an Edge signature as a receipt.
 const key=createHmac('sha256',Buffer.from(c.secret,'hex')).update('oswaldtest-login-receipt-v1').digest();
 return {...c,key};
}
const sign=(key,body)=>createHmac('sha256',key).update(body).digest('hex');
export function issueLoginReceipt(token,expiresIn,{env=process.env,clock=Date.now,uuid=randomUUID}={}){
 if(!identityEnabled(env)||!TOKEN.test(token??''))return null;
 if(typeof expiresIn!=='number'||!Number.isFinite(expiresIn)||expiresIn<1)return null;
 const {clientId,appId,key}=config(env),id=uuid(),iat=Math.floor(clock()/1000);
 if(!UUID.test(id))throw err('INVALID_RECEIPT');
 const exp=iat+Math.min(3600,Math.floor(expiresIn));
 const body=Buffer.from(JSON.stringify([1,clientId,appId,id,iat,exp,digest(token)])).toString('base64url');
 return body+'.'+sign(key,body);
}
export function verifyLoginReceipt(receipt,token,{env=process.env,clock=Date.now}={}){
 const {clientId,appId,key}=config(env);
 if(!TOKEN.test(token??'')||typeof receipt!=='string'||receipt.length>1024||!(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/).test(receipt))throw err('GENUINE_SESSION_REQUIRED');
 const [body,mac]=receipt.split('.');
 if(!timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(sign(key,body),'hex')))throw err('GENUINE_SESSION_REQUIRED');
 let data;
 try{data=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{throw err('GENUINE_SESSION_REQUIRED');}
 const now=Math.floor(clock()/1000);
 if(!Array.isArray(data)||data.length!==7||data[0]!==1||data[1]!==clientId||data[2]!==appId||!UUID.test(data[3]??'')||!Number.isSafeInteger(data[4])||!Number.isSafeInteger(data[5])||data[4]>now+5||data[5]<=now||data[5]<=data[4]||data[5]-data[4]>3600||data[6]!==digest(token))throw err('GENUINE_SESSION_REQUIRED');
 return {id:data[3],mode:'verified-deriv',accessToken:token};
}
