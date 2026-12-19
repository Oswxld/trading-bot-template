import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {validAccountId,masterConfig} from '../../server/copy-trading/master-identity.mjs';
import {readPaperMasterBroadcast,changePaperMasterBroadcast} from '../../server/copy-trading/paper-master-broadcast.mjs';
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const LIMIT=1024;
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

const actions=['start','pause','resume','stop'];
export function createPaperBroadcastHandler({env=process.env,fetcher=fetch,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  if(url.pathname!=='/api/copy-trading/paper-broadcast'||url.search||!isApprovedIdentityRequest(request,env))return fail('FORBIDDEN',403);
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return fail('FORBIDDEN',403);
  // Explicit opt-in for paper UI; no live execution capability.
  if(env.COPY_TRADING_PAPER_CONTROLS!=='true')return fail('PAPER_CONTROLS_DISABLED',503);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  const common=['action','accountId','accountType'];
  if(!body||!['read',...actions].includes(body.action)||!exactKeys(body,body.action==='read'?common:[...common,'expectedRevision'])||
  !validAccountId(body.accountId)||body.accountType!=='demo'||(body.action!=='read'&&(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||body.expectedRevision>=2147483647)))return fail('BAD_REQUEST',400);
  if(masterConfig(env)?.demo!==body.accountId)return fail('PAPER_MASTER_REQUIRED',403);
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   const db=factory({env});
   const result=await (body.action==='read'?readPaperMasterBroadcast:changePaperMasterBroadcast)({...body,accessToken,simulated:true},{env,query:db.query,fetcher});
   return respond({success:true,executionEnabled:false,broadcast:result});
  }catch(e){
   if(e?.code==='GENUINE_SESSION_REQUIRED')return fail('GENUINE_SESSION_REQUIRED',401);
   if(['PAPER_MASTER_REQUIRED','ACCOUNT_NOT_VERIFIED','MASTER_TYPE_MISMATCH'].includes(e?.code))return fail('PAPER_MASTER_REQUIRED',403);
   return fail(body.action==='read'?'PAPER_BROADCAST_UNAVAILABLE':'PAPER_BROADCAST_OUTCOME_UNKNOWN',503);
  }
 };
}
export default {fetch:createPaperBroadcastHandler()};
