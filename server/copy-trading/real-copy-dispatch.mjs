// Server-only, opt-in real-account broker adapter. No public receipt intake.
// Only the authenticated master order transport may invoke this service.
// Existing demo enrollments, fixtures and browser purchase hints cannot enter it.
import {masterConfig} from './master-identity.mjs';
import {followerConfig} from './follower-authorization.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {getSocketUrl,verifyMasterPurchase} from './verify-master-purchase.mjs';
import {verifyFollowerContract} from './verify-follower-contract.mjs';
import {createRealCopyStore} from './real-copy-orders.mjs';
import {leaseWarmCopySession,defaultCopySocketFactory} from './copy-warm-sessions.mjs';
import {masterBroadcastGate} from './broker-master-broadcast.mjs';
import {dispatchCopyCandidates} from './copy-dispatch-scheduler.mjs';
import {confirmedPurchaseHint} from '../../src/services/copy-trading-events.mjs';
const enabled=env=>env.COPY_TRADING_REAL_ORDER_DISPATCH==='true'&&env.COPY_TRADING_REAL_CONTROLS==='true';
const noRetry=(state,extra={})=>Object.freeze({state,accountType:'real',retryAllowed:false,...extra});
const safeId=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
function requestFor(r){
 const amount=r.stakeMinor/100;
 return Object.freeze({buy:'1',price:amount,req_id:2,parameters:Object.freeze({amount,basis:'stake',currency:r.currency,
 contract_type:r.contractType,duration:r.duration,duration_unit:'t',underlying_symbol:r.market,...(r.barrier===null?{}:{barrier:r.barrier})})});
}
function accountFetch(fetcher,accountId,appId){
 return (url,opts)=>{
  const u=new URL(url);
  if(u.origin!=='https://api.derivws.com'||!['/trading/v1/options/accounts','/trading/v1/options/accounts/'+encodeURIComponent(accountId)+'/otp'].includes(u.pathname)||u.search||u.hash)
   throw Error('REAL_COPY_BROKER_URL_INVALID');
  return fetcher(url,{...opts,redirect:'error',headers:{...opts.headers,'Deriv-App-ID':appId}});
 };
}
async function buyReserved(r,store,token,{env,fetcher,socketFactory,clock,timeoutMs,appId,current,verifyFollower,broadcastAllowed}){
 const active=()=>enabled(env)&&current();
 const brokerFetch=accountFetch(fetcher,r.accountId,appId);
 const request=requestFor(r);
 let url,warm;
 try{
  if(!active())return noRetry('not_sent');
  const own=await verifyFollowerAccountOwnership({accountId:r.accountId,accountType:'real',accessToken:token},{fetcher:brokerFetch,requireCurrency:true});
  if(own.currency!==r.currency||!active())return noRetry('not_sent');
  if(env.COPY_TRADING_WARM_BROKER_SESSIONS==='true'){
   warm=await leaseWarmCopySession({env,appId,accountId:r.accountId,accountType:'real',currency:r.currency,token,socketFactory,
    connect:()=>getSocketUrl(r.accountId,token,'real',brokerFetch),timeoutMs,active});
  }else url=await getSocketUrl(r.accountId,token,'real',brokerFetch);
 }catch{return noRetry('not_sent');}
 if(!active()){warm?.release(false);return noRetry('not_sent');}
 const warmBuy=async()=>{
  let attempted=false;
  const started=Date.now(),remaining=()=>Math.max(0,timeoutMs-(Date.now()-started));
  try{
   const {message:b}=await warm.request({balance:1},remaining(),active);
   if(b.error||b.msg_type!=='balance'||b.balance?.loginid!==r.accountId||b.balance.currency!==r.currency||
    typeof b.balance.balance!=='number'||!Number.isFinite(b.balance.balance)||b.balance.balance<request.price||!active())return noRetry('not_sent');
   if(!await store.stillAuthorized(r)||!await broadcastAllowed()||!active()||remaining()<=0)return noRetry('not_sent');
   const sentAt=clock();attempted=true;
   const {wire,message:m}=await warm.request(request,remaining(),active);
   const h=confirmedPurchaseHint(m,{accountId:r.accountId,currency:r.currency,simulated:false},clock());
   const p=m.echo_req?.parameters,expected=request.parameters,receivedAt=clock();
   if(m.error||m.msg_type!=='buy'||!h?.metadataComplete||!safeId(h.contractId)||!safeId(h.transactionId)||h.buyPrice!==request.price||
    m.echo_req?.buy!=='1'||m.echo_req?.price!==request.price||m.echo_req?.req_id!==wire.req_id||!p||
    Object.keys(p).length!==Object.keys(expected).length||!Object.keys(expected).every(k=>p[k]===expected[k])||
    !Number.isSafeInteger(receivedAt)||receivedAt<sentAt||receivedAt-sentAt>timeoutMs)return noRetry('outcome_unknown');
   return noRetry('correlated',{contractId:h.contractId,transactionId:h.transactionId,earliestPurchase:Math.floor(sentAt/1000)-2,latestPurchase:Math.floor(receivedAt/1000)+2});
  }catch{return noRetry(attempted?'outcome_unknown':'not_sent');}
 };
 const outcome=warm?await warmBuy():await new Promise(resolve=>{
  let socket,timer,done=false,stage='connecting',sentAt=null;
  const finish=(state,extra={})=>{
   if(done)return;done=true;clearTimeout(timer);
   if(socket){
    for(const [n,fn] of [['open',open],['message',message],['close',error],['error',error]])try{socket.removeEventListener(n,fn);}catch{}
    try{socket.close();}catch{}
   }
   resolve(noRetry(state,extra));
  };
  const error=()=>finish(stage==='buy'?'outcome_unknown':'not_sent');
  const open=()=>{
   if(done||stage!=='connecting')return;
   if(!active())return finish('not_sent');
   stage='balance';
   try{socket.send(JSON.stringify({balance:1,req_id:1}));}catch{error();}
  };
  const confirmPermission=async()=>{
   stage='checking';
   try{
    const authorized=await store.stillAuthorized(r)&&await broadcastAllowed();
    if(done)return;
    if(!authorized||!active())return finish('not_sent');
    sentAt=clock();stage='buy';socket.send(JSON.stringify(request));
   }catch{error();}
  };
  const message=e=>{
   if(done||typeof e.data!=='string'||e.data.length>131072)return;
   let m;try{m=JSON.parse(e.data);}catch{return;}
   if(stage==='balance'&&m.req_id===1){
    const b=m.balance;
    if(m.error||m.msg_type!=='balance'||b?.loginid!==r.accountId||b.currency!==r.currency||
     typeof b.balance!=='number'||!Number.isFinite(b.balance)||b.balance<request.price||!active())return finish('not_sent');
    void confirmPermission();return;
   }
   if(stage!=='buy'||m.req_id!==2)return;
   if(m.msg_type!=='buy'&&!m.error)return;
   const h=confirmedPurchaseHint(m,{accountId:r.accountId,currency:r.currency,simulated:false},clock());
   const p=m.echo_req?.parameters,expected=request.parameters,receivedAt=clock();
   if(!h?.metadataComplete||!safeId(h.contractId)||!safeId(h.transactionId)||h.buyPrice!==request.price||
    m.echo_req?.buy!=='1'||m.echo_req?.price!==request.price||m.echo_req?.req_id!==2||!p||
    Object.keys(p).length!==Object.keys(expected).length||!Object.keys(expected).every(k=>p[k]===expected[k])||
    !Number.isSafeInteger(receivedAt)||receivedAt<sentAt||receivedAt-sentAt>timeoutMs)return finish('outcome_unknown');
   finish('correlated',{contractId:h.contractId,transactionId:h.transactionId,earliestPurchase:Math.floor(sentAt/1000)-2,
    latestPurchase:Math.floor(receivedAt/1000)+2});
  };
  try{socket=socketFactory(url);timer=setTimeout(error,timeoutMs);for(const [n,fn] of [['open',open],['message',message],['close',error],['error',error]])socket.addEventListener(n,fn);}
  catch{error();}
 });
 if(outcome.state!=='correlated'){warm?.release(false);return outcome;}
 // Pause cannot cancel a purchase already sent. Reconcile it independently.
 try{
  const verified=await verifyFollower({accountId:r.accountId,accountType:'real',accessToken:token,
   reference:{accountId:r.accountId,accountType:'real',currency:r.currency,contractId:outcome.contractId,transactionId:outcome.transactionId,
    stakeMinor:r.stakeMinor,contractType:r.contractType,market:r.market,barrier:r.barrier,earliestPurchase:outcome.earliestPurchase,
    latestPurchase:Math.min(outcome.latestPurchase,Math.floor(clock()/1000)+2)}},
   {env,fetcher:brokerFetch,socketFactory,clock});
  const recorded=await store.recordVerifiedReceipt(r,verified);
  warm?.release(true);
  return noRetry(recorded.state==='settled'?'settled':'confirmed');
 }catch{warm?.release(false);return noRetry('reconciliation_required');}
}
export async function executeRealCopyFromMaster({receipt,masterAccessToken,current=()=>true},{
 env=process.env,query,fetcher=fetch,socketFactory=defaultCopySocketFactory,clock=Date.now,timeoutMs=8000,
 createStore=createRealCopyStore,verifyMaster=verifyMasterPurchase,verifyFollower=verifyFollowerContract
}={}){
 const config=masterConfig(env),follower=followerConfig(env);
 if(!enabled(env)||!config||!follower||typeof query!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000||
 receipt?.accountType!=='real'||receipt.transportCorrelated!==true||receipt.hint?.accountId!==config.real||receipt.hint?.currency!=='USD'||!current())
  return noRetry('disabled_or_ineligible');
 const fresh=()=>enabled(env)&&current()&&Number.isSafeInteger(receipt.observedAt)&&clock()>=receipt.observedAt&&clock()-receipt.observedAt<=20000;
 if(!fresh())return noRetry('stale');
 let candidates,store,broadcastAllowed;
 try{
  const verified=await verifyMaster({accountId:config.real,accessToken:masterAccessToken,hint:receipt.hint},{env,fetcher,socketFactory,clock});
  if(!fresh())return noRetry('stale');
  broadcastAllowed=await masterBroadcastGate({env,query,mode:'real',receipt});
  if(!await broadcastAllowed())return noRetry('broadcast_inactive',{masterVerified:true});
  store=createStore({env,query,clock});candidates=await store.candidates(receipt,verified);
 }catch{return noRetry('master_unverified');}
 const counts={confirmed:0,settled:0,skipped:0,reservedUnresolved:0};
 // Bounded processing avoids opening a socket for every follower at once.
 // A stale master receipt is never replayed; remaining candidates are skipped.
 const run=async candidate=>{
   let reserved,token;
   try{
    await store.reconcile(candidate,(accessToken,reference)=>verifyFollower({accountId:candidate.accountId,accountType:'real',accessToken,reference},
     {env,fetcher:accountFetch(fetcher,candidate.accountId,follower.appId),socketFactory,clock}),fresh);
    if(!fresh()||!await broadcastAllowed()||!fresh()){counts.skipped++;return;}
    reserved=await store.reserve(candidate);
    if(!reserved){counts.skipped++;return;}
    token=await store.credential(reserved);
    if(!token||!fresh()){counts.reservedUnresolved++;return;}
    const result=await buyReserved(reserved,store,token,{env,fetcher,socketFactory,clock,timeoutMs,appId:follower.appId,current:fresh,verifyFollower,broadcastAllowed});
    if(result.state==='confirmed')counts.confirmed++;
    else if(result.state==='settled')counts.settled++;
    else counts.reservedUnresolved++;
   }catch{if(reserved)counts.reservedUnresolved++;else counts.skipped++;}
   finally{token=undefined;}
 };
 await dispatchCopyCandidates(candidates,{env,appId:follower.appId,fresh,run,onSkip:()=>{counts.skipped++;}});
 return noRetry('complete',{masterVerified:true,...counts});
}
