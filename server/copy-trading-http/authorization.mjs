import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {bulkCopySelected} from '../../server/copy-trading/copy-provider.mjs';
import {readBulkRelationship} from '../../server/copy-trading/bulk-profile-store.mjs';
import {verifyBulkSite} from '../../server/copy-trading/bulk-site-registry.mjs';
import {validAccountId} from '../../server/copy-trading/master-identity.mjs';
import {getPendingFollowerStatus} from '../../server/copy-trading/follower-enrollment-status.mjs';
import {revokePendingFollower} from '../../server/copy-trading/follower-revocation.mjs';
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const fail=(code,status)=>respond({success:false,code,executionEnabled:false},status);
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){void reader.cancel().catch(()=>{});throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}
  return JSON.parse(raw+decoder.decode());
 }finally{reader.releaseLock();}
}
const statusCodes={BAD_REQUEST:400,GENUINE_SESSION_REQUIRED:401,FOLLOWER_ACCOUNT_NOT_VERIFIED:403,REVOCATION_OUTCOME_UNKNOWN:503,ENROLLMENT_STATUS_UNAVAILABLE:503};
// Revocation and status deliberately do not depend on the enrollment flag,
// master configuration, or credential encryption key. No credential intake.
export function createFollowerAuthorizationHandler({env=process.env,fetcher=fetch,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  if(url.pathname!=='/api/copy-trading/authorization'||url.search||!isApprovedIdentityRequest(request,env))return fail('FORBIDDEN',403);
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return fail('FORBIDDEN',403);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||!['status','revoke'].includes(body.action)||!validAccountId(body.accountId)||!['real','demo'].includes(body.accountType))return fail('BAD_REQUEST',400);
  const keys=body.action==='status'?['action','accountId','accountType']:['action','accountId','accountType','recordId'];
  if(Object.keys(body).length!==keys.length||!keys.every(k=>Object.hasOwn(body,k))||(body.action==='revoke'&&(typeof body.recordId!=='string'||!UUID.test(body.recordId))))return fail('BAD_REQUEST',400);
  let db;
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   const bulk=bulkCopySelected(env);
   db=factory({env,reuseClient:bulk});
   if(bulk)await verifyBulkSite({env,query:db.query});
   const args={...body,accessToken};
   const result=await (body.action==='status'?getPendingFollowerStatus:revokePendingFollower)(args,{query:db.query,fetcher});
   if(bulk&&body.action==='status'&&result.state==='pending'){
    const relationship=await readBulkRelationship(db.query,body.accountId,body.accountType,'USD');
    if(!relationship||relationship.recordId!==result.recordId)throw Error('BULK_RELATIONSHIP_CHANGED');
    return respond({success:true,executionEnabled:false,authorization:{...result,masterAccountId:relationship.master.accountId}});
   }
   return respond({success:true,executionEnabled:false,authorization:result});
  }catch(e){
   const code=typeof e?.code==='string'&&Object.hasOwn(statusCodes,e.code)?e.code:'FOLLOWER_AUTHORIZATION_UNAVAILABLE';
   return fail(code,statusCodes[code]??503);
  }finally{try{await db?.close?.();}catch{}}
 };
}
export default {fetch:createFollowerAuthorizationHandler()};

