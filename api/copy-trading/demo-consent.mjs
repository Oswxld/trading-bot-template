import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {bulkCopySelected} from '../../server/copy-trading/copy-provider.mjs';
import {verifyBulkFollowerContext} from '../../server/copy-trading/bulk-master-context.mjs';
import {dispatchConfigured} from '../../server/copy-trading/broker-master-broadcast.mjs';
import {validAccountId} from '../../server/copy-trading/master-identity.mjs';
import {demoCopyConsent,DEMO_COPY_CONSENT_VERSION} from '../../server/copy-trading/demo-copy-consent.mjs';
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify({...body,executionEnabled:false}),{status,headers});
const fail=(code,status)=>respond({success:false,code},status);
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let raw='',size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
   if(size>2048){void reader.cancel().catch(()=>{});throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}
  return JSON.parse(raw+decoder.decode());
 }finally{reader.releaseLock();}
}
export function createDemoConsentHandler({env=process.env,fetcher=fetch,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url),site=request.headers.get('sec-fetch-site');
  if(url.pathname!=='/api/copy-trading/demo-consent'||url.search||!isApprovedIdentityRequest(request,env)||
    (site&&!['same-origin','none'].includes(site)))return fail('FORBIDDEN',403);
  if(env.COPY_TRADING_DEMO_CONTROLS!=='true')return fail('DEMO_COPY_UNAVAILABLE',503);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||!validAccountId(body.accountId)||body.accountType!=='demo'||
   typeof body.recordId!=='string'||!UUID.test(body.recordId)||!['read','start','pause','resume','stop'].includes(body.action))return fail('BAD_REQUEST',400);
  const active=['start','resume'].includes(body.action),common=['accountId','accountType','recordId','action'];
  const keys=body.action==='read'?common:[...common,'expectedRevision',...(active?['expectedSettingsRevision','consentVersion','accepted']:[])];
  if(Object.keys(body).length!==keys.length||!keys.every(k=>Object.hasOwn(body,k))||
   (body.action!=='read'&&!int(body.expectedRevision,0,2147483646))||
   (active&&(!int(body.expectedSettingsRevision,1,2147483647)||body.consentVersion!==DEMO_COPY_CONSENT_VERSION||body.accepted!==true)))return fail('BAD_REQUEST',400);
  let db;
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   const bulk=bulkCopySelected(env);
   if(bulk&&active&&!dispatchConfigured(env,'demo'))return fail('BULK_COPY_UNAVAILABLE',503);
   db=factory({env,reuseClient:bulk});
   const scopedEnv=bulk?await verifyBulkFollowerContext({...body,env,query:db.query,accessToken,fetcher,activate:active}):env;
   const control=await demoCopyConsent({...body,accessToken},{env:scopedEnv,fetcher,query:db.query});
   return respond({success:true,control});
  }catch(e){
   if(e?.code==='GENUINE_SESSION_REQUIRED')return fail(e.code,401);
   if(['DEMO_COPY_INVALID','FOLLOWER_ACCOUNT_NOT_VERIFIED'].includes(e?.code))return fail('DEMO_COPY_INVALID',403);
   if(e?.code==='DEMO_COPY_CONFLICT')return fail(e.code,409);
   return fail('DEMO_COPY_OUTCOME_UNKNOWN',503);
  }finally{try{await db?.close?.();}catch{}}
 };
}
export default {fetch:createDemoConsentHandler()};
