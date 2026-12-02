// Standalone server-side OAuth session service. Not an endpoint or browser module.
// The caller must be an authenticated operator of the isolated pilot.
// In-memory storage is for a single-process test harness, not serverless production.
import {createHash, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import {createPilotIdentityClient} from './identity.mjs';
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$/;
const OPAQUE=/^[A-Za-z0-9_-]{43}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const random=()=>randomBytes(32).toString('base64url');
const err=code=>Object.assign(new Error(code),{code});
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const validAccount=x=>typeof x==='string'&&ACCOUNT.test(x)&&!/_ADMIN_TEST$/i.test(x);
const limit=128;
export const CONSENT_TEXT='This separate identity pilot records your verified Deriv account IDs, website association, and login event to determine Analysis Tool access. It submits no trades, charges, or payments.';

export function createStandaloneOAuthPilot({env=process.env,fetcher=fetch,identity,clock=Date.now}={}){
 const appId=env.CLIENT_ID?.trim();
 let redirect;
 try{redirect=new URL(env.PILOT_OAUTH_REDIRECT_URI);}catch{throw err('PILOT_OAUTH_NOT_CONFIGURED');}
 // A dedicated registered callback, not the trading site's root OAuth route.
 if(!ACCOUNT.test(appId??'')||redirect.username||redirect.password||redirect.search||redirect.hash||redirect.pathname!=='/pilot/oauth/callback'||!(redirect.protocol==='https:'||(redirect.protocol==='http:'&&redirect.hostname==='localhost')))throw err('PILOT_OAUTH_NOT_CONFIGURED');
 const client=identity??createPilotIdentityClient({env,fetcher,clock});
 const pending=new Map(), sessions=new Map();
 const cleanup=()=>{const now=clock();for(const map of [pending,sessions])for(const [key,value] of map)if(value.expiresAt<=now)map.delete(key);};
 function revoke(binding){pending.delete(binding);sessions.delete(binding);}
 async function brokerJson(url,init){
  try{
   const res=await fetcher(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
   if(!res.ok)throw err('BROKER_REJECTED');
   const body=await res.json();
   if(!body||typeof body!=='object'||Array.isArray(body))throw err('BROKER_RESPONSE_INVALID');
   return body;
  }catch(e){throw err(e?.code==='BROKER_REJECTED'?'BROKER_REJECTED':'BROKER_UNAVAILABLE');}
 }
 function begin({operatorBinding,consent}){
  // The binding is a random server-issued authenticated operator-session identifier,
  // not a caller-provided account ID. Do not expose it in a redirect URL.
  if(!OPAQUE.test(operatorBinding??'')||consent!==true)throw err('OPERATOR_CONSENT_REQUIRED');
  cleanup();revoke(operatorBinding);
  if(pending.size+sessions.size>=limit)throw err('PILOT_BUSY');
  const state=random(),verifier=random();
  pending.set(operatorBinding,{state,verifier,expiresAt:clock()+5*60*1000});
  const url=new URL('https://auth.deriv.com/oauth2/auth');
  url.search=new URLSearchParams({response_type:'code',client_id:appId,redirect_uri:redirect.href,scope:'trade',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
  return {authorizationUrl:url.href};
 }
 async function complete({operatorBinding,state,code}){
  cleanup();
  const p=pending.get(operatorBinding);
  if(!p)throw err('OAUTH_STATE_INVALID');
  // Consume before the asynchronous exchange; neither success nor failure can replay.
  pending.delete(operatorBinding);
  if(!equal(p.state,state)||typeof code!=='string'||!code||code.length>4096)throw err('OAUTH_STATE_INVALID');
  const token=await brokerJson('https://auth.deriv.com/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',client_id:appId,redirect_uri:redirect.href,code,code_verifier:p.verifier}).toString()});
  if(!TOKEN.test(token.access_token??'')||!Number.isFinite(token.expires_in)||token.expires_in<=0||String(token.token_type??'').toLowerCase()!=='bearer')throw err('BROKER_RESPONSE_INVALID');
  // No OTP, WebSocket connection, trade, balance mutation or payment is requested.
  const list=await brokerJson('https://api.derivws.com/trading/v1/options/accounts',{method:'GET',headers:{Authorization:'Bearer '+token.access_token,Accept:'application/json'}});
  if(!Array.isArray(list.data)||!list.data.length||list.data.length>2)throw err('ACCOUNT_CONFLICT');
  const accounts=new Map(),types=new Set();
  for(const row of list.data){
   if(!validAccount(row?.account_id)||!['real','demo'].includes(row?.account_type)||accounts.has(row.account_id)||types.has(row.account_type))throw err('ACCOUNT_CONFLICT');
   accounts.set(row.account_id,row.account_type);types.add(row.account_type);
  }
  const session={id:randomUUID(),mode:'verified-deriv',consent:true,accessToken:token.access_token,accounts,expiresAt:clock()+Math.min(900,token.expires_in)*1000,registered:false,busy:false};
  // A new begin or revoke while the exchange is running invalidates the old callback.
  if(!inflight.has(operatorBinding)||inflight.get(operatorBinding)!==p)throw err('OAUTH_STATE_INVALID');
  sessions.set(operatorBinding,session);
  return {accounts:[...accounts].map(([accountId,type])=>({accountId,type}))};
 }
 const inflight=new Map();
 function cancel(binding){revoke(binding);inflight.delete(binding);}
 function start(input){if(input?.consent===true&&OPAQUE.test(input.operatorBinding??''))inflight.delete(input.operatorBinding);return begin(input);}
 async function finish(input){
  const binding=input?.operatorBinding,p=pending.get(binding);
  if(!p||inflight.has(binding))throw err('OAUTH_STATE_INVALID');
  inflight.set(binding,p);
  try{return await complete(input);}finally{if(inflight.get(binding)===p)inflight.delete(binding);}
 }
 async function select({operatorBinding,accountId}){
  cleanup();const s=sessions.get(operatorBinding);
  if(!s||!s.accounts.has(accountId)||!validAccount(accountId))throw err('GENUINE_SESSION_REQUIRED');
  if(s.busy)throw err('PILOT_BUSY');
  s.busy=true;
  try{
   const verified={id:s.id,mode:s.mode,consent:s.consent,accessToken:s.accessToken,activeAccountId:accountId};
   const result=s.registered?await client.checkAccess(verified):await client.registerLogin(verified);
   if(sessions.get(operatorBinding)!==s||s.expiresAt<=clock())throw err('GENUINE_SESSION_REQUIRED');
   s.registered=true;
   // Return only the API adapter's validated identity/access metadata, never the bearer.
   return result;
  }finally{s.busy=false;}
 }
 return Object.freeze({begin:start,complete:finish,select,logout:cancel});
}
