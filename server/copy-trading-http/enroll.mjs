import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {bulkCopySelected} from '../../server/copy-trading/copy-provider.mjs';
import {bulkManagementEnabled} from '../../server/copy-trading/bulk-profile-store.mjs';
import {verifyBulkFollowerContext} from '../../server/copy-trading/bulk-master-context.mjs';
import {validAccountId} from '../../server/copy-trading/master-identity.mjs';
import {followerConfig,COPY_CONSENT_VERSION} from '../../server/copy-trading/follower-authorization.mjs';
import {credentialVaultReady} from '../../server/copy-trading/credential-vault.mjs';
import {enrollPendingFollower} from '../../server/copy-trading/credential-store.mjs';

const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_BYTES=16384;
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const fail=(code,status)=>respond({success:false,code,executionEnabled:false},status);
const exactKeys=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const declared=request.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BYTES))throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let raw='',size=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>MAX_BYTES){void reader.cancel().catch(()=>{});throw Error('BAD_REQUEST');}
   raw+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(raw+decoder.decode());
 }finally{reader.releaseLock();}
}
const statuses={
 GENUINE_SESSION_REQUIRED:401,
 FOLLOWER_ACCOUNT_NOT_VERIFIED:403,
 MASTER_CANNOT_FOLLOW:403,
 FOLLOWER_CREDENTIAL_REJECTED:422,
 FOLLOWER_CONSENT_REQUIRED:422,
 FOLLOWER_ENROLLMENT_EXISTS:409,
 ENROLLMENT_OUTCOME_UNKNOWN:503,
 FOLLOWER_AUTHORIZATION_DISABLED:503,
 CREDENTIAL_STORE_DISABLED:503
};

// Default off. Explicit real-account enrollment configuration is separate from
// demo and from any activation or order dispatch. Do not enable on production
// until credential intake, abuse controls and broker capability are reviewed.
export function createFollowerEnrollmentHandler({env=process.env,fetcher=fetch,enableEnrollment=false,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  if(url.pathname!=='/api/copy-trading/enroll'||url.search||!isApprovedIdentityRequest(request,env))return fail('FORBIDDEN',403);
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return fail('FORBIDDEN',403);
  const bulk=bulkCopySelected(env);
  if((!enableEnrollment&&env.COPY_TRADING_REAL_ENROLLMENT_ENABLED!=='true'&&env.COPY_TRADING_DEMO_CONTROLS!=='true')||(bulk?!bulkManagementEnabled(env):!followerConfig(env)||!credentialVaultReady(env)))return fail('FOLLOWER_ENROLLMENT_UNAVAILABLE',503);
  const auth=request.headers.get('authorization')||'';
  const accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  if(!exactKeys(body,['accountId','accountType','pat','consent',...(bulk?['masterAccountId']:[])])||
     !validAccountId(body.accountId)||!['real','demo'].includes(body.accountType)||
     typeof body.pat!=='string'||!TOKEN.test(body.pat)||
     !(bulk?validAccountId(body.masterAccountId)&&exactKeys(body.consent,['accepted','version','accountId','accountType','masterAccountId']):exactKeys(body.consent,['accepted','version','accountId','accountType'])))return fail('BAD_REQUEST',400);
  if(!enableEnrollment&&(body.accountType==='real'?env.COPY_TRADING_REAL_ENROLLMENT_ENABLED!=='true':env.COPY_TRADING_DEMO_CONTROLS!=='true'))return fail('FOLLOWER_ENROLLMENT_UNAVAILABLE',503);
  if(body.consent.accepted!==true||body.consent.version!==COPY_CONSENT_VERSION||
     body.consent.accountId!==body.accountId||body.consent.accountType!==body.accountType||(bulk&&body.consent.masterAccountId!==body.masterAccountId))return fail('FOLLOWER_CONSENT_REQUIRED',422);
  let db;
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   db=factory({env,reuseClient:bulk});
   const scopedEnv=bulk?await verifyBulkFollowerContext({...body,env,query:db.query,accessToken,fetcher}):env;
   const record=await enrollPendingFollower({...body,accessToken},{env:scopedEnv,fetcher,query:db.query});
   if(record?.state!=='pending'||record.executionAuthorized!==false||record.credentialStored!==true||
      record.accountId!==body.accountId||record.accountType!==body.accountType||
      record.consentVersion!==COPY_CONSENT_VERSION||!UUID.test(record.recordId))return fail('ENROLLMENT_OUTCOME_UNKNOWN',503);
   return respond({success:true,executionEnabled:false,enrollment:{
    recordId:record.recordId,accountId:record.accountId,accountType:record.accountType,currency:record.currency,
    state:'pending',...(bulk?{masterAccountId:body.masterAccountId}:{}),consentVersion:record.consentVersion,consentAt:record.consentAt,credentialStored:true
   }},201);
  }catch(e){
   // Never return raw upstream errors, headers, submitted secrets or SQL.
   const code=typeof e?.code==='string'&&Object.hasOwn(statuses,e.code)?e.code:'FOLLOWER_ENROLLMENT_UNAVAILABLE';
   return fail(code,statuses[code]??503);
  }finally{try{await db?.close?.();}catch{}}
 };
}
export default {fetch:createFollowerEnrollmentHandler()};
