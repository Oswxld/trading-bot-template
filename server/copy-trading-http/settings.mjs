import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {bulkCopySelected} from '../../server/copy-trading/copy-provider.mjs';
import {verifyBulkSite} from '../../server/copy-trading/bulk-site-registry.mjs';
import {validAccountId} from '../../server/copy-trading/master-identity.mjs';
import {readFollowerSettings,saveFollowerSettings} from '../../server/copy-trading/copy-settings-store.mjs';
import {validateCopySettings} from '../../src/services/copy-trading-settings.mjs';

const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const CURRENCY=/^[A-Z0-9]{2,12}$/;
const LIMIT=4096;
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const fail=(code,status,extra={})=>respond({success:false,executionEnabled:false,code,...extra},status);
const exactKeys=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const declared=request.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>LIMIT))throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let raw='',size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>LIMIT){void reader.cancel().catch(()=>{});throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}
  return JSON.parse(raw+decoder.decode());
 }finally{reader.releaseLock();}
}
const statusCodes={BAD_REQUEST:400,GENUINE_SESSION_REQUIRED:401,FOLLOWER_ACCOUNT_NOT_VERIFIED:403,INVALID_COPY_SETTINGS:422,SETTINGS_CURRENCY_MISMATCH:409,SETTINGS_CONFLICT:409,SETTINGS_ENROLLMENT_UNAVAILABLE:409,SETTINGS_OUTCOME_UNKNOWN:503,SETTINGS_STORE_UNAVAILABLE:503,ACCOUNT_VERIFICATION_UNAVAILABLE:503};
// Preference persistence is separate from execution and enrollment capability.
// No endpoint in this phase accepts a request to start copying.
export function createCopySettingsHandler({env=process.env,fetcher=fetch,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  if(url.pathname!=='/api/copy-trading/settings'||url.search||!isApprovedIdentityRequest(request,env))return fail('FORBIDDEN',403);
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return fail('FORBIDDEN',403);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  const common=['action','recordId','accountId','accountType'];
  if(!body||!['read','save'].includes(body.action)||
    !exactKeys(body,body.action==='read'?common:[...common,'currency','expectedRevision','settings'])||
    !validAccountId(body.accountId)||!['real','demo'].includes(body.accountType)||
    typeof body.recordId!=='string'||!UUID.test(body.recordId))return fail('BAD_REQUEST',400);
  if(body.action==='save'){
   if(typeof body.currency!=='string'||!CURRENCY.test(body.currency)||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||body.expectedRevision>=2147483647)return fail('BAD_REQUEST',400);
   const validated=validateCopySettings(body.settings);
   if(!validated.ok)return fail('INVALID_COPY_SETTINGS',422,{fieldErrors:validated.errors});
   body={...body,settings:validated.settings};
  }
  let db;
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   const bulk=bulkCopySelected(env);
   db=factory({env,reuseClient:bulk});
   if(bulk)await verifyBulkSite({env,query:db.query});
   const result=await (body.action==='read'?readFollowerSettings:saveFollowerSettings)({...body,accessToken},{query:db.query,fetcher});
   return respond({success:true,executionEnabled:false,configuration:result});
  }catch(e){
   const code=typeof e?.code==='string'&&Object.hasOwn(statusCodes,e.code)?e.code:'SETTINGS_STORE_UNAVAILABLE';
   return fail(code,statusCodes[code]);
  }finally{try{await db?.close?.();}catch{}}
 };
}
export default {fetch:createCopySettingsHandler()};

