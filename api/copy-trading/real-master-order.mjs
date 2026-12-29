import {withMasterReceipt} from '../../server/copy-trading/master-receipt-stream.mjs';
import {matchesBroadcastRevision} from '../../server/copy-trading/broker-master-broadcast.mjs';
// Real master endpoint: explicit user-initiated order; server-only follower path.
import {isApprovedIdentityRequest} from '../../server/third-party/identity-origin.mjs';
import {bulkModeEnabled,verifyBulkMasterContext} from '../../server/copy-trading/bulk-master-context.mjs';
import {bulkCopySelected} from '../../server/copy-trading/copy-provider.mjs';
import {masterConfig,validAccountId} from '../../server/copy-trading/master-identity.mjs';
import {normalizeManualMasterOrder} from '../../server/copy-trading/direct-master-order-input.mjs';
import {createRealMasterOrderClaim} from '../../server/copy-trading/master-order-claim.mjs';
import {executeServerMasterRealOrder} from '../../server/copy-trading/server-master-real-transport.mjs';

const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const brokerId=value=>typeof value==='string'&&/^[1-9]\d{0,15}$/.test(value)&&Number.isSafeInteger(Number(value));
const LIMIT=2048;
const keys=['accountId','accountType','simulated','operationId','payload'];
const headers={'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const respond=(body,status=200)=>new Response(JSON.stringify({...body,retryAllowed:false,copyExecutionAuthorized:false}),{status,headers});
const fail=(code,status,extra={})=>respond({success:false,code,...extra},status);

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

export function createRealMasterOrderHandler({env=process.env,fetcher=fetch,makeDatabase,socketFactory,clock,timeoutMs}={}){
 return withMasterReceipt(async (request,forOrder)=>{
  if(request.method!=='POST')return fail('METHOD_NOT_ALLOWED',405);
  const url=new URL(request.url);
  if(url.pathname!=='/api/copy-trading/real-master-order'||url.search||!isApprovedIdentityRequest(request,env))return fail('FORBIDDEN',403);
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return fail('FORBIDDEN',403);
  const bulk=bulkCopySelected(env),config=masterConfig(env);
  if(env.COPY_TRADING_REAL_MASTER_ENDPOINT!=='true'||env.COPY_TRADING_REAL_MASTER_TRANSPORT!=='true'||!(bulk?bulkModeEnabled(env,'real'):config))return fail('MASTER_ORDER_DISABLED',503);
  const auth=request.headers.get('authorization')||'',accessToken=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!TOKEN.test(accessToken))return fail('GENUINE_SESSION_REQUIRED',401);
  let body,order;
  try{
   body=await readBody(request);
   if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length+(Object.hasOwn(body,"quote")?1:0)+(Object.hasOwn(body,"entry")?1:0)||!keys.every(k=>Object.hasOwn(body,k))||
      !validAccountId(body.accountId)||typeof body.operationId!=='string'||!ID.test(body.operationId))throw Error('BAD_REQUEST');
   order=normalizeManualMasterOrder(body,'real');
  }catch{return fail('BAD_REQUEST',400);}
  if(!bulk&&body.accountId!==config.real)return fail('REAL_MASTER_REQUIRED',403);
  if(order.quote&&env.COPY_TRADING_ANALYSIS_MASTER_QUOTES!=='true')return fail('MASTER_QUOTE_ROUTE_DISABLED',503);
  const operationId=body.operationId;
  let db;
  try{
   const factory=makeDatabase??(await import('../../server/copy-trading/production-credential-database.mjs')).createProductionCredentialDatabase;
   db=factory({env,reuseClient:true});
   const revision=request.headers.get('x-broadcast-revision');
   const scopedEnv=bulk?await verifyBulkMasterContext({env,query:db.query,accountId:body.accountId,mode:'real',accessToken,fetcher,operationId,revision}):env;
   if(!await matchesBroadcastRevision({env:scopedEnv,query:db.query,mode:'real',revision}))
    return fail('BROADCAST_CHANGED',409,{operationId});
   // The transport consumes this order’s verified ownership and claims
   // the operation ID in the restricted database before any buy is sent.
   const claimMasterOrder=createRealMasterOrderClaim({env:scopedEnv,query:db.query});
   const result=await executeServerMasterRealOrder(order,{env:scopedEnv,fetcher,claimMasterOrder,query:db.query,getAccessToken:()=>accessToken,onPurchase:forOrder?.(order),socketFactory,clock,timeoutMs});
   // Claim conflicts or transport failures may correspond to an earlier buy.
   // Never advertise a retry or provide a browser-socket fallback instruction.
   if(order.entry&&result.state==='entry_stale'&&result.operationId===operationId)return respond({success:false,code:'MASTER_ENTRY_STALE',
    noPurchaseSent:true,operationId,accountId:body.accountId,accountType:body.accountType,currency:order.expectedCurrency});
   if(order.quote&&result.state==='quote_stale'&&result.operationId===operationId)return respond({success:false,code:'MASTER_QUOTE_STALE',
    noPurchaseSent:true,operationId,accountId:body.accountId,accountType:body.accountType,currency:order.expectedCurrency});
   if(result.state!=='purchase_response_correlated'||result.operationId!==operationId||
      !brokerId(result.contractId)||!brokerId(result.transactionId))return fail('MASTER_PURCHASE_UNCONFIRMED',503,{operationId});
   return respond({success:true,operationId,accountId:body.accountId,accountType:'real',
    currency:order.expectedCurrency,buyPrice:order.stakeMinor/100,...(result.buyPayout===undefined?{}:{buyPayout:result.buyPayout}),contractId:result.contractId,transactionId:result.transactionId,
    purchaseResponseCorrelated:true,brokerContractVerified:result.brokerContractVerified===true,
    ...(result.realCopy?{realCopy:result.realCopy}:{})});
  }catch(e){
   if(e?.code==='GENUINE_SESSION_REQUIRED')return fail('GENUINE_SESSION_REQUIRED',401,{operationId});
   if(['FOLLOWER_ACCOUNT_NOT_VERIFIED','BULK_MASTER_UNVERIFIED'].includes(e?.code))return fail('REAL_MASTER_REQUIRED',403,{operationId});
   return fail('MASTER_PURCHASE_UNCONFIRMED',503,{operationId});
  }finally{try{await db?.close?.();}catch{}}
 });
}
export default {fetch:createRealMasterOrderHandler()};
