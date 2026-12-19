import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {masterConfig,validAccountId,verifyCopyRole} from '../../server/copy-trading/master-identity.mjs';
import {credentialVaultReady} from '../../server/copy-trading/credential-vault.mjs';
import {bulkManagementEnabled} from '../../server/copy-trading/bulk-profile-store.mjs';
import {dispatchConfigured} from '../../server/copy-trading/broker-master-broadcast.mjs';
import {discoverBulkRole} from '../../server/copy-trading/bulk-master-context.mjs';
import {bulkSiteConfig} from '../../server/copy-trading/bulk-site-registry.mjs';
import {nativeCopySelected,nativeCopyConfig,bulkCopySelected} from '../../server/copy-trading/copy-provider.mjs';
import {credentialDatabaseDiagnostic} from '../../server/copy-trading/credential-database.mjs';

const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const fail=(code,status)=>respond({success:false,code},status);
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let raw='',size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}
  raw+=decoder.decode();return JSON.parse(raw);
 }finally{reader.releaseLock();}
}

export function createCopyRoleHandler({env=process.env,fetcher=fetch,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  if(url.pathname!=='/api/copy-trading/role'||url.search||!isApprovedIdentityRequest(request,env))return fail('FORBIDDEN',403);
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return fail('FORBIDDEN',403);
  // Capability discovery only. The native endpoint independently authorizes
  // the actual legacy account; a modern OAuth login is not legacy proof.
  if(nativeCopySelected(env))return respond({success:true,enabled:false,executionEnabled:false,
   provider:'legacy-native',nativeConnectionAvailable:!!nativeCopyConfig(env)});
  const bulk=bulkCopySelected(env);
  if(!(bulk?bulkSiteConfig(env):masterConfig(env)))return respond({success:true,enabled:false,executionEnabled:false});
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.hasOwn(body,'accountId')||!validAccountId(body.accountId))return fail('BAD_REQUEST',400);
  const auth=request.headers.get('authorization')||'';
  if(!auth.startsWith('Bearer '))return fail('GENUINE_SESSION_REQUIRED',401);
  let db,stage='configuration',databaseDiagnostic=null;
  try{
   if(bulk){
    const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
    db=factory({env,reuseClient:true});
    const role=await discoverBulkRole({env,
     query:async (...args)=>{
      stage='database';
      try{return await db.query(...args);}catch(error){
       databaseDiagnostic=error?.diagnostic??credentialDatabaseDiagnostic(error);
       throw error;
      }
     },
     fetcher:async (...args)=>{stage='broker';return fetcher(...args);},
     accountId:body.accountId,accessToken:auth.slice(7)});
    const management=bulkManagementEnabled(env),enrollmentEnabled=management&&role.role==='follower'&&
     (role.accountType==='real'?env.COPY_TRADING_REAL_ENROLLMENT_ENABLED==='true':env.COPY_TRADING_DEMO_CONTROLS==='true')&&
     typeof env.COPY_TRADING_CREDENTIAL_KEY==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(env.COPY_TRADING_CREDENTIAL_KEY);
    return respond({success:true,enabled:true,executionEnabled:false,provider:'bulk',managementEnabled:management,enrollmentEnabled,copyModeConfigured:dispatchConfigured(env,role.accountType),...role,
     ...(management&&env.COPY_TRADING_DASHBOARD_ENABLED==='true'?{dashboardEnabled:true}:{})});
   }
   const role=await verifyCopyRole({accountId:body.accountId,accessToken:auth.slice(7)},{env,fetcher});
   const manualMasterOrderEnabled=role.role==='master'&&role.accountType==='demo'&&env.COPY_TRADING_MANUAL_MASTER_ENDPOINT==='true'&&env.COPY_TRADING_MASTER_DEMO_TRANSPORT==='true';
   // This is route discovery, not authorization; the purchase endpoint verifies again.
   const realRouteConfigured=env.COPY_TRADING_REAL_MASTER_ENDPOINT==='true'||env.COPY_TRADING_REAL_MASTER_TRANSPORT==='true';
   const manualRealMasterOrderEnabled=role.role==='master'&&role.accountType==='real'&&env.COPY_TRADING_REAL_MASTER_ENDPOINT==='true'&&env.COPY_TRADING_REAL_MASTER_TRANSPORT==='true';
   const enrollmentEnabled=role.role==='follower'&&(role.accountType==='real'?env.COPY_TRADING_REAL_ENROLLMENT_ENABLED==='true':env.COPY_TRADING_DEMO_CONTROLS==='true')&&credentialVaultReady(env);
   return respond({success:true,enabled:true,executionEnabled:false,enrollmentEnabled,...role,
    ...(env.COPY_TRADING_DASHBOARD_ENABLED==='true'?{dashboardEnabled:true}:{}),
    ...(env.COPY_TRADING_ANALYSIS_MASTER_QUOTES==='true'&&(manualRealMasterOrderEnabled||(manualMasterOrderEnabled&&(env.COPY_TRADING_DEMO_PILOT_ENABLED==='true'||(env.COPY_TRADING_DEMO_CONTROLS==='true'&&env.COPY_TRADING_DEMO_ORDER_DISPATCH==='true'))))?{analysisMasterQuoteEnabled:true}:{}),
    ...(role.accountType==='demo'?{accountId:body.accountId,manualMasterOrderEnabled}:realRouteConfigured?{accountId:body.accountId,manualRealMasterOrderEnabled}:{})});
  }catch(e){
   if(e?.code==='GENUINE_SESSION_REQUIRED')return fail(e.code,401);
   if(['ACCOUNT_NOT_VERIFIED','MASTER_TYPE_MISMATCH'].includes(e?.code))return fail('ACCOUNT_NOT_VERIFIED',403);
   const allowedDatabaseDiagnostics=new Set(['COPY_DATABASE_ROLE_UNSAFE','COPY_DATABASE_AUTH_FAILED','COPY_DATABASE_TLS_FAILED','COPY_DATABASE_CONNECTION_FAILED','COPY_DATABASE_SCHEMA_FAILED','COPY_CONFIGURATION_UNAVAILABLE','COPY_DATABASE_UNAVAILABLE']);
   return fail(stage==='database'?(allowedDatabaseDiagnostics.has(databaseDiagnostic)?databaseDiagnostic:(!databaseDiagnostic&&e?.code==='BULK_SITE_UNVERIFIED'?'COPY_SITE_BINDING_MISMATCH':'COPY_DATABASE_UNAVAILABLE')):stage==='broker'?'COPY_BROKER_VERIFICATION_UNAVAILABLE':'COPY_CONFIGURATION_UNAVAILABLE',503);
  }finally{try{await db?.close?.();}catch{}}
 };
}
export default {fetch:createCopyRoleHandler()};

