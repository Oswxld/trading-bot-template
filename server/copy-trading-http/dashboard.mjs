import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {bulkCopySelected} from '../../server/copy-trading/copy-provider.mjs';
import {discoverBulkRole,verifyBulkFollowerContext,verifyBulkMasterManagementContext} from '../../server/copy-trading/bulk-master-context.mjs';
import {bulkManagementEnabled} from '../../server/copy-trading/bulk-profile-store.mjs';
import {validAccountId,verifyCopyRole} from '../../server/copy-trading/master-identity.mjs';
import {readBrokerCopyDashboard} from '../../server/copy-trading/broker-copy-dashboard.mjs';
import {writeMasterBroadcast} from '../../server/copy-trading/broker-master-broadcast.mjs';
import {readDashboardBalance,updateBalanceShare} from '../../server/copy-trading/follower-balance-sharing.mjs';
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const fail=(code,status)=>respond({success:false,code},status);
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const offset=v=>Number.isInteger(v)&&v>=0&&v<=2147483647;
async function readBody(request){
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('BAD_REQUEST');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){void reader.cancel().catch(()=>{});throw Error('BAD_REQUEST');}raw+=decoder.decode(value,{stream:true});}return JSON.parse(raw+decoder.decode());}
 finally{reader.releaseLock();}
}
export function createBrokerDashboardHandler({env=process.env,fetcher=fetch,makeDatabase,socketFactory}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url),site=request.headers.get('sec-fetch-site');
  if(url.pathname!=='/api/copy-trading/dashboard'||url.search||!isApprovedIdentityRequest(request,env)||(site&&!['same-origin','none'].includes(site)))return fail('FORBIDDEN',403);
  if(env.COPY_TRADING_DASHBOARD_ENABLED!=='true')return fail('DASHBOARD_UNAVAILABLE',503);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let b;
  try{b=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  if(!b||typeof b!=='object'||Array.isArray(b)||!validAccountId(b.accountId)||!['demo','real'].includes(b.accountType))return fail('BAD_REQUEST',400);
  const fields={dashboard:['search','offset','tradeOffset'],broadcast:['command','expectedRevision'],share:['allowed','expectedRevision'],balance:['target']};
  if(!Object.hasOwn(fields,b.action))return fail('BAD_REQUEST',400);
  const keys=['action','accountId','accountType',...fields[b.action]];
  if(Object.keys(b).length!==keys.length||!keys.every(k=>Object.hasOwn(b,k))||
   (b.action==='dashboard'&&(typeof b.search!=='string'||! /^[A-Za-z0-9_-]{0,128}$/.test(b.search)||!offset(b.offset)||!offset(b.tradeOffset)))||
   (b.action==='broadcast'&&(!['start','pause','resume','stop'].includes(b.command)||!offset(b.expectedRevision)))||
   (b.action==='share'&&(typeof b.allowed!=='boolean'||!offset(b.expectedRevision)))||
   (b.action==='balance'&&!validAccountId(b.target)))return fail('BAD_REQUEST',400);
  let db;
  try{
   const bulk=bulkCopySelected(env);
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   let identity,scopedEnv=env;
   if(bulk){
    if(!bulkManagementEnabled(env))return fail('DASHBOARD_UNAVAILABLE',503);
    db=factory({env,reuseClient:true});
    identity=await discoverBulkRole({env,query:db.query,accountId:b.accountId,accessToken,fetcher});
    const args={env,query:db.query,accountId:b.accountId,accountType:b.accountType,accessToken,fetcher};
    if(identity.accountType!==b.accountType)return fail('FORBIDDEN',403);
    scopedEnv=await (identity.role==='master'?verifyBulkMasterManagementContext:verifyBulkFollowerContext)(args);
   }else identity=await verifyCopyRole({accountId:b.accountId,accessToken},{env,fetcher});
   if(identity.accountType!==b.accountType||(b.action==='broadcast'&&identity.role!=='master')||(b.action==='share'&&identity.role!=='follower')||
    (b.action==='balance'&&identity.role==='follower'&&b.target!==b.accountId))return fail('FORBIDDEN',403);
   db??=factory({env,reuseClient:true});
   const args={env:scopedEnv,query:db.query,mode:identity.accountType,accountId:b.accountId,role:identity.role};
   if(b.action==='dashboard')return respond({success:true,dashboard:await readBrokerCopyDashboard({...args,search:b.search,offset:b.offset,tradeOffset:b.tradeOffset})});
   if(b.action==='broadcast')return respond({success:true,broadcast:await writeMasterBroadcast({...args,action:b.command,expectedRevision:b.expectedRevision})});
   if(b.action==='share')return respond({success:true,share:await updateBalanceShare({...args,allowed:b.allowed,expectedRevision:b.expectedRevision})});
   return respond({success:true,balance:await readDashboardBalance({...args,target:b.target,accessToken,fetcher,socketFactory})});
  }catch(e){
   if(e?.code==='GENUINE_SESSION_REQUIRED')return fail('GENUINE_SESSION_REQUIRED',401);
   if(['ACCOUNT_NOT_VERIFIED','MASTER_TYPE_MISMATCH'].includes(e?.code))return fail('FORBIDDEN',403);
   return fail('DASHBOARD_UNAVAILABLE',503);
  }finally{try{await db?.close?.();}catch{}}
 };
}
export default {fetch:createBrokerDashboardHandler()};
