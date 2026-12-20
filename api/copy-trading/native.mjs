// Legacy credential session only. The authorization header must be the user's
// own legacy token, not a master token and not a new Options OAuth credential.
import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {nativeCopyConfig} from '../../server/copy-trading/copy-provider.mjs';
import {performNativeCopyAction} from '../../server/copy-trading/legacy-native-copy.mjs';
import {validLegacyToken} from '../../server/copy-trading/legacy-copy-session.mjs';

const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify({provider:'legacy-native',...body}),{status,headers});
const fail=(code,status)=>respond({success:false,code},status);
const statuses={
 LEGACY_BAD_REQUEST:400,LEGACY_INVALID_STAKE_LIMIT:400,LEGACY_INVALID_TRADE_TYPE:400,
 LEGACY_TOKEN_REJECTED:401,LEGACY_SCOPE_REQUIRED:403,LEGACY_ACCOUNT_UNVERIFIED:403,LEGACY_ACCOUNT_MISMATCH:403,
 LEGACY_REAL_ACCOUNT_REQUIRED:403,LEGACY_READ_ONLY_MASTER_TOKEN_REQUIRED:403,LEGACY_SELF_COPY:409,
 LEGACY_CURRENCY_MISMATCH:409,LEGACY_ROLE_CONFLICT:409,LEGACY_MASTER_NOT_ACCEPTING_COPIERS:409,LEGACY_ALREADY_FOLLOWING:409,
 LEGACY_REQUEST_REJECTED:422,LEGACY_COPY_UNAVAILABLE:503,LEGACY_LINKS_DISABLED:503,
 LEGACY_CONNECTION_UNAVAILABLE:503,LEGACY_RESPONSE_INVALID:502,LEGACY_ROLE_UNVERIFIED:502,LEGACY_CHANGE_UNCONFIRMED:503
};
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
   if(size>16384){void reader.cancel().catch(()=>{});throw Error('BAD_REQUEST');}
   raw+=decoder.decode(value,{stream:true});}
  return JSON.parse(raw+decoder.decode());
 }finally{reader.releaseLock();}
}
export function createNativeCopyHandler({env=process.env,socketFactory,timeoutMs}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url),site=request.headers.get('sec-fetch-site');
  if(url.pathname!=='/api/copy-trading/native'||url.search||!isApprovedIdentityRequest(request,env)||(site&&!['same-origin','none'].includes(site)))
   return fail('FORBIDDEN',403);
  if(!nativeCopyConfig(env))return fail('LEGACY_COPY_UNAVAILABLE',503);
  const auth=request.headers.get('authorization')||'',credential=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!validLegacyToken(credential))return fail('LEGACY_TOKEN_REJECTED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('LEGACY_BAD_REQUEST',400);}
  try{
   const signal=AbortSignal.any([request.signal,AbortSignal.timeout(45000)]);
   const result=await performNativeCopyAction(body,{credential,env,socketFactory,timeoutMs,signal});
   return respond({success:true,...result});
  }catch(e){
   const code=typeof e?.code==='string'&&Object.hasOwn(statuses,e.code)?e.code:'LEGACY_CONNECTION_UNAVAILABLE';
   return fail(code,statuses[code]);
  }
 };
}
export default {fetch:createNativeCopyHandler()};
