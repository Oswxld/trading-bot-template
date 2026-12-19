import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {validAccountId} from '../../server/copy-trading/master-identity.mjs';
import {readPaperFollowerSession,commandPaperFollowerSession} from '../../server/copy-trading/paper-follower-session.mjs';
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


const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const uuid=v=>typeof v==='string'&&UUID.test(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const actions=['start','pause','resume','stop'];
export function createPaperFollowerHandler({env=process.env,fetcher=fetch,makeDatabase}={}){
 return async request=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  if(url.pathname!=='/api/copy-trading/paper-follower'||url.search||!isApprovedIdentityRequest(request,env))return fail('FORBIDDEN',403);
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return fail('FORBIDDEN',403);
  if(env.COPY_TRADING_PAPER_CONTROLS!=='true')return fail('PAPER_CONTROLS_DISABLED',503);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body;
  try{body=await readBody(request);}catch{return fail('BAD_REQUEST',400);}
  const common=['action','accountId','accountType','recordId'];
  if(!body||!['read','create',...actions].includes(body.action)||!validAccountId(body.accountId)||body.accountType!=='demo'||!uuid(body.recordId))return fail('BAD_REQUEST',400);
  const keys=body.action==='read'?common:body.action==='create'?[...common,'expectedSettingsRevision','balanceMinor']:[...common,'sessionId','expectedRevision'];
  if(!exactKeys(body,keys)||(body.action==='create'&&(!int(body.expectedSettingsRevision,1,2147483647)||!int(body.balanceMinor,1,100000000)))||
  (actions.includes(body.action)&&(!uuid(body.sessionId)||!int(body.expectedRevision,0,2147483646))))return fail('BAD_REQUEST',400);
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   const db=factory({env});
   const session=await (body.action==='read'?readPaperFollowerSession:commandPaperFollowerSession)({...body,accessToken},{env,query:db.query,fetcher});
   return respond({success:true,executionEnabled:false,session});
  }catch(e){
   if(e?.code==='GENUINE_SESSION_REQUIRED')return fail(e.code,401);
   if(['PAPER_FOLLOWER_INVALID','FOLLOWER_ACCOUNT_NOT_VERIFIED'].includes(e?.code))return fail('PAPER_FOLLOWER_INVALID',403);
   if(e?.code==='PAPER_FOLLOWER_CONFLICT')return fail(e.code,409);
   return fail(body.action==='read'?'PAPER_FOLLOWER_UNAVAILABLE':'PAPER_FOLLOWER_OUTCOME_UNKNOWN',503);
  }
 };
}
export default {fetch:createPaperFollowerHandler()};
