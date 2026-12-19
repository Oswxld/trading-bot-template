import {defaultCopySocketFactory} from './copy-warm-sessions.mjs';
// Private real-account master transport. A user-initiated direct order only.
// Real follower dispatch depends on explicit separate consent and reservation.
// Production wiring must provide a durable, atomic operation claim;
// this module is not itself an idempotency database.
import {createHash} from 'node:crypto';
import {masterConfig} from './master-identity.mjs';
import {verifyFollowerAccountOwnership} from './follower-account-ownership.mjs';
import {getSocketUrl} from './verify-master-purchase.mjs';
import {createMasterTransportCorrelator} from './master-transport-correlation.mjs';
import {prepareMasterQuote} from './master-quote.mjs';
import {prepareMasterEntry,confirmedBuyPayout} from './master-entry.mjs';
import {bulkCopySelected} from './copy-provider.mjs';
import {bulkMasterScope} from './bulk-master-context.mjs';
import {executeBulkCopyFromMaster} from './bulk-copy-dispatch.mjs';
import {executeRealCopyFromMaster} from './real-copy-dispatch.mjs';
const TYPES=new Set(['DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER','CALL','PUT']);
const BARRIERS=new Set(['DIGITMATCH','DIGITDIFF','DIGITOVER','DIGITUNDER']);
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TOKEN=/^[A-Za-z0-9._~+/=-]{1,8192}$/;
const fail=code=>Object.assign(new Error(code),{code});
function buildRequest(a,currency){
 const t=a.terms,barrier=BARRIERS.has(t?.contractType);
 const keys=['contractType','market','duration',...(barrier?['barrier']:[])];
 if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).length!==keys.length||!keys.every(k=>Object.hasOwn(t,k))||
 !TYPES.has(t.contractType)||typeof t.market!=='string'||! /^\w{2,30}$/.test(t.market)||!Number.isSafeInteger(t.duration)||t.duration<1||t.duration>10||
 (barrier&&(typeof t.barrier!=='string'||! /^[0-9]$/.test(t.barrier)||(t.contractType==='DIGITOVER'&&t.barrier==='9')||(t.contractType==='DIGITUNDER'&&t.barrier==='0')))||
 !Number.isSafeInteger(a.stakeMinor)||a.stakeMinor<1||a.stakeMinor>100000000)throw fail('MASTER_ORDER_INVALID');
 const amount=a.stakeMinor/100;
 return Object.freeze({buy:'1',price:amount,req_id:2,parameters:Object.freeze({amount,basis:'stake',contract_type:t.contractType,currency,
 duration:t.duration,duration_unit:'t',underlying_symbol:t.market,...(barrier?{barrier:t.barrier}:{})})});
}
const summary=(state,extra={})=>Object.freeze({state,accountType:'real',copyExecutionAuthorized:false,retryAllowed:false,...extra});
export async function executeServerMasterRealOrder(a,{env=process.env,getAccessToken,claimMasterOrder,query,fetcher=fetch,socketFactory=defaultCopySocketFactory,clock=Date.now,timeoutMs=8000,dispatch=executeRealCopyFromMaster}={}){
 const config=masterConfig(env);
 if(env.COPY_TRADING_REAL_MASTER_TRANSPORT!=='true'||!config||a?.accountId!==config.real||a.accountType!=='real'||a.expectedCurrency!=='USD'||
 a.simulated!==false||typeof a.operationId!=='string'||!UUID.test(a.operationId)||typeof getAccessToken!=='function'||
 typeof claimMasterOrder!=='function'||typeof query!=='function'||typeof socketFactory!=='function'||
 !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw fail('REAL_MASTER_TRANSPORT_DISABLED');
 const accountId=a.accountId,operationId=a.operationId,expectedCurrency=a.expectedCurrency;
 let token;
 try{token=getAccessToken();}catch{throw fail('MASTER_SESSION_UNAVAILABLE');}
 if(typeof token!=='string'||!TOKEN.test(token))throw fail('MASTER_SESSION_UNAVAILABLE');
 // Validate and freeze caller terms before the first await.
 const supplied=buildRequest(a,'USD');
 if(a.quote!==undefined&&a.entry!==undefined)throw fail('MASTER_ENTRY_INVALID');
 const entry=a.entry===undefined?null:prepareMasterEntry(a.entry,supplied,clock);
 const quoteEvidence=a.quote===undefined?null:prepareMasterQuote(a.quote,supplied,clock).expected;
 if(quoteEvidence&&env.COPY_TRADING_ANALYSIS_MASTER_QUOTES!=='true')return summary('quote_route_disabled');
 const current=()=>{try{return getAccessToken()===token;}catch{return false;}};
 const {currency}=await verifyFollowerAccountOwnership({accountId,accountType:'real',accessToken:token},{fetcher,requireCurrency:true});
 if(expectedCurrency!==currency||currency!=='USD'||(bulkCopySelected(env)&&bulkMasterScope(env)?.currency!==currency))return summary('currency_mismatch');
 const request=Object.freeze({...supplied,parameters:Object.freeze({...supplied.parameters,currency})});
 const quote=quoteEvidence?prepareMasterQuote(quoteEvidence,request,clock):null;
 if(quote&&!quote.fresh())return summary('quote_stale',{operationId});
 if(!current())return summary('session_changed');
 const url=await getSocketUrl(accountId,token,'real',fetcher);
 if(!current())return summary('session_changed');
 const identity=Object.freeze({accountId,accountType:'real',currency,simulated:false});
 const fingerprint=createHash('sha256').update(JSON.stringify(['master-real-order-v1',accountId,operationId,request,...(quote?[quote.expected]:[]),...(entry?[entry.expected]:[])])).digest('hex');
 const correlation=createMasterTransportCorrelator({identity,env,clock,mode:'real'});
 try{
  const result=await new Promise(resolve=>{
   let socket,timer,done=false,stage='connecting',claimAttempted=false,sendAttempted=false,wireBuy=request;
   const finish=(state,receipt=null,message=null)=>{
    if(done)return;done=true;clearTimeout(timer);
    if(socket){
     for(const [event,fn] of [['open',onOpen],['message',onMessage],['error',onError],['close',onError]])try{socket.removeEventListener(event,fn);}catch{}
     try{socket.close();}catch{}
    }
    resolve({state,receipt,message});
   };
   const uncertain=()=>sendAttempted?'purchase_outcome_unknown':claimAttempted?'claim_outcome_unknown':'connection_unavailable';
   const onError=()=>finish(uncertain());
   const onOpen=()=>{
    if(done||stage!=='connecting')return;
    if(!current()){finish('session_changed');return;}
    stage='balance';
    try{socket.send(JSON.stringify({balance:1,req_id:1}));}catch{onError();}
   };
   const claimAndSend=async()=>{
    stage='claiming';claimAttempted=true;
    try{
     // Trusted internal dependency only. Must commit a unique operation
     // claim before returning. No token is included in the claim.
     const claim=await claimMasterOrder(Object.freeze({operationId,accountId,accountType:'real',fingerprint,stakeMinor:Math.round(request.price*100),currency}));
     if(done)return;
     if(claim?.state!=='claimed'||claim.operationId!==operationId||claim.accountId!==accountId||claim.fingerprint!==fingerprint){finish('claim_not_confirmed');return;}
     if(!current()){finish('claim_consumed_session_changed');return;}
     if(quote){
      if(!quote.fresh()){finish('quote_stale');return;}
      stage='quote';
      socket.send(JSON.stringify(quote.request));
      return;
     }
     sendBuy();
    }catch{onError();}
   };
   const sendBuy=()=>{
    if(!current()){finish('claim_consumed_session_changed');return;}
    if(quote&&!quote.fresh()){finish('quote_stale');return;}
    if(entry&&!entry.fresh()){finish('entry_stale');return;}
    if(!correlation.recordSent(wireBuy)){finish('claim_consumed_not_sent');return;}
    stage='buy';sendAttempted=true;
    try{socket.send(JSON.stringify(wireBuy));}catch{onError();}
   };
   const onMessage=event=>{
    if(done||typeof event.data!=='string'||event.data.length>131072)return;
    let message;
    try{message=JSON.parse(event.data);}catch{return;}
    if(stage==='balance'&&message?.req_id===1){
     const b=message.balance;
     if(message.error||message.msg_type!=='balance'||b?.loginid!==accountId||b.currency!==currency||
      typeof b.balance!=='number'||!Number.isFinite(b.balance)||b.balance<request.price||!current()){finish('balance_identity_unverified');return;}
     void claimAndSend();return;
    }
    if(stage==='quote'&&message?.req_id===quote.request.req_id){
     if(!quote.matches(message)||!correlation.recordQuoted(quote.request,message)){finish('quote_stale');return;}
     wireBuy=Object.freeze({buy:message.proposal.id,price:request.price,req_id:4});
     sendBuy();return;
    }
    if(stage!=='buy'||message?.req_id!==wireBuy.req_id)return;
    if(!current()){finish('purchase_outcome_unknown');return;}
    if(message.msg_type!=='buy'&&!message.error)return;
    const receipt=correlation.acceptReceived(message);
    if(!receipt){finish('purchase_outcome_unknown');return;}
    finish('purchase_response_correlated',receipt,message);
   };
   try{
    socket=socketFactory(url);timer=setTimeout(onError,timeoutMs);
    for(const [event,fn] of [['open',onOpen],['message',onMessage],['error',onError],['close',onError]])socket.addEventListener(event,fn);
   }catch{onError();}
  });
  if(!result.receipt||!current())return summary(result.receipt?'purchase_outcome_unknown':result.state,{operationId});
  // The confirmed master order remains valid even if follower copying is
  // disabled, skipped, or unresolved. Never retry the master's purchase.
  let realCopy;
  try{realCopy=await (bulkCopySelected(env)?executeBulkCopyFromMaster:dispatch)({receipt:result.receipt,masterAccessToken:token,current},{env,query,fetcher,socketFactory,clock,timeoutMs});}
  catch{realCopy={state:'outcome_unknown',accountType:'real',retryAllowed:false};}
  return summary('purchase_response_correlated',{operationId,contractId:result.receipt.hint.contractId,transactionId:result.receipt.hint.transactionId,
    ...confirmedBuyPayout(result.message,request.price),
   brokerContractVerified:realCopy.masterVerified===true,realCopy});
 }finally{correlation.close();token=undefined;}
}
