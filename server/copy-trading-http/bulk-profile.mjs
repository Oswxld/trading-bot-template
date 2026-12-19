import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {validAccountId} from '../../server/copy-trading/master-identity.mjs';
import {bulkManagementEnabled,manageBulkProfile,validDisplayName} from '../../server/copy-trading/bulk-profile-store.mjs';
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify({...body,executionEnabled:false}),{status,headers});
const fail=(code,status)=>respond({success:false,code},status);
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){void reader.cancel().catch(()=>{});throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}return JSON.parse(raw+decoder.decode());}
 finally{reader.releaseLock();}
}
export function createBulkProfileHandler({env=process.env,fetcher=fetch,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url),site=request.headers.get('sec-fetch-site');
  if(url.pathname!=='/api/copy-trading/bulk-profile'||url.search||!isApprovedIdentityRequest(request,env)||(site&&!['same-origin','none'].includes(site)))return fail('FORBIDDEN',403);
  if(!bulkManagementEnabled(env))return fail('BULK_MANAGEMENT_UNAVAILABLE',503);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  const fields={read:['search','offset'],register:['displayName'],update:['displayName','acceptingFollowers'],deactivate:[]};
  if(!body||typeof body!=='object'||Array.isArray(body)||!Object.hasOwn(fields,body.action)||!validAccountId(body.accountId)||!['demo','real'].includes(body.accountType))return fail('BAD_REQUEST',400);
  const keys=['action','accountId','accountType',...fields[body.action]];
  if(Object.keys(body).length!==keys.length||!keys.every(k=>Object.hasOwn(body,k))||
   (body.action==='read'&&(typeof body.search!=='string'||body.search.length>128||/[\x00-\x1f\x7f]/.test(body.search)||!Number.isSafeInteger(body.offset)||body.offset<0||body.offset>2147483647))||
   (['register','update'].includes(body.action)&&!validDisplayName(body.displayName))||
   (body.action==='update'&&typeof body.acceptingFollowers!=='boolean'))return fail('BAD_REQUEST',400);
  let db;
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   db=factory({env,reuseClient:true});
   const workspace=await manageBulkProfile({...body,accessToken},{env,query:db.query,fetcher});
   return respond({success:true,workspace});
  }catch(e){
   if(e?.code==='GENUINE_SESSION_REQUIRED')return fail(e.code,401);
   if(['FOLLOWER_ACCOUNT_NOT_VERIFIED','BULK_CURRENCY_UNSUPPORTED'].includes(e?.code))return fail(e.code,403);
   if(['BULK_ROLE_CONFLICT','23505'].includes(e?.code))return fail('BULK_ROLE_CONFLICT',409);
   return fail('BULK_PROFILE_UNAVAILABLE',503);
  }finally{try{await db?.close?.();}catch{}}
 };
}
export default {fetch:createBulkProfileHandler()};
